"""Read-only numerical comparison of national terrain and public contour samples.
The municipal features are not copied into a distributable city archive.
Agreement is not absolute ground accuracy; dates/datums may differ."""
import argparse, concurrent.futures, json, pathlib, urllib.parse
import numpy as np
from scipy.ndimage import map_coordinates
from fetch_natt_terrain import get
URL='https://lukrgatt.reykjavik.is/server/rest/services/OpinGognGrunngogn/Haedarlinur/FeatureServer/0/query'
def main(meta,ids,fields,out,ten_metre=None):
    m=json.loads(meta.read_text());oi=json.loads(ids.read_text())['objectIds']
    # Deterministic, spatially mixed subset; no bulk layer download.
    selected=np.random.default_rng(42).choice(oi,min(600,len(oi)),replace=False).tolist()
    def batch(chunk):
        q=urllib.parse.urlencode(dict(objectIds=','.join(map(str,chunk)),outFields='FLOKKUR,Z,Z_HIS06,UPPR,AR_UPPL,NAKV,GAGNA_EIGN',returnGeometry='true',outSR=4326,f='json'))
        d=json.loads(get(URL+'?'+q));return d['features']
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        fs=[f for group in pool.map(batch,[selected[i:i+75] for i in range(0,len(selected),75)]) for f in group]
    d=np.load(fields);x,n=d['x'],d['n'];rows=[]
    grids={key:d[key] for key in ('baseline','raw','fine')}
    if ten_metre:
        import rasterio
        from rasterio.transform import Affine
        from rasterio.warp import reproject, Resampling
        step=x[1]-x[0]
        target=Affine(step/m['mLon'],0,m['lon0']+(x[0]-step/2)/m['mLon'],0,-step/m['mLat'],m['lat0']+(n[-1]+step/2)/m['mLat'])
        with rasterio.open(ten_metre) as ds:
            a=np.full(d['raw'].shape,np.nan,dtype='f4')
            reproject(rasterio.band(ds,1),a,src_transform=ds.transform,src_crs=ds.crs,src_nodata=ds.nodata,dst_transform=target,dst_crs='EPSG:4326',dst_nodata=np.nan,resampling=Resampling.bilinear)
            grids['national10m']=a[::-1].copy()

    for f in fs:
        a=f['attributes'];g=f.get('geometry')
        if not g:continue
        for line in g.get('paths',[]):
            if not line:continue
            p=np.asarray(line,float);e=(p[:,0]-m['lon0'])*m['mLon'];v=(p[:,1]-m['lat0'])*m['mLat'];u=(e-x[0])/(x[1]-x[0]);w=(v-n[0])/(n[1]-n[0])
            mask=(abs(e)<840)&(abs(v)<840)
            if not mask.any():continue
            uv=[w[mask],u[mask]];land=map_coordinates(d['land'].astype(float),uv,order=0)>0;roof=map_coordinates(d['roof'].astype(float),uv,order=0)>0
            if not (land&~roof).any():continue
            for fld in ('Z','Z_HIS06'):
                if a.get(fld) is None:continue
                try:h=float(a[fld])
                except (TypeError,ValueError):continue
                if not np.isfinite(h) or h<-10 or h>200:continue
                r=[map_coordinates(grid,uv,order=1)[land&~roof]-h for grid in grids.values()]
                rows.append((a['FLOKKUR'],fld,np.stack(r,axis=1)))
    report={'source':URL,'selectedFeatures':len(selected),'returnedFeatures':len(fs),'method':'Comparison of public contour vertices on unroofed mapped land, within untapered core. Does not establish accuracy or align vertical datums. No source geometry retained.','groups':{}}
    for klass,fld in sorted({(a,b) for a,b,c in rows}):
        a=np.concatenate([c for k,f,c in rows if k==klass and f==fld]);report['groups'][f'{klass}:{fld}']={'samples':len(a),**{key:{'bias':round(float(np.mean(a[:,i])),3),'MAE':round(float(np.mean(abs(a[:,i]))),3),'RMSE':round(float(np.sqrt(np.mean(a[:,i]**2))),3)} for i,key in enumerate(grids)}}
    out.write_text(json.dumps(report,indent=2));print(json.dumps(report,indent=2))
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('meta',type=pathlib.Path);p.add_argument('ids',type=pathlib.Path);p.add_argument('fields',type=pathlib.Path);p.add_argument('out',type=pathlib.Path);p.add_argument('--ten-metre',type=pathlib.Path);v=p.parse_args();main(v.meta,v.ids,v.fields,v.out,v.ten_metre)
