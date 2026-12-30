"""Read LBT2 sections without optional geospatial package dependencies."""
import gzip
import json
import struct
import numpy as np

def decode(path):
    raw=gzip.open(path,'rb').read()
    if raw[:4]!=b'LBT2':raise ValueError('Expected LBT2')
    n=struct.unpack_from('<I',raw,4)[0]
    head=json.loads(raw[8:8+n]);sections={}
    for key,(off,count,typ,width) in head.pop('s').items():
        dtype=np.dtype('<'+typ);size=dtype.itemsize
        a=np.frombuffer(raw,dtype='u1',count=count*size,offset=8+n+off)
        if typ=='i2':
            k=count//width;a=a.reshape(width,2,k).astype('u2')
            z=a[:,0]|(a[:,1]<<8);d=(z>>1).astype('i4')^-(z&1).astype('i4')
            b=np.cumsum(d,axis=1).astype('i2').T.copy()
        elif typ=='u1':
            b=np.cumsum(a.reshape(width,-1),axis=1).astype('u1').T.copy()
        else:
            a=a.reshape(size,count).astype('u8')
            z=sum(a[j]<<(8*j) for j in range(size));d=(z>>1).astype('i8')^-(z&1).astype('i8')
            b=np.cumsum(d).astype(dtype)
        sections[key]=b.reshape(-1,width) if width>1 else b.reshape(-1)
    return head,sections
