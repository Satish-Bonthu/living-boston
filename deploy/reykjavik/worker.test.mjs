import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync, gunzipSync } from 'node:zlib';
import { open, readFile } from 'node:fs/promises';
import worker from './worker.mjs';
const VERSION = '16ca8093d8';
const SHA256 = '39a662faf817c14d452c5c536ee2f9cc959d24618e65d2fbfd1e9dae02cf14ae';

const password = 'a-local-test-only-password-12345';
const auth = 'Basic ' + btoa('preview:' + password);
const archiveSize = 148725760;
const archiveKey = 'releases/' + VERSION + '/city.tar';
const indexKey = 'releases/' + VERSION + '/index.json';
const request = (path, options={}) => new Request('https://preview.example' + path, options);
const hit = (env,path,method='GET') => worker.fetch(request(path,{method,headers:{authorization:auth}}),env);
const bytes = gzipSync(Buffer.from('LBT2 synthetic fixture'));
const actualArchive = process.env.PHASE9_ARCHIVE;
const actualIndex = process.env.PHASE9_INDEX;
let reads = [];
const fd = actualArchive ? await open(actualArchive,'r') : null;
const index = actualArchive && actualIndex ? JSON.parse(await readFile(actualIndex,'utf8')) : {
  format:1,version:VERSION,sha256:SHA256,archiveBytes:archiveSize,
  files:{'city/g/0_0.bin':{offset:512,length:bytes.length,gzip:true,type:'application/octet-stream'}}
};
const env = {
  PREVIEW_PASSWORD:password,
  ASSETS:{fetch:async()=>new Response('static HTML')},
  CITY_DATA:{
    head:async key => key === archiveKey ? {size:archiveSize}:null,
    get:async (key,options)=>{
      if(key===indexKey)return {json:async()=>index};
      assert.equal(key,archiveKey);
      reads.push(options.range);
      if(fd){
        const {offset,length}=options.range;
        const buffer=Buffer.alloc(length);
        const {bytesRead}=await fd.read(buffer,0,length,offset);
        assert.equal(bytesRead,length);
        return {body:buffer};
      }
      assert.deepEqual(options.range,{offset:512,length:bytes.length});
      return {body:bytes};
    }
  }
};

test('fail closed without secret and protect every path without authentication',async()=>{
  for(const path of ['/','/assets/app.js','/city/meta.json','/api/health']){
    assert.equal((await worker.fetch(request(path),{...env,PREVIEW_PASSWORD:undefined})).status,503);
    const denied=await worker.fetch(request(path),env);
    assert.equal(denied.status,401);
    assert.match(denied.headers.get('www-authenticate'),/Basic/);
    assert.match(denied.headers.get('cache-control'),/no-store/);
    assert.equal((await worker.fetch(request(path,{headers:{authorization:'Basic '+btoa('preview:wrong')}}),env)).status,401);
  }
  assert.equal(reads.length,0);
});

test('authenticated assets and explicit unavailable live feeds',async()=>{
  const html=await hit(env,'/');
  assert.equal(await html.text(),'static HTML');
  assert.match(html.headers.get('cache-control'),/no-store/);
  const hashed=await hit(env,'/assets/index-DWVCh3BA.js');
  assert.equal(hashed.headers.get('cache-control'),'private, max-age=86400, immutable');
  assert.match(hashed.headers.get('vary'),/Authorization/i);
  assert.match((await hit(env,'/assets/app.js')).headers.get('cache-control'),/no-store/);
  assert.equal((await worker.fetch(request('/assets/index-DWVCh3BA.js'),env)).status,401);
  assert.deepEqual(await (await hit(env,'/api/capabilities')).json(),{mode:'private-preview',live:false,history:false,city:VERSION});
  assert.equal((await hit(env,'/api/live')).status,503);
  assert.equal((await hit(env,'/api/health')).status,200);
});

test('stream a single pinned, compressed tile, never the full archive',async()=>{
  const key=actualArchive ? Object.keys(index.files).find(k=>/^city\/g\/.*\.bin$/.test(k)&&index.files[k].gzip) : 'city/g/0_0.bin';
  assert.ok(key);
  const tile=await hit(env,'/'+key+'?v='+VERSION);
  assert.equal(tile.status,200);
  assert.equal(tile.headers.get('content-encoding'),'gzip');
  assert.match(tile.headers.get('cache-control'),/private/);
  assert.match(tile.headers.get('vary'),/Authorization/i);
  const raw=Buffer.from(await tile.arrayBuffer());
  assert.equal(raw.length,index.files[key].length);
  assert.equal(gunzipSync(raw).subarray(0,4).toString(),'LBT2');
  assert.deepEqual(reads.at(-1),{offset:index.files[key].offset,length:index.files[key].length});
  const n=reads.length;
  assert.equal((await hit(env,'/'+key+'?v=bad')).status,409);
  const head=await hit(env,'/'+key+'?v='+VERSION,'HEAD');
  assert.equal(head.status,200);
  assert.equal((await head.arrayBuffer()).byteLength,0);
  assert.equal(reads.length,n);
  assert.equal((await hit(env,'/city/no-such-tile.bin')).status,404);
  assert.equal((await hit(env,'/city%2fmeta.json')).status,400);
});

test('actual city package metadata, terrain and physics are readable',{skip:!actualArchive},async()=>{
  const meta=await hit(env,'/city/meta.json');
  const raw=Buffer.from(await meta.arrayBuffer());
  const m=JSON.parse(meta.headers.get('content-encoding')==='gzip'?gunzipSync(raw):raw);
  assert.equal(m.v,VERSION);
  assert.equal(m.terrainPilot.status,'audited pilot');
  for(const name of ['height.bin','pilot-height.bin','physics.json','places.json','shapes.json','DATA_NOTICE.md']){
    const res=await hit(env,'/city/'+name+'?v='+VERSION);
    assert.equal(res.status,200);
    const content=Buffer.from(await res.arrayBuffer());
    const decoded=res.headers.get('content-encoding')==='gzip'?gunzipSync(content):content;
    assert.ok(decoded.length>0);
    if(name.endsWith('.json'))assert.ok(JSON.parse(decoded));
  }
});
