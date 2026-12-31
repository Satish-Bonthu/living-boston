"""Audit, compact and finalize the bounded high-resolution pilot."""
import argparse, collections, hashlib, json, pathlib, sys
import numpy as np
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'municipal'))
from rebuild_surfaces import decode, compact, setmesh, jsonpair, top_faces, cross, Q
from audit_scene import Surface, canon, sorted_faces, stat
from compact_surfaces import save
from codec import height as write_height
from physics_grids import sample as physics_sample
from build_pilot import KEYS

def run(base,root,fields):
    m=json.loads((root/'meta.json').read_text());old=json.loads((base/'meta.json').read_text());p=m['terrainPilot']
    assert p['status']=='overlay baked' and p['baseline']==old['v']
    data=np.load(fields);xs,ns=data['x'],data['n'];fine=data['fine'].copy()
    report={'baseVersion':old['v'],'near':{},'far':{},'rigidBuildingTriangles':0}
    seam=[];surface_delta=[];nprop=0
    for kind in ('g','f'):
        size=1000 if kind=='g' else 4000;error=[];counts=collections.Counter()
        for key in KEYS:
            path=root/kind/('%d_%d.bin.gz'%key);h,s=decode(path);surf=Surface(s)
            _,previous=decode(base/kind/('%d_%d.bin.gz'%key))
            for pre in 'ws':
                for suffix in 'pai':
                    k=pre+suffix
                    if k in previous:np.testing.assert_array_equal(s[k],previous[k],err_msg=f'{kind} {key} {k}')
            if 'op' in s:
                pp,aa,ii=s['op'],s['oa'],s['oi'].reshape(-1,3);t=pp[ii];mid=t.mean(1)/Q
                y=surf.height(mid[:,[0,2]]);err=abs(mid[:,1]-y-.125)
                good=(cross(t)<0)&np.isfinite(y)&(err<=.35)&np.all(abs(t[:,:,[0,2]])<=size*Q/2,axis=(1,2))
                counts['overlayFaces']+=int(good.sum());counts['removedInvalidSlivers']+=int((~good).sum())
                error.append(err[good]);setmesh(s,'o',compact(pp,aa,ii[good]));save(path,h,s)
            i=top_faces(s,'b',[20])
            if len(i):assert np.all(np.ptp(s['bp'][i][:,:,1],axis=1)==0)
            counts['flatPlatformFaces']+=len(i)
            if kind=='g':
                # Correct each ground-supported tree and lamp against the
                # actual refined triangles, not the source raster.
                prop=root/'t'/('%d_%d.bin.gz'%key)
                if prop.exists():
                    ph,ps=decode(prop)
                    for k,v in ps.items():
                        yy=surf.height(v[:,[0,2]]/Q);ok=np.isfinite(yy)
                        v[ok,1]=np.rint(yy[ok]*Q).astype('i2');nprop+=int(ok.sum())
                    save(prop,ph,ps)
                # Raster used by camera and physics follows rendered terrain
                # wherever a triangle supports the receiver.
                a=np.flatnonzero((xs>=key[0]*size)&(xs<=(key[0]+1)*size));b=np.flatnonzero((ns>=key[1]*size)&(ns<=(key[1]+1)*size))
                X,N=np.meshgrid(xs[a],ns[b]);pos=np.column_stack([X.ravel()-(key[0]+.5)*size,-N.ravel()+(key[1]+.5)*size])
                values=surf.height(pos).reshape(X.shape);cur=fine[np.ix_(b,a)];fine[np.ix_(b,a)]=np.where(np.isfinite(values),values,cur)
                # Compare pilot's outer-edge vertices with old plane.
                pp=s['bp'];i=top_faces(s,'b',[0]);v=pp[np.unique(i)]
                xx=v[:,0]/Q+(key[0]+.5)*size;nn=(key[1]+.5)*size-v[:,2]/Q
                outer=(abs(xx)==1000)|(abs(nn)==1000)
                org=Surface(previous).height(v[outer][:,[0,2]]/Q,tol=.08);res=abs(v[outer,1]/Q-org)
                seam.append(res[np.isfinite(res)])
            else:
                parts=[]
                for dx in range(4):
                    for dy in range(4):
                        child=root/'g'/('%d_%d.bin.gz'%(key[0]*4+dx,key[1]*4+dy))
                        if child.exists():
                            _,c=decode(child);parts.append(canon(c,'b',((dx-1.5)*16000,0,-(dy-1.5)*16000,0)))
                assert np.array_equal(sorted_faces(canon(s,'b')),sorted_faces(np.concatenate(parts))),key
            print('Audited',kind,key,dict(counts),flush=True)
        report['near' if kind=='g' else 'far']={**dict(counts),'overlayResidualMetres':stat(error)}
    report['externalSeamResidualMetres']=stat(seam)
    report['propsGroundAligned']=nprop
    # Verify every changed building triangle moved rigidly (XZ and height span unchanged).
    for kind in ('b','m','l'):
        for path in (root/kind).glob('*.bin.gz'):
            original=base/kind/path.name
            if original.read_bytes()==path.read_bytes():continue
            _,a=decode(original);_,b=decode(path)
            np.testing.assert_array_equal(a['p'][:,[0,2,3]],b['p'][:,[0,2,3]])
            np.testing.assert_array_equal(a['i'],b['i'])
            d=b['p'][:,1].astype(int)-a['p'][:,1].astype(int)
            if np.any(np.ptp(d[a['i'].reshape(-1,3)],axis=1)):
                raise ValueError(f'Building triangle not shifted rigidly: {path}')
            report['rigidBuildingTriangles']+=len(a['i'])//3
    print('Seam and building checks',report['externalSeamResidualMetres'],report['rigidBuildingTriangles'],flush=True)
    write_height(root/'pilot-height.bin.gz',np.rint(fine*Q).astype('i2'))
    # Recompute 4 m and 8 m physics receivers with the exact new archive.
    physics=json.loads((root/'physics.json').read_text());districts=[]
    for d in physics['districts']:
        x0,z0,step,n=d['x0'],d['z0'],d['step'],d['n']
        if x0<1000 and x0+(n-1)*step>-1000 and z0<1000 and z0+(n-1)*step>-1000:
            nd=physics_sample(root,m,d,step);nd['id']=d['id'];districts.append(nd)
        else:districts.append(d)
    physics['districts']=districts;physics['geometry']='Rendered roofs and local high-resolution terrain pilot where available; approximate receiver model.'
    jsonpair(root/'physics.json',physics)
    report['physicsGrids']=len(districts)
    p['status']='audited pilot';p['audit']=report
    H=hashlib.sha256()
    for f in sorted(root.glob('*/*.bin.gz'))+[root/'height.bin.gz',root/'pilot-height.bin.gz',root/'physics.json.gz']:H.update(f.read_bytes())
    m['v']=H.hexdigest()[:10];jsonpair(root/'meta.json',m)
    report['version']=m['v'];(root/'terrain-pilot-audit.json').write_text(json.dumps(report,indent=2))
    print(json.dumps(report,indent=2),flush=True)
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('base',type=pathlib.Path);p.add_argument('city',type=pathlib.Path);p.add_argument('fields',type=pathlib.Path);a=p.parse_args();run(a.base,a.city,a.fields)
