/** Local-only model preflight and deterministic selection of a single baked building. */
export const MAX_MODEL_BYTES=30*1024*1024;
export const MAX_TRIANGLES=200_000;
// A facade may have many small photo textures; decoded-pixel and byte budgets remain unchanged.
export const MAX_IMAGES=48;
const JSON_CHUNK=0x4e4f534a, BIN_CHUNK=0x004e4942;
const supported=new Set(['KHR_materials_unlit','KHR_materials_clearcoat','KHR_materials_ior','KHR_materials_transmission','KHR_materials_specular','KHR_materials_sheen','KHR_materials_emissive_strength','KHR_texture_transform','KHR_mesh_quantization','KHR_materials_volume','KHR_materials_iridescence','KHR_materials_anisotropy','KHR_materials_dispersion','KHR_materials_diffuse_transmission','KHR_materials_pbrSpecularGlossiness']);
/** Disallow all URI dependencies, including URL-bearing extension fields. Never resolve a remote resource. */
export function inspectGLB(buffer:ArrayBuffer):{triangles:number;images:number}{
  if(buffer.byteLength<20||buffer.byteLength>MAX_MODEL_BYTES)throw Error('Expected a self-contained GLB between 20 bytes and 30 MiB.');
  const d=new DataView(buffer);
  if(d.getUint32(0,true)!==0x46546c67||d.getUint32(4,true)!==2||d.getUint32(8,true)!==buffer.byteLength)throw Error('Not a valid GLB version 2.');
  let at=12,json:any=null,bin=0;
  while(at<buffer.byteLength){if(at+8>buffer.byteLength)throw Error('Incomplete GLB chunk.');const n=d.getUint32(at,true),t=d.getUint32(at+4,true);at+=8;if(n%4||at+n>buffer.byteLength)throw Error('Invalid GLB chunk.');if(t===JSON_CHUNK&&json===null&&at===20){json=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(new Uint8Array(buffer,at,n)));}else if(t===BIN_CHUNK&&bin===0&&json){bin=n;}else throw Error('Unexpected GLB chunk.');at+=n;}
  if(!json||json.asset?.version!=='2.0'||!bin||!Array.isArray(json.buffers)||json.buffers.length!==1||!Number.isSafeInteger(json.buffers[0].byteLength)||json.buffers[0].byteLength>bin||json.buffers[0].byteLength<1)throw Error('GLB must contain its own binary buffer.');
  const stack=[json];let fields=0;
  while(stack.length){const v=stack.pop();if(!v||typeof v!=='object')continue;for(const [k,x] of Object.entries(v)){if(++fields>500_000)throw Error('Model metadata too large.');if(typeof x==='string'&&/^(?:uri|url)$/i.test(k))throw Error('External resource or URI is not allowed.');if(x&&typeof x==='object')stack.push(x);}}
  for(const e of [...(json.extensionsUsed??[]),...(json.extensionsRequired??[])])if(!supported.has(e))throw Error('Unsupported extension '+e+'; export a plain GLB without external decoders.');
  if(json.animations?.length||json.skins?.length)throw Error('Static architectural meshes only.');
  const accessors=json.accessors??[],views=json.bufferViews??[],images=json.images??[];
  if(!Array.isArray(accessors)||!Array.isArray(views)||!Array.isArray(images)||images.length>MAX_IMAGES||accessors.length>3000||views.length>3000)throw Error('Model resource limit exceeded.');
  for(const v of views){const offset=v.byteOffset??0;if(v.buffer!==0||!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(v.byteLength)||v.byteLength<0||offset+v.byteLength>json.buffers[0].byteLength)throw Error('Invalid binary resource range.');}
  for(const i of images)if(!Number.isSafeInteger(i.bufferView)||!views[i.bufferView]||!['image/png','image/jpeg','image/webp'].includes(i.mimeType))throw Error('Images must be embedded PNG, JPEG or WebP.');
  for(const a of accessors)if(!Number.isSafeInteger(a.count)||a.count<0||a.count>1_000_000||a.sparse)throw Error('Unsupported or excessive accessor.');
  const nodes=json.nodes??[],meshes=json.meshes??[];
  if(!Array.isArray(nodes)||!Array.isArray(meshes)||nodes.length>1500||meshes.length>500)throw Error('Excessive scene complexity.');
  let triangles=0,visited=0;
  // Count instanced occurrences, not just unique meshes. Detect cycles before handing the file to the loader.
  const counts=meshes.map((m:any)=>{let n=0;for(const p of m.primitives??[]){if((p.mode??4)!==4||p.targets?.length)throw Error('Only static triangle meshes are supported.');const count=accessors[p.indices??p.attributes?.POSITION]?.count;if(!Number.isSafeInteger(count)||count<=0||count%3)throw Error('Invalid triangle index or vertex count.');n+=count/3;}return n;});
  const walk=(i:number,path:Set<number>)=>{if(!Number.isSafeInteger(i)||!nodes[i]||path.has(i)||path.size>100||++visited>3000)throw Error('Invalid or excessive node hierarchy.');const n=nodes[i];if(n.mesh!==undefined){if(!Number.isSafeInteger(n.mesh)||counts[n.mesh]===undefined)throw Error('Invalid mesh reference.');triangles+=counts[n.mesh];if(triangles>MAX_TRIANGLES)throw Error('Model exceeds 200,000 triangles.');}const next=new Set(path).add(i);for(const child of n.children??[])walk(child,next);};
  for(const s of json.scenes??[])for(const root of s.nodes??[])walk(root,new Set());
  if(!triangles)throw Error('No static triangles found.');return {triangles,images:images.length};
}
export type BuildingIndex=Uint16Array|Uint32Array;
export interface Replacement {original:BuildingIndex;filtered:BuildingIndex;count:number;removedTriangles:number}
/** Mirrors the baker's record/run match: never remove a whole tile or clip neighbouring geometry.
 * The full-resolution near tile is the only layer replaced. Complex or ambiguous records stay intact. */
