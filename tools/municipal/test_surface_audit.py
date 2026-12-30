"""Synthetic geometry checks for the surface-topology pipeline."""
import unittest
import tempfile
from pathlib import Path
import numpy as np
from rebuild_surfaces import compact, surface_mesh, top_faces, xz_world
from audit_scene import Surface, canon, sorted_faces, clip3
from compact_surfaces import save
from surface_decode import decode

def section():
    p=np.array([[-16,64,-16,0],[16,64,-16,0],[16,64,16,0],[-16,64,16,0]],'i2')
    return {'bp':p,'ba':np.zeros((4,4),'u1'),'bi':np.array([0,2,1,0,3,2],'u2')}

class SurfaceTests(unittest.TestCase):
    def test_surface_height_and_no_water_support(self):
        land=Surface(section())
        np.testing.assert_allclose(land.height([[0,0],[.5,.5]]),[4,4])
        self.assertTrue(np.isnan(land.height([[2,2]])[0]))
    def test_compact_preserves_faces_attributes(self):
        s=section();p=np.tile(s['bp'],(2,1));a=np.tile(s['ba'],(2,1))
        i=np.r_[s['bi'],s['bi']+4]
        pp,aa,ii=compact(p,a,i.reshape(-1,3))
        self.assertEqual(len(pp),4);np.testing.assert_array_equal(p[i],pp[ii]);np.testing.assert_array_equal(a[i],aa[ii])
    def test_pier_level_holds_local_elevation_and_wall_vertical(self):
        s=section();s['ba'][:,0]=20
        meta={'gx0':0,'gn0':0,'cell':1000,'gw':2,'gh':2}
        grid=np.full((2,2),35.)
        pier={tuple(x):35*16 for x in xz_world(s['bp'],(0,0))}
        p,a,i=surface_mesh(s,(0,0),pier,meta,grid,None,None)
        f={'bp':p,'ba':a,'bi':i}
        t=top_faces(f,'b',[20]);self.assertTrue(np.all(p[t,1]==35*16))
        # Walls have no horizontal area, so the land sampler ignores them.
        self.assertEqual(len(top_faces(f,'b')),2)
    def test_clipping_interpolates_bridge_vertices(self):
        p=np.array([[-2,10,0,0],[2,14,0,8],[2,14,2,8]],dtype=float)
        q=clip3(p,0,0,1);self.assertTrue(np.all(q[:,0]>=0));self.assertTrue(np.any(np.all(q==[0,12,0,4],axis=1)))
    def test_codec_roundtrip(self):
        s=section();s['lp']=np.arange(22,dtype='i2').reshape(-1,11)
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/'t.bin.gz';save(path,{'surfaceConforming':1},s)
            head,sections=decode(path);self.assertEqual(head['surfaceConforming'],1)
            for k,v in s.items():np.testing.assert_array_equal(v,sections[k])

if __name__=='__main__':unittest.main()
