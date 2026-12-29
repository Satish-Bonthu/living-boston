"""Rebase a Reykjavík LBT2 archive to Copernicus GLO-30 (or equivalent local DEM).
The source is a surface model, not a surveyed bare-earth model. No footprints,
roof profiles, semantic IDs, traffic paths or horizontal coordinates are replaced.
"""
import argparse
import gzip
import hashlib
import json
import pathlib
import shutil
import sys
import numpy as np
from scipy import ndimage
import rasterio
from rasterio.features import rasterize
from rasterio.transform import Affine
from rasterio.warp import reproject, Resampling
from upgrade import decode
from physics_grids import update as update_physics

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / 'bake'))
from codec import write, height as write_height

NOTICE = ('Produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH '
          '2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.\n'
          'The organisations in charge of the Copernicus programme by law or by delegation do not incur '
          'any liability for any use of the Copernicus WorldDEM-30.')
LICENSE = 'https://docs.sentinel-hub.com/api/latest/static/files/data/dem/resources/license/License-COPDEM-30.pdf'
Q = 16

def read_height(city, m):
    n = m['gw'] * m['gh']
    raw = gzip.open(city / 'height.bin.gz', 'rb').read()
    if raw[:4] != b'LBH2':
        raise ValueError('Expected LBH2')
    a = np.frombuffer(raw, 'u1', offset=4).reshape(2, n).astype('u2')
    z = a[0] | (a[1] << 8)
    d = (z >> 1).astype('i4') ^ -(z & 1).astype('i4')
    return np.cumsum(np.cumsum(d).astype('i2').reshape(m['gh'], m['gw']).astype('i4'), axis=1).astype('i2') / Q

def sample(m, grid, x, n):
    u = np.clip((np.asarray(x) - m['gx0']) / m['cell'], 0, m['gw'] - 1.000001)
    v = np.clip((np.asarray(n) - m['gn0']) / m['cell'], 0, m['gh'] - 1.000001)
    return ndimage.map_coordinates(grid, np.broadcast_arrays(v, u), order=1, mode='nearest')

def raster(m, sources):
    c = m['cell']
    t = Affine(c/m['mLon'], 0, m['lon0']+(m['gx0']-c/2)/m['mLon'],
               0, -c/m['mLat'], m['lat0']+(m['gn0']+(m['gh']-.5)*c)/m['mLat'])
    raw = np.full((m['gh'], m['gw']), np.nan, 'f4')
    for p in sources:
        with rasterio.open(p) as d:
            a = np.full_like(raw, np.nan)
            reproject(rasterio.band(d, 1), a, src_transform=d.transform, src_crs=d.crs,
                      src_nodata=d.nodata, dst_transform=t, dst_crs='EPSG:4326',
                      dst_nodata=np.nan, resampling=Resampling.bilinear)
            raw[np.isfinite(a)] = a[np.isfinite(a)]
    if not np.isfinite(raw).all():
        raise ValueError(f'DEM does not cover the full height grid: {(~np.isfinite(raw)).sum()} missing samples')
    return raw[::-1].copy()

def coordinates(p, tx, ty, size, q=Q):
    return p[:, 0]/q+(tx+.5)*size, (ty+.5)*size-p[:, 2]/q

def triangles(src, m):
    """Rasterize the archive's near water sheets, not the DSM's shoreline."""
    for tx, ty in m['tiles']['g']:
        _, s = decode(src/'g'/f'{tx}_{ty}.bin.gz')
        if 'wp' not in s:
            continue
        x, n = coordinates(s['wp'], tx, ty, 1000)
        pts = np.column_stack([x, n])[s['wi'].reshape(-1, 3)]
        for p in pts:
            u, v = p[1]-p[0], p[2]-p[0]
            if abs(u[0]*v[1]-u[1]*v[0]) > .001:
                yield {'type':'Polygon','coordinates':[[*p.tolist(),p[0].tolist()]]}, 1

def water_levels(src, m, raw):
    # Label each connected lake/pond once across all tile boundaries. Pixel-scale
    # disconnected puddles use a locally sampled height fallback.
    c = m['cell']
    t = Affine(c, 0, m['gx0']-c/2, 0, -c, m['gn0']+(m['gh']-.5)*c)
    mask = rasterize(triangles(src,m), out_shape=raw.shape, transform=t,
                     dtype='u1', all_touched=True)[::-1]
    labels, count = ndimage.label(mask, structure=np.ones((3,3),int))
    levels = np.zeros(count+1, 'f4')
    for i, sl in enumerate(ndimage.find_objects(labels), 1):
        if sl is not None:
            v = raw[sl][labels[sl]==i]
            levels[i] = max(.15,float(np.percentile(v,35)))
    # A few metre-wide edge vertices may fall into a neighbouring pixel.
    idx = ndimage.distance_transform_edt(labels==0, return_distances=False, return_indices=True)
    nearest = labels[tuple(idx)]
    return labels, nearest, levels

