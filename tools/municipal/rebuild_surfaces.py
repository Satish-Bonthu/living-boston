"""Rebuild a corrected Reykjavík LBT2 surface archive; preserve building/physics files.
Usage: python rebuild_surfaces.py INPUT_CITY OUTPUT_CITY
Requires NumPy and SciPy. Geometry is an approximate DSM-based model, not a survey.
"""
import argparse, collections, gzip, hashlib, json, pathlib, shutil, sys
import numpy as np
from scipy import ndimage, sparse
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree
from surface_decode import decode
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'bake'))
from codec import write

Q=16
def save(path,h,s):
    write(str(path)[:-3],h,{k:v for k,v in s.items() if v.size})
def jsonpair(path,m):
    b=json.dumps(m,separators=(',',':')).encode();path.write_bytes(b)
    pathlib.Path(str(path)+'.gz').write_bytes(gzip.compress(b,mtime=0))
def heightfield(city,m):
    raw=gzip.open(city/'height.bin.gz','rb').read(); n=m['gw']*m['gh']
    assert raw[:4]==b'LBH2'
    a=np.frombuffer(raw,'u1',offset=4).reshape(2,n).astype('u2')
    z=a[0]|(a[1]<<8); d=(z>>1).astype('i4')^-(z&1).astype('i4')
    return np.cumsum(np.cumsum(d).astype('i2').reshape(m['gh'],m['gw']).astype('i4'),axis=1).astype('i2')/Q
def sample(m,g,xz):
    x,z=np.asarray(xz).T/Q
    u=np.clip((x-m['gx0'])/m['cell'],0,m['gw']-1.000001)
    v=np.clip((-z-m['gn0'])/m['cell'],0,m['gh']-1.000001)
    return ndimage.map_coordinates(g,[v,u],order=1,mode='nearest')
def xz_world(p,key,size=1000):
    return p[:,[0,2]].astype('i4')+np.array([(key[0]+.5)*size,-(key[1]+.5)*size],dtype='i4')*Q
def cross(p):
    a=p[:,1][:,[0,2]].astype('i8')-p[:,0][:,[0,2]]
    b=p[:,2][:,[0,2]].astype('i8')-p[:,0][:,[0,2]]
    return a[:,0]*b[:,1]-a[:,1]*b[:,0]
def top_faces(s,pre,mats=None):
    if pre+'p' not in s:return np.empty((0,3),dtype='i4')
    i=s[pre+'i'].reshape(-1,3).astype('i4');p=s[pre+'p']; c=cross(p[i])
    good=c!=0
    if mats is not None:good&=np.isin(s[pre+'a'][i[:,0],0],mats)
    i=i[good]; neg=c[good]>0
    i[neg]=i[neg][:,[0,2,1]]
    return i
def compact(p,a,i):
    """Compact exact quantized seam vertices; keep shader attributes separate."""
    if not len(i):return None
    used,inv=np.unique(np.asarray(i).ravel(),return_inverse=True)
    joined=np.column_stack([p[used],a[used]]).astype('i4')
    u,inv2=np.unique(joined,axis=0,return_inverse=True)
    ix=inv2[inv].astype('u2' if len(u)<65536 else 'u4')
    return u[:,:4].astype('i2'),u[:,4:].astype('u1'),ix
def setmesh(s,pre,mesh):
    for c in 'pai':s.pop(pre+c,None)
    if mesh:
        for c,v in zip('pai',mesh):s[pre+c]=v
def components(src,keys,pre,mat,m,g):
    # Shared quantized horizontal vertices form connected components globally.
    ids={};xy=[];edges=[];old=[]
    for key in keys:
        _,s=decode(src/'g'/('%d_%d.bin.gz'%key))
        i=top_faces(s,pre,mat)
        if not len(i):continue
        p=s[pre+'p'];used,inv=np.unique(i.ravel(),return_inverse=True)
        pp=xz_world(p[used],key);a=[]
        for coord,v in zip(pp,p[used,1]):
            k=tuple(coord.tolist())
            if k not in ids:ids[k]=len(xy);xy.append(k);old.append(int(v))
            a.append(ids[k])
        t=np.asarray(a)[inv].reshape(-1,3)
        edges.append(t[:,[0,1,1,2,2,0]].reshape(-1,2))
    if not xy:return {},{},np.empty((0,2)),np.empty(0)
    a=np.concatenate(edges); pos=np.asarray(xy)
    _,labels=connected_components(sparse.coo_matrix((np.ones(len(a)),(a[:,0],a[:,1])),shape=(len(xy),len(xy))).tocsr(),directed=False)
    local=sample(m,g,pos);out=np.zeros(len(xy));stats=collections.Counter();stats['components']=int(labels.max()+1)
    for lab in np.unique(labels):
        ix=np.flatnonzero(labels==lab); v=local[ix]; lo,med,hi=np.percentile(v,[10,50,90])
        if pre=='w':
            # Long, sloping streams are not flat lakes. Constrain both ends to
            # the local field; broad flat sheets receive one connected level.
            if hi-lo>4:
                out[ix]=np.maximum(.15,v-.35);stats['graded']+=1
            else:
                out[ix]=max(.15,float(np.percentile(v,30))-.25);stats['flat']+=1
        else:
            # Marine decks and inland raised platforms are distinct classes.
            # The earlier fixed 2.5 m value was invalid for inland platforms.
            if med>8:
                out[ix]=med;stats['inland']+=1
            else:
                out[ix]=np.clip(med,1.5,3.5);stats['marine']+=1
    out=np.rint(out*Q).astype('i2')
    return {k:int(out[i]) for k,i in ids.items()},dict(stats),pos,out
