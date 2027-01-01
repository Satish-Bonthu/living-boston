#!/usr/bin/env python3
"""Index immutable city tar without extracting or modifying its contents."""
import argparse, hashlib, json, pathlib, re, tarfile, gzip
EXPECTED_VERSION = '16ca8093d8'
EXPECTED_SHA = '39a662faf817c14d452c5c536ee2f9cc959d24618e65d2fbfd1e9dae02cf14ae'
MIME = {'.json':'application/json;charset=utf-8','.bin':'application/octet-stream',
        '.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp',
        '.svg':'image/svg+xml','.mp4':'video/mp4','.mp3':'audio/mpeg',
        '.md':'text/plain;charset=utf-8','.txt':'text/plain;charset=utf-8'}
def index_archive(source: pathlib.Path, destination: pathlib.Path):
    size = source.stat().st_size
    with source.open('rb') as f:
        digest = hashlib.file_digest(f, 'sha256').hexdigest()
    if digest != EXPECTED_SHA:
        raise ValueError('Archive SHA-256 mismatch; this preview is pinned to the verified Phase 8.5 release.')
    entries = {}
    with tarfile.open(source, 'r:') as tar:
        for entry in tar:
            if entry.isdir(): continue
            if not entry.isfile() or not entry.name.startswith('city/') or any(part in ('','..','.') for part in entry.name.split('/')):
                raise ValueError('Unexpected tar member: '+entry.name)
            if entry.offset_data + entry.size > size: raise ValueError('Invalid tar member range')
            name = entry.name
            compressed = name.endswith('.gz')
            logical = name[:-3] if compressed else name
            if not re.fullmatch(r'city/[A-Za-z0-9_./-]+', logical):
                raise ValueError('Unsafe archive path: '+logical)
            if logical in entries and not compressed: continue
            entries[logical] = {'offset':entry.offset_data,'length':entry.size,'gzip':compressed,
                                'type':MIME.get(pathlib.PurePosixPath(logical).suffix,'application/octet-stream')}
        f = tar.extractfile('city/meta.json')
        if f is None: raise ValueError('Missing metadata')
        meta = json.load(f)
    if meta.get('v') != EXPECTED_VERSION or meta.get('city') != 'reykjavik' or meta.get('terrainPilot',{}).get('status') != 'audited pilot':
        raise ValueError('Archive is not the audited Reykjavík pilot')
    for path in ('city/meta.json','city/height.bin','city/pilot-height.bin','city/physics.json','city/places.json','city/shapes.json','city/DATA_NOTICE.md'):
        if path not in entries: raise ValueError('Missing '+path)
    # Decode the compressed metadata to ensure both representations refer to the same version.
    with source.open('rb') as f:
        item = entries['city/meta.json']; f.seek(item['offset'])
        data = f.read(item['length'])
        if json.loads(gzip.decompress(data) if item['gzip'] else data) != meta:
            raise ValueError('Compressed city manifest does not match uncompressed metadata')
    result = {'format':1,'version':EXPECTED_VERSION,'sha256':digest,'archiveBytes':size,'files':entries}
    destination.parent.mkdir(parents=True,exist_ok=True)
    destination.write_text(json.dumps(result,separators=(',',':'),sort_keys=True),encoding='utf-8')
    print(f'{len(entries):,} files · {size:,} bytes · {EXPECTED_VERSION} · {digest}')
    return result
if __name__ == '__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('archive',type=pathlib.Path);p.add_argument('index',type=pathlib.Path)
    a=p.parse_args();index_archive(a.archive,a.index)