def water_at(m, labels, nearest, levels, raw, x, n):
    u = np.clip(np.rint((x-m['gx0'])/m['cell']).astype(int),0,m['gw']-1)
    v = np.clip(np.rint((n-m['gn0'])/m['cell']).astype(int),0,m['gh']-1)
    return np.where(nearest[v,u]>0, levels[nearest[v,u]], np.maximum(.15,sample(m,raw,x,n)))

def quant(y, q=Q):
    a = np.rint(np.asarray(y)*q)
    if np.any(abs(a)>32767) or not np.isfinite(a).all():
        raise ValueError('Invalid height in rebased tile')
    return a.astype('i2')

def repair_ground(s, tx, ty, size, m, old, new, raw, labels, nearest, levels):
    for pre in ('b','o','s','w'):
        if pre+'p' not in s: continue
        p, a = s[pre+'p'], s[pre+'a']
        x,n = coordinates(p,tx,ty,size)
        oy = p[:,1]/Q
        before, after = sample(m,old,x,n), sample(m,new,x,n)
        mat = a[:,0]
        if pre=='b':
            # The geometry contract stores coastal wall vertices as top, top,
            # bottom, bottom. Detect the low edge by its original 7/1.6 m drop.
            y = after.copy()
            wall = mat==21
            y[wall] -= np.where(oy[wall]<before[wall]-3.5,7.,0.)
            pier = mat==20
            y[pier] = 2.5-np.where(oy[pier]<np.maximum(before[pier],2.5)-.8,1.6,0.)
        elif pre=='w':
            y = water_at(m,labels,nearest,levels,raw,x,n)
        elif pre=='s':
            # Retain bounded bridge clearance and side-wall thickness rather
            # than flattening genuine road/rail crossings into the ground.
            y = after+np.clip(oy-before,-2.,6.)
        else:
            # Ground overlay follows the corrected surface, not the old
            # centerline elevation; runtime triangle clipping remains enabled.
            y = after
        p[:,1] = quant(y)

def record_delta(m, new, x, n):
    """Height from the footprint, never a separate vertical warp per vertex."""
    return float(np.min(sample(m,new,x,n)))

def building_runs(s):
    a = np.column_stack([s['a'],s['sem']]).astype('i2')
    return np.r_[0,np.where(np.any(np.diff(a,axis=0),axis=1))[0]+1,len(a)]

def repair_buildings(s, tx, ty, size, q, m, new, records=None):
    p=s['p']; x,n=coordinates(p,tx,ty,size,q)
    oldbase=p[:,1]/q-p[:,3]/8.
    # Record data are in quarter metres relative to the near tile centre.
    # Each individual mesh run receives one rigid vertical shift.
    if 'info' in s:
        info=s['info']; ox,on=(tx+.5)*size,(ty+.5)*size
        bounds=info[:,:4].astype('f8')/4+[ox,on,ox,on]
        bas=info[:,4].astype('f8')/4
        top=info[:,5].astype('f8')/4
        bx, bn=bounds[:,[0,2,2,0]],bounds[:,[1,1,3,3]]
        targets=np.min(sample(m,new,bx,bn),axis=1)
        shifts=np.round((targets-bas)*4)/4
        records=(bounds,bas,top,shifts)
    if records is not None:
        bounds,bas,top,shifts=records
    cuts=building_runs(s)
    for lo,hi in zip(cuts[:-1],cuts[1:]):
        xx,nn=x[lo:hi],n[lo:hi]
        old=float(np.median(oldbase[lo:hi]))
        target=record_delta(m,new,xx,nn)
        delta=round((target-old)*4)/4
        if records is not None and len(bounds):
            b=np.array([xx.min(),nn.min(),xx.max(),nn.max()])
            close=np.max(abs(bounds-b),axis=1)<1.
            valid=close & (abs(bas-old)<.6)
            # Landmark components share the outline record and must move
            # together even when their local base is on an elevated part.
            if not valid.any():
                valid=(bounds[:,0]<=b[0]+1)&(bounds[:,1]<=b[1]+1)&(bounds[:,2]>=b[2]-1)&(bounds[:,3]>=b[3]-1)&(bas<=old+.6)&(top>=p[lo:hi,1].max()/q-.6)
            if valid.any():
                ix=np.where(valid)[0]
                k=ix[np.argmin(np.prod(np.maximum(0,bounds[ix,2:]-bounds[ix,:2]),axis=1))]
                delta=shifts[k]
        p[lo:hi,1]=quant(p[lo:hi,1]/q+delta,q)
    if 'info' in s:
        info[:,4]=quant(bas+shifts,4);info[:,5]=quant(top+shifts,4)
    return records

