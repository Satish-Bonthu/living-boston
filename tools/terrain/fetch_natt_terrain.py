"""Fetch actual public NATT quantized-mesh terrain tiles and rasterize their
triangle planes on an explicitly defined city-local grid. The official
service is generated from high-resolution elevation data; its mesh is
adaptive, so the output pixel interval is NOT the source's surveyed accuracy.
No API key or private endpoint is used.
"""
import argparse, concurrent.futures as cf, gzip, hashlib, json, math, os, pathlib, ssl, struct, time, urllib.request
import numpy as np
from scipy.interpolate import LinearNDInterpolator
from matplotlib.tri import Triangulation, LinearTriInterpolator
URL="https://gis.natt.is/gisdata/public/cesium_terrain_2m"
METADATA="https://gatt.natt.is/geonetwork/srv/api/records/e6712430-a63c-4ae5-9158-c89d16da6361"
def get(url,timeout=35):
    ctx=ssl.create_default_context(cafile=os.environ.get('CODEX_PROXY_CERT') or None)
    for tries in range(3):
        try:
            r=urllib.request.Request(url,headers={'User-Agent':'Living-Reykjavik personal terrain pilot (NATT public terrain)','Accept':'*/*'})
            with urllib.request.urlopen(r,timeout=timeout,context=ctx) as f:return f.read()
        except Exception:
            if tries==2:raise
            time.sleep(1.5*(tries+1))
def mesh(data,z,x,y,m):
    if data[:2]==b'\x1f\x8b':data=gzip.decompress(data)
    if len(data)<96:raise ValueError('Truncated quantized mesh')
    lo,hi=struct.unpack_from('<ff',data,24);n=struct.unpack_from('<I',data,88)[0]
    if not (3<=n<=500000 and np.isfinite([lo,hi]).all() and hi>=lo):raise ValueError('Invalid mesh header')
    v=np.frombuffer(data,'<u2',count=3*n,offset=92).reshape(3,n).astype('i4')
    d=(v>>1)^-(v&1);v=np.cumsum(d,axis=1)/32767
    if np.any(v<-.0001) or np.any(v>1.0001):raise ValueError('Invalid delta coordinates')
    w=4 if n>65536 else 2;off=92+6*n;off+=(-off)%w
    nt=struct.unpack_from('<I',data,off)[0]
    a=np.frombuffer(data,('<u4' if w==4 else '<u2'),count=3*nt,offset=off+4).astype('i8')
    # Cesium high-water-mark index encoding.
    highest=np.r_[0,np.cumsum(a[:-1]==0)];idx=(highest-a).reshape(-1,3)
    if np.any(idx<0) or np.any(idx>=n):raise ValueError('Invalid triangle indices')
    width=180/(1<<z)
    lon=(x+v[0])*width-180;lat=(y+v[1])*width-90
    points=np.column_stack([(lon-m['lon0'])*m['mLon'],(lat-m['lat0'])*m['mLat'],lo+v[2]*(hi-lo)])
    return points,idx
def tile_range(m,bounds,z):
    x0,n0,x1,n1=bounds;w=180/(1<<z)
    u0,u1=[math.floor((m['lon0']+x/m['mLon']+180)/w) for x in (x0,x1)]
    v0,v1=[math.floor((m['lat0']+n/m['mLat']+90)/w) for n in (n0,n1)]
    return [(z,x,y) for y in range(v0,v1+1) for x in range(u0,u1+1)]
