"""Sample the *rendered* roof mesh into 8 m and opt-in 4 m receiver grids.
No CFD is computed here: output is geometry/terrain input to existing solvers."""
import argparse, gzip, hashlib, json, pathlib
import numpy as np
from surface_decode import decode

def _ground_grid(city,meta,x,z,filename):
    raw=gzip.open(city/filename,'rb').read()
    if raw[:4]!=b'LBH2': raise ValueError('Expected LBH2 height grid')
    w,h=meta['gw'],meta['gh']; n=w*h
    a=np.frombuffer(raw,dtype='u1',offset=4,count=2*n).reshape(2,n).astype('u2')
    zigs=a[0]|(a[1]<<8); delta=(zigs>>1).astype('i4')^-(zigs&1).astype('i4')
    values=np.cumsum(delta).astype('i2').reshape(h,w)
    H=np.cumsum(values.astype('i4'),axis=1).astype('i2')/16
    fx=np.clip((x-meta['gx0'])/meta['cell'],0,w-1.001); fn=np.clip((-z-meta['gn0'])/meta['cell'],0,h-1.001)
    i,j=fx.astype(int),fn.astype(int);a,b=fx-i,fn-j
    return (H[j,i]*(1-a)+H[j,i+1]*a)*(1-b)+(H[j+1,i]*(1-a)+H[j+1,i+1]*a)*b

def ground_grid(city,meta,x,z):
    base=_ground_grid(city,meta,x,z,'height.bin.gz')
    p=meta.get('terrainPilot')
    if p:
        inside=(x>=p['gx0'])&(x<=p['gx0']+(p['gw']-1)*p['cell'])&(-z>=p['gn0'])&(-z<=p['gn0']+(p['gh']-1)*p['cell'])
        if inside.any():
            h=_ground_grid(city,p,x,z,'pilot-height.bin.gz')
            base=np.where(inside,h,base)
    return base

def roof_triangles(city,meta,d):
    x0,z0,n,step=d['x0'],d['z0'],d['n'],d['step']
    x1,z1=x0+(n-1)*step,z0+(n-1)*step
    # Adjacent source tiles may own footprints crossing a tile boundary.
    for tx,ty in meta['tiles']['b']:
        if (tx+1)*1000<x0-500 or tx*1000>x1+500 or -(ty+1)*1000>z1+500 or -ty*1000<z0-500: continue
        _,s=decode(city/'b'/f'{tx}_{ty}.bin.gz')
        p=s['p'][:,:3].astype('f8')/16
        p[:,0]+=(tx+.5)*1000;p[:,2]-=(ty+.5)*1000
        a=p[s['i'].reshape(-1,3)]
        q=a[:,:,[0,2]]
        u,v=q[:,1]-q[:,0],q[:,2]-q[:,0]
        area=np.abs(u[:,0]*v[:,1]-u[:,1]*v[:,0])
        eligible=(area>1e-5)&(q[:,:,0].min(1)<=x1)&(q[:,:,0].max(1)>=x0)&(q[:,:,1].min(1)<=z1)&(q[:,:,1].max(1)>=z0)
        for t in a[eligible]: yield t

def sample(city,meta,d,step):
    d=dict(d); d['n']=int(round((d['n']-1)*d['step']/step))+1; d['step']=step
    d['label']=d['label'].split(' · ')[0]+f' · {step} m'
    if step==4:d['id']+='-hd'
    n=d['n'];x0,z0=d['x0'],d['z0'];x,z=np.meshgrid(x0+step*np.arange(n),z0+step*np.arange(n))
    terrain=ground_grid(city,meta,x,z);top=np.full((n,n),-np.inf)
    for t in roof_triangles(city,meta,d):
        xlo=max(0, int(np.ceil((t[:,0].min()-x0)/step))); xhi=min(n-1,int(np.floor((t[:,0].max()-x0)/step)))
        zlo=max(0,int(np.ceil((t[:,2].min()-z0)/step))); zhi=min(n-1,int(np.floor((t[:,2].max()-z0)/step)))
        if xhi<xlo or zhi<zlo:continue
        region=np.s_[zlo:zhi+1,xlo:xhi+1]
        A,B,C=t;u=B-A;v=C-A;den=u[0]*v[2]-u[2]*v[0];dx=x[region]-A[0];dz=z[region]-A[2]
        b=(dx*v[2]-dz*v[0])/den;c=(u[0]*dz-u[2]*dx)/den
        inside=(b>=-1e-7)&(c>=-1e-7)&(b+c<=1+1e-7)
        y=A[1]+b*u[1]+c*v[1]
        top[region]=np.where(inside,np.maximum(top[region],y),top[region])
    # Column model: the rendered roof surface establishes a mask and roof
    # elevation at each receiver centre. Rooftop heights are modelled, not DEM.
    building=np.where(top>terrain+.5,np.maximum(0,top-terrain),0)
    d['ground']=np.round(terrain,2).ravel().tolist();d['building']=np.round(building,2).ravel().tolist()
    print(d['label'],n,step,'m:',int((building>0).sum()),'solid cells',flush=True)
    return d

def update(city):
    city=pathlib.Path(city);meta=json.loads((city/'meta.json').read_text());data=json.loads((city/'physics.json').read_text())
    if not meta.get('municipal'):raise ValueError('Municipal-enhanced archive required')
    base=[d for d in data['districts'] if d['step']==8]
    if not base:raise ValueError('Missing 8 m baseline')
    data['districts']=[sample(city,meta,d,step) for d in base for step in (8,4)]
    data['geometry']='rendered roof triangles; terrain from baked height grid; receiver centres; modelled heights'
    b=json.dumps(data,separators=(',',':')).encode()
    (city/'physics.json').write_bytes(b);(city/'physics.json.gz').write_bytes(gzip.compress(b,mtime=0))
    meta['municipal']['physicsGrids']=[8,4];meta['municipal']['limitations']='Matched municipal footprints only; heights and roof profiles not measured. Ground and distant LOD unchanged. Physics receiver grids sampled from rendered roof mesh.'
    meta['v']=hashlib.sha256(meta['v'].encode()+b).hexdigest()[:10]
    for name,value in [('meta.json',meta),('municipal-report.json',meta['municipal'])]:
        b=json.dumps(value,separators=(',',':')).encode();(city/name).write_bytes(b);(city/(name+'.gz')).write_bytes(gzip.compress(b,mtime=0))

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('city');update(p.parse_args().city)