def json_pair(dst,name,data):
    b=json.dumps(data,separators=(',',':')).encode()
    (dst/name).write_bytes(b);(dst/(name+'.gz')).write_bytes(gzip.compress(b,mtime=0))

def repair(src,dst,sources):
    src,dst=pathlib.Path(src),pathlib.Path(dst)
    if dst.exists() or src.resolve()==dst.resolve(): raise ValueError('Output must be a new directory')
    m=json.loads((src/'meta.json').read_text())
    if m.get('city')!='reykjavik' or m.get('terrainRepair'): raise ValueError('Expected unrepaired Reykjavík archive')
    old=read_height(src,m);raw=raster(m,sources)
    # GLO-30 is a DSM: suppress isolated roof/vegetation returns and lightly
    # smooth the grid. Preserve gradual hill relief and do NOT extend a
    # nearest-land height across the sea, the source of coastal spikes.
    new=ndimage.gaussian_filter(ndimage.median_filter(raw,size=3),.65)
    new=np.maximum(new,1.15)
    new=quant(new)/Q
    print('DEM range',raw.min(),raw.max(),'ground range',new.min(),new.max(),flush=True)
    labels,nearest,levels=water_levels(src,m,raw)
    print('Water components',len(levels)-1,flush=True)
    shutil.copytree(src,dst)
    write_height(dst/'height.bin.gz',quant(new))
    for kind in ('g','f','b','m','l','t'):
        for tx,ty in m['tiles'][kind]:
            path=dst/kind/f'{tx}_{ty}.bin.gz';head,s=decode(path)
            size=4000 if kind in ('f','l') else 1000
            if kind in ('g','f'):
                repair_ground(s,tx,ty,size,m,old,new,raw,labels,nearest,levels)
            elif kind=='t':
                for p in s.values():
                    x,n=coordinates(p,tx,ty,size);p[:,1]=quant(sample(m,new,x,n))
            else:
                # Near/mid share the same original records. Far runs keep
                # their footprint-relative heights and use local ground.
                records=None
                if kind=='m':
                    _,bs=decode(src/'b'/f'{tx}_{ty}.bin.gz')
                    info=bs['info'];ox,on=(tx+.5)*size,(ty+.5)*size
                    b=info[:,:4].astype('f8')/4+[ox,on,ox,on]
                    bas,top=info[:,4]/4,info[:,5]/4
                    targets=np.min(sample(m,new,b[:,[0,2,2,0]],b[:,[1,1,3,3]]),axis=1)
                    records=(b,bas,top,np.round((targets-bas)*4)/4)
                repair_buildings(s,tx,ty,size,head.get('q',Q),m,new,records)
            write(str(path)[:-3],head,s)
        print('Rebased',kind,len(m['tiles'][kind]),flush=True)
    update_physics(dst)
    m=json.loads((dst/'meta.json').read_text())
    m['terrainRepair']={'source':'Copernicus GLO-30','sourceLicense':LICENSE,'baseline':json.loads((src/'meta.json').read_text())['v'],
                        'gridMetres':m['cell'],'method':'median + Gaussian DSM approximation; flat piers and connected water bodies; rigid building rebase',
                        'limitations':'Not a municipal bare-earth survey; pier and bridge heights are illustrative.',
                        'attribution':NOTICE,'rasters':[{'name':pathlib.Path(p).name,'sha256':hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()} for p in sources]}
    m['municipal']['limitations']='Matched municipal footprints only; roof heights not measured. Terrain approximated from Copernicus GLO-30; receiver grids sampled from corrected rendered roofs.'
    h=hashlib.sha256()
    for p in sorted(dst.glob('*/*.bin.gz'))+[dst/'height.bin.gz',dst/'physics.json.gz']:
        h.update(p.read_bytes())
    m['v']=h.hexdigest()[:10]
    json_pair(dst,'meta.json',m);json_pair(dst,'municipal-report.json',m['municipal'])
    with (dst/'DATA_NOTICE.md').open('a') as f:
        f.write('\n## Terrain correction\n\n'+NOTICE+'\n\nLicense: '+LICENSE+'\n\nGLO-30 is an edited digital surface model, smoothed to approximate terrain. Not municipal bare-earth data.\n')
    print('Repaired city version',m['v'],flush=True)

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('source');p.add_argument('output');p.add_argument('dem',nargs='+')
    a=p.parse_args();repair(a.source,a.output,a.dem)
