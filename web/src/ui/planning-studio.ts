import * as THREE from 'three';
import {U} from '../engine/env.ts';
import {chooseRaster,planPixel,type PlanManifest,type PlanRaster,type PlanZone,type PlanProject} from '../engine/planning-data.ts';
import type {Engine,Appearance} from '../engine/engine.ts';
import type {App} from './app.ts';
import type {BuildingLens} from './building-lens.ts';
import type {PhysicsLab} from './physics-lab.ts';
import {h} from './dom.ts';

type LoadedRaster=PlanRaster&{pixels:Uint8ClampedArray;texture:THREE.DataTexture};
const tex=(data:Uint8Array|Uint8ClampedArray,w:number,h:number)=>{
  const t=new THREE.DataTexture(data,w,h,THREE.RGBAFormat);
  t.colorSpace=THREE.NoColorSpace;t.minFilter=t.magFilter=THREE.NearestFilter;
  t.generateMipmaps=false;t.flipY=false;t.needsUpdate=true;return t;
};
async function loadRaster(r:PlanRaster):Promise<LoadedRaster>{
  const res=await fetch('/planning/'+r.file);if(!res.ok)throw Error('Planning raster unavailable');
  const image=await createImageBitmap(await res.blob(),{colorSpaceConversion:'none',premultiplyAlpha:'none'});
  try{
    if(image.width!==r.width||image.height!==r.height)throw Error('Planning raster dimensions mismatch');
    const c=document.createElement('canvas');c.width=r.width;c.height=r.height;
    const ctx=c.getContext('2d',{willReadFrequently:true})!;ctx.drawImage(image,0,0);
    const pixels=ctx.getImageData(0,0,r.width,r.height).data;
    return {...r,pixels,texture:tex(pixels,r.width,r.height)};
  }finally{image.close();}
}
const format=(n:number)=>n.toLocaleString('en-GB',{maximumFractionDigits:2});
const row=(key:string,value:string|number|null|undefined)=>value===''||value==null?null:h('div',{class:'plan-row'},h('span',{},key),h('strong',{},String(value)));
const sourceLink=(name:string,url:string)=>h('a',{href:url,target:'_blank',rel:'noopener noreferrer'},name);

