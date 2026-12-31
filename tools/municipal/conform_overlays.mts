/** Offline LBT2 projection with the same decoder/geometry logic as the renderer.
 * node --experimental-strip-types tools/municipal/conform_overlays.mts FIXED_CITY SOURCE_CITY
 */
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {gunzipSync,gzipSync} from 'node:zlib';
import {decodeTile,type Sections} from '../../web/src/engine/codec.ts';
import {LandSurface,conformOverlay,extractLanes,packLanes,unpackLanes,type SurfacePart,type OverlaySource} from '../../web/src/engine/road-mesh.ts';
const root=process.argv[2],source=process.argv[3];if(!root||!source)throw Error('Expected fixed and source city directories');
const meta=JSON.parse(readFileSync(join(root,'meta.json'),'utf8'));
const pilot=process.argv.includes('--pilot');
if((pilot?meta.terrainPilot?.status:meta.surfaceAudit?.status)!=='base rebuilt')throw Error('Expected rebuilt base archive');
function path(dir:string,kind:string,x:number,y:number){return join(dir,kind,x+'_'+y+'.bin.gz')}
function decode(file:string){const b=gunzipSync(readFileSync(file));return decodeTile(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength));}
function save(file:string,head:any,s:Sections){
 const chunks:Buffer[]=[],sections:Record<string,unknown>={};let offset=0;
 for(const [k,a] of Object.entries(s)){
   if(!a?.length)continue;
   const c=k==='lp'?11:k.endsWith('i')?1:4;
   const w=a.BYTES_PER_ELEMENT,n=a.length/c;if(!Number.isInteger(n))throw Error(k+' invalid width');
   const type=a instanceof Int16Array?'i2':a instanceof Uint8Array?'u1':a instanceof Uint16Array?'u2':'u4';
   const b=Buffer.alloc(a.length*w);
   for(let j=0;j<c;j++){
     let v=0;
     for(let i=0;i<n;i++){
       const value=a[i*c+j],d0=value-v;v=value;
       if(type==='u1'){b[j*n+i]=d0&255;continue;}
       const d=w===2?(d0<<16)>>16:d0|0,z=((d<<1)^(d>>31))>>>0;
       for(let plane=0;plane<w;plane++)b[(j*w+plane)*n+i]=(z>>>(8*plane))&255;
     }
   }
   sections[k]=[offset,a.length,type,c];chunks.push(b);offset+=b.length;const padding=(4-b.length%4)%4;if(padding){chunks.push(Buffer.alloc(padding));offset+=padding;}
 }
 const h=Buffer.from(JSON.stringify({...head,s:sections})),pad=Buffer.alloc((4-h.length%4)%4,32),prefix=Buffer.alloc(8);
 prefix.write('LBT2');prefix.writeUInt32LE(h.length+pad.length,4);
 writeFileSync(file,gzipSync(Buffer.concat([prefix,h,pad,...chunks]),{level:6}));
}
const stats:Record<string,any>={};
for(const kind of ['g','f']){
 const size=kind==='g'?1000:4000, cache=new Map<string,Sections|null>(),surfaces=new Map<string,LandSurface>();
 function raw(x:number,y:number){const k=x+','+y;if(cache.has(k))return cache.get(k);const p=path(source,kind,x,y),s=existsSync(p)?decode(p).s:null;cache.set(k,s);if(cache.size>30)cache.delete(cache.keys().next().value!);return s;}
 function surface(x:number,y:number,s?:Sections){const k=x+','+y;if(surfaces.has(k))return surfaces.get(k)!;const p=path(root,kind,x,y),v=new LandSurface(s??(existsSync(p)?decode(p).s:{}));surfaces.set(k,v);if(surfaces.size>18)surfaces.delete(surfaces.keys().next().value!);return v;}
 let count=0,faces=0,input=0,lanes=0;
 const keys=pilot?meta.terrainPilot[kind==='g'?'near':'far']:meta.tiles[kind];
 for(const [x,y] of keys){
   const file=path(root,kind,x,y),{head,s}=decode(file),land=surface(x,y,s);
   const sources:OverlaySource[]=[],parts:SurfacePart[]=[];
   for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
     const p=raw(x+dx,y+dy);
     if(p)sources.push({s:p,dx:dx*size,dz:-dy*size});
     if(kind==='g'&&p)parts.push({dx:dx*size,dz:-dy*size,land:surface(x+dx,y+dy)});
   }
   if(kind==='g'){
     const o=raw(x,y)??{},at=extractLanes(o.op,o.oa,o.oi,parts),bridge=extractLanes(s.sp,s.sa,s.si,null);
     // Retain the existing bridge lanes from the verified archive; regenerate
     // at-grade lanes with the *new* base. The raw bridge deck identifies
     // the original bridge paths rather than flattening them to terrain.
     for(let j=0;j<at.length;j+=11){at[j+1]+=.125;at[j+4]+=.125;}
     let elevated=bridge;
     if(pilot && s.lp){
       // Bridge lanes were separately baked and are already collision-aligned.
       // Match their horizontal coordinates to the source bridge lanes.
       const rawBridge=extractLanes(o.sp,o.sa,o.si,null),ids=new Set<string>();
       for(let j=0;j<rawBridge.length;j+=11)ids.add([rawBridge[j],rawBridge[j+2],rawBridge[j+3],rawBridge[j+5]].map(v=>Math.round(v*16)).join(','));
       const previous=unpackLanes(s.lp),keep:number[]=[];
       for(let j=0;j<previous.length;j+=11)if(ids.has([previous[j],previous[j+2],previous[j+3],previous[j+5]].map(v=>Math.round(v*16)).join(',')))keep.push(...previous.slice(j,j+11));
       if(keep.length)elevated=Float32Array.from(keep);
     }
     const t=new Float32Array(at.length+elevated.length);t.set(at);t.set(elevated,at.length);s.lp=packLanes(t);lanes+=t.length/11;
   }
   const result=conformOverlay(sources,land,size/2);
   delete s.op;delete s.oa;delete s.oi;
   if(result.oi.length)Object.assign(s,{op:result.op,oa:result.oa,oi:result.oi});
   head.surfaceConforming=1;save(file,head,s);faces+=result.output;input+=result.input;count++;
   if(count%25===0||count===keys.length)console.log(kind,count,'/',keys.length,'faces',faces,'lanes',lanes);
 }
 stats[kind]={tiles:count,faces,input,lanes};
}
const report=pilot?meta.terrainPilot:meta.surfaceAudit;report.overlay=stats;report.status='overlay baked';
const b=Buffer.from(JSON.stringify(meta));writeFileSync(join(root,'meta.json'),b);writeFileSync(join(root,'meta.json.gz'),gzipSync(b));
console.log(stats);
