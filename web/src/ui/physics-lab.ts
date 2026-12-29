import * as THREE from 'three';
import type {Engine} from '../engine/engine.ts';
import type {App} from './app.ts';
import type {Clock} from './clock.ts';
import {h} from './dom.ts';
import {acousticField,cellAt,cellPosition,nearestOpen,parsePhysicsGrid,solid,solveWindBasis,windComponents,type District,type WindBasis,type AcousticField} from '../engine/urban-physics.ts';

import {cfdComponents,exposureField,fieldStats,makeHorizon,parseCFD,parseClimate,solarField,windRose,type CFDData,type Climate,type SolarHorizon,type SolarMode} from '../engine/urban-analysis.ts';
import {toLat,toLon} from '../../../shared/geo.ts';
import {streamlines,isolines,type GridPoint} from '../engine/field-visuals.ts';
type Mode='off'|'wind'|'sound'|'exposure'|'solar'|'cfd';
const windColors=['#223a72','#22598a','#168b9b','#65bca0','#dfd17b','#f5bc57'];
const exposureColors=['#233763','#2f668e','#409b9b','#a6ca8e','#f0d386','#d47a45','#9b354d'];
const solarColors=['#181b46','#4c4489','#4676b4','#6bc4c0','#f4d575','#ff9d4d'];
const soundColors=['#263774','#4269c6','#24c0b9','#a5db69','#ffcf55','#ed5147'];
const ramp=(colors:string[],v:number)=>{const f=Math.min(1,Math.max(0,v))*(colors.length-1),i=Math.min(colors.length-2,Math.floor(f));return new THREE.Color(colors[i]).lerp(new THREE.Color(colors[i+1]),f-i);};

