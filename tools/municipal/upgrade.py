"""Non-destructive Phase 3 -> municipal-enhanced Reykjavík archive upgrade.

Match existing mesh footprints to public municipal polygons one-to-one.
Keep uncertain, named, complex, and unmatched features unchanged. Roof form
and height remain illustrative legacy values; floor count is source metadata.
"""
import argparse, collections, gzip, hashlib, json, pathlib, shutil, struct, sys
import numpy as np
import shapely
import mapbox_earcut as earcut
from shapely.geometry import Polygon, box, shape, LineString
from shapely.geometry.polygon import orient
from shapely.ops import split
from shapely import STRtree
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / 'bake'))
from codec import write

Q = 16.
IOU = .72

def decode(path):
    raw = gzip.open(path,'rb').read()
    if raw[:4] != b'LBT2': raise ValueError('Expected LBT2 tile')
    n = struct.unpack_from('<I',raw,4)[0]
    head = json.loads(raw[8:8+n]); secs = {}
    for key,(off,count,typ,width) in head.pop('s').items():
        dtype=np.dtype('<'+typ); size=dtype.itemsize
        a=np.frombuffer(raw,dtype='u1',count=count*size,offset=8+n+off)
        if typ=='i2':
            k=count//width; a=a.reshape(width,2,k).astype('u2')
            z=a[:,0]|(a[:,1]<<8); d=(z>>1).astype('i4')^-(z&1).astype('i4')
            b=np.cumsum(d,axis=1).astype('i2').T.copy()
        elif typ=='u1':
            b=np.cumsum(a.reshape(width,-1),axis=1).astype('u1').T.copy()
        else:
            a=a.reshape(size,count).astype('u8'); z=sum(a[j]<<(8*j) for j in range(size))
            d=(z>>1).astype('i8')^-(z&1).astype('i8')
            b=np.cumsum(d).astype(dtype)
        secs[key]=b.reshape(-1,width) if width>1 else b.reshape(-1)
    return head,secs

def roof_polygon(p, triangles, ox, on):
    # A wall has zero area in horizontal projection. Union roof faces only.
    coords=p[triangles][:,:,[0,2]].astype('f8') / Q
    coords[:,:,0]+=ox; coords[:,:,1]=on-coords[:,:,1]
    a,b=coords[:,1]-coords[:,0],coords[:,2]-coords[:,0]
    ar=np.abs(a[:,0]*b[:,1]-a[:,1]*b[:,0])
    valid=ar>1e-5
    if not valid.any(): return None,None
    polygons=shapely.polygons(coords[valid])
    roof=shapely.union_all(polygons)
    if not roof.is_valid: roof=shapely.make_valid(roof)
    if roof.geom_type!='Polygon' or roof.area<10: return None,None
    ys=p[triangles[valid],1]/Q
    return roof,(float(ys.min()),float(ys.max()))

def parts(head,s,tx,ty):
    # The baker appends independent vertex runs; each has uniform material,
    # semantic, colour and height bytes. Ambiguous runs are retained.
    p,a,sem,i=s['p'],s['a'],s['sem'],s['i'].reshape(-1,3).astype('i8')
    cuts=np.r_[0,np.where(np.any(np.diff(np.column_stack([a,sem]).astype('i2'),axis=0),axis=1))[0]+1,len(p)]
    groups=np.searchsorted(cuts[1:],i[:,0],side='right')
    if np.any(np.searchsorted(cuts[1:],i,side='right')!=groups[:,None]): raise ValueError('Triangle crosses material runs')
    order=np.argsort(groups,kind='stable'); sorted_groups=groups[order]
    ox,on=(tx+.5)*1000,(ty+.5)*1000
    info=s['info'].astype('f8')/4; used=set()
    for j,(lo,hi) in enumerate(zip(cuts[:-1],cuts[1:])):
        ti=i[order[np.searchsorted(sorted_groups,j):np.searchsorted(sorted_groups,j+1)]]-lo
        if not len(ti): continue
        pp=p[lo:hi]; coords=pp[:,[0,2]]/Q
        bounds=np.array([coords[:,0].min(),-coords[:,1].max(),coords[:,0].max(),-coords[:,1].min()])
        hits=np.where(np.max(np.abs(info[:,:4]-bounds),axis=1)<.55)[0]
        # Bounds also tie to the record's top. Landmark multi-parts fail this gate.
        hits=[int(k) for k in hits if abs(info[k,5]-pp[:,1].max()/Q)<.55 and int(k) not in used]
        k=hits[0] if len(hits)==1 else None
        if k is not None: used.add(k)
        roof,yr=roof_polygon(pp,ti,ox,on)
        yield dict(p=pp,a=a[lo:hi],sem=sem[lo:hi],i=ti,k=k,roof=roof,yr=yr,tx=tx,ty=ty)

