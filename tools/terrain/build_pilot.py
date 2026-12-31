"""Build a bounded, reproducible terrain pilot from NATT's adaptive public mesh.

The input is a sampled surface, NOT a municipal bare-earth survey. Roof pixels
are masked using existing footprints; bridge decks and water are independent.
Usage: build_pilot.py BASE_CITY INPUT.npz OUTPUT_CITY [--subdivisions 4]
Then run conform_overlays.mts OUTPUT_CITY ORIGINAL_RAW_CITY --pilot.
"""
import argparse, gzip, hashlib, json, pathlib, shutil, sys
import numpy as np
from scipy import ndimage
from scipy.spatial import cKDTree
from rasterio.features import rasterize
from rasterio.transform import Affine
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'municipal'))
from rebuild_surfaces import decode, compact, merge, setmesh, top_faces, heightfield, sample as old_sample, xz_world, jsonpair, cross, Q
from compact_surfaces import save
from codec import height as write_height

KEYS=[(-1,-1),(-1,0),(0,-1),(0,0)]
BOUND=1000
def smooth(x):
    x=np.clip(x,0,1);return x*x*(3-2*x)
def weight(x,n): return smooth(np.minimum(BOUND-abs(x),BOUND-abs(n))/160.)
def coords(p,k,size=1000,q=Q):
    return p[:,0]/q+(k[0]+.5)*size,(k[1]+.5)*size-p[:,2]/q
def shapes(src,kind,material=None):
    for k in [(a,b) for a in range(-2,2) for b in range(-2,2)]:
        f=src/kind/('%d_%d.bin.gz'%k)
        if not f.exists():continue
        _,s=decode(f);pre='b' if kind=='g' else ''
        if pre+'p' not in s:continue
        p=s[pre+'p'];i=s[pre+'i'].reshape(-1,3)
        ok=cross(p[i])!=0
        if material is not None:ok&=s[pre+'a'][i[:,0],0]==material
        x,n=coords(p,k); pts=np.column_stack((x,n))
        for t in pts[i[ok]]:
            if np.max(abs(t.min(0)))>5000:continue
            yield {'type':'Polygon','coordinates':[[*t.tolist(),t[0].tolist()]]},1

def pattern(n):
    pairs=[(u,v) for u in range(n+1) for v in range(n+1-u)]
    lookup={p:i for i,p in enumerate(pairs)}
    tris=[]
    for u,v in pairs:
        if u+v<n:
            tris.append([lookup[u,v],lookup[u+1,v],lookup[u,v+1]])
            if u+v<n-1:tris.append([lookup[u+1,v],lookup[u+1,v+1],lookup[u,v+1]])
    return np.array([[n-u-v,u,v] for u,v in pairs],float)/n,np.array(tris)

def refinement(s,k,field,n,water_tree,water_y):
    if 'bp' not in s:return None
    p,a=s['bp'],s['ba'];i=top_faces(s,'b',[0,20])
    if not len(i):return None
    W,T=pattern(n); pp=np.einsum('vc,tcj->tvj',W,p[i].astype(float));aa=np.repeat(a[i[:,0],None,:],len(W),axis=1)
    pts=pp.reshape(-1,4);x,north=coords(pts,k);blend=weight(x,north)
    idx=np.repeat(a[i[:,0],0]==0,len(W))
    pts[idx,1]=pts[idx,1]*(1-blend[idx])+Q*field(x[idx],north[idx])*blend[idx]
    pts=np.rint(pts).astype('i2');aa=aa.reshape(-1,4)
    ii=(T[None,:,:]+(np.arange(len(i))*len(W))[:,None,None]).reshape(-1,3)
    ii=ii[cross(pts[ii])!=0]
    p,a,i=compact(pts,aa,ii);i=i.reshape(-1,3)
    # Rebuild walls from the exposed refined surface edges. No internal tile curtains.
    ed=i[:,[0,1,1,2,2,0]].reshape(-1,2)
    ep=p[ed][:,:,[0,2]].astype('i4')
    flip=(ep[:,0,0]>ep[:,1,0])|((ep[:,0,0]==ep[:,1,0])&(ep[:,0,1]>ep[:,1,1]));ep[flip]=ep[flip,::-1]
    _,first,cnt=np.unique(ep.reshape(-1,4),axis=0,return_index=True,return_counts=True)
    ed=ed[first[cnt==1]];edgep=p[ed].astype('i4')
    border=((edgep[:,0,0]==edgep[:,1,0])&(abs(edgep[:,0,0])==8000))|((edgep[:,0,2]==edgep[:,1,2])&(abs(edgep[:,0,2])==8000))
    ed=ed[~border];edgep=p[ed].astype('i4')
    if not len(ed):return p,a,i.ravel()
    world=xz_world(p,k);center=world[ed].mean(1);bottom=np.full(len(ed),-32,dtype='i4')
    if water_tree is not None:
        d,at=water_tree.query(center);near=d<12*Q;bottom[near]=water_y[at[near]]-16
    low=edgep[:,:,1].min(1);bottom=np.where(low>8*Q,np.maximum(bottom,low-4*Q),bottom);bottom=np.minimum(bottom,low-8)
    wall=np.repeat(edgep,2,axis=1);wall[:,1,1]=bottom;wall[:,3,1]=bottom
    wa=np.zeros((len(ed),4,4),'u1');wa[:,:,0]=21;wa[:,:,1]=128
    wi=(len(p)+np.arange(len(ed))[:,None]*4+np.array([0,2,1,1,2,3])).reshape(-1,3)
    return compact(np.concatenate((p,wall.reshape(-1,4).astype('i2'))),np.concatenate((a,wa.reshape(-1,4))),np.concatenate((i,wi)))