def surface_mesh(s,key,pier,m,g,water_tree,water_y):
    p=s['bp'].copy();a=s['ba'].copy(); i=top_faces(s,'b',[0,20])
    if not len(i):return None
    world=xz_world(p,key);p[:,1]=np.rint(sample(m,g,world)*Q).astype('i2')
    mask=a[:,0]==20
    for j in np.flatnonzero(mask):p[j,1]=pier.get(tuple(world[j]),p[j,1])
    # Find boundaries of the top triangulation in x/z, regardless of the
    # legacy wall vertex IDs. Tile borders are not walls.
    t=p[i]; e=np.concatenate([i[:,[0,1]],i[:,[1,2]],i[:,[2,0]]])
    # For overlapping platform/land outlines, use same material separately.
    ep=p[e][:,:,[0,2]].astype('i4')
    sw=(ep[:,0,0]>ep[:,1,0])|((ep[:,0,0]==ep[:,1,0])&(ep[:,0,1]>ep[:,1,1]))
    ep[sw]=ep[sw,::-1]
    _,first,counts=np.unique(ep.reshape(-1,4),axis=0,return_index=True,return_counts=True)
    edges=e[first[counts==1]]
    edgep=p[edges].astype('i4')
    # Tile border edges can be real shoreline where the neighbouring owner is
    # empty; this is handled by the sea plane. Never erect a tile seam curtain.
    border=((edgep[:,0,0]==edgep[:,1,0])&(abs(edgep[:,0,0])==8000))|((edgep[:,0,2]==edgep[:,1,2])&(abs(edgep[:,0,2])==8000))
    edges=edges[~border];edgep=p[edges].astype('i4')
    if not len(edges):return compact(p,a,i)
    # Internal water is never assigned a sea-level bottom. Preserve a short,
    # vertical edge to the local water elevation; default coast bottom -2 m.
    center=(world[edges[:,0]]+world[edges[:,1]])/2
    y1=edgep[:,:,1]
    bottom=np.full(len(edges),-32,dtype='i4')
    if water_tree is not None:
        dist,at=water_tree.query(center,k=1)
        near=dist<12*Q
        bottom[near]=water_y[at[near]].astype('i4')-16
    tall=y1.min(1)>8*Q
    bottom[tall]=np.maximum(bottom[tall],y1.min(1)[tall]-4*Q)
    bottom=np.minimum(bottom,y1.min(1)-8)
    walls=np.repeat(edgep,2,axis=1);walls[:,1,1]=bottom;walls[:,3,1]=bottom
    wa=np.zeros((len(edges),4,4),'u1');wa[:,:,0]=21;wa[:,:,1]=128
    n=len(p)+np.arange(len(edges))[:,None]*4
    wi=(n+np.array([0,2,1,1,2,3])).reshape(-1,3)
    return compact(np.concatenate([p,walls.reshape(-1,4).astype('i2')]),np.concatenate([a,wa.reshape(-1,4)]),np.concatenate([i,wi]))