def make_geometry(poly,base,top,eave,ox,on,old):
    """Fitted flat or two-plane roof; never extrude an enclosing rectangle."""
    poly=orient(poly)
    roof_top=top; rise=top-eave
    c=np.array(poly.minimum_rotated_rectangle.exterior.coords)[:4]
    if rise>.35:
        # use the same fitted-gable convention as the original baker.
        vec=np.roll(c,-1,axis=0)-c
        u=vec[np.argmax(np.linalg.norm(vec,axis=1))]; u=u/np.linalg.norm(u)
        normal=np.array([-u[1],u[0]]); mid=c.mean(axis=0)
        half=max(.05,np.max(np.abs((c-mid)@normal)))
        def roof_y(v): return eave+rise*np.maximum(0,1-np.abs((v-mid)@normal)/half)
        pieces=list(split(poly,LineString([mid-u*10000,mid+u*10000])).geoms)
    else:
        def roof_y(v): return np.full(len(v),roof_top)
        pieces=[poly]
    V=[]; I=[]; n=0
    rings=[np.asarray(poly.exterior.coords)[:-1]]+[np.asarray(r.coords)[:-1] for r in poly.interiors]
    for ring in rings:
        if rise>.35:
            rr=[]
            for a,b in zip(ring,np.roll(ring,-1,axis=0)):
                da,db=(a-mid)@normal,(b-mid)@normal
                rr.append(a)
                if da*db < -1e-9: rr.append(a+(b-a)*da/(da-db))
            ring=np.asarray(rr)
        k=len(ring); a=np.arange(k); b=(a+1)%k
        V.extend([np.column_stack([ring,np.full(k,base-4)]),np.column_stack([ring,roof_y(ring)])])
        I.append(np.column_stack([n+a,n+b,n+k+a,n+b,n+k+b,n+k+a]).reshape(-1)); n+=2*k
    for piece in pieces:
        if piece.geom_type!='Polygon' or piece.area<1e-5: continue
        rings=[np.asarray(piece.exterior.coords)[:-1]]+[np.asarray(r.coords)[:-1] for r in piece.interiors]
        v=np.concatenate(rings)
        t=earcut.triangulate_float64(v,np.cumsum([len(r) for r in rings]).astype('u4'))
        if len(t): V.append(np.column_stack([v,roof_y(v)])); I.append(t+n); n+=len(v)
    v=np.concatenate(V); i=np.concatenate(I)
    p=np.column_stack([(v[:,0]-ox)*Q,v[:,2]*Q,(on-v[:,1])*Q,(v[:,2]-base)*8])
    if np.abs(p).max()>32767: raise ValueError('Geometry out of tile range')
    return np.round(p).astype('i2'),i.astype('i8').reshape(-1,3)

def frame(meta, feature):
    g=shape(feature['geometry'])
    if g.geom_type!='Polygon' or not g.is_valid or not g.area: return None
    return shapely.transform(g,lambda c: np.column_stack([(c[:,0]-meta['lon0'])*meta['mLon'],(c[:,1]-meta['lat0'])*meta['mLat']]))

def floor_count(value):
    return int(value) if isinstance(value,(float,int)) and 1<=value<=40 and value==int(value) else 0