def rebase_buildings(src,dst,m,delta):
    # Constant shift per contiguous building run; all local detail retained.
    moved={};record_map=[]
    for kind in ('b','m','l'):
        size=4000 if kind=='l' else 1000
        count=0
        keys=[tuple(k) for k in m['tiles'][kind] if k[0]*size<BOUND+size and (k[0]+1)*size>-BOUND-size and k[1]*size<BOUND+size and (k[1]+1)*size>-BOUND-size]
        for k in keys:
            f=dst/kind/('%d_%d.bin.gz'%k);h,s=decode(f)
            if not 'p' in s:continue
            p=s['p'];q=h.get('q',16);x,n=coords(p,k,size,q)
            attrs=np.column_stack([s['a'],s.get('sem',np.zeros_like(s['a']))]).astype('i2')
            cuts=np.r_[0,np.where(np.any(np.diff(attrs,axis=0),axis=1))[0]+1,len(p)]
            # Existing per-building metadata supplies the same displacement to near/mid/far.
            info_changed=False
            if 'info' in s:
                info=s['info'];b=info[:,:4]/4+np.array([(k[0]+.5)*size,(k[1]+.5)*size]*2)
                centers=(b[:,:2]+b[:,2:])/2;d=np.round(delta(centers[:,0],centers[:,1])*4)/4
                for B,dd in zip(b,d):
                    if abs(dd)>0:record_map.append((B,dd))
                info_changed=bool(np.any(d));info[:,4:6]=(info[:,4:6]+np.rint(d[:,None]*4)).astype('i2')
            rec=np.array([r[0] for r in record_map]).reshape(-1,4);dd=np.array([r[1] for r in record_map])
            # For non-matching approximated LODs use the footprint extent centre.
            changed=False
            for lo,hi in zip(cuts[:-1],cuts[1:]):
                B=np.array([x[lo:hi].min(),n[lo:hi].min(),x[lo:hi].max(),n[lo:hi].max()])
                cx,cn=(B[:2]+B[2:])/2
                if abs(cx)>=BOUND or abs(cn)>=BOUND:continue
                d=float(np.round(delta(cx,cn)*4)/4)
                if len(rec):
                    diff=np.max(abs(rec-B),axis=1);j=int(np.argmin(diff))
                    if diff[j]<2:d=float(dd[j])
                if d:
                    p[lo:hi,1]=np.rint(p[lo:hi,1]+d*q).astype('i2');count+=1;changed=True
            if changed or info_changed:save(f,h,s)
        moved[kind]=count
    return moved