def bridge_rebase(s,key,m,g,water_tree,water_y):
    """Assign a continuous deck centre profile; side vertices follow the same edge."""
    if 'sp' not in s:return 0
    p=s['sp'];a=s['sa'];i=s['si'].reshape(-1,3); world=xz_world(p,key)
    # Top station strip vertices have across=0/255 and width>0. A run has
    # successive equal along-coordinates for the left and right stations.
    top=(a[:,2]>0)&np.isin(a[:,1],[0,255]);n=0
    starts=np.flatnonzero(top&~np.r_[False,top[:-1]])
    ends=np.flatnonzero(top&~np.r_[top[1:],False])+1
    for lo,hi in zip(starts,ends):
        if (hi-lo)<4 or (hi-lo)%2:continue
        ids=np.arange(lo,hi).reshape(-1,2)
        if not np.all(a[ids[:,0],1]==0) or not np.all(a[ids[:,1],1]==255):continue
        centers=world[ids].mean(1)
        base=sample(m,g,centers);dist=np.r_[0,np.cumsum(np.linalg.norm(np.diff(centers,axis=0),axis=1)/Q)]
        if dist[-1]<.01:continue
        # Smooth profile between approach elevations, respecting local land
        # relief and providing water clearance. No per-edge DSM warping.
        target=np.interp(dist,[0,dist[-1]],[base[0]+.2,base[-1]+.2])
        if water_tree is not None:
            d,k=water_tree.query(centers)
            target=np.maximum(target,np.where(d<8*Q,water_y[k]/Q+1.8,-1e4))
        # Smooth across adjacent stations, retain endpoint support.
        if len(target)>3:target=ndimage.gaussian_filter1d(target,.65,mode='nearest')
        target=np.rint(target*Q).astype('i2');p[ids,1]=target[:,None]
        # Width-zero side faces are associated with top station edges by
        # exact x/z. Recreate top/bottom rather than inheriting old warp.
        lookup={tuple(world[j]):int(p[j,1]) for j in ids.ravel()}
        stop=next((int(x) for x in starts if x>=hi),len(p))
        side_range=np.arange(hi,stop); groups={}
        for j in side_range:
            y=lookup.get(tuple(world[j]))
            if y is not None and a[j,0]==38:groups.setdefault(tuple(world[j]),[]).append(j)
        for k,js in groups.items():
            # Existing depth ordering is reliable even when height samples are not.
            old=p[js,1].copy();p[js,1]=lookup[k]-np.where(old<old.max(),24,0)
        n+=1
    return n
def merge(meshes):
    if not meshes:return None
    ps=[];aa=[];ii=[];n=0
    for p,a,i in meshes:
        ps.append(p);aa.append(a);ii.append(i.astype('u4')+n);n+=len(p)
    return compact(np.concatenate(ps),np.concatenate(aa),np.concatenate(ii).reshape(-1,3))
def main():
    ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('source');ap.add_argument('output');args=ap.parse_args()
    src,dst=map(pathlib.Path,(args.source,args.output))
    if dst.exists():raise ValueError('Output must be new')
    m=json.loads((src/'meta.json').read_text());assert m['city']=='reykjavik' and m.get('terrainRepair')
    g=heightfield(src,m);keys=[tuple(k) for k in m['tiles']['g']]
    pier,pstats,_,_=components(src,keys,'b',[20],m,g)
    water,wstats,wp,wy=components(src,keys,'w',None,m,g);wt=cKDTree(wp) if len(wp) else None
    print('Platform components',pstats,'water components',wstats,flush=True)
    shutil.copytree(src,dst)
    far=collections.defaultdict(lambda:collections.defaultdict(list));nbridges=0
    for k,key in enumerate(keys):
        file=dst/'g'/('%d_%d.bin.gz'%key);h,s=decode(file)
        if 'bp' in s:setmesh(s,'b',surface_mesh(s,key,pier,m,g,wt,wy))
        if 'wp' in s:
            i=top_faces(s,'w');p=s['wp'];a=s['wa'];world=xz_world(p,key)
            for j in np.unique(i):p[j,1]=water[tuple(world[j])]
            setmesh(s,'w',compact(p,a,i))
        nbridges+=bridge_rebase(s,key,m,g,wt,wy)
        save(file,h,s)
        parent=(key[0]//4,key[1]//4);offset=np.array([(key[0]-parent[0]*4-1.5)*1000,0,-(key[1]-parent[1]*4-1.5)*1000,0])*Q
        for pre in 'bws':
            if pre+'p' in s:
                p=(s[pre+'p'].astype('i4')+offset.astype('i4'))
                if np.max(abs(p[:,:3]))>32767:raise ValueError('Far tile overflow')
                far[parent][pre].append((p.astype('i2'),s[pre+'a'],s[pre+'i']))
        if (k+1)%100==0:print('Near base',k+1,'/',len(keys),flush=True)
    print('Bridge strips',nbridges,flush=True)
    fkeys=sorted(set(far)|{tuple(k) for k in m['tiles']['f']})
    for key in fkeys:
        file=dst/'f'/('%d_%d.bin.gz'%key)
        h,s=decode(file) if file.exists() else ({},{})
        for pre in 'bws':setmesh(s,pre,merge(far[key][pre]))
        save(file,h,s)
    m['tiles']['f']=[list(k) for k in fkeys]
    m['surfaceAudit']={'baseline':m['v'],'status':'base rebuilt','platforms':pstats,'water':wstats,'bridgeProfiles':nbridges,'method':'coherent near/far surface topology, local platform levels, continuous deck profiles; approximate DSM'}
    jsonpair(dst/'meta.json',m)
    print('Far tiles',len(fkeys),flush=True)
if __name__=='__main__':main()
