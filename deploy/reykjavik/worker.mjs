/**
 * Private Phase 9 edge preview. Every request, including static assets, goes
 * through the authentication guard. No municipal data is publicly exposed.
 * The entire tar is never loaded into memory: R2 range reads stream a member.
 */
const VERSION = '16ca8093d8';
const SHA256 = '39a662faf817c14d452c5c536ee2f9cc959d24618e65d2fbfd1e9dae02cf14ae';
const ARCHIVE = `releases/${VERSION}/city.tar`;
const INDEX = `releases/${VERSION}/index.json`;
const SIZE = 148725760;
const SECURITY = {
  'cache-control':'private, no-store',
  'x-content-type-options':'nosniff',
  'referrer-policy':'no-referrer',
  'x-robots-tag':'noindex, nofollow',
  'x-frame-options':'DENY',
  'content-security-policy':"default-src 'self'; script-src 'self'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'none'"
};
function reply(message,status=200,extra={}) {
  return new Response(message,{status,headers:{...SECURITY,'content-type':'text/plain;charset=utf-8',...extra}});
}
function json(data,status=200) {
  return new Response(JSON.stringify(data),{status,headers:{...SECURITY,'content-type':'application/json;charset=utf-8'}});
}
function equal(a,b) { // compare hashes in constant-length loop, not raw secrets
  const x=new Uint8Array(a), y=new Uint8Array(b);let diff=0;
  for(let i=0;i<x.length;i++) diff|=x[i]^y[i];
  return diff===0;
}
async function authenticated(request,env) {
  const password=env.PREVIEW_PASSWORD;
  if(typeof password!=='string'||password.length<24)return false;
  const header=request.headers.get('authorization')||'';
  if(!header.startsWith('Basic ')||header.length>2048)return false;
  let given;try{given=atob(header.slice(6))}catch{return false}
  const e=new TextEncoder();
  const [a,b]=await Promise.all([crypto.subtle.digest('SHA-256',e.encode(given)),crypto.subtle.digest('SHA-256',e.encode('preview:'+password))]);
  return equal(a,b);
}
// Cache only a validated index, not the archive. A deployment pins the version.
let cached = null, inFlight = null;
async function getIndex(bucket) {
  if(cached)return cached;
  if(!inFlight)inFlight=(async()=>{
    const [obj,archive]=await Promise.all([bucket.get(INDEX),bucket.head(ARCHIVE)]);
    if(!obj||!archive||archive.size!==SIZE)throw new Error('Release objects not ready');
    const data=await obj.json();
    if(data.format!==1||data.version!==VERSION||data.sha256!==SHA256||data.archiveBytes!==SIZE||!data.files||typeof data.files!=='object')throw new Error('Release index mismatch');
    for(const [key,entry] of Object.entries(data.files)){
      if(!/^city\/[A-Za-z0-9_./-]+$/.test(key)||key.split('/').some(x=>x==='..'||x==='.')||
        !Number.isSafeInteger(entry.offset)||!Number.isSafeInteger(entry.length)||entry.offset<0||entry.length<0||
        entry.offset+entry.length>SIZE||typeof entry.gzip!=='boolean'||typeof entry.type!=='string')throw new Error('Invalid index entry');
    }
    cached=data;return data;
  })().finally(()=>{inFlight=null});
  return inFlight;
}
function cleanPath(url) {
  // URL normalizes dot segments already; never allow an encoded slash or backslash.
  if(/%2f|%5c|%00/i.test(url.pathname))return null;
  try {
    const path=decodeURIComponent(url.pathname);
    if(path.includes('\\')||path.includes('\0')||path.split('/').some(x=>x==='..'||x==='.')||path.startsWith('//'))return null;
    return path;
  } catch {return null}
}
async function serveCity(request,url,path,env) {
  let data;try{data=await getIndex(env.CITY_DATA)}catch{return reply('The pinned Reykjavík release is not available yet.',503)}
  const key=path.slice(1), entry=Object.hasOwn(data.files,key)?data.files[key]:undefined;
  if(!entry)return reply('City asset not found',404);
  const v=url.searchParams.get('v');
  if(v && (/^city\/(?:[gfbmlt]\/|(?:height|pilot-height|shore|physics|places|shapes|scheduled)\.)/.test(key)) && v!==VERSION)return reply('City release version mismatch',409);
  // Individual assets are private; local browser cache only. Never write private
  // responses to the shared edge cache or cache an unauthenticated response.
  const headers=new Headers({...SECURITY,'content-type':entry.type,'content-length':String(entry.length),'accept-ranges':'none'});
  if(v===VERSION){headers.set('cache-control','private, max-age=86400, immutable');headers.set('vary','Authorization');}
  if(entry.gzip)headers.set('content-encoding','gzip');
  if(request.method==='HEAD')return new Response(null,{headers});
  if(entry.length===0)return new Response(null,{headers});
  const obj=await env.CITY_DATA.get(ARCHIVE,{range:{offset:entry.offset,length:entry.length}});
  if(!obj||!obj.body)return reply('City tile unavailable',503);
  // Manual gzip encoding is intentional: these are already gzip-compressed LBT2/LBH2 files.
  return new Response(obj.body,{headers,encodeBody:'manual'});
}
export default {
  async fetch(request,env) {
    if(!env.PREVIEW_PASSWORD || env.PREVIEW_PASSWORD.length<24)return reply('Private preview not configured.',503);
    if(!await authenticated(request,env))return reply('Private Reykjavík preview',401,{'www-authenticate':'Basic realm="Precious Reykjavik preview", charset="UTF-8"'});
    const u=new URL(request.url), path=cleanPath(u);
    if(!path)return reply('Invalid path',400);
    if(request.method!=='GET'&&request.method!=='HEAD')return reply('Method not allowed',405,{'allow':'GET, HEAD'});
    if(path==='/api/health'){
      try{await getIndex(env.CITY_DATA);return json({status:'ready',mode:'private-preview',city:VERSION,live:false})}catch{return json({status:'missing-data',mode:'private-preview',city:VERSION,live:false},503)}
    }
    if(path==='/api/capabilities')return json({mode:'private-preview',live:false,history:false,city:VERSION});
    if(path==='/api/history/range')return json({from:0,to:0,frames:0});
    if(path.startsWith('/api/'))return json({error:'Live data backend is not connected in this preview.'},503);
    if(path.startsWith('/city/'))return serveCity(request,u,path,env);
    const response=await env.ASSETS.fetch(request);
    const headers=new Headers(response.headers);
    for(const [k,v] of Object.entries(SECURITY))headers.set(k,v);
    // Only versioned Vite assets can be reused by this authenticated browser.
    // Keep HTML, errors and mutable paths no-store; never use shared cache.
    if(response.status===200 && /^\/assets\/[A-Za-z0-9_.-]+-[A-Za-z0-9_-]{8,}\.(?:js|css|woff2?|png|webp|svg)$/i.test(path)){
      headers.set('cache-control','private, max-age=86400, immutable');
      headers.append('vary','Authorization');
    }
    return new Response(response.body,{status:response.status,headers});
  }
};
