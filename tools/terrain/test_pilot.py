"""Small, dependency-local invariants for the terrain pilot."""
import unittest
import numpy as np
from build_pilot import pattern,weight
from fetch_natt_terrain import tile_range,mesh
import struct
class PilotTests(unittest.TestCase):
    def test_subdivision_partition(self):
        for n in (1,2,4,8):
            w,t=pattern(n)
            self.assertEqual(len(t),n*n)
            np.testing.assert_allclose(w.sum(1),1)
            p=w[:,1:];v=p[t]
            u,vv=v[:,1]-v[:,0],v[:,2]-v[:,0]
            area=u[:,0]*vv[:,1]-u[:,1]*vv[:,0]
            self.assertTrue(np.all(area>0))
            self.assertAlmostEqual(area.sum(),1)
    def test_taper(self):
        np.testing.assert_allclose(weight(np.array([-1100,-1000,-920,-840,0,1000]),0),[0,0,.5,1,1,0])
    def test_quantized_mesh(self):
        h=bytearray(92);struct.pack_into('<ff',h,24,2,10);struct.pack_into('<I',h,88,3)
        # Triangle (0,0),(32767,0),(0,32767), all at low height.
        d=np.array([[0,32767,-32767],[0,0,32767],[0,0,0]],dtype='i4')
        z=((d<<1)^(d>>31)).astype('<u2')
        payload=bytes(h)+z.tobytes()+struct.pack('<I3H',1,0,0,0)
        p,i=mesh(payload,0,0,0,{'lon0':-180,'lat0':-90,'mLat':1,'mLon':1})
        np.testing.assert_allclose(p,[[0,0,2],[180,0,2],[0,180,2]])
        np.testing.assert_array_equal(i,[[0,1,2]])
if __name__=='__main__':unittest.main()