def run(src,inp,dst,n):
    m=json.loads((src/'meta.json').read_text());assert m['city']=='reykjavik' and m['surfaceAudit']['status']=='verified'
    old=heightfield(src,m);z=np.load(inp);raw=z['grid'].astype(float);xx=z['x'];nn=z['n'];step=xx[1]-xx[0]
    if np.isfinite(raw).mean()<.995:raise ValueError('Missing source data')
    X,N=np.meshgrid(xx,nn);ox,onn=xx[0],nn[0];tr=Affine(step,0,ox-step/2,0,-step,nn[-1]+step/2)
    def mask(kind,mat):return rasterize(shapes(src,kind,mat),out_shape=raw.shape,transform=tr,dtype='u1',all_touched=True)[::-1].astype(bool)
    land=mask('g',0);roof=ndimage.binary_dilation(mask('b',None),iterations=3)
    # The published mesh contains surface objects. Reject large positive
    # residuals versus the previous ground approximation as suspect rather
    # than turn roofs/port cranes into hills. This is a conservative filter,
    # not evidence of bare-earth elevation at a masked point.
    ref=old_sample(m,old,np.stack((X*Q,-N*Q),axis=-1).reshape(-1,2)).reshape(X.shape)
    suspect=(raw-ref>8)|((ref<5)&(raw-ref>5))
    good=land&~roof&~suspect&np.isfinite(raw)
    # Do not let sea/roof observations enter the interpolation beneath buildings.
    idx=ndimage.distance_transform_edt(~good,return_distances=False,return_indices=True)
    filled=raw[tuple(idx)];sm=ndimage.gaussian_filter(filled,1.2)
    ground=np.maximum(.25,np.where(good,ndimage.median_filter(filled,size=3),sm))
    def field(x,n):
        a,b=np.broadcast_arrays(x,n);return ndimage.map_coordinates(ground,np.stack(((b-onn)/step,(a-ox)/step)).reshape(2,-1),order=1,mode='nearest').reshape(a.shape)
    def baseline(x,n):
        a,b=np.broadcast_arrays(x,n);return old_sample(m,old,np.stack((a*Q,-b*Q),axis=-1).reshape(-1,2)).reshape(a.shape)
    def delta(x,n):return weight(x,n)*(field(x,n)-baseline(x,n))
    shutil.copytree(src,dst)
    wp=[];wy=[]
    for k in [(a,b) for a in range(-2,2) for b in range(-2,2)]:
        f=src/'g'/('%d_%d.bin.gz'%k)
        if f.exists():
            _,s=decode(f)
            if 'wp' in s:wp.extend(xz_world(s['wp'],k));wy.extend(s['wp'][:,1])
    wt=cKDTree(wp) if len(wp) else None;wy=np.array(wy)
    counts={}
    for k in KEYS:
        f=dst/'g'/('%d_%d.bin.gz'%k);h,s=decode(f)
        before=len(top_faces(s,'b',[0,20]));setmesh(s,'b',refinement(s,k,field,n,wt,wy))
        # Decks and water are not draped onto the DSM.
        counts[str(k)]=[before,len(top_faces(s,'b',[0,20]))];save(f,h,s);print(k,counts[str(k)],flush=True)
    for k in KEYS:
        meshes=[]
        for i in range(4):
            for j in range(4):
                child=(k[0]*4+i,k[1]*4+j);f=dst/'g'/('%d_%d.bin.gz'%child)
                if not f.exists():continue
                _,s=decode(f)
                if 'bp' in s:
                    p=s['bp'].astype('i4')+np.array([(i-1.5)*1000,0,-(j-1.5)*1000,0],dtype='i4')*Q
                    assert np.max(abs(p[:,:3]))<=32767
                    meshes.append((p.astype('i2'),s['ba'],s['bi']))
        f=dst/'f'/('%d_%d.bin.gz'%k);h,s=decode(f);setmesh(s,'b',merge(meshes));save(f,h,s)
    # Save finely sampled heights for camera/physics. Water remains at its old
    # reference surface; only pixels mapped as land receive the elevation field.
    base=baseline(X,N);blend=weight(X,N)
    fine=base+blend*(ground-base)*land
    write_height(dst/'pilot-height.bin.gz',np.rint(fine*Q).astype('i2'))
    # Preserve the old global grid exactly; client uses this local field as opt-in.
    moved=rebase_buildings(src,dst,m,delta)
    props=0
    for k in KEYS:
        f=dst/'t'/('%d_%d.bin.gz'%k)
        if not f.exists():continue
        h,s=decode(f);changed=False
        for key in ('t','l'):
            if key not in s:continue
            p=s[key];x,north=coords(p,k)
            uv=np.broadcast_arrays((north-onn)/step,(x-ox)/step)
            keep=ndimage.map_coordinates(land.astype(float),uv,order=0,mode='nearest')>0
            dy=np.where(keep,np.rint(delta(x,north)*Q),0).astype('i2')
            p[:,1]+=dy;props+=np.count_nonzero(dy);changed|=bool(np.any(dy))
        if changed:save(f,h,s)
    moved['props']=int(props)
    provenance=json.loads(pathlib.Path(str(inp)+'.json').read_text())
    m['terrainPilot']={'status':'base rebuilt','baseline':m['v'],'near':[list(k) for k in KEYS],'far':[list(k) for k in KEYS],
       'gx0':float(ox),'gn0':float(onn),'gw':len(xx),'gh':len(nn),'cell':float(step),
       'source':provenance['source'],'sourceLevel':provenance['level'],'sourceCoverage':provenance['coverage'],
       'sourceTiles':provenance['tileCount'],'sourceVertices':provenance['sourceVertices'],'subdivision':n,
       'landFaces':counts,'buildingRunsShifted':moved,'suspectSurfaceSamples':int((land&suspect).sum()),
       'limitations':'Adaptive national elevation mesh, footprint-masked approximation, not a measured municipal DTM; existing coastline, platforms and independent bridge heights retained. 160 m edge blend.'}
    jsonpair(dst/'meta.json',m)
    (dst/'terrain-pilot-source.json').write_text(json.dumps(provenance,indent=2))
    np.savez_compressed(dst.parent/'pilot-fields.npz',x=xx,n=nn,raw=raw,ground=ground,baseline=base,fine=fine,land=land,roof=roof,suspect=suspect)
    print('Building LOD shifts',moved,flush=True)
if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('base',type=pathlib.Path);p.add_argument('input',type=pathlib.Path);p.add_argument('output',type=pathlib.Path);p.add_argument('--subdivisions',type=int,default=4);a=p.parse_args();run(a.base,a.input,a.output,a.subdivisions)
