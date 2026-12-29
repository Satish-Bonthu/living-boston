"""Regression tests: python -m unittest discover -s tools/municipal -p 'test_terrain_repair.py'."""
import unittest
import numpy as np
from repair_terrain import repair_ground, repair_buildings, sample, quant

class TerrainRepair(unittest.TestCase):
    def setUp(self):
        self.m={'gx0':0,'gn0':0,'gw':3,'gh':3,'cell':500}
        self.old=np.full((3,3),85.)
        self.new=np.array([[2.,2.,2.],[2.,4.,4.],[2.,4.,6.]])
        self.labels=np.ones((3,3),int)
        self.levels=np.array([0.,1.5])

    def test_ground_wall_pier_and_water(self):
        # Identical coordinates, different vertical structure.
        bp=np.array([[0,85*16,0,0],[0,78*16,0,0],[0,85*16,0,0],
                     [0,round(83.4*16),0,0],[0,85*16,0,0]],'i2')
        s={'bp':bp,'ba':np.array([[21,0,0,0],[21,0,0,0],[20,0,0,0],[20,0,0,0],[0,0,0,0]],'u1'),
           'wp':np.array([[0,85*16,0,0],[160,85*16,160,0]],'i2'),'wa':np.zeros((2,4),'u1')}
        repair_ground(s,0,0,1000,self.m,self.old,self.new,self.new,self.labels,self.labels,self.levels)
        np.testing.assert_allclose(s['bp'][:,1]/16,[4.,-3.,2.5,.875,4.])
        np.testing.assert_allclose(s['wp'][:,1]/16,[1.5,1.5])

    def test_building_rebase_is_rigid(self):
        p=np.array([[0,81*16,0,-32],[160,95*16,0,80],[0,95*16,160,80]],'i2')
        before=p.copy()
        s={'p':p,'a':np.zeros((3,4),'u1'),'sem':np.zeros((3,4),'u1')}
        repair_buildings(s,0,0,1000,16,self.m,self.new)
        np.testing.assert_array_equal(p[:,[0,2,3]],before[:,[0,2,3]])
        self.assertEqual(np.ptp(p[:,1].astype(int)-before[:,1]),0)
        self.assertLess(p[:,1].max()/16,16.)

    def test_quantization_rejects_overflow(self):
        with self.assertRaises(ValueError): quant([5000])

if __name__=='__main__': unittest.main()