/** Independent physics lab; all fields are educational estimates, not measured or validated predictions. */
export class PhysicsLab{
  mode:Mode='off';districts:District[]=[];district:District|null=null;private loading:Promise<boolean>|null=null;private opened=false;private dataError='';private status='';private fallback=false;private probe=-1;
  private source=-1;private from=225;private speed=8;private frequency=500;private reference=85;private sourceHeight=2;private receiverHeight=1.5;private screening=true;
  private opacity=.96;private vectors=false;private tracers=false;private linesOn=true;private contoursOn=false;private paths:GridPoint[][]=[];private contourPaths:ReturnType<typeof isolines>=[];private planView=false;private arm:'probe'|'source'|null=null;private notice='';private reading='';private loadingBasis=false;private token=0;
  private climate:Climate|null=null;private exposureThreshold=8;private exposureScale=20;private horizons=new Map<string,SolarHorizon>();private sunMode:SolarMode='day';private roof=false;private sunDate=new Date().getUTCFullYear()+'-06-21';private sunHour=13;private solarMax=24;private solarInfo='';private imported=new Map<string,CFDData>();private cfdIndex=0;private cfdField:ReturnType<typeof cfdComponents>|null=null;
  private field:Float32Array|null=null;private fieldLo=0;private fieldHi=1;private colors=windColors;private units='m/s';private plotTitle='Wind speed';private metrics=h('div',{class:'physics-metrics'});private planLegend=h('div',{class:'physics-plan-legend'});private origin='';private planExpanded=false;
  private basis=new Map<string,WindBasis>();private currentWind:ReturnType<typeof windComponents>|null=null;private currentSound:AcousticField|null=null;
  private surface=new THREE.Mesh(new THREE.BufferGeometry(),new THREE.MeshBasicMaterial({vertexColors:true,transparent:true,opacity:.96,side:THREE.DoubleSide,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2}));
  private arrows=new THREE.LineSegments(new THREE.BufferGeometry(),new THREE.LineBasicMaterial({color:0xebfaff,transparent:true,opacity:.94,depthWrite:false}));
  private streamMesh=new THREE.LineSegments(new THREE.BufferGeometry(),new THREE.LineBasicMaterial({color:0xe9faf7,transparent:true,opacity:.72,depthWrite:false}));
  private contourMesh=new THREE.LineSegments(new THREE.BufferGeometry(),new THREE.LineBasicMaterial({color:0xf6ffff,transparent:true,opacity:.44,depthWrite:false}));
  private trails=new THREE.LineSegments(new THREE.BufferGeometry(),new THREE.LineBasicMaterial({color:0xffffff,transparent:true,opacity:.86,depthWrite:false}));
  private sourceMark=new THREE.Mesh(new THREE.SphereGeometry(4,12,8),new THREE.MeshBasicMaterial({color:0xffe49c,depthTest:false}));
  private probeMark=new THREE.Mesh(new THREE.SphereGeometry(3.5,12,8),new THREE.MeshBasicMaterial({color:0xffffff,depthTest:false}));
  private particles: {x:number;z:number}[]=[];private trailData=new Float32Array(550*6);private panel:HTMLElement|null=null;private pendingFrame=0;
  private plan=h('canvas',{class:'physics-plan',width:440,height:440,'aria-label':'Top-down modelled physics field; click an open cell to probe'});
  private hud=h('section',{class:'physics-hud',hidden:true,'aria-label':'Physics field legend'});
  constructor(private en:Engine,private app:App,private clock:Clock){
    for(const [obj,order] of [[this.surface,24],[this.contourMesh,25],[this.streamMesh,25],[this.arrows,25],[this.trails,26],[this.sourceMark,27],[this.probeMark,27]] as const){obj.renderOrder=order;obj.visible=false;obj.frustumCulled=false;en.scene.add(obj);}
    this.trails.geometry.setAttribute('position',new THREE.BufferAttribute(this.trailData,3).setUsage(THREE.DynamicDrawUsage));
    this.plan.addEventListener('click',e=>{const d=this.district;if(!d||!this.surface.visible)return;const r=this.plan.getBoundingClientRect(),i=Math.min(d.n-1,Math.max(0,Math.floor((e.clientX-r.left)/r.width*d.n))),j=Math.min(d.n-1,Math.max(0,Math.floor((e.clientY-r.top)/r.height*d.n)));this.inspect(j*d.n+i);});
    app.physicsPanel=el=>{this.panel=el;const first=!this.opened;this.opened=true;this.render(el);if(first)void this.setMode('wind');else if(!this.districts.length)void this.ensure().then(()=>this.refreshPanel());};
    app.root.append(this.hud);en.onFrame.push(dt=>this.animate(dt));
  }
  private refreshPanel(){if(this.panel?.isConnected&&this.panel.classList.contains('d-physics')&&!this.panel.hidden)this.render(this.panel);}
  private async ensure():Promise<boolean>{
    if(this.districts.length)return true;
    if(!this.loading){
      this.dataError='';this.status='Loading study areas…';this.refreshPanel();
      this.loading=(async()=>{try{
        const r=await fetch('/city/physics.json?v='+this.en.city.version,{cache:'no-store',signal:AbortSignal.timeout(15000)});
        if(!r.ok)throw Error('HTTP '+r.status);
        this.districts=parsePhysicsGrid(await r.json());this.selectDistrict(this.districts[0],false);this.status='Study grid loaded';return true;
      }catch(e){this.dataError='Physics grid unavailable: '+(e instanceof Error?e.message:String(e))+'. Check that TILES_DIR points to the extracted Phase 3 archive containing city/physics.json.';this.status='';return false;}
      finally{this.loading=null;this.refreshPanel();this.refreshHud();}})();
    }
    return this.loading;
  }
  private centre(){
    const d=this.district;if(!d)return;
    const centre=cellPosition(d,Math.floor(d.n*d.n/2)),canvas=this.en.canvas,w=Math.max(1,canvas.clientWidth),h=Math.max(1,canvas.clientHeight);
    // Leave enough room for the drawer. North-up near-overhead view, snap (not a slow flight).
    const drawer=this.panel&&!this.panel.hidden&&w>=760?Math.min(this.panel.getBoundingClientRect().width+28,w*.49):0;
    const ratio=Math.max(.35,Math.min(1,(w-drawer)/h));
    const fov=Math.min(this.en.rig.cam.fov,this.en.city.detail?28:20);
    const dist=Math.max(1000,d.n*d.step*1.20/(2*Math.tan(fov*Math.PI/360)*ratio));
    const shift=drawer>0?dist*Math.tan(fov*Math.PI/360)*drawer/h:0;
    this.en.rig.follow=null;this.en.rig.drift=0;
    this.en.rig.snap({x:centre.x+shift,z:centre.z,dist,az:0,tilt:this.planView?84:65});
  }
  private selectDistrict(d:District,fly=true){
    this.district=d;this.cfdIndex=0;const c=cellPosition(d,Math.floor(d.n*d.n/2));this.source=nearestOpen(d,c.x,c.z);this.reading='';this.probe=-1;this.probeMark.visible=false;this.arm=null;this.particles=[];
    if(fly){this.centre();if(this.mode!=='off')void this.calculate();}
  }
  async setMode(mode:Mode){
    const id=++this.token;this.mode=mode;this.en.setAnalysisLook(mode!=='off');this.field=null;this.arm=null;this.reading='';this.probe=-1;this.probeMark.visible=false;this.surface.visible=false;this.streamMesh.visible=false;this.contourMesh.visible=false;this.paths=[];this.contourPaths=[];this.arrows.visible=false;this.trails.visible=false;this.sourceMark.visible=false;this.notice='';this.status='';this.loadingBasis=false;
    if(mode==='off'){this.refreshHud();this.refreshPanel();return;}
    this.status='Preparing simulation…';this.refreshHud();this.refreshPanel();
    if(!await this.ensure()||id!==this.token||this.mode!==mode||!this.district){this.refreshPanel();this.refreshHud();return;}
    this.centre();await this.calculate();
  }
  private async solve(d:District):Promise<WindBasis>{
    const found=this.basis.get(d.id);if(found)return found;
    let basis:WindBasis;
    try{
      basis=await new Promise<WindBasis>((resolve,reject)=>{
        const w=new Worker(new URL('../engine/wind.worker.ts',import.meta.url),{type:'module'});
        const timer=window.setTimeout(()=>finish(undefined,new Error('Worker timeout')),d.step<8?90000:18000);
        const finish=(value?:WindBasis,error?:Error)=>{window.clearTimeout(timer);w.terminate();if(value)resolve(value);else reject(error??new Error('Wind worker failed'));};
        w.onmessage=e=>finish(e.data.basis,e.data.error?new Error(e.data.error):undefined);
        w.onerror=()=>finish(undefined,new Error('Wind worker failed'));w.onmessageerror=()=>finish(undefined,new Error('Wind worker message failed'));
        w.postMessage({id:1,district:d});
      });
    }catch(e){
      if(d.step<8)throw new Error('High-detail wind worker unavailable or timed out. Choose an 8 m grid.');
      this.fallback=true;this.status='Worker unavailable — solving on main thread…';this.refreshHud();this.refreshPanel();
      await new Promise<void>(resolve=>window.setTimeout(resolve,0));basis=solveWindBasis(d);
    }
    this.basis.set(d.id,basis);return basis;
  }
  private async loadClimate(){
    if(this.climate)return;
    const r=await fetch('/physics/wind-climate.json',{signal:AbortSignal.timeout(15000)});
    if(!r.ok)throw Error('Climate data unavailable (HTTP '+r.status+')');
    this.climate=parseClimate(await r.json());
  }
  private async horizon(d:District,roofs:boolean){
    const key=d.id+':'+roofs,found=this.horizons.get(key);if(found)return found;
    let result:SolarHorizon;
    try{result=await new Promise<SolarHorizon>((resolve,reject)=>{
      const worker=new Worker(new URL('../engine/solar.worker.ts',import.meta.url),{type:'module'});
      const end=(value?:SolarHorizon)=>{clearTimeout(timer);worker.terminate();value?resolve(value):reject(Error('Solar horizon worker failed'));};
      const timer=window.setTimeout(()=>end(),d.step<8?90000:25000);
      worker.onmessage=e=>end(e.data.horizon);worker.onerror=()=>end();worker.onmessageerror=()=>end();worker.postMessage({district:d,roofs});
    });}catch{if(d.step<8)throw new Error('High-detail solar worker unavailable or timed out. Choose an 8 m grid.');result=makeHorizon(d,roofs);}
    this.horizons.set(key,result);return result;
  }
  private async calculate(){
    const d=this.district;if(!d||this.mode==='off')return;const id=++this.token,mode=this.mode,roofs=this.roof;
    this.surface.visible=false;this.streamMesh.visible=false;this.contourMesh.visible=false;this.paths=[];this.contourPaths=[];this.arrows.visible=false;this.trails.visible=false;this.sourceMark.visible=false;this.field=null;
    try{
      if(mode==='wind'||mode==='exposure'){
        this.loadingBasis=!this.basis.has(d.id);this.status=this.loadingBasis?'Solving masked potential-flow field…':'Preparing wind analysis…';this.refreshHud();this.refreshPanel();
        await this.solve(d);if(mode==='exposure'){this.status='Loading regional 2021–2025 wind climate…';this.refreshHud();this.refreshPanel();await this.loadClimate();}
        this.loadingBasis=false;
      }else if(mode==='solar'){
        this.status='Tracing local building and terrain horizons…';this.refreshHud();this.refreshPanel();
        await this.horizon(d,roofs);
      }else if(mode==='cfd'&&!this.imported.has(d.id)){
        this.status='Import your sampled CFD results for this study area.';this.refreshHud();this.refreshPanel();return;
      }
      if(id!==this.token||this.mode!==mode||this.district!==d)return;
      this.notice='';this.status='';this.draw();
    }catch(e){if(id===this.token){this.status='';this.notice='Analysis failed: '+(e instanceof Error?e.message:String(e));this.loadingBasis=false;this.refreshHud();}}
    this.refreshPanel();
  }
  private scheduleDraw(){if(this.pendingFrame)return;this.pendingFrame=requestAnimationFrame(()=>{this.pendingFrame=0;try{this.draw();}catch(e){this.notice=String(e);this.refreshHud();}});}
  private display(field:Float32Array,lo:number,hi:number,colors:string[],title:string,units:string,origin:string){
    this.field=field;this.fieldLo=lo;this.fieldHi=Math.max(hi,lo+.01);this.colors=colors;this.plotTitle=title;this.units=units;this.origin=origin;
    this.paint(field,lo,this.fieldHi,colors);this.updateMetrics();this.paintPlan();
    if(this.probe>=0&&Number.isFinite(field[this.probe]))this.readProbe(this.probe);
  }
  private draw(){
    const d=this.district;if(!d||this.mode==='off')return;
    this.arrows.visible=false;this.trails.visible=false;this.streamMesh.visible=false;this.contourMesh.visible=false;this.sourceMark.visible=false;this.currentWind=null;this.currentSound=null;this.cfdField=null;
    if(this.mode==='wind'){
      const b=this.basis.get(d.id);if(!b)return;
      this.currentWind=windComponents(b,this.from,this.speed);const mag=this.currentWind.mag.slice();for(let k=0;k<mag.length;k++)if(solid(d,k))mag[k]=NaN;
      this.display(mag,0,this.speed*2,windColors,'Wind speed','m/s','2D masked potential flow · imposed reference wind');
      this.drawArrows();if(!this.particles.length)this.seedParticles();this.trails.visible=this.tracers;this.status=this.fallback?'Wind field ready · CPU fallback':'Wind field ready';
    }else if(this.mode==='exposure'){
      const b=this.basis.get(d.id),c=this.climate;if(!b||!c)return;
      this.display(exposureField(d,b,c,this.exposureThreshold),0,this.exposureScale,exposureColors,'Wind exceedance','%','ERA5 regional 10 m wind · 16 sectors · potential-flow speed ratio');
      this.status='5-year screening field ready';
    }else if(this.mode==='solar'){
      const h=this.horizons.get(d.id+':'+this.roof);if(!h)return;
      const utc=Date.parse(this.sunDate+'T00:00:00Z')+this.sunHour*3600000;if(!Number.isFinite(utc))return;
      const centre=cellPosition(d,Math.floor(d.n*d.n/2)),f=solarField(d,h,this.sunMode,utc,toLat(centre.z),toLon(centre.x));
      this.solarMax=this.sunMode==='instant'?1:Math.max(1,f.unobstructed);
      this.solarInfo=this.sunMode==='instant'?'Sun elevation '+f.sun.altitude.toFixed(1)+'° · azimuth '+f.sun.azimuth.toFixed(0)+'°':'Unobstructed geometric sun: '+f.unobstructed.toFixed(1)+' h';
      this.display(f.values,0,this.solarMax,solarColors,this.sunMode==='instant'?'Direct sun / shade':'Potential direct sun hours',this.sunMode==='instant'?'sun':'h','Local DSM horizon · geometric sun · no cloud or irradiance model');
      this.status='Solar field ready';
    }else if(this.mode==='cfd'){
      const f=this.imported.get(d.id),c=f?.cases[this.cfdIndex];if(!f||!c)return;
      const v=this.cfdField=cfdComponents(d,c);
      this.display(v.mag,0,c.referenceMps*2,windColors,'Imported velocity magnitude','m/s',f.label+' · '+f.solver+' · '+f.heightM+' m AGL');
      this.status='Imported CFD case displayed (not independently validated)';
    }else{
      this.currentSound=acousticField(d,{source:this.source,reference:this.reference,frequency:this.frequency,sourceHeight:this.sourceHeight,receiverHeight:this.receiverHeight,screening:this.screening});
      this.display(this.currentSound.levels,35,95,soundColors,'Sound level','dB','Ideal source · single-edge screening · not measured');
      if(this.source>=0){const p=cellPosition(d,this.source);this.sourceMark.position.set(p.x,this.en.city.height(p.x,p.z)+8,p.z);this.sourceMark.visible=true;}this.status='Acoustic field ready';
    }
    this.drawGuides();this.refreshHud();this.paintPlan();
  }
  private paint(field:Float32Array,lo:number,hi:number,colors:string[]){
    const d=this.district!;const p:number[]=[],c:number[]=[],half=d.step/2;
    const pal=Array.from({length:256},(_,i)=>ramp(colors,i/255));
    const continuous=this.mode!=='solar'||this.sunMode!=='instant';
    for(let k=0;k<field.length;k++){if(!Number.isFinite(field[k]))continue;
      const q=cellPosition(d,k),height=this.mode==='solar'&&this.roof?d.building[k]:this.mode==='cfd'?(this.imported.get(d.id)?.heightM??0):0,i=k%d.n,j=Math.floor(k/d.n);
      const corners=[[-1,-1],[1,-1],[1,1],[-1,1]],center=[0,0];
      for(let edge=0;edge<4;edge++)for(const [u,v] of [center,corners[edge],corners[(edge+1)%4]]){
        const x=q.x+half*u,z=q.z+half*v;let val=field[k],count=1,alpha=1;
        if(continuous&&(u||v)){
          // Adjacent invalid cells do not supply a sample; attenuate colour at
          // the display boundary only, without widening the fluid domain.
          for(const [di,dj] of [[u,0],[0,v],[u,v]]){
            const a=i+di,b=j+dj;if(a<0||a>=d.n||b<0||b>=d.n)continue;
            const m=b*d.n+a;if(Number.isFinite(field[m])){val+=field[m];count++;}else alpha-=.12;
          }
        }
        const color=pal[Math.max(0,Math.min(255,Math.round(255*(val/count-lo)/(hi-lo))))];
        p.push(x,Math.max(this.en.city.height(x,z),d.ground[k])+height+4.5,z);c.push(color.r,color.g,color.b,alpha);
      }
    }
    if(!p.length)throw Error('No valid receiver cells');this.surface.geometry.dispose();this.surface.geometry=new THREE.BufferGeometry().setAttribute('position',new THREE.Float32BufferAttribute(p,3)).setAttribute('color',new THREE.Float32BufferAttribute(c,4));this.surface.visible=true;
  }
  private drawGuides(){
    const d=this.district,field=this.field;if(!d||!field)return;
    const velocity=this.mode==='wind'?this.currentWind:this.mode==='cfd'?this.cfdField:null;
    this.paths=velocity&&this.linesOn?streamlines(d,velocity):[];
    const continuous=this.mode!=='solar'||this.sunMode!=='instant',levels=Array.from({length:4},(_,i)=>this.fieldLo+(this.fieldHi-this.fieldLo)*(i+1)/5);
    this.contourPaths=this.contoursOn&&continuous?isolines(d,field,levels):[];
    const w=(q:GridPoint)=>{const x=d.x0+q[0]*d.step,z=d.z0+q[1]*d.step,k=cellAt(d,x,z),ground=k>=0?d.ground[k]:0,extra=this.mode==='solar'&&this.roof&&k>=0?d.building[k]:this.mode==='cfd'?(this.imported.get(d.id)?.heightM??0):0;return [x,Math.max(this.en.city.height(x,z),ground)+extra+5.2,z];};
    const a:number[]=[],b:number[]=[];
    for(const p of this.paths){for(let i=1;i<p.length;i++)a.push(...w(p[i-1]),...w(p[i]));
      // A few directional arrowheads at separated arc-length positions.
      for(let i=18;i+1<p.length;i+=60){const q=p[i],r=p[i+1],dx=r[0]-q[0],dz=r[1]-q[1],m=Math.hypot(dx,dz);if(m<1e-6)continue;const ux=dx/m,uz=dz/m,l=.46,t=.24;
        const left:GridPoint=[q[0]-ux*l-uz*t,q[1]-uz*l+ux*t],right:GridPoint=[q[0]-ux*l+uz*t,q[1]-uz*l-ux*t];const kl=cellAt(d,d.x0+left[0]*d.step,d.z0+left[1]*d.step),kr=cellAt(d,d.x0+right[0]*d.step,d.z0+right[1]*d.step);if(kl<0||kr<0||solid(d,kl)||solid(d,kr))continue;a.push(...w(q),...w(left),...w(q),...w(right));}
    }
    for(const l of this.contourPaths)for(const seg of l.segments)b.push(...w(seg[0]),...w(seg[1]));
    for(const [mesh,data]of [[this.streamMesh,a],[this.contourMesh,b]] as const){mesh.geometry.dispose();mesh.geometry=new THREE.BufferGeometry().setAttribute('position',new THREE.Float32BufferAttribute(data,3));mesh.visible=data.length>0&&this.surface.visible;}
  }
  private updateMetrics(){
    if(!this.field)return;const a=fieldStats(this.field),unit=this.units==='sun'?'':this.units;
    const format=(v:number)=>this.units==='sun'?(v*100).toFixed(0)+'%':v.toFixed(this.units==='h'&&this.sunMode==='year'?0:1)+(unit==='%'?'%':' '+unit);
    this.metrics.replaceChildren(...[['Mean',format(a.mean)],['P95',format(a.p95)],['Max',format(a.max)]].map(([label,value])=>h('div',{},h('small',{},label),h('b',{},value))));
    this.planLegend.replaceChildren(h('div',{class:'physics-legend-title'},h('strong',{},this.plotTitle),h('small',{},this.district!.step+' m grid')),h('div',{class:'physics-ramp',style:'background:linear-gradient(90deg,'+this.colors.join(',')+')'}),h('div',{class:'physics-ticks'},h('span',{},this.units==='sun'?'Shade':this.fieldLo.toFixed(0)),this.units==='sun'?null:h('span',{},((this.fieldLo+this.fieldHi)/2).toFixed(this.fieldHi<20?1:0)),h('span',{},this.units==='sun'?'Direct sun':this.fieldHi.toFixed(0)+(this.field&&this.field.some(v=>v>this.fieldHi)?'+':'')+' '+this.units)));
  }
  private paintPlan(){
    const d=this.district,ctx=this.plan.getContext('2d');if(!d||!ctx)return;
    const w=this.plan.width,h=this.plan.height,dx=w/d.n,dy=h/d.n;
    const field=this.field;
    ctx.fillStyle='#dfe4e3';ctx.fillRect(0,0,w,h);if(!field||!this.surface.visible)return;
    const colors=this.colors,lo=this.fieldLo,hi=this.fieldHi;
    const palette=Array.from({length:256},(_,i)=>ramp(colors,i/255).getHex());
    // Mask-aware bilinear display. Keep the cell's solid/open topology and exact probe samples.
    const im=ctx.createImageData(w,h),p=im.data,n=d.n,continuous=this.mode!=='solar'||this.sunMode!=='instant';
    for(let py=0;py<h;py++)for(let px=0;px<w;px++){
      const x=(px+.5)/dx,y=(py+.5)/dy,k=Math.min(n-1,Math.floor(y))*n+Math.min(n-1,Math.floor(x));let v=field[k],color=0xdfe4e3;
      if(Number.isFinite(v)){
        if(continuous){const gx=x-.5,gy=y-.5,ix=Math.floor(gx),iy=Math.floor(gy);let sum=0,weight=0;
          for(let j=0;j<=1;j++)for(let i=0;i<=1;i++){const a=ix+i,b=iy+j;if(a<0||a>=n||b<0||b>=n)continue;const q=field[b*n+a],wt=(1-Math.abs(gx-a))*(1-Math.abs(gy-b));if(Number.isFinite(q)){sum+=q*wt;weight+=wt;}}
          if(weight>0)v=sum/weight;
        }
        color=palette[Math.max(0,Math.min(255,Math.round(255*(v-lo)/(hi-lo))))];
      }
      const j=(py*w+px)*4;p[j]=color>>16;p[j+1]=(color>>8)&255;p[j+2]=color&255;p[j+3]=255;
    }
    ctx.putImageData(im,0,0);
    ctx.strokeStyle='rgba(237,255,251,.74)';ctx.lineWidth=1.1;ctx.beginPath();
    for(const line of this.paths){if(!line.length)continue;ctx.moveTo((line[0][0]+.5)*dx,(line[0][1]+.5)*dy);for(const q of line.slice(1))ctx.lineTo((q[0]+.5)*dx,(q[1]+.5)*dy);}ctx.stroke();
    ctx.strokeStyle='rgba(245,255,255,.52)';ctx.lineWidth=.85;ctx.beginPath();for(const line of this.contourPaths)for(const [a,b]of line.segments){ctx.moveTo((a[0]+.5)*dx,(a[1]+.5)*dy);ctx.lineTo((b[0]+.5)*dx,(b[1]+.5)*dy);}ctx.stroke();
    if(this.mode==='wind'&&this.currentWind&&this.vectors){const wind=this.currentWind;ctx.strokeStyle='#efffff';ctx.lineWidth=.8;ctx.beginPath();
      for(let j=3;j<d.n-2;j+=7)for(let i=3;i<d.n-2;i+=7){const k=j*d.n+i,m=wind.mag[k];if(solid(d,k)||m<.05)continue;const x=(i+.5)*dx,y=(j+.5)*dy,l=Math.min(7,3+m/this.speed*3),a=Math.atan2(wind.z[k],wind.x[k]),ex=x+l*Math.cos(a),ey=y+l*Math.sin(a);ctx.moveTo(x,y);ctx.lineTo(ex,ey);ctx.lineTo(ex-2.8*Math.cos(a-.55),ey-2.8*Math.sin(a-.55));ctx.moveTo(ex,ey);ctx.lineTo(ex-2.8*Math.cos(a+.55),ey-2.8*Math.sin(a+.55));}ctx.stroke();}
    const marker=(k:number,color:string)=>{if(k<0)return;ctx.beginPath();ctx.arc((k%d.n+.5)*dx,(Math.floor(k/d.n)+.5)*dy,4,0,Math.PI*2);ctx.fillStyle=color;ctx.fill();ctx.strokeStyle='#10202e';ctx.lineWidth=1.5;ctx.stroke();};
    if(this.mode==='sound')marker(this.source,'#ffe49c');marker(this.probe,'#fff');
  }
  private drawArrows(){
    const d=this.district!,w=this.currentWind!;const p:number[]=[];
    for(let j=2;j<d.n-2;j+=4)for(let i=2;i<d.n-2;i+=4){
      const k=j*d.n+i,m=w.mag[k];if(solid(d,k)||m<.05)continue;
      const q=cellPosition(d,k),f=Math.min(19,m/this.speed*13)/m,ex=q.x+w.x[k]*f,ez=q.z+w.z[k]*f,y=this.en.city.height(q.x,q.z)+6;
      const angle=Math.atan2(w.z[k],w.x[k]),l=3.4;
      p.push(q.x,y,q.z,ex,y,ez,ex,y,ez,ex-l*Math.cos(angle-.5),y,ez-l*Math.sin(angle-.5),ex,y,ez,ex-l*Math.cos(angle+.5),y,ez-l*Math.sin(angle+.5));
    }
    this.arrows.geometry.dispose();this.arrows.geometry=new THREE.BufferGeometry().setAttribute('position',new THREE.Float32BufferAttribute(p,3));this.arrows.visible=this.vectors;
  }
  private freshParticle(){const d=this.district!;let k=0;for(let tries=0;tries<80;tries++){k=Math.floor(Math.random()*d.n*d.n);if(!solid(d,k))return cellPosition(d,k);}return cellPosition(d,nearestOpen(d,d.x0,d.z0));}
  private seedParticles(){this.particles=Array.from({length:550},()=>this.freshParticle());}
  private animate(dt:number){
    if(this.mode!=='wind'||!this.tracers||!this.currentWind||!this.district||!this.surface.visible)return;
    const d=this.district,w=this.currentWind,a=this.trailData;
    if(!this.particles.length)this.seedParticles();
    for(let i=0;i<this.particles.length;i++){let q=this.particles[i],k=cellAt(d,q.x,q.z);
      if(k<0||solid(d,k)||Math.random()<.004){q=this.particles[i]=this.freshParticle();k=cellAt(d,q.x,q.z);}
      const x=q.x+w.x[k]*dt*3,z=q.z+w.z[k]*dt*3,kk=cellAt(d,x,z);
      if(kk<0||solid(d,kk)){this.particles[i]=this.freshParticle();a.fill(0,i*6,i*6+6);continue;}
      const mag=w.mag[k],m=mag>0?Math.min(8,2+mag*.4)/mag:0;
      a.set([x-w.x[k]*m,this.en.city.height(x,z)+7.6,z-w.z[k]*m,x,this.en.city.height(x,z)+7.6,z],i*6);q.x=x;q.z=z;
    }
    this.trails.geometry.getAttribute('position').needsUpdate=true;
  }
  onMapClick(e:MouseEvent):boolean{
    if(!this.arm||!this.district||this.mode==='off')return false;
    const d=this.district,p=this.en.city.ground(this.en.rig.ray(e.clientX,e.clientY));if(!p)return true;
    const k=cellAt(d,p.x,p.z);if(k<0){this.notice='Click inside the selected district.';this.refreshHud();return true;}
    this.inspect(k);return true;
  }
  private inspect(k:number){
    const d=this.district;if(!d||!this.surface.visible)return;
    if(!this.field||!Number.isFinite(this.field[k])){this.notice='Choose a valid coloured receiver cell for this analysis.';this.refreshHud();this.refreshPanel();return;}
    if(this.arm==='source'){this.source=k;this.arm=null;this.notice='';this.draw();this.refreshPanel();return;}
    this.probe=k;const q=cellPosition(d,k);this.probeMark.position.set(q.x,this.en.city.height(q.x,q.z)+(this.mode==='solar'&&this.roof?d.building[k]:this.mode==='cfd'?(this.imported.get(d.id)?.heightM??0):0)+7,q.z);this.probeMark.visible=true;
    this.readProbe(k);
    this.arm=null;this.notice='';this.refreshHud();this.refreshPanel();this.paintPlan();
  }
  private readProbe(k:number){
    if(!this.field)return;const v=this.field[k];
    this.reading='Probe: '+(this.mode==='solar'&&this.sunMode==='instant'?(v>0?'Direct sun':'Shade'):v.toFixed(2)+' '+this.units);
    if(this.mode==='sound'&&this.currentSound)this.reading+=' · '+this.currentSound.screen[k].toFixed(1)+' dB screening';
    if(this.mode==='cfd'&&this.cfdField)this.reading+=' · up '+this.cfdField.up[k].toFixed(2)+' m/s';
    if(this.mode==='exposure'&&this.climate)this.reading+=' ('+Math.round(v/100*this.climate.samples).toLocaleString()+' modelled hours)';
  }
  private download(name:string,content:string,type='text/plain'){
    const url=URL.createObjectURL(new Blob([content],{type})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
  }
  private exportGrid(){
    const d=this.district;if(!d)return;const rows=['i,j,x_east_m,z_south_m,ground_m,building_m,open'];
    for(let k=0;k<d.n*d.n;k++){const p=cellPosition(d,k);rows.push([k%d.n,Math.floor(k/d.n),p.x,p.z,d.ground[k],d.building[k],solid(d,k)?0:1].join(','));}
    this.download(d.id+'-sampling-grid.csv',rows.join('\n'),'text/csv');
  }
  private exportField(){
    const d=this.district,f=this.field;if(!d||!f)return;
    const metadata={district:d.id,grid:{n:d.n,step:d.step,x0:d.x0,z0:d.z0},mode:this.mode,units:this.units,source:this.origin,referenceWind:{fromDeg:this.from,mps:this.speed},exposureThreshold:this.exposureThreshold,displayScale:this.fieldHi,climate:this.mode==='exposure'?{period:this.climate?.period,samples:this.climate?.samples,modelCell:this.climate?.modelCell}:undefined,solar:{date:this.sunDate,hourUTC:this.sunHour,mode:this.sunMode,roofs:this.roof},sound:{source:this.source,frequency:this.frequency,reference:this.reference,sourceHeight:this.sourceHeight,receiverHeight:this.receiverHeight,screening:this.screening},cfd:this.mode==='cfd'?{label:this.imported.get(d.id)?.label,heightM:this.imported.get(d.id)?.heightM,caseIndex:this.cfdIndex}:undefined,values:Array.from(f,v=>Number.isFinite(v)?v:null)};
    this.download(d.id+'-'+this.mode+'-field.json',JSON.stringify(metadata),'application/json');
  }
  private async importCFD(file?:File){
    const d=this.district;if(!d||!file)return;try{if(file.size>45e6)throw Error('CFD file exceeds 45 MB');const f=parseCFD(JSON.parse(await file.text()),d);if(this.district!==d)return;this.imported.set(d.id,f);this.cfdIndex=0;await this.setMode('cfd');}catch(e){this.notice='Import rejected: '+(e instanceof Error?e.message:String(e));this.refreshHud();this.refreshPanel();}
  }
  private refreshHud(){
    this.hud.hidden=this.mode==='off';
    const d=this.district,b=d?this.basis.get(d.id):null,isWind=this.mode==='wind'||this.mode==='exposure';
    const title=this.field?this.plotTitle:this.mode==='exposure'?'Wind exposure':this.mode==='solar'?'Solar analysis':this.mode==='cfd'?'CFD result':this.mode==='sound'?'Sound level':'Wind speed';
    this.hud.replaceChildren(...[h('div',{class:'legend-head'},h('strong',{},title),h('button',{'aria-label':'Hide physics field',onclick:()=>{void this.setMode('off').then(()=>this.refreshPanel());}},'×')),
      d?h('small',{},d.label+' · '+d.step+' m grid'):null,this.dataError?h('p',{class:'physics-error'},this.dataError):null,this.status?h('p',{class:'physics-readout'},this.status):null,
      this.field?h('div',{class:'physics-ramp',style:'background:linear-gradient(90deg,'+this.colors.join(',')+')'}):null,
      this.field?h('div',{class:'physics-ticks'},h('span',{},this.units==='sun'?'Shade':this.fieldLo.toFixed(0)),h('span',{},this.units==='sun'?'Sun':this.fieldHi.toFixed(0)+(this.field&&this.field.some(v=>v>this.fieldHi)?'+':'')+' '+this.units)):null,
      isWind&&b?h('small',{},(b.converged?'Potential converged':'Iteration cap reached')+' · residual '+b.residual.toExponential(1)):null,
      this.reading?h('p',{class:'physics-readout'},this.reading):null,this.notice?h('p',{class:'quiet'},this.notice):null,this.arm?h('p',{class:'physics-readout'},this.arm==='source'?'Click a valid receiver cell to place the source.':'Click a valid receiver cell to probe.'):null,
      this.mode==='solar'&&this.solarInfo?h('small',{},this.solarInfo):null,this.field?h('small',{},this.origin):null,h('small',{},'Exploratory analysis · not certified engineering results')].filter(Boolean) as Node[]);
  }
  private rose(){
    const c=this.climate!,values=windRose(c),max=Math.max(...values,1),names=['N','NNE','NE','ENE','E','ESE','SE','SSE','S','SSW','SW','WSW','W','WNW','NW','NNW'],idx=values.indexOf(Math.max(...values));
    const rose=h('canvas',{width:240,height:220,'aria-label':'Wind rose: most frequent sector '+names[idx]+' '+values[idx].toFixed(1)+' percent',class:'wind-rose'}),ctx=rose.getContext('2d');
    if(ctx){const cx=120,cy=110,R=81;ctx.strokeStyle='#92acbd45';ctx.fillStyle='#b5c9d8';ctx.lineWidth=1;ctx.font='11px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';
      for(let j=1;j<=3;j++){ctx.beginPath();ctx.arc(cx,cy,R*j/3,0,Math.PI*2);ctx.stroke();}
      for(let i=0;i<16;i++){const a=i*2*Math.PI/16-Math.PI/2,r=R*values[i]/max;ctx.fillStyle=i===idx?'#efc975':'#70bfcc';ctx.beginPath();ctx.moveTo(cx,cy);ctx.arc(cx,cy,r,a-.15,a+.15);ctx.closePath();ctx.fill();}
      ctx.fillStyle='#c5d9e6';for(let i=0;i<16;i+=2){const a=i*2*Math.PI/16-Math.PI/2;ctx.fillText(names[i],cx+Math.cos(a)*99,cy+Math.sin(a)*99);}
      ctx.fillStyle='#91a8ba';ctx.fillText(max.toFixed(1)+'%',cx,cy+R+8);
    }
    return h('div',{class:'physics-rose'},h('div',{class:'rose-meta'},h('b',{},'Wind-from frequency'),h('small',{},c.samples.toLocaleString()+' hourly samples · 2021–2025')),rose,h('small',{},'Prevailing '+names[idx]+' · '+values[idx].toFixed(1)+'% · ERA5 cell '+c.modelCell.join(', ')),h('small',{},'Open-Meteo / Copernicus ERA5 reanalysis · not observations'));
  }
  private render(el:HTMLElement){
    const d=this.district,b=d?this.basis.get(d.id):null;
    const section=(s:string)=>h('div',{class:'dh'},h('h2',{},s));
    const btn=(label:string,fn:()=>void,on=false)=>h('button',{class:on?'on':'',onclick:fn},label);
    const slider=(label:string,min:number,max:number,step:number,value:number,unit:string,change:(v:number)=>void)=>{const val=h('span',{},value+unit);return h('label',{class:'north-range'},label,val,h('input',{type:'range',min,max,step,value:String(value),'aria-label':label,oninput:(e:Event)=>{const v=+(e.target as HTMLInputElement).value;val.textContent=v+unit;change(v);}}));};
    const option=(label:string,on:boolean,change:(v:boolean)=>void)=>h('label',{class:'phys-check'},h('input',{type:'checkbox',checked:on,onchange:(e:Event)=>change((e.target as HTMLInputElement).checked)}),label);
    const choose=(m:Mode)=>void this.setMode(m).then(()=>this.refreshPanel());
    el.replaceChildren(...[h('header',{class:'physics-studio-head'},h('h2',{},'Urban Physics Studio')),
      this.districts.length?h('select',{class:'phys-select','aria-label':'Study area',onchange:(e:Event)=>{const q=this.districts.find(q=>q.id===(e.target as HTMLSelectElement).value);if(q)this.selectDistrict(q);this.refreshPanel();}},...this.districts.map(q=>h('option',{value:q.id,selected:q===d},q.label))):h('p',{class:'quiet'},this.dataError||this.status||'Loading study areas…'),
      h('div',{class:'physics-tabs'},btn('Wind',()=>choose('wind'),this.mode==='wind'),btn('Exposure',()=>choose('exposure'),this.mode==='exposure'),btn('Solar',()=>choose('solar'),this.mode==='solar'),btn('Sound',()=>choose('sound'),this.mode==='sound'),btn('CFD import',()=>choose('cfd'),this.mode==='cfd'),btn('Off',()=>choose('off'),this.mode==='off')),
      this.dataError?btn('Retry loading physics data',()=>void this.setMode(this.mode==='off'?'wind':this.mode)):null,
      this.status?h('p',{class:'phys-readout',role:'status'},this.status):null,
      d&&this.en.city.meta.municipal?h('p',{class:'quiet'},'Geometry-aligned '+d.step+' m receiver grid · '+(d.n*d.n).toLocaleString()+' cells. Modelled roof heights; no validated CFD. '+(d.step<8?'High detail may take longer to solve.':'Select the 4 m study area for a finer grid.')):null,
      this.mode!=='off'&&d?h('div',{class:'chips physics-actions'},btn('3D',()=>{this.planView=false;this.centre();this.refreshPanel();},!this.planView),btn('Plan',()=>{this.planView=true;this.centre();this.refreshPanel();},this.planView),btn('Centre map',()=>this.centre()),this.field?btn('Export result',()=>this.exportField()):null,btn('Grid CSV',()=>this.exportGrid())):null,
      this.mode==='exposure'?slider('Exceedance threshold',2,15,.5,this.exposureThreshold,' m/s',v=>{this.exposureThreshold=v;this.scheduleDraw();}):null,
      this.mode==='exposure'?h('label',{class:'phys-select-label physics-inline-select'},'Colour range',h('select',{class:'phys-select','aria-label':'Exposure colour range',onchange:(e:Event)=>{this.exposureScale=+(e.target as HTMLSelectElement).value;this.draw();}},...[10,20,50,100].map(v=>h('option',{value:v,selected:v===this.exposureScale},'0–'+v+'%')))):null,
      this.mode==='solar'?h('div',{class:'physics-tabs solar-tabs'},...([['instant','Shadow at time'],['day','Day hours'],['year','Year estimate']] as const).map(([v,n])=>btn(n,()=>{this.sunMode=v;this.draw();this.refreshPanel();},this.sunMode===v))):null,
      this.mode==='solar'?h('label',{class:'phys-select-label'},'Date (UTC)',h('input',{class:'phys-select',type:'date',value:this.sunDate,onchange:(e:Event)=>{const v=(e.target as HTMLInputElement).value;if(v){this.sunDate=v;this.draw();this.refreshPanel();}}})):null,
      this.mode==='solar'&&this.sunMode==='instant'?slider('Hour UTC',0,23.5,.5,this.sunHour,' h',v=>{this.sunHour=v;this.scheduleDraw();}):null,
      this.mode==='solar'?h('div',{class:'chips'},btn('Ground',()=>{this.roof=false;void this.calculate();},!this.roof),btn('Roofs',()=>{this.roof=true;void this.calculate();},this.roof)):null,
      this.mode==='solar'&&this.solarInfo?h('p',{class:'phys-readout'},this.solarInfo):null,
      this.mode==='cfd'?h('label',{class:'physics-upload'},'Import sampled CFD JSON',h('input',{type:'file',accept:'.json,application/json',onchange:(e:Event)=>void this.importCFD((e.target as HTMLInputElement).files?.[0])})):null,
      this.mode==='cfd'&&d&&this.imported.get(d.id)?h('select',{class:'phys-select','aria-label':'Imported CFD case',onchange:(e:Event)=>{this.cfdIndex=+(e.target as HTMLSelectElement).value;this.draw();this.refreshPanel();}},...this.imported.get(d.id)!.cases.map((c,i)=>h('option',{value:String(i),selected:i===this.cfdIndex},c.fromDeg+'° · '+c.referenceMps+' m/s'))):null,
      this.mode==='wind'?slider('Wind from',0,359,1,this.from,'°',v=>{this.from=v;this.scheduleDraw();}):null,
      this.mode==='wind'?slider('Reference wind',1,25,1,this.speed,' m/s',v=>{this.speed=v;this.scheduleDraw();}):null,
      this.mode==='wind'?btn('Use available weather wind',()=>{const w=this.clock.weather();if(Number.isFinite(w?.windMps)&&Number.isFinite(w?.windDir)){this.from=Math.round(w.windDir+360)%360;this.speed=Math.max(1,Math.min(25,Math.round(w.windMps)));this.draw();this.notice='Input from available weather model; capped at 25 m/s.';}else this.notice='Weather input unavailable.';this.refreshHud();this.refreshPanel();}):null,
      this.mode==='sound'?slider('Reference level at 10 m',55,105,1,this.reference,' dB',v=>{this.reference=v;this.scheduleDraw();}):null,
      this.mode==='sound'?h('label',{class:'phys-select-label'},'Frequency',h('select',{class:'phys-select','aria-label':'Frequency',onchange:(e:Event)=>{this.frequency=+(e.target as HTMLSelectElement).value;this.draw();}},...[125,250,500,1000,2000,4000].map(v=>h('option',{value:v,selected:v===this.frequency},v+' Hz')))):null,
      this.mode==='sound'?btn('Place sound source',()=>{this.arm='source';this.notice='';this.refreshHud();this.refreshPanel();}):null,
      this.mode!=='off'&&this.field?this.planLegend:null,
      this.mode!=='off'&&this.field?this.metrics:null,
      this.mode!=='off'&&this.field?h('div',{class:'chips physics-guides'},
        this.mode==='wind'||this.mode==='cfd'?btn('Streamlines',()=>{this.linesOn=!this.linesOn;this.drawGuides();this.paintPlan();this.refreshPanel();},this.linesOn):null,
        this.mode==='solar'&&this.sunMode==='instant'?null:btn('Isolines',()=>{this.contoursOn=!this.contoursOn;this.drawGuides();this.paintPlan();this.refreshPanel();},this.contoursOn),
        this.mode==='wind'?btn('Arrows',()=>{this.vectors=!this.vectors;this.arrows.visible=this.vectors&&this.surface.visible;this.paintPlan();this.refreshPanel();},this.vectors):null,
        this.mode==='wind'?btn('Tracers',()=>{this.tracers=!this.tracers;this.trails.visible=this.tracers&&this.surface.visible;this.refreshPanel();},this.tracers):null):null,

      this.mode!=='off'&&d&&this.surface.visible?h('figure',{class:'physics-preview'+(this.planExpanded?' expanded':'')},h('div',{class:'physics-plot-heading'},h('b',{},'Field plan'),h('small',{},'N ↑ · '+Math.round(d.n*d.step)+' m'),h('button',{class:'physics-expand',onclick:()=>{this.planExpanded=!this.planExpanded;this.refreshPanel();}},this.planExpanded?'Smaller':'Expand')),this.plan,h('figcaption',{},'Click a coloured receiver cell to probe'),this.reading?h('p',{class:'phys-readout'},this.reading):null):null,
      this.mode==='exposure'?section('Regional wind exposure'):null,
      this.mode==='exposure'&&this.climate?this.rose():null,
      this.mode==='exposure'?h('p',{class:'quiet'},'2021–2025 hourly ERA5 regional 10 m reference wind, 16 sectors. Potential-flow speed ratios estimate percentage of hours above the selected threshold. This is not a Lawson assessment or measured pedestrian wind comfort. Local roughness and vertical flow are omitted.'):null,
      this.mode==='solar'?section('Solar access'):null,
      this.mode==='solar'?h('p',{class:'quiet'},'Geometric direct sunlight using local terrain and mapped building heights, 10° horizon rays, half-hour samples. The annual estimate weights the 15th of each month. Cloud, irradiance, distant obstructions and detailed roof slopes are excluded.'):null,
      this.mode==='cfd'?section('External CFD cases'):null,
      this.mode==='cfd'?h('p',{class:'quiet'},'Export the sampling grid CSV and sample your CFD model on the open cells. Import v1 JSON: districtId, label, solver, heightM, n, step, x0, z0, cases [{fromDeg, referenceMps, east, south, up}]. Arrays are row-major; null at solid cells. No automatic scaling or interpolation; external results are not independently validated.'):null,
      this.mode==='wind'?section('Potential flow'):null,
      this.mode==='wind'?h('p',{class:'quiet'},'Solve ∇²φ = 0 on a '+(d?.step??8)+' m masked grid. Solid faces have zero normal flux; velocity is the gradient of potential. No viscosity, turbulence, vertical flow or validated pedestrian comfort.'):null,
      this.mode==='wind'&&b?h('p',{class:'phys-readout'},'Iterations: '+b.iterations+' · residual '+b.residual.toExponential(2)+(b.converged?' · converged':' · iteration cap')):null,
      this.mode==='sound'?section('Outdoor acoustics'):null,
      this.mode==='sound'?h('p',{class:'quiet'},'Ideal source, 3D spherical spreading and optional single-edge Fresnel screening by approximate mapped heights and terrain. No ground impedance, reflections, atmospheric absorption or calibrated noise source.'):null,
      this.mode==='sound'?slider('Source height',1,12,.5,this.sourceHeight,' m',v=>{this.sourceHeight=v;this.scheduleDraw();}):null,
      this.mode==='sound'?slider('Receiver height',1,12,.5,this.receiverHeight,' m',v=>{this.receiverHeight=v;this.scheduleDraw();}):null,
      this.mode==='sound'?option('Building / terrain screening',this.screening,v=>{this.screening=v;this.draw();}):null,
      this.mode!=='off'?section('Map controls'):null,
      this.mode!=='off'?slider('Field opacity',.25,1,.05,this.opacity,'',v=>{this.opacity=v;this.surface.material.opacity=v;}):null,
      this.mode!=='off'?btn('Probe a cell',()=>{this.arm='probe';this.notice='';this.refreshHud();this.refreshPanel();}):null,
      this.mode!=='off'?h('p',{class:'quiet'},'The overlay is raised for visibility. Smooth colours, isolines and horizontal streamlines are display interpolation of the original grid; probes and exports retain the original values. Tracers use 3× time.'):null,
      this.arm?h('p',{class:'phys-readout',role:'status'},this.arm==='source'?'Click a valid cell to place the source.':'Click a valid cell to probe.'):null,
      this.notice?h('p',{class:'quiet'},this.notice):null].filter(Boolean) as Node[]);this.paintPlan();
  }
}