def upgrade(src,dst,snapshot):
    src,dst=pathlib.Path(src),pathlib.Path(dst)
    if dst.exists() or src.resolve()==dst.resolve(): raise ValueError('Output must be a new directory')
    meta=json.loads((src/'meta.json').read_text()); data=json.loads(pathlib.Path(snapshot).read_text())
    if meta.get('city')!='reykjavik' or not meta.get('buildingOwner'): raise ValueError('Reykjavík Phase 3+ archive required')
    city=[]; props=[]
    for f in data['features']:
        if f.get('geometry') is None: continue
        g=frame(meta,f)
        if g is not None and g.area>=10:
            city.append(g); props.append(f['properties'])
    tree=STRtree(city); valid_extent=box(*shapely.total_bounds(city))
    # Compute candidates and coverage across all relevant tile boundaries first.
    tiles={}; all_parts=[]; counts=collections.Counter()
    for tx,ty in meta['tiles']['b']:
        if not box(tx*1000-100,ty*1000-100,(tx+1)*1000+100,(ty+1)*1000+100).intersects(valid_extent): continue
        path=src/'b'/f'{tx}_{ty}.bin.gz'; head,s=decode(path)
        pp=list(parts(head,s,tx,ty)); tiles[(tx,ty)]=(head,s,pp)
        for part in pp:
            if part['roof'] is not None: all_parts.append(part)
    roofs=[p['roof'] for p in all_parts]; oldtree=STRtree(roofs)
    matches={}; reverse=collections.Counter()
    for oldidx,part in enumerate(all_parts):
        k=part['k']; h,s,_=tiles[(part['tx'],part['ty'])]
        if k is None or s['info'][k,6] != 0 or part['a'][0,3]!=0: continue
        poly=part['roof']; hits=tree.query(poly,predicate='intersects'); ranked=[]
        for j in hits:
            g=city[j]; inter=g.intersection(poly).area; score=inter/(g.area+poly.area-inter)
            if score>=IOU: ranked.append((score,int(j)))
        ranked.sort(reverse=True)
        if not ranked or len(ranked)>1 and ranked[0][0]-ranked[1][0]<.10: continue
        score,j=ranked[0]; g=city[j]
        # Any significant encroachment of the new footprint into an adjoining
        # original roof is a rejection, not a reason to delete its neighbor.
        if any(q!=oldidx and g.intersection(roofs[q]).area > min(g.area,roofs[q].area)*.18 for q in oldtree.query(g,predicate='intersects')): continue
        matches[oldidx]=(j,score); reverse[j]+=1
    print('Eligible mesh footprints:',len(roofs),'candidate matches:',len(matches),flush=True)
    # Copy first; an interrupted/failed upgrade never edits the baseline.
    shutil.copytree(src,dst)
    stats=[]; candidate_lookup={id(all_parts[q]):(j,sc) for q,(j,sc) in matches.items() if reverse[j]==1}
    for (tx,ty),(head,s,pp) in tiles.items():
        ox,on=(tx+.5)*1000,(ty+.5)*1000; pnew=[]; anew=[]; semnew=[]; inew=[]; n=0; changed=0
        info=s['info'].copy(); municipal=np.zeros((len(info),4),dtype='i2')
        for part in pp:
            p,a,sem,tri=part['p'],part['a'],part['sem'],part['i']
            hit=candidate_lookup.get(id(part))
            if hit:
                j,score=hit;k=part['k'];g=city[j];old=part['roof'];base=info[k,4]/4;top=part['yr'][1];eave=part['yr'][0]
                # Preserve legacy height; rebuild only moderate flat/gable massing.
                if 2<=top-base<=35 and .0<=top-eave<=5 and g.geom_type=='Polygon':
                    try:
                        np_,nt=make_geometry(g.simplify(.035,preserve_topology=True),base,top,eave,ox,on,part)
                        poly,_=roof_polygon(np_,nt,ox,on)
                        if poly is None or poly.intersection(g).area/g.area<.96: raise ValueError('Invalid rebuilt roof')
                        fl=floor_count(props[j].get('FJHAED')); year=props[j].get('BYGGAR'); year=int(year) if isinstance(year,(int,float)) and 1700<=year<=2030 else 0
                        p,tri=np_,nt; a=np.tile(a[0],(len(p),1));sem=np.tile(sem[0],(len(p),1));sem[:,2]=fl;sem[:,3]=min(255,int(round((eave-base)*4)))
                        b=g.bounds; info[k,:4]=np.round(np.array([b[0]-ox,b[1]-on,b[2]-ox,b[3]-on])*4).astype('i2')
                        municipal[k]=[1,fl,year,round(score*1000)]
                        stats.append(dict(tile=f'{tx}_{ty}',record=k,id=props[j]['OBJECTID'],iou=round(score,3),area=round(g.area,1),legacyArea=round(old.area,1),floors=fl,year=year))
                        changed+=1
                    except (ValueError,shapely.errors.GEOSException): counts['geometry_rejected']+=1
            pnew.append(p);anew.append(a);semnew.append(sem);inew.append(tri.reshape(-1)+n);n+=len(p)
        if changed:
            mesh=dict(p=np.concatenate(pnew),a=np.concatenate(anew),sem=np.concatenate(semnew),i=np.concatenate(inew).astype('u2' if n<65536 else 'u4'))
            write(str(dst/'b'/f'{tx}_{ty}.bin'),head,{**mesh,'info':info,'use':s['use'],'municipal':municipal})
            write(str(dst/'m'/f'{tx}_{ty}.bin'),{},mesh)
            counts['tiles']+=1;counts['buildings']+=changed
    report=dict(v=1,source=data.get('source'),retrieved=data.get('retrieved'),baseline=meta.get('v'),sourceRecords=len(data['features']),
                validPolygons=len(city),matched=counts['buildings'],tiles=counts['tiles'],meanIoU=round(float(np.mean([s['iou'] for s in stats])),3) if stats else None,
                withFloors=sum(x['floors']>0 for x in stats),withYear=sum(x['year']>0 for x in stats),
                limitations='Matched municipal footprints only; heights and roof profiles not measured. Distant LOD, ground, and existing physics grids are unchanged.')
    if not counts['buildings']: raise ValueError('No geometry was upgraded; baseline remains unchanged')
    meta['municipal']=report
    meta['v']=hashlib.sha256(json.dumps(report,sort_keys=True).encode()+''.join(f"{s['tile']}:{s['record']}:{s['iou']}" for s in stats).encode()).hexdigest()[:10]
    for name,payload in [('meta.json',meta),('municipal-report.json',report)]:
        b=json.dumps(payload,separators=(',',':')).encode();(dst/name).write_bytes(b);(dst/(name+'.gz')).write_bytes(gzip.compress(b,mtime=0))
    print(json.dumps(report,indent=2)); return report

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('source',help='Baseline city directory containing meta.json');p.add_argument('destination',help='New city directory');p.add_argument('snapshot',help='Municipal GeoJSON from fetch.py')
    a=p.parse_args(); upgrade(a.source,a.destination,a.snapshot)
