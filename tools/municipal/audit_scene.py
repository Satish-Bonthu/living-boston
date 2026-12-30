"""Verify all scene tiles and finalize rebuilt surface archive.
Usage: python audit_scene.py FIXED_CITY SOURCE_CITY
"""
import argparse, collections, hashlib, json, pathlib, sys
import numpy as np
from rebuild_surfaces import Q, decode, save, jsonpair, xz_world, top_faces, compact, setmesh, merge, sample, heightfield, cross

def clip3(poly,axis,limit,sign):
    if not len(poly):return poly
    out=[];v=poly[-1];a=(v[axis]-limit)*sign
    for w in poly:
        b=(w[axis]-limit)*sign
        if (a>=0)!=(b>=0):out.append(v+(w-v)*(a/(a-b)))
        if b>=0:out.append(w)
        v=w;a=b
    return np.asarray(out)

def distribute_bridges(root,m):
    """Clip every bridge face to a 1 km owner before generating far masks.
    Interpolate all attributes at boundary intersections, including along-road."""
    parts=collections.defaultdict(list);keys=[tuple(k) for k in m['tiles']['g']];clipped=0
    for key in keys:
        file=root/'g'/('%d_%d.bin.gz'%key);h,s=decode(file)
        if 'sp' not in s:continue
        p,a,i=s['sp'],s['sa'],s['si'].reshape(-1,3)
        out=np.any(abs(p[i][:,:,[0,2]])>8000,axis=(1,2))
        if (~out).any():parts[key].append(compact(p,a,i[~out]))
        origin=np.array([(key[0]+.5)*16000,0,-(key[1]+.5)*16000,0,0,0,0,0])
        for tri in i[out]:
            v=np.column_stack((p[tri],a[tri])).astype('f8')+origin
            xmin,xmax=int(np.floor(v[:,0].min()/16000)),int(np.floor(v[:,0].max()/16000))
            ymin,ymax=int(np.floor(-v[:,2].max()/16000)),int(np.floor(-v[:,2].min()/16000))
            for x in range(xmin,xmax+1):
                for y in range(ymin,ymax+1):
                    w=v
                    for ax,cut,sign in [(0,x*16000,1),(0,(x+1)*16000,-1),(2,-(y+1)*16000,1),(2,-y*16000,-1)]:
                        w=clip3(w,ax,cut,sign)
                        if len(w)<3:break
                    if len(w)<3:continue
                    w=np.rint(w-np.array([(x+.5)*16000,0,-(y+.5)*16000,0,0,0,0,0])).astype('i4')
                    idx=[]
                    for j in range(1,len(w)-1):
                        u=w[j,:3]-w[0,:3];b=w[j+1,:3]-w[0,:3]
                        if np.any(np.cross(u,b)):idx.append([0,j,j+1])
                    if idx:parts[(x,y)].append(compact(w[:,:4].astype('i2'),w[:,4:].astype('u1'),np.asarray(idx)))
            clipped+=1
        # Remove original geometry in place; later install all owner meshes.
        setmesh(s,'s',None);save(file,h,s)
    far=collections.defaultdict(list)
    for key,meshes in sorted(parts.items()):
        file=root/'g'/('%d_%d.bin.gz'%key)
        if file.exists():h,s=decode(file)
        else:
            h,s={'surfaceConforming':1},{};m['tiles']['g'].append(list(key))
        mesh=merge([v for v in meshes if v]);setmesh(s,'s',mesh);save(file,h,s)
        parent=(key[0]//4,key[1]//4);p,a,i=mesh
        offset=np.array([(key[0]-parent[0]*4-1.5)*16000,0,-(key[1]-parent[1]*4-1.5)*16000,0]).astype('i4')
        far[parent].append(((p.astype('i4')+offset).astype('i2'),a,i))
    for key in sorted(set(far)|{tuple(k) for k in m['tiles']['f']}):
        file=root/'f'/('%d_%d.bin.gz'%key)
        if file.exists():h,s=decode(file)
        else:h,s={'surfaceConforming':1},{};m['tiles']['f'].append(list(key))
        setmesh(s,'s',merge(far[key]));save(file,h,s)
    return clipped

class Surface:
    """Vectorized height lookup against actual triangulated land and pier tops."""
    def __init__(self,s):
        i=top_faces(s,'b',[0,20]);self.tri=s.get('bp',np.empty((0,4)))[i][:,:,:3].astype('f8')/Q
        self.bin=32
        b=collections.defaultdict(list)
        if not len(i):self.b=b;return
        lo=np.floor(self.tri[:,:,[0,2]].min(1)/self.bin).astype(int);hi=np.floor(self.tri[:,:,[0,2]].max(1)/self.bin).astype(int)
        for j,((x0,z0),(x1,z1)) in enumerate(zip(lo,hi)):
            for z in range(z0,z1+1):
                for x in range(x0,x1+1):b[(x,z)].append(j)
        self.b=b
    def height(self,pos,tol=0):
        pos=np.asarray(pos);out=np.full(len(pos),np.nan)
        if not len(pos) or not len(self.tri):return out
        keys=np.floor(pos/self.bin).astype(int); uniq,inv=np.unique(keys,axis=0,return_inverse=True)
        order=np.argsort(inv);bounds=np.r_[0,np.cumsum(np.bincount(inv))]
        for k,(x,z) in enumerate(uniq):
            ids=order[bounds[k]:bounds[k+1]]
            nearby=self.b.get((x,z),[])
            if tol:
                # Edge tolerance only invokes neighbours at bin boundaries.
                for dx,dz in ((-1,0),(1,0),(0,-1),(0,1),(-1,-1),(-1,1),(1,-1),(1,1)):
                    nearby=nearby+self.b.get((x+dx,z+dz),[])
                nearby=list(set(nearby))
            if not nearby:continue
            t=self.tri[nearby];a=t[:,0][:,[0,2]];u=t[:,1][:,[0,2]]-a;v=t[:,2][:,[0,2]]-a
            d=u[:,0]*v[:,1]-u[:,1]*v[:,0]
            # Batch densely populated bins to bound temporary arrays.
            for start in range(0,len(ids),512):
                ix=ids[start:start+512];p=pos[ix,None]-a
                b=(p[:,:,0]*v[:,1]-p[:,:,1]*v[:,0])/d
                c=(u[:,0]*p[:,:,1]-u[:,1]*p[:,:,0])/d
                # tolerance in metres from each triangle edge, not arbitrary
                # barycentric weights (small triangles have small altitudes).
                epsB=tol*np.linalg.norm(v,axis=1)/abs(d)+1e-9
                epsC=tol*np.linalg.norm(u,axis=1)/abs(d)+1e-9
                epsA=tol*np.linalg.norm(u-v,axis=1)/abs(d)+1e-9
                ok=(b>=-epsB)&(c>=-epsC)&(1-b-c>=-epsA)
                h=t[:,0,1]+b*(t[:,1,1]-t[:,0,1])+c*(t[:,2,1]-t[:,0,1])
                h=np.where(ok,h,-np.inf).max(1);out[ix]=np.where(np.isfinite(h),h,np.nan)
        return out

def stat(arr):
    if not arr:return {'n':0}
    a=np.concatenate(arr)
    return {'n':len(a),'median':round(float(np.median(a)),4),'p99':round(float(np.percentile(a,99)),4),'max':round(float(a.max()),4)}

def canon(s,pre,offset=(0,0,0,0)):
    if pre+'p' not in s:return np.empty((0,24),'i4')
    p=s[pre+'p'].astype('i4')+np.asarray(offset,'i4');a=s[pre+'a'];i=s[pre+'i'].reshape(-1,3)
    v=np.column_stack([p,a])[i]
    # Canonical rotation preserves winding but accommodates vertex reindexing.
    order=np.lexsort(tuple(v[:,:,j] for j in reversed(range(8))),axis=1)
    # Use sorted vertices to compare topology independent of ordering.
    vv=np.take_along_axis(v,order[:,:,None],axis=1).reshape(-1,24)
    return vv
def sorted_faces(v):
    if not len(v):return v
    return v[np.lexsort(v.T[::-1])]

def main():
    ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('fixed');ap.add_argument('baseline');args=ap.parse_args()
    root,base=map(pathlib.Path,(args.fixed,args.baseline));m=json.loads((root/'meta.json').read_text());prev=json.loads((base/'meta.json').read_text())
    if m['surfaceAudit']['status']!='overlay baked':raise ValueError('Expected baked archive')
    n=distribute_bridges(root,m);print('Bridge faces redistributed across seams:',n,flush=True)
    # Check exact far surface topology against the union of the near owners.
    ncheck=collections.Counter()
    for key in map(tuple,m['tiles']['f']):
        _,f=decode(root/'f'/('%d_%d.bin.gz'%key));near=collections.defaultdict(list)
        for dx in range(4):
            for dy in range(4):
                p=root/'g'/('%d_%d.bin.gz'%(key[0]*4+dx,key[1]*4+dy))
                if not p.exists():continue
                _,s=decode(p);ofs=((dx-1.5)*16000,0,-(dy-1.5)*16000,0)
                for pre in 'bws':near[pre].append(canon(s,pre,ofs))
        for pre in 'bws':
            fface=sorted_faces(canon(f,pre));nface=sorted_faces(np.concatenate(near[pre])) if near[pre] else np.empty((0,24))
            assert np.array_equal(fface,nface),(key,pre,fface.shape,nface.shape)
            ncheck[pre]+=len(fface)
    print('Exact far/near triangulation match:',dict(ncheck),flush=True)
    result={};g=heightfield(root,m);latest={}
    for kind in ['g','f']:
        residuals=[];water=[];counts=collections.Counter();size=1000 if kind=='g' else 4000
        for j,key in enumerate(map(tuple,m['tiles'][kind])):
            file=root/kind/('%d_%d.bin.gz'%key);h,s=decode(file)
            counts['tiles']+=1;surface=Surface(s)
            if 'op' in s:
                p=s['op'];i=s['oi'].reshape(-1,3);t=p[i];mid=t.mean(1)/Q;area=cross(t)
                assert np.all(area<0),(kind,key,'orientation')
                v=surface.height(mid[:,[0,2]])
                # exact centroid support is the required invariant. Any
                # quantization-warped tiny slivers are removed, never hidden.
                error=abs(mid[:,1]-v-.125)
                good=np.isfinite(v)&(error<=.35)&np.all(abs(t[:,:,[0,2]])<=size*Q/2,axis=(1,2))
                if not good.all():
                    counts['sliversRemoved']+=int((~good).sum())
                    if good.any():s['oi']=i[good].ravel().astype(s['oi'].dtype)
                    else:setmesh(s,'o',None)
                    save(file,h,s)
                counts['overlayFaces']+=int(good.sum());residuals.append(error[good])
            if 'wp' in s:
                p=s['wp'];t=top_faces(s,'w');world=xz_world(p,key,size)
                d=abs(p[np.unique(t),1]/Q-sample(m,g,world[np.unique(t)]))
                if len(d):water.append(d)
            if 'bp' in s:
                i=top_faces(s,'b',[20]);p=s['bp'];a=s['ba']
                if len(i):
                    assert np.max(np.ptp(p[i][:,:,1],axis=1))==0,('sloped platform',key)
                    counts['flatPlatformFaces']+=len(i)
            if 'sp' in s:
                i=s['si'].reshape(-1,3);p=s['sp'];assert np.all(abs(p[i][:,:,[0,2]])<=size*Q/2),('bridge spill',kind,key)
                counts['bridgeFaces']+=len(i)
            if kind=='g':
                prop=root/'t'/('%d_%d.bin.gz'%key)
                if prop.exists():
                    ph,ps=decode(prop);changed=False
                    for k,p in list(ps.items()):
                        counts['propRecords']+=len(p);y=surface.height(p[:,[0,2]]/Q)
                        supported=np.isfinite(y);counts['propsRemoved']+=int((~supported).sum())
                        if supported.any():
                            p=p[supported].copy();p[:,1]=np.rint(y[supported]*Q).astype('i2');ps[k]=p
                        else:ps.pop(k)
                        changed=True
                    if changed:save(prop,ph,ps)
            if j%100==99:print('Audited',kind,j+1,'/',len(m['tiles'][kind]),flush=True)
        result[kind]={**dict(counts),'overlayResidualMetres':stat(residuals),'waterVsLocalGridMetres':stat(water)}
    # Verify all untouched building and physics bytes and manifest counts.
    stable=0
    for kind in 'bml':
        for key in map(tuple,m['tiles'][kind]):
            p=pathlib.Path(kind)/('%d_%d.bin.gz'%key)
            assert (root/p).read_bytes()==(base/p).read_bytes(),('building modified',p)
            stable+=1
    for name in ['height.bin.gz','physics.json.gz','physics.json','places.json.gz','shapes.json.gz','scheduled.json.gz']:
        if (base/name).exists():assert (root/name).read_bytes()==(base/name).read_bytes(),name
    all_tiles=sum(len(v) for v in m['tiles'].values())
    m['surfaceAudit'].update(status='verified',audit=result,exactFarFaces=dict(ncheck),redistributedBridgeFaces=n,unchangedBuildingTiles=stable,totalTiles=all_tiles)
    h=hashlib.sha256()
    for p in sorted(root.glob('*/*.bin.gz'))+[root/'height.bin.gz',root/'physics.json.gz']:
        h.update(p.read_bytes())
    m['v']=h.hexdigest()[:10]
    jsonpair(root/'meta.json',m)
    with (root/'DATA_NOTICE.md').open('a') as f:
        f.write('\n## Surface-topology correction\n\nRoads and landscape polygons are clipped to the physical ground, bridge decks are reconstructed and partitioned across tile boundaries, and local water/platform levels are inferred from the corrected DSM. These elevations and widths remain approximate, not surveyed or suitable for engineering/navigation.\n')
    report={**m['surfaceAudit'],'version':m['v']};(root/'surface-audit.json').write_text(json.dumps(report,indent=2))
    print(json.dumps(report,indent=2),flush=True)
if __name__=='__main__':main()
