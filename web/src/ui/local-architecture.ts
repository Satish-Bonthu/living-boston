/** Local architecture alignment: assets stay in this browser's memory. Never used by builds. */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { Engine } from '../engine/engine.ts';
import { decodeTile } from '../engine/codec.ts';
import { inspectGLB, matchBuildingRun, MAX_MODEL_BYTES, MAX_TRIANGLES, type Replacement } from '../engine/architecture-import.ts';
import { h } from './dom.ts';
import { toLat,toLon } from '../../../shared/geo.ts';
import './local-architecture.css';

type Target=NonNullable<ReturnType<Engine['city']['pick']>>;
type Mode='baseline'|'outline'|'lifted'|'replace';
interface Asset {root:THREE.Group;center:THREE.Vector3;dimensions:THREE.Vector3;triangles:number;images:number;name:string;meshes:THREE.Mesh[];materials:Map<THREE.Mesh,THREE.Material|THREE.Material[]>}
interface Active {mesh:THREE.Mesh;replacement:Replacement}
function dispose(root:THREE.Object3D){const gs=new Set<THREE.BufferGeometry>(),ms=new Set<THREE.Material>(),ts=new Set<THREE.Texture>(),images=new Set<ImageBitmap>();root.traverse(o=>{if(!(o instanceof THREE.Mesh))return;gs.add(o.geometry);for(const m of Array.isArray(o.material)?o.material:[o.material]){ms.add(m);for(const t of Object.values(m))if(t instanceof THREE.Texture){ts.add(t);if(typeof ImageBitmap!=='undefined'&&t.image instanceof ImageBitmap)images.add(t.image);}}});for(const t of ts)t.dispose();for(const im of images)im.close();for(const m of ms)m.dispose();for(const g of gs)g.dispose();}
function assetFrom(root:THREE.Group,name:string,images:number):Asset{
  root.updateMatrixWorld(true);const box=new THREE.Box3().setFromObject(root,true),dimensions=box.getSize(new THREE.Vector3()),center=box.getCenter(new THREE.Vector3());center.y=box.min.y;
  if(![...dimensions.toArray(),...center.toArray()].every(Number.isFinite)||dimensions.x<.05||dimensions.y<.05||dimensions.z<.05||Math.max(...dimensions.toArray())>1000)throw Error('Model bounds are invalid or outside 0.05–1000 m. Export in metres.');
  let triangles=0,texturePixels=0;const meshes:THREE.Mesh[]=[],materials=new Map<THREE.Mesh,THREE.Material|THREE.Material[]>(),textures=new Set<THREE.Texture>();
  root.traverse(o=>{if(!(o instanceof THREE.Mesh))return;meshes.push(o);materials.set(o,o.material);triangles+=(o.geometry.index?.count??o.geometry.getAttribute('position')?.count??0)/3;for(const mat of Array.isArray(o.material)?o.material:[o.material])for(const t of Object.values(mat))if(t instanceof THREE.Texture)textures.add(t);});
  for(const t of textures){const img=t.image as {width?:number;height?:number}|undefined,w=img?.width??0,h=img?.height??0;if(!w||!h||w>4096||h>4096)throw Error('Texture dimensions must be at most 4096 × 4096.');texturePixels+=w*h;}
  if(texturePixels>24e6||meshes.length>600||triangles>MAX_TRIANGLES||!triangles)throw Error('Model exceeds the local geometry or texture budget.');
  return {root,center,dimensions,triangles,images,name,meshes,materials};
}
function synthetic():THREE.Group{
  const g=new THREE.Group();const box=(w:number,h:number,d:number,x:number,y:number,z:number,color:number)=>{const m=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),new THREE.MeshStandardMaterial({color,roughness:.72}));m.position.set(x,y,z);g.add(m);};
  box(12,8,9,0,4,0,0xb58965);box(12.5,.4,9.5,0,8.2,0,0x42515a);box(3,2.6,.15,0,1.3,4.52,0x343e44);
  for(const z of [-4.52,4.52])for(const x of [-4,0,4]){box(1.45,1.7,.16,x,5.6,z,0x334b58);box(1.65,.16,.24,x,4.65,z,0xf0e7d1);}
  return g;
}
/** We modify just an existing fixed-size index buffer, preserving its GPU identity and exact original contents. */
function writeIndex(mesh:THREE.Mesh,replacement:Replacement,filtered:boolean){
  const index=mesh.geometry.index;if(!index||index.count!==replacement.original.length)throw Error('Loaded tile topology changed.');
  const src=filtered?replacement.filtered:replacement.original;
  // Original buffers release the CPU copy after upload. Replace the CPU copy but not the BufferAttribute.
  index.array=src.slice();index.onUpload(function(this:THREE.BufferAttribute){(this as any).array=null;});index.needsUpdate=true;
  mesh.geometry.setDrawRange(0,filtered?replacement.count:replacement.original.length);
}
export class LocalArchitecture {
  private panel!:HTMLElement;private status=h('p',{class:'la-status',role:'status','aria-live':'polite'},'Select a building, then import a local model.');
  private chosen=h('p',{class:'la-selected'},'No building selected');private details=h('p',{class:'la-detail'},'No model loaded');private ready=h('p',{class:'la-detail'},'Replacement not checked.');
  private target:Target|null=null;private asset:Asset|null=null;private replacement:Replacement|null=null;private active:Active|null=null;private mode:Mode='baseline';private armed=false;private job=0;private importJob=0;
  private group=new THREE.Group();private modelPivot=new THREE.Group();private outline=new THREE.MeshBasicMaterial({color:0x7ce7ef,wireframe:true,transparent:true,opacity:.55,depthTest:false,depthWrite:false});
  private hemi=new THREE.HemisphereLight(0xd8edff,0x897665,1.8);private sun=new THREE.DirectionalLight(0xfff2dd,2.4);private opened=false;
  private scale=h('input',{type:'number',value:'1',min:.05,max:20,step:.01});private az=h('input',{type:'number',value:'0',min:-360,max:360,step:1});private east=h('input',{type:'number',value:'0',min:-100,max:100,step:.1});private south=h('input',{type:'number',value:'0',min:-100,max:100,step:.1});private up=h('input',{type:'number',value:'0',min:-25,max:25,step:.1});
  private modeState=h('p',{class:'la-detail'},'Original city geometry.');
  private modeSelect=h('select',{'aria-label':'Comparison mode'},...([['baseline','Original city'],['outline','Alignment wireframe'],['lifted','Textured model · lifted'],['replace','Replace if verified']] as const).map(([v,n])=>h('option',{value:v},n)));
  private check=h('input',{type:'checkbox'});private input=h('input',{type:'file',accept:'.glb,model/gltf-binary',disabled:true});
  private pickButton=h('button',{type:'button'},'Select building on map');
  constructor(private en:Engine){
    if(!['127.0.0.1','localhost','[::1]'].includes(location.hostname))return;
    this.group.name='local-architecture';this.group.visible=false;this.group.add(this.modelPivot);en.scene.add(this.group);this.sun.position.set(-200,400,200);en.scene.add(this.hemi,this.sun);this.hemi.visible=this.sun.visible=false;
    this.panel=h('section',{class:'la-panel',hidden:true,'aria-label':'Local architecture lab'},h('div',{class:'la-top'},h('div',{},h('h2',{},'Architecture Lab'),h('span',{},'Local only · illustrative geometry')),h('button',{type:'button',class:'la-close','aria-label':'Close lab',onclick:()=>this.close()},'×')),this.pickButton,this.chosen,h('label',{class:'la-confirm'},this.check,'I have the right to test this model locally.'),this.input,h('button',{type:'button',onclick:()=>this.demo()},'Use synthetic test model'),this.details,h('label',{class:'la-mode'},'Comparison',this.modeSelect),this.modeState,h('div',{class:'la-grid'},...([[this.scale,'Scale'],[this.az,'Rotation °'],[this.east,'East offset m'],[this.south,'South offset m'],[this.up,'Height offset m']] as const).map(([input,label])=>h('label',{},label,input))),h('div',{class:'la-actions'},h('button',{type:'button',onclick:()=>this.fit()},'Fit reference width'),h('button',{type:'button',onclick:()=>this.fly()},'Focus building'),h('button',{type:'button',onclick:()=>this.clearModel()},'Remove model')),this.ready,this.status,h('small',{},'Only one confidently matched near-tile building can be replaced. No data is uploaded or saved; physics grids remain unchanged.'));
    const toggle=h('button',{class:'la-launch',type:'button',onclick:()=>{if(this.opened)this.close();else{this.opened=true;this.panel.hidden=false;}}},'Architecture Lab');document.body.append(toggle,this.panel);
    this.check.addEventListener('change',()=>{this.input.disabled=!this.check.checked;if(!this.check.checked)this.clearModel();});this.input.addEventListener('change',()=>{const f=this.input.files?.[0];this.input.value='';if(f&&this.check.checked)void this.load(f);});this.pickButton.addEventListener('click',()=>{this.armed=!this.armed;this.pickButton.textContent=this.armed?'Click a building…':'Select building on map';this.status.textContent=this.armed?'Zoom in and click the target building.':'Selection cancelled.';});
    this.modeSelect.addEventListener('change',()=>{this.mode=this.modeSelect.value as Mode;this.update();});for(const i of [this.scale,this.az,this.east,this.south,this.up])i.addEventListener('input',()=>this.update());
    en.canvas.addEventListener('click',e=>{if(!this.armed||!this.opened||en.rig.wasDrag)return;e.stopImmediatePropagation();if(en.mpp>5){this.status.textContent='Zoom in further to select a full-detail building.';return;}const b=en.city.pick(en.rig.ray(e.clientX,e.clientY));if(!b){this.status.textContent='No building hit. Try again.';return;}this.armed=false;this.pickButton.textContent='Select building on map';void this.select(b);},true);
    en.onFrame.push(()=>{if(this.opened)this.update();});
  }
  private close(){this.opened=false;this.armed=false;this.panel.hidden=true;this.pickButton.textContent='Select building on map';this.restore();this.group.visible=false;this.hemi.visible=this.sun.visible=false;}
  private restore(){if(!this.active)return;try{writeIndex(this.active.mesh,this.active.replacement,false);}catch{/* discarded tile does not need restoration */}this.active=null;this.en.sDirty=true;}
  private async select(b:Target){this.restore();this.target=b;this.replacement=null;const job=++this.job;this.chosen.textContent=`${b.name||'Selected building'} · ${toLat(b.z).toFixed(6)}, ${toLon(b.x).toFixed(6)} · ${(b.top-b.base).toFixed(1)} m modelled height`;this.ready.textContent='Checking exact building topology…';this.status.textContent='Target anchored to existing model base.';const id=/^b(-?\d+_-?\d+):(\d+)$/.exec(b.id);if(!id){this.ready.textContent='No eligible full-detail record.';return;}try{const r=await fetch(`/city/b/${id[1]}.bin?v=${encodeURIComponent(this.en.city.version)}`);if(!r.ok)throw Error('Tile unavailable.');const {head,s}=decodeTile(await r.arrayBuffer());const result=matchBuildingRun(s,+id[2],head.q??16);if(job!==this.job)return;this.replacement=result;this.ready.textContent=result?`Exact near-tile match · ${result.removedTriangles.toLocaleString()} original triangles. Zoom close for replacement.`:'Ambiguous or multipart building: use alignment or lifted preview; the original remains.';}catch(e){if(job===this.job)this.ready.textContent='Topology check unavailable: '+String(e);}this.update();}
  private clearModel(){++this.importJob;this.restore();if(this.asset){this.restoreMaterials();this.modelPivot.remove(this.asset.root);dispose(this.asset.root);this.asset=null;}this.group.visible=false;this.hemi.visible=this.sun.visible=false;this.details.textContent='No model loaded';this.status.textContent='Model removed from memory.';}
  private restoreMaterials(){if(this.asset)for(const [m,material] of this.asset.materials)m.material=material;}
  private install(a:Asset){this.clearModel();this.asset=a;this.modelPivot.add(a.root);a.root.position.sub(a.center);this.details.textContent=`${a.name} · ${a.triangles.toLocaleString()} triangles · ${a.dimensions.toArray().map(v=>v.toFixed(1)).join(' × ')} m · ${a.images} embedded images`;this.status.textContent='Model loaded from memory. Select a target and adjust orientation.';this.mode='outline';this.modeSelect.value=this.mode;this.update();}
  private demo(){const g=synthetic();try{this.install(assetFrom(g,'Synthetic test building (not real Reykjavík)',0));}catch(e){dispose(g);this.status.textContent=String(e);}}
  private async load(file:File){const job=++this.importJob;let root:THREE.Group|null=null;this.status.textContent='Inspecting model locally…';try{if(file.size>MAX_MODEL_BYTES||!file.name.toLowerCase().endsWith('.glb'))throw Error('Choose a self-contained GLB under 30 MiB.');const buffer=await file.arrayBuffer(),meta=inspectGLB(buffer);const manager=new THREE.LoadingManager();manager.setURLModifier(url=>{if(url.startsWith('blob:')||url.startsWith('data:'))return url;throw Error('Network model resources are disabled.');});const gltf=await new GLTFLoader(manager).parseAsync(buffer,'');root=gltf.scene;if(job!==this.importJob){dispose(root);return;}const a=assetFrom(root,file.name,meta.images);this.install(a);root=null;}catch(e){if(root)dispose(root);if(job===this.importJob)this.status.textContent='Rejected: '+(e instanceof Error?e.message:String(e));}}
  private fit(){if(!this.asset||!this.target)return;const [x0,z0,x1,z1]=this.target.box;const width=Math.max(x1-x0,z1-z0),actual=Math.max(this.asset.dimensions.x,this.asset.dimensions.z);this.scale.value=String(Math.max(.05,Math.min(20,width/actual)).toFixed(3));this.update();}
  private fly(){if(this.target)this.en.rig.flyTo({x:this.target.x,z:this.target.z,dist:Math.max(260,4*Math.max(this.target.box[2]-this.target.box[0],this.target.box[3]-this.target.box[1])),tilt:43});}
  private value(el:HTMLInputElement,fallback:number){const n=el.valueAsNumber;return Number.isFinite(n)?Math.max(+el.min,Math.min(+el.max,n)):fallback;}
  private update(){if(!this.opened||!this.asset||!this.target){this.restore();this.group.visible=false;this.hemi.visible=this.sun.visible=false;this.modeState.textContent='Select a target and load a model first.';return;}const a=this.asset,b=this.target;const mode=this.mode,s=this.value(this.scale,1),yaw=THREE.MathUtils.degToRad(this.value(this.az,0)),dx=this.value(this.east,0),dz=this.value(this.south,0),dy=this.value(this.up,0);
    const visibleMesh=mode==='replace'&&this.replacement&&this.en.mpp<2?this.en.city.localArchitectureMesh(b.id):null;
    if(this.active&&this.active.mesh!==visibleMesh)this.restore();
    if(visibleMesh&&!this.active&&this.replacement){try{writeIndex(visibleMesh,this.replacement,true);this.active={mesh:visibleMesh,replacement:this.replacement};this.en.sDirty=true;}catch{/* alignment remains available */}}
    const active=!!this.active;const state=mode==='replace'?(active?'Replacement active · original geometry can be restored.':'Replacement inactive · zoom closer or select an unambiguous target.'):mode==='lifted'?'Lifted above the original for visual inspection.':mode==='outline'?'Wireframe alignment · original geometry retained.':'Original city geometry.';if(this.modeState.textContent!==state)this.modeState.textContent=state;const show=mode==='outline'||mode==='lifted'||(mode==='replace'&&active);this.group.visible=show;this.hemi.visible=this.sun.visible=show&&mode!=='outline';
    if(mode==='outline'){for(const m of a.meshes)m.material=this.outline;}else this.restoreMaterials();
    this.group.position.set(b.x+dx,b.base+dy+(mode==='lifted'?Math.max(5,b.top-b.base+5):0),b.z+dz);this.group.rotation.y=yaw;this.group.scale.setScalar(s);this.group.updateMatrixWorld(true);
    // The original near tile is preserved if the renderer falls back to mid/far LOD, or the lab closes.
  }
}
