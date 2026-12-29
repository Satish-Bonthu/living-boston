"""Run: python -m unittest discover -s tools/municipal -p 'test_*.py'"""
import tempfile, unittest
from pathlib import Path
from unittest.mock import patch
import numpy as np
from shapely.geometry import Polygon
from upgrade import decode,make_geometry,roof_polygon
from codec import write
from physics_grids import sample

class MunicipalGeometry(unittest.TestCase):
    def test_codec_round_trip(self):
        a=np.array([[32000,-32000,20,-10],[-32000,32000,-20,10]],dtype='i2')
        b=np.array([[255,2,7,8],[2,255,9,8]],dtype='u1')
        i=np.array([0,65535,2,70000],dtype='u4')
        with tempfile.TemporaryDirectory() as td:
            name=str(Path(td)/'tile.bin');write(name,{'names':['']},{'p':a,'a':b,'i':i})
            head,ss=decode(name+'.gz')
        self.assertEqual(head,{'names':['']})
        for k,v in [('p',a),('a',b),('i',i)]:np.testing.assert_array_equal(ss[k],v)
    def test_fitted_roof_respects_courtyard_and_extent(self):
        g=Polygon([(0,0),(30,0),(30,20),(14,20),(14,15),(0,15)],holes=[[(4,4),(9,4),(9,8),(4,8)]])
        for eave in (8,10):
            p,t=make_geometry(g,0,10,eave,0,0,{})
            roof,yr=roof_polygon(p,t,0,0)
            self.assertGreater(roof.intersection(g).area/g.area,.995)
            self.assertLess(roof.difference(g).area,.2)
            self.assertFalse(roof.covers(g.interiors[0].representative_point()) and len(roof.interiors)==0)
            self.assertAlmostEqual(yr[1],10,delta=.1)
    def test_receiver_grid_keeps_same_domain_and_resolves_roof(self):
        tri=np.array([[0,6,0],[8,6,0],[0,6,8]],dtype='f8')
        d={'id':'test','label':'Test','x0':0,'z0':0,'n':3,'step':8}
        with patch('physics_grids.ground_grid',side_effect=lambda c,m,x,z:np.ones_like(x)),patch('physics_grids.roof_triangles',return_value=iter([tri])):
            out=sample(None,None,d,4)
        self.assertEqual(out['n'],5);self.assertEqual(out['id'],'test-hd')
        self.assertEqual(out['building'][0],5)
        self.assertEqual(out['building'][-1],0)
        self.assertEqual(out['ground'][-1],1)

if __name__=='__main__':unittest.main()
