"""Compact static GTFS timetable for an explicitly estimated bus layer; no vehicle observations."""
import collections, csv, io, json, math, sys, zipfile
from geo import LAT0, LON0, M_LAT, M_LON, CITY
from pathlib import Path

def seconds(s):
    h,m,v = map(int,s.split(':'))
    return h*3600+m*60+v

def convert(src, dest):
    with zipfile.ZipFile(src) as z:
        def records(n):
            with z.open(n+'.txt') as f:
                yield from csv.DictReader(io.TextIOWrapper(f,encoding='utf-8-sig'))
        routes = {r['route_id']:r['route_short_name'] for r in records('routes')
                  if r['route_type']=='3' and r['route_short_name'].isdigit()
                  and int(r['route_short_name'])<50}
        trips = {t['trip_id']:t for t in records('trips') if t['route_id'] in routes}
        wanted = {t['shape_id'] for t in trips.values()}
        shapes = collections.defaultdict(list)
        for p in records('shapes'):
            if p['shape_id'] not in wanted: continue
            try:
                x=(float(p['shape_pt_lon'])-LON0)*M_LON; z0=-(float(p['shape_pt_lat'])-LAT0)*M_LAT
                shapes[p['shape_id']].append((int(p['shape_pt_sequence']),float(p['shape_dist_traveled']),round(x,1),round(z0,1)))
            except (ValueError,KeyError): continue
        compact={}
        for sid, pts in shapes.items():
            pts.sort()
            if len(pts)<2 or not any(abs(x)<18000 and abs(z0)<18000 for _,_,x,z0 in pts): continue
            out=[]
            for _,d,x,z0 in pts:
                if out and d<=out[-1][0]: continue
                out.append([round(d,3),x,z0])
            if len(out)>1: compact[sid]=out
        times=collections.defaultdict(list)
        for p in records('stop_times'):
            t=trips.get(p['trip_id'])
            if not t or t['shape_id'] not in compact: continue
            try:
                times[p['trip_id']].append((int(p['stop_sequence']),seconds(p['arrival_time']),seconds(p['departure_time']),round(float(p['shape_dist_traveled']),3)))
            except (ValueError,KeyError): continue
        result=[]
        for tid, ss in times.items():
            t=trips[tid]; ss.sort(); path=compact[t['shape_id']]
            if len(ss)<2 or any(a[1]>a[2] or a[3]<path[0][0]-.1 or a[3]>path[-1][0]+.1 for a in ss): continue
            if any(a[2]>b[1] or a[3]>b[3] for a,b in zip(ss,ss[1:])):continue
            result.append([routes[t['route_id']],t['service_id'],t['shape_id'],[list(s[1:]) for s in ss]])
        services={t[1] for t in result}
        cal={r['service_id']:[r['start_date'],r['end_date'],*[int(r[d]) for d in ('monday','tuesday','wednesday','thursday','friday','saturday','sunday')]] for r in records('calendar') if r['service_id'] in services}
        exceptions={}
        for r in records('calendar_dates'):
            if r['service_id'] in services: exceptions.setdefault(r['date'],{})[r['service_id']]=int(r['exception_type'])
        with open(dest,'w',encoding='utf-8') as f:
            json.dump({'v':1,'shapes':{k:compact[k] for k in {t[2] for t in result}},'trips':result,'calendar':cal,'exceptions':exceptions,'attribution':'Based on data from ASHB','license':'https://www.straeto.is/en/open-data'},f,separators=(',',':'),ensure_ascii=False)
        print('scheduled trips',len(result),'shapes',len({t[2] for t in result}),'calendar',min(x[0] for x in cal.values()),max(x[1] for x in cal.values()))
if __name__=='__main__':
    convert(sys.argv[1],sys.argv[2])
