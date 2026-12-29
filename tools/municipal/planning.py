"""Snapshot Reykjavík's openly attributed planning polygons; no restricted 3D data.
Run from repo root: python -m pip install numpy pillow shapely rasterio
python tools/municipal/planning.py
"""
import json
import math
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
import numpy as np
from PIL import Image
from shapely.geometry import shape, box, mapping
from shapely.ops import transform
from shapely import make_valid
from rasterio.features import rasterize
from rasterio.transform import Affine

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'cities/reykjavik/static/planning'
BASE = 'https://lukrgatt.reykjavik.is/server/rest/services/'
ZONES = BASE + 'OpinGognAdalskipulag/ARlandnotkunFlaki/FeatureServer/0'
PROJECTS = BASE + 'OpinGognHus/Husnaedisuppbygging/MapServer/1'
CATEGORIES = {
 'ÍB': ('Residential','#DEA35C'), 'M': ('Mixed use','#CB835F'), 'MB': ('City centre','#E27778'),
 'S': ('Community services','#A98CD8'), 'VÞ': ('Retail & services','#C75C99'), 'ÍÞ': ('Sports','#83AC60'),
 'OP': ('Open space','#6BBE9A'), 'ST': ('Coastal zone','#5EACB4'), 'K': ('Cemetery','#83927F'),
 'AT': ('Employment','#B3A5C7'), 'I': ('Industrial','#99889C'), 'FV': ('Airport','#9AA3B4'),
 'H': ('Harbour','#548AAE'), 'IH': ('Inner harbour','#397C94'), 'L': ('Agriculture','#D8C775'),
 'E': ('Extraction / disposal','#A89178'), 'SN': ('Special marine use','#629FCD'),
 'V': ('Water','#76B4DD'), 'VB': ('Water protection','#4D9BBA'), 'VE': ('Transport','#AEB7BE'),
 'VH': ('Utilities','#BAA2AF'), 'ÓB': ('Undeveloped','#A8B594')
}
def get(url, params):
    with urllib.request.urlopen(url+'?'+urllib.parse.urlencode(params), timeout=90) as resp:
        value=json.load(resp)
    if 'error' in value: raise ValueError(value['error'])
    return value
def snap(src,fields):
    meta=get(src,{'f':'json'})
    ids=sorted(get(src+'/query',{'f':'json','where':'1=1','returnIdsOnly':'true'})['objectIds'])
    out=[]
    for i in range(0,len(ids),150):
        data=get(src+'/query',{'f':'geojson','objectIds':','.join(map(str,ids[i:i+150])),
              'outFields':fields,'returnGeometry':'true','outSR':'4326'})
        out.extend(data['features'])
    actual=sorted(int(f['properties']['OBJECTID']) for f in out)
    if actual != ids: raise ValueError('Incomplete snapshot: '+src)
    print(src,len(out),flush=True)
    return meta,out
def domain(meta,name):
    return {str(v['code']):v['name'] for f in meta['fields'] if f['name']==name for v in (f.get('domain') or {}).get('codedValues',[])}
def s(a): return str(a).strip() if a is not None else ''
def number(a):
    try:
        n=float(a)
        return n if math.isfinite(n) and n>=0 else None
    except (ValueError,TypeError): return None
def local(x,y,z=None):
    return (np.asarray(x)+21.9426)*48675.19478322985, -(np.asarray(y)-64.1466)*111479.5952182679
def polygon(g):
    if not g: return None
    q=make_valid(transform(local,shape(g))).intersection(box(-19000,-19000,19000,19000))
    if q.is_empty or q.area==0: return None
    if q.geom_type in ('Polygon','MultiPolygon'): return q
    polys=[p for p in q.geoms if p.geom_type in ('Polygon','MultiPolygon')]
    if not polys:return None
    from shapely.ops import unary_union
    return unary_union(polys)
def loc(g):
    q=g.representative_point()
    return [round(q.x,1),round(q.y,1)]
def date(a):
    if a is None: return ''
    if isinstance(a,(int,float)):
        if 1900<=a<=2200:return str(int(a))
        if abs(a)>1e10:
            return datetime.fromtimestamp(a/1000,timezone.utc).strftime('%Y-%m-%d')
    return s(a)