def run(meta,bounds,step,level,out,cache,workers=6):
    m=json.loads(pathlib.Path(meta).read_text());cache.mkdir(parents=True,exist_ok=True)
    desc=cache/'layer.json'
    if not desc.exists():desc.write_bytes(get(URL+'/layer.json'))
    layer=json.loads(desc.read_text());assert layer['projection']=='EPSG:4326' and layer['format']=='quantized-mesh-1.0' and layer['schema']=='tms'
    tiles=tile_range(m,bounds,level)
    # Limit to a deliberately small pilot extent; do not bulk crawl Iceland.
    if len(tiles)>800:raise ValueError(f'Pilot requests {len(tiles)} tiles; reduce area or level')
    def one(k):
        z,x,y=k;p=cache/f'{z}_{x}_{y}.terrain'
        if not p.exists():
            data=get(f'{URL}/{z}/{x}/{y}.terrain?v={layer["version"]}')
            mesh(data,z,x,y,m);p.write_bytes(data)
        return k,p.read_bytes()
    print('Public terrain tiles to request',len(tiles),'level',level,flush=True)
    x0,n0,x1,n1=bounds
    xx=np.arange(x0,x1+step/2,step);nn=np.arange(n0,n1+step/2,step)
    grid=np.full((len(nn),len(xx)),np.nan,'f4'); stats=[];hashes=[]
    with cf.ThreadPoolExecutor(max_workers=workers) as pool:
        fs=[pool.submit(one,k) for k in tiles]
        for j,f in enumerate(cf.as_completed(fs),1):
            k,data=f.result();p,i=mesh(data,*k,m)
            # Remove zero-area imported faces, ensure positive winding.
            a,b=p[i[:,1],:2]-p[i[:,0],:2],p[i[:,2],:2]-p[i[:,0],:2]
            cross=a[:,0]*b[:,1]-a[:,1]*b[:,0];i=i[cross!=0];rev=cross[cross!=0]<0;i[rev]=i[rev][:,[0,2,1]]
            ix=np.flatnonzero((xx>=p[:,0].min()-1e-6)&(xx<=p[:,0].max()+1e-6))
            iy=np.flatnonzero((nn>=p[:,1].min()-1e-6)&(nn<=p[:,1].max()+1e-6))
            if len(ix) and len(iy):
                try:
                    tri=Triangulation(p[:,0],p[:,1],i);interp=LinearTriInterpolator(tri,p[:,2])
                    X,Y=np.meshgrid(xx[ix],nn[iy]);h=interp(X,Y).filled(np.nan)
                except RuntimeError:
                    # Fail closed rather than fabricate continuity on invalid official geometry.
                    raise ValueError(f'Invalid official triangle topology in {k}')
                old=grid[np.ix_(iy,ix)];grid[np.ix_(iy,ix)]=np.where(np.isfinite(h),h,old)
            stats.append([len(p),len(i)])
            hashes.append({'tile':list(k),'sha256':hashlib.sha256(data).hexdigest()})
            if j%25==0 or j==len(tiles):print('Fetched and rasterized',j,'/',len(tiles),flush=True)
    coverage=np.count_nonzero(np.isfinite(grid))/grid.size
    if coverage<.995:raise ValueError(f'Unexpected terrain coverage {coverage:.5f}')
    np.savez_compressed(out,grid=grid,x=xx,n=nn)
    report={'source':URL,'metadata':METADATA,'licence':'CC BY 4.0 (IslandsDEM source; verify derivative terms for any wider redistribution)','level':level,'tileCount':len(tiles),'sourceVertices':sum(x[0] for x in stats),'sourceTriangles':sum(x[1] for x in stats),'sampleStepMetres':step,'boundsLocalMetres':bounds,'coverage':coverage,'shape':grid.shape,'sourceTileHashes':sorted(hashes,key=lambda x:x['tile'])}
    pathlib.Path(str(out)+'.json').write_text(json.dumps(report,indent=2));print({k:v for k,v in report.items() if k!='sourceTileHashes'},flush=True)
if __name__=='__main__':
    a=argparse.ArgumentParser(description=__doc__);a.add_argument('--meta',required=True);a.add_argument('--bounds',nargs=4,type=float,default=[-1120,-1120,1120,1120]);a.add_argument('--step',type=float,default=2);a.add_argument('--level',type=int,default=17);a.add_argument('--out',type=pathlib.Path,required=True);a.add_argument('--cache',type=pathlib.Path,required=True);a.add_argument('--workers',type=int,default=6);v=a.parse_args();run(v.meta,v.bounds,v.step,v.level,v.out,v.cache,v.workers)
