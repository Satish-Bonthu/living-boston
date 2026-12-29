"""Download public Reykjavík municipal building polygons, without addresses,
ownership, valuation or resident information. Output is a local GeoJSON snapshot."""
import argparse, json, pathlib, time, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

SOURCE = 'https://lukrgatt.reykjavik.is/server/rest/services/OpinGognTolfraedi/Byggingar_upplysingar/MapServer/0'
FIELDS = 'OBJECTID,FJHAED,BYGGAR,NOTKUN,GERD_LYSING'

def query(**params):
    url = SOURCE + '/query?' + urllib.parse.urlencode(params)
    for attempt in range(3):
        try:
            with urllib.request.urlopen(url, timeout=90) as r:
                result = json.load(r)
            if 'error' in result: raise ValueError(result['error'])
            return result
        except (OSError, ValueError):
            if attempt == 2: raise
            time.sleep(2 ** attempt)

def fetch(output):
    # Object IDs give a stable, exhaustive pagination plan, independent of
    # server offset limits. A missing batch aborts rather than publishing it.
    ids = sorted(query(where='1=1', returnIdsOnly='true', f='json')['objectIds'])
    if not ids or len(ids) != len(set(ids)): raise ValueError('Invalid source object IDs')
    features = []
    def get_batch(start):
        batch = ids[start:start+500]
        result = query(objectIds=','.join(map(str,batch)), outFields=FIELDS,
                       outSR=4326, returnGeometry='true', f='geojson')
        part = result['features']
        if result.get('exceededTransferLimit') or {x['properties']['OBJECTID'] for x in part} != set(batch):
            raise ValueError(f'Incomplete municipal feature batch {start}')
        return part
    with ThreadPoolExecutor(max_workers=3) as pool:
        for part in pool.map(get_batch, range(0, len(ids), 500)):
            features.extend(part)
            if len(features) % 2500 == 0 or len(features) == len(ids): print(f'{len(features)}/{len(ids)}', flush=True)
    payload = dict(type='FeatureCollection', source=SOURCE, retrieved=datetime.now(timezone.utc).isoformat(),
                   features=features)
    output = pathlib.Path(output)
    output.parent.mkdir(parents=True, exist_ok=True)
    tmp = output.with_suffix(output.suffix + '.tmp')
    tmp.write_text(json.dumps(payload, separators=(',', ':'), ensure_ascii=False), encoding='utf8')
    tmp.replace(output)
    print(f'Saved {len(features)} municipal records to {output}')

if __name__ == '__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('output')
    fetch(p.parse_args().output)