export function matchBuildingRun(s:Record<string,any>,record:number,q=16):Replacement|null{
  const {p,a,sem,i,info}=s;if(!(p instanceof Int16Array)||!(a instanceof Uint8Array)||!(sem instanceof Uint8Array)||!(i instanceof Uint16Array||i instanceof Uint32Array)||!(info instanceof Int16Array)||p.length!==a.length||p.length!==sem.length||p.length%4||i.length%3||info.length%7||!Number.isInteger(record)||record<0||record>=info.length/7||!(q>0))return null;
  const target=Array.from(info.subarray(record*7,record*7+6),v=>v/4);const tolerance=.6;
  const equalRecord=(b:number[])=>[0,1,2,3,5].every(k=>Math.abs(target[k]-b[k])<tolerance);
  for(let k=0;k<info.length;k+=7)if(k!==record*7&&equalRecord(Array.from(info.subarray(k,k+6),v=>v/4)))return null;
  const n=p.length/4;let start=0,hit:[number,number]|null=null;
  const inspect=(lo:number,hi:number)=>{let xmin=Infinity,xmax=-Infinity,nmin=Infinity,nmax=-Infinity,ymax=-Infinity;for(let j=lo;j<hi;j++){const k=j*4,x=p[k]/q,north=-p[k+2]/q,y=p[k+1]/q;xmin=Math.min(xmin,x);xmax=Math.max(xmax,x);nmin=Math.min(nmin,north);nmax=Math.max(nmax,north);ymax=Math.max(ymax,y);}return equalRecord([xmin,nmin,xmax,nmax,0,ymax]);};
  for(let j=1;j<=n;j++){let cut=j===n;for(let c=0;!cut&&c<4;c++)cut=a[j*4+c]!==a[(j-1)*4+c]||sem[j*4+c]!==sem[(j-1)*4+c];if(cut){if(inspect(start,j)){if(hit)return null;hit=[start,j];}start=j;}}
  if(!hit)return null;const [lo,hi]=hit;const inside=(v:number)=>v>=lo&&v<hi;const filtered=i.slice();let count=0,removed=0;
  for(let k=0;k<i.length;k+=3){const v=[i[k],i[k+1],i[k+2]];if(v.some(x=>x>=n))return null;const m=v.filter(inside).length;if(m===3){removed++;continue;}if(m!==0)return null;filtered.set(v,count);count+=3;}
  if(!removed)return null;return {original:i,filtered,count,removedTriangles:removed};
}
