"""Weld exact duplicate overlay vertices in a verified surface archive.
Triangle winding, order, vertex attributes, and all decoded face geometry are
checked before writing. Regenerates content version and audit metadata.
"""
import argparse, collections, gzip, hashlib, json, pathlib, struct, sys
import numpy as np
from rebuild_surfaces import decode, compact, setmesh, jsonpair
from codec import enc

def save(path,h,s):
    body=bytearray();tab={}
    for k,a in s.items():
        if not a.size:continue
        b=enc(np.ascontiguousarray(a));tab[k]=[len(body),int(a.size),a.dtype.str[1:],int(a.shape[-1]) if a.ndim>1 else 1];body.extend(b);body.extend(b'\0'*(-len(b)%4))
    hdr=json.dumps({**h,'s':tab},separators=(',',':')).encode();hdr+=b' '*(-len(hdr)%4)
    path.write_bytes(gzip.compress(struct.pack('<4sI',b'LBT2',len(hdr))+hdr+body,5,mtime=0))
def compact_city(root):
    m=json.loads((root/'meta.json').read_text())
    assert m['surfaceAudit']['status']=='verified'
    assert 'overlayCompaction' not in m['surfaceAudit'],'Archive already compacted'
    stats={}
    for kind in ['g','f']:
        count=collections.Counter()
        for j,key in enumerate(map(tuple,m['tiles'][kind])):
            path=root/kind/('%d_%d.bin.gz'%key);h,s=decode(path)
            count['bytesBefore']+=path.stat().st_size
            if 'op' in s:
                p,a,i=s['op'],s['oa'],s['oi'].reshape(-1,3)
                mesh=compact(p,a,i)
                pp,aa,ii=mesh;ii=ii.reshape(-1,3)
                assert np.array_equal(p[i],pp[ii]) and np.array_equal(a[i],aa[ii]),('geometry changed',kind,key)
                count['verticesBefore']+=len(p);count['verticesAfter']+=len(pp)
                setmesh(s,'o',mesh);save(path,h,s)
            count['bytesAfter']+=path.stat().st_size
            if (j+1)%100==0:print('Compacted',kind,j+1,'/',len(m['tiles'][kind]),flush=True)
        stats[kind]=dict(count);print(kind,stats[kind],flush=True)
    m['surfaceAudit']['overlayCompaction']=stats
    h=hashlib.sha256()
    for p in sorted(root.glob('*/*.bin.gz'))+[root/'height.bin.gz',root/'physics.json.gz']:h.update(p.read_bytes())
    m['v']=h.hexdigest()[:10];jsonpair(root/'meta.json',m)
    (root/'surface-audit.json').write_text(json.dumps({**m['surfaceAudit'],'version':m['v']},indent=2))
    print('Compacted version',m['v'],flush=True)
if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('city');a=p.parse_args();compact_city(pathlib.Path(a.city))
