"""Audit a repaired archive against its baseline: geometry, physics and harbour slopes."""
import argparse, json, pathlib
import numpy as np
from upgrade import decode
from repair_terrain import read_height, sample, coordinates

def harbour_stats(city,m):
    values={0:[],20:[]}
    for tx,ty in m['tiles']['g']:
        if tx not in (-1,0,1) or ty not in (-1,0,1,2): continue
        _,s=decode(city/'g'/f'{tx}_{ty}.bin.gz')
        if 'bp' not in s: continue
        x,n=coordinates(s['bp'],tx,ty,1000)
        p=np.column_stack([x,s['bp'][:,1]/16,-n])
        idx=s['bi'].reshape(-1,3);a=p[idx];mid=a.mean(1)
        u,v=a[:,1]-a[:,0],a[:,2]-a[:,0]
        area=abs(u[:,0]*v[:,2]-u[:,2]*v[:,0])/2
        dy=np.ptp(a[:,:,1],axis=1);mat=s['ba'][idx[:,0],0]
        keep=(mid[:,0]>-1000)&(mid[:,0]<1600)&(mid[:,2]>-1700)&(mid[:,2]<200)&(area>.15)
        for k in values: values[k].extend(dy[keep&(mat==k)])
    return {k:{'triangles':len(v),'p99RiseM':round(float(np.percentile(v,99)),3),
               'maxRiseM':round(float(max(v)),3)} for k,v in values.items()}

def verify(source,corrected):
    src,dst=map(pathlib.Path,(source,corrected))
    old,new=[json.loads((p/'meta.json').read_text()) for p in (src,dst)]
    assert old['tiles']==new['tiles']
    assert old['v']!=new['v'] and new['terrainRepair']['baseline']==old['v']
    ntiles=0;building_triangles=0
    for kind,tiles in old['tiles'].items():
        for tx,ty in tiles:
            rel=pathlib.Path(kind)/f'{tx}_{ty}.bin.gz'
            h,a=decode(src/rel);h2,b=decode(dst/rel)
            assert h==h2 and a.keys()==b.keys(),rel
            for k in a:
                v,w=a[k],b[k]
                assert v.shape==w.shape and v.dtype==w.dtype,rel
                if k in ('p','bp','op','sp','wp','t','l'):
                    np.testing.assert_array_equal(v[:,[0,2,3]],w[:,[0,2,3]],err_msg=str(rel))
                elif k=='info':
                    np.testing.assert_array_equal(v[:,[0,1,2,3,6]],w[:,[0,1,2,3,6]],err_msg=str(rel))
                    np.testing.assert_array_equal(v[:,5].astype(int)-v[:,4],w[:,5].astype(int)-w[:,4])
                else:
                    np.testing.assert_array_equal(v,w,err_msg=str(rel))
            if kind in ('b','m','l'):
                delta=b['p'][:,1].astype(int)-a['p'][:,1]
                tri=a['i'].reshape(-1,3)
                assert not np.any(np.ptp(delta[tri],axis=1)),rel
                building_triangles+=len(tri)
            ntiles+=1
    before,after=harbour_stats(src,old),harbour_stats(dst,new)
    assert after[0]['maxRiseM']<10 and after[20]['maxRiseM']==0
    heights=[float(sample(m,read_height(p,m),[482],[416])[0]) for p,m in ((src,old),(dst,new))]
    physics=json.loads((dst/'physics.json').read_text());H=read_height(dst,new)
    for d in physics['districts']:
        x,z=np.meshgrid(d['x0']+np.arange(d['n'])*d['step'],d['z0']+np.arange(d['n'])*d['step'])
        np.testing.assert_allclose(np.asarray(d['ground']).reshape(x.shape),sample(new,H,x,-z),atol=.006)
        assert min(d['building'])>=0.
    return {'tilesChecked':ntiles,'rigidBuildingTriangles':building_triangles,
            'harbourGroundSampleM':heights,'before':before,'after':after,'physicsGrids':len(physics['districts'])}

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('source');p.add_argument('corrected')
    a=p.parse_args();print(json.dumps(verify(a.source,a.corrected),indent=2))