def main():
    zm,zf=snap(ZONES,'OBJECTID,FLOKKUR,FLOKKURNR,HEITI,AKVAEDI')
    pm,pf=snap(PROJECTS,'OBJECTID,VERKEFNI,FJOLDI_IBUDA,AAETLUD_VERKLOK,STADA_VERKEFNIS,FLOKKUR,BORGARHLUTI')
    names=domain(zm,'FLOKKUR')
    for f in zf:
        code=s(f['properties'].get('FLOKKUR'))
        if code not in CATEGORIES:CATEGORIES[code]=(names.get(code,code) or 'Unclassified','#ABADB0')
    categories=[dict(id=i,code=code,label=names.get(code,code),name=label,color=color) for i,(code,(label,color)) in enumerate(CATEGORIES.items(),1)]
    category_ids={c['code']:c['id'] for c in categories}
    zones=[];projects=[];zg=[];pg=[]
    for f in sorted(zf,key=lambda f: f['properties']['OBJECTID']):
        a=f['properties'];g=polygon(f['geometry'])
        if g is None:continue
        idx=len(zones)+1;code=s(a.get('FLOKKUR'))
        zones.append(dict(id=idx,sourceId=a['OBJECTID'],category=category_ids[code],code=s(a.get('FLOKKURNR')),
                          name=s(a.get('HEITI')),areaHa=round(g.area/10000,2),center=loc(g)))
        zg.append((g,idx))
    status=domain(pm,'STADA_VERKEFNIS'); district=domain(pm,'BORGARHLUTI')
    for f in sorted(pf,key=lambda f: f['properties']['OBJECTID']):
        a=f['properties'];g=polygon(f['geometry'])
        if g is None:continue
        idx=len(projects)+1
        projects.append(dict(id=idx,sourceId=a['OBJECTID'],name=s(a.get('VERKEFNI')) or 'Unnamed project',
                             units=number(a.get('FJOLDI_IBUDA')),completion=date(a.get('AAETLUD_VERKLOK')),
                             status=status.get(s(a.get('STADA_VERKEFNIS')),s(a.get('STADA_VERKEFNIS'))),
                             district=district.get(s(a.get('BORGARHLUTI')),s(a.get('BORGARHLUTI'))),
                             areaHa=round(g.area/10000,2),center=loc(g)))
        pg.append((g,idx))
    assert len(zones)<1024 and len(projects)<16384, 'ID encoding capacity exceeded'
    OUT.mkdir(parents=True,exist_ok=True)
    rasters=[]
    for name,x,z,w,h,step in [('region',-19000,-19000,38000,38000,16),('city',-4000,-5000,12000,10000,4)]:
        width,height=w//step,h//step
        def render(gs):
            return rasterize([(mapping(g),i) for g,i in sorted(gs,key=lambda q:(-q[0].area,q[1]))],
                out_shape=(height,width),transform=Affine(step,0,x,0,step,z),dtype='uint16',fill=0) if gs else np.zeros((height,width),np.uint16)
        a,b=render(zg),render(pg)
        rgb=np.stack([a&255,(a>>8)|((b&63)<<2),b>>6],axis=-1).astype(np.uint8)
        Image.fromarray(rgb,'RGB').save(OUT/(name+'.png'),optimize=True)
        rasters.append(dict(file=name+'.png',x=x,z=z,width=width,height=height,step=step))
        print(name,width,height,'zones',np.unique(a).size-1,'projects',np.unique(b).size-1,flush=True)
    manifest=dict(version=1,captured=datetime.now(timezone.utc).strftime('%Y-%m-%d'),credit='© Reykjavíkurborg – LUKR',
                   sources=[dict(name='Reykjavík 2040 land use (Aðalskipulag)',url=ZONES,license=ZONES.replace('FeatureServer','MapServer')+'/iteminfo'),
                            dict(name='Housing development (Húsnæðisuppbygging)',url=PROJECTS,license=PROJECTS+'/iteminfo')],
                   categories=categories,zones=zones,projects=projects,rasters=rasters,
                   sourceCounts=[len(zf),len(pf)])
    (OUT/'manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,separators=(',',':'))+'\n',encoding='utf-8')
    print('Published',len(zones),len(projects),'projects, units known',sum(p['units'] is not None for p in projects),flush=True)
if __name__=='__main__':main()