export class PlanningStudio{
  active=false;ready=false;mode=3;filter=-1;building=true;
  manifest:PlanManifest|null=null;rasters:LoadedRaster[]=[];zone:PlanZone|null=null;project:PlanProject|null=null;
  private loading:Promise<void>|null=null;private error='';private drawer:HTMLElement|null=null;
  private previous:Appearance|null=null;private emptySelection=false;
  constructor(private en:Engine,private app:App,private lens:BuildingLens|null,private physics:PhysicsLab|null){
    app.planningPanel=el=>this.open(el);app.planningClosed=()=>this.close();
  }
  private async ensure(){
    if(this.ready)return;if(this.loading)return this.loading;
    this.loading=(async()=>{
      try{
        const res=await fetch('/planning/manifest.json');if(!res.ok)throw Error('Planning snapshot unavailable');
        const m:PlanManifest=await res.json();if(m.version!==1||!m.rasters.length||!m.zones.length)throw Error('Unsupported planning snapshot');
        const available=m.rasters.filter(r=>Math.max(r.width,r.height)<=this.en.r.capabilities.maxTextureSize).sort((a,b)=>b.step-a.step);
        if(!available.length)throw Error('GPU texture limit below planning raster resolution');
        const coarse=await loadRaster(available[0]);this.rasters=[coarse];
        if(available[1])try{this.rasters.push(await loadRaster(available[1]));}catch{ /* region view remains available */ }
        const pal=new Uint8Array(1024*4),cats=new Map(m.categories.map(c=>[c.id,c]));
        for(const q of m.zones){
          const cat=cats.get(q.category);if(!cat)continue;
          const col=new THREE.Color(cat.color),i=q.id*4;
          pal[i]=Math.round(col.r*255);pal[i+1]=Math.round(col.g*255);pal[i+2]=Math.round(col.b*255);pal[i+3]=cat.id;
        }
        U.uPlanPalette.value=tex(pal,1024,1);
        U.uPlanCoarseTex.value=coarse.texture;U.uPlanCoarseBox.value.set(coarse.x,coarse.z,coarse.width*coarse.step,coarse.height*coarse.step);
        const fine=this.rasters[1];U.uPlanFine.value=fine?1:0;
        U.uPlanFineTex.value=(fine??coarse).texture;
        if(fine)U.uPlanFineBox.value.set(fine.x,fine.z,fine.width*fine.step,fine.height*fine.step);
        this.manifest=m;this.ready=true;this.error='';
      }catch(e){this.error=e instanceof Error?e.message:String(e);}
      finally{this.loading=null;this.sync();this.refresh();}
    })();
    return this.loading;
  }
  private open(el:HTMLElement){
    this.drawer=el;this.active=true;this.previous=this.en.appearance;
    this.app.select(null);this.lens?.set(false);
    if(this.en.analysisLook)void this.physics?.setMode('off');
    this.en.setAppearance('model',false);this.sync();this.refresh();void this.ensure();
  }
  private close(){
    this.active=false;this.drawer=null;U.uPlanMode.value=0;
    if(this.previous&&this.en.appearance==='model')this.en.setAppearance(this.previous,false);
    this.previous=null;
  }
  private sync(){
    U.uPlanMode.value=this.ready&&this.active?this.mode:0;U.uPlanFilter.value=this.filter;
    U.uPlanZone.value=this.zone?.id??0;U.uPlanProject.value=this.project?.id??0;U.uPlanBuilding.value=this.building?1:0;
  }
  private refresh(){if(this.active&&this.drawer)this.render(this.drawer);}
  private setMode(mode:number){this.mode=mode;this.zone=null;this.project=null;this.emptySelection=false;this.sync();this.refresh();}
  private fly(center:[number,number],area:number){this.en.rig.flyTo({x:center[0],z:center[1],dist:Math.max(350,Math.min(4200,Math.sqrt(area*10000)*4)),tilt:63});}
  private pickProject(id:number){
    this.project=this.manifest?.projects.find(p=>p.id===id)??null;this.zone=null;this.emptySelection=false;
    if(this.project){if(this.mode===1)this.mode=3;this.fly(this.project.center,this.project.areaHa);}
    this.sync();this.refresh();
  }
  onMapClick(e:MouseEvent){
    if(!this.active)return false;if(!this.ready)return true;
    const ray=this.en.rig.ray(e.clientX,e.clientY);
    const hit=this.en.mpp<5?this.en.city.pick(ray):null;
    const p=hit?.point??this.en.city.ground(ray);
    if(!p)return true;
    this.selectAt(p.x,p.z);return true;
  }
  selectAt(x:number,z:number){
    if(!this.manifest)return;
    const r=chooseRaster(this.rasters,x,z),p=r?planPixel(r,r.pixels,x,z):{zone:0,project:0};
    this.zone=this.mode!==2?this.manifest.zones.find(q=>q.id===p.zone)??null:null;
    if(this.zone&&this.filter>=0&&this.zone.category!==this.filter)this.zone=null;
    this.project=this.mode!==1?this.manifest.projects.find(q=>q.id===p.project)??null:null;
    this.emptySelection=!this.zone&&!this.project;this.sync();this.refresh();
  }
  private render(el:HTMLElement){
    const header=h('div',{class:'plan-heading'},h('div',{},h('p',{class:'kick'},'64° North / city planning'),h('h2',{},'Urban Planning'),h('p',{},'Reykjavík 2040')),h('button',{class:'plan-exit',onclick:()=>this.app.close(),'aria-label':'Exit urban planning'},'×'));
    if(!this.ready||!this.manifest){el.replaceChildren(header,h('p',{role:'status',class:'quiet'},this.error?'Unable to load: '+this.error:'Loading municipal planning snapshot…'),...(this.error?[h('button',{class:'plan-action',onclick:()=>void this.ensure()},'Retry')]:[]));return;}
    const m=this.manifest;
    const choice=(name:string,mode:number)=>h('button',{class:this.mode===mode?'on':'','aria-pressed':String(this.mode===mode),onclick:()=>this.setMode(mode)},name);
    const counts=new Map<number,number>();for(const z of m.zones)counts.set(z.category,(counts.get(z.category)??0)+1);
    const cats=m.categories.filter(c=>counts.has(c.id));
    const category=m.categories.find(c=>c.id===this.zone?.category);
    const filter=h('select',{'aria-label':'Land-use category',onchange:(e:Event)=>{this.filter=Number((e.target as HTMLSelectElement).value);this.zone=null;this.sync();this.refresh();}},
      h('option',{value:-1,selected:this.filter===-1},'All land-use categories'),...cats.map(c=>h('option',{value:c.id,selected:this.filter===c.id},c.name+' · '+(counts.get(c.id)??0))));
    const options=[...m.projects].sort((a,b)=>a.name.localeCompare(b.name,'is')||a.id-b.id);
    const search=h('select',{'aria-label':'Housing development project',onchange:(e:Event)=>this.pickProject(Number((e.target as HTMLSelectElement).value))},
      h('option',{value:0,selected:!this.project},'Choose a project…'),...options.map(p=>h('option',{value:p.id,selected:this.project?.id===p.id},p.name)));
    const project=this.project,zone=this.zone;
    const details=h('section',{class:'plan-detail','aria-live':'polite'},
      project?h('div',{class:'plan-detail-card project'},h('p',{class:'kick'},'Housing-development record'),h('h3',{},project.name),
        row('Dwellings (source)',project.units==null?'Not reported':format(project.units)),row('Status (Icelandic)',project.status||'Not reported'),
        row('Estimated completion',project.completion||'Not reported'),row('District',project.district),row('Polygon area (approx.)',format(project.areaHa)+' ha'),
        h('button',{class:'plan-action',onclick:()=>this.fly(project.center,project.areaHa)},'Focus project')):null,
      zone?h('div',{class:'plan-detail-card',style:'--plan-swatch:'+(category?.color??'#999')},h('p',{class:'kick'},'Land-use policy · '+(zone.code||category?.code||'')),
        h('h3',{},zone.name||category?.name||'Land-use area'),row('Category',category?.name),row('Official category',category?.label),row('Area (approx.)',format(zone.areaHa)+' ha'),
        h('button',{class:'plan-action',onclick:()=>this.fly(zone.center,zone.areaHa)},'Focus zone')):null,
      !project&&!zone?h('p',{class:'quiet'},this.emptySelection?'No visible planning record at this location.':'Click a colored area or choose a project to inspect the municipal record.'):null);
    el.replaceChildren(header,
      h('div',{class:'plan-stats'},h('div',{},h('strong',{},format(m.zones.length)),h('span',{},'Land-use polygons')),h('div',{},h('strong',{},format(m.projects.length)),h('span',{},'Housing records'))),
      h('div',{class:'chips plan-modes'},choice('Land use',1),choice('Housing',2),choice('Both',3)),
      h('label',{class:'plan-label'},h('span',{},'Tint existing buildings'),h('input',{type:'checkbox',checked:this.building,onchange:(e:Event)=>{this.building=(e.target as HTMLInputElement).checked;this.sync();}})),
      this.mode!==2?h('div',{class:'plan-control'},h('label',{},'Land-use palette'),filter,h('div',{class:'plan-legend'},...cats.filter(c=>this.filter<0||c.id===this.filter).map(c=>h('button',{title:c.label,onclick:()=>{this.filter=this.filter===c.id?-1:c.id;this.zone=null;this.sync();this.refresh();}},h('i',{style:'background:'+c.color}),h('span',{},c.name))))):h('div',{}),
      this.mode!==1?h('div',{class:'plan-control'},h('label',{},h('i',{class:'project-dot'}),'Housing development'),search,h('small',{},'Orange marks source polygons; yellow highlights selection. Includes different project stages, not only proposed construction.')):h('div',{}),
      details,
      h('button',{class:'plan-action plan-overview',onclick:()=>this.en.rig.flyTo({x:2150,z:700,dist:14500,tilt:70,az:0})},'City planning overview'),
      h('div',{class:'plan-sources'},h('strong',{},m.credit),h('small',{},'Snapshot '+m.captured+' · '+(this.rasters.length>1?'4 m city / 16 m region':'16 m region')+' grid. Illustrative, not parcel-accurate. Land-use policy is not actual building use. Not a legal planning map.'),...m.sources.map(s=>h('div',{},sourceLink(s.name,s.url),' · ',sourceLink('terms',s.license))),sourceLink('Official planning viewer','https://borgarvefsja.reykjavik.is/skipulagssja/')));
  }
}
