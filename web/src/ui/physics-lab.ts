import * as THREE from 'three';
import type {Engine} from '../engine/engine.ts';
import type {App} from './app.ts';
import type {Clock} from './clock.ts';
import {h} from './dom.ts';
import {acousticField,cellAt,cellPosition,nearestOpen,parsePhysicsGrid,solid,solveWindBasis,windComponents,type District,type WindBasis,type AcousticField} from '../engine/urban-physics.ts';

type Mode='off'|'wind'|'sound';
const windColors=['#203b82','#2877ca','#2bd0d0','#9be06a','#f9ca46','#f05b4c'];
const soundColors=['#263774','#4269c6','#24c0b9','#a5db69','#ffcf55','#ed5147'];
const ramp=(colors:string[],v:number)=>{const f=Math.min(1,Math.max(0,v))*(colors.length-1),i=Math.min(colors.length-2,Math.floor(f));return new THREE.Color(colors[i]).lerp(new THREE.Color(colors[i+1]),f-i);};

/** Independent physics lab; all fields are educational estimates, not measured or validated predictions. */
export class PhysicsLab{
  mode:Mode='off';districts:District[]=[];district:District|null=null;private loading:Promise<boolean>|null=null;private opened=false;private dataError='';private status='';private fallback=false;private probe=-1;
  private source=-1;private from=225;private speed=8;private frequency=500;private reference=85;private sourceHeight=2;private receiverHeight=1.5;private screening=true;
  private opacity=.88;private vectors=true;private tracers=true;private arm:'probe'|'source'|null=null;private notice='';private reading='';private loadingBasis=false;private token=0;
  private basis=new Map<string,WindBasis>();private currentWind:ReturnType<typeof windComponents>|null=null;private currentSound:AcousticField|null=null;
  private surface=new THREE.Mesh(new THREE.BufferGeometry(),new THREE.MeshBasicMaterial({vertexColors:true,transparent:true,opacity:.88,side:THREE.DoubleSide,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2}));
  private arrows=new THREE.LineSegments(new THREE.BufferGeometry(),new THREE.LineBasicMaterial({color:0xebfaff,transparent:true,opacity:.94,depthWrite:false}));
  private trails=new THREE.LineSegments(new THREE.BufferGeometry(),new THREE.LineBasicMaterial({color:0xffffff,transparent:true,opacity:.86,depthWrite:false}));
  private sourceMark=new THREE.Mesh(new THREE.SphereGeometry(4,12,8),new THREE.MeshBasicMaterial({color:0xffe49c,depthTest:false}));
  private probeMark=new THREE.Mesh(new THREE.SphereGeometry(3.5,12,8),new THREE.MeshBasicMaterial({color:0xffffff,depthTest:false}));
  private particles: {x:number;z:number}[]=[];private trailData=new Float32Array(550*6);private panel:HTMLElement|null=null;private pendingFrame=0;
  private plan=h('canvas',{class:'physics-plan',width:300,height:300,'aria-label':'Top-down modelled physics field; click an open cell to probe'});
  private hud=h('section',{class:'physics-hud',hidden:true,'aria-label':'Physics field legend'});
  constructor(private en:Engine,private app:App,private clock:Clock){
    for(const [obj,order] of [[this.surface,24],[this.arrows,25],[this.trails,26],[this.sourceMark,27],[this.probeMark,27]] as const){obj.renderOrder=order;obj.visible=false;obj.frustumCulled=false;en.scene.add(obj);}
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
    const drawer=this.panel&&!this.panel.hidden&&w>=760?Math.min(this.panel.getBoundingClientRect().width+28,w*.42):0;
    const ratio=Math.max(.35,Math.min(1,(w-drawer)/h));
    const fov=Math.min(this.en.rig.cam.fov,this.en.city.detail?28:20);
    const dist=Math.max(1000,d.n*d.step*1.20/(2*Math.tan(fov*Math.PI/360)*ratio));
    const shift=drawer>0?dist*Math.tan(fov*Math.PI/360)*drawer/h:0;
    this.en.rig.follow=null;this.en.rig.drift=0;
    this.en.rig.snap({x:centre.x+shift,z:centre.z,dist,az:0,tilt:84});
  }
  private selectDistrict(d:District,fly=true){
    this.district=d;const c=cellPosition(d,Math.floor(d.n*d.n/2));this.source=nearestOpen(d,c.x,c.z);this.reading='';this.probe=-1;this.probeMark.visible=false;this.arm=null;this.particles=[];
    if(fly){this.centre();if(this.mode!=='off')void this.calculate();}
  }
  async setMode(mode:Mode){
    const id=++this.token;this.mode=mode;this.arm=null;this.reading='';this.probe=-1;this.probeMark.visible=false;this.surface.visible=false;this.arrows.visible=false;this.trails.visible=false;this.sourceMark.visible=false;this.notice='';this.status='';this.loadingBasis=false;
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
        const timer=window.setTimeout(()=>finish(undefined,new Error('Worker timeout')),18000);
        const finish=(value?:WindBasis,error?:Error)=>{window.clearTimeout(timer);w.terminate();if(value)resolve(value);else reject(error??new Error('Wind worker failed'));};
        w.onmessage=e=>finish(e.data.basis,e.data.error?new Error(e.data.error):undefined);
        w.onerror=()=>finish(undefined,new Error('Wind worker failed'));w.onmessageerror=()=>finish(undefined,new Error('Wind worker message failed'));
        w.postMessage({id:1,district:d});
      });
    }catch{
      this.fallback=true;this.status='Worker unavailable — solving on main thread…';this.refreshHud();this.refreshPanel();
      await new Promise<void>(resolve=>window.setTimeout(resolve,0));basis=solveWindBasis(d);
    }
    this.basis.set(d.id,basis);return basis;
  }
  private async calculate(){
    const d=this.district;if(!d||this.mode==='off')return;const id=++this.token;
    this.surface.visible=false;this.arrows.visible=false;this.trails.visible=false;this.sourceMark.visible=false;
    if(this.mode==='wind'){
      this.loadingBasis=!this.basis.has(d.id);this.status=this.loadingBasis?'Solving masked potential field…':'Updating wind field…';this.refreshHud();this.refreshPanel();
      try{await this.solve(d);}catch{if(id===this.token){this.notice='Wind solve failed. Try another study area, or retry Wind field.';this.status='';this.loadingBasis=false;this.refreshHud();this.refreshPanel();}return;}
      if(id!==this.token||this.mode!=='wind')return;
      this.loadingBasis=false;
    }
    this.notice='';this.status='';try{this.draw();}catch(e){this.status='';this.notice='Could not display this field: '+(e instanceof Error?e.message:String(e));this.refreshHud();}this.refreshPanel();
  }
  private scheduleDraw(){if(this.pendingFrame)return;this.pendingFrame=requestAnimationFrame(()=>{this.pendingFrame=0;this.draw();});}
  private draw(){
    const d=this.district;if(!d||this.mode==='off')return;
    if(this.mode==='wind'){
      const b=this.basis.get(d.id);if(!b)return;
      this.currentWind=windComponents(b,this.from,this.speed);this.currentSound=null;
      this.paint(this.currentWind.mag,0,Math.max(1,this.speed*2),windColors);
      this.drawArrows();this.sourceMark.visible=false;
      if(!this.particles.length)this.seedParticles();
      this.trails.visible=this.tracers;this.status=this.fallback?'Wind field ready · CPU fallback':'Wind field ready';this.refreshHud();this.paintPlan();
    }else{
      this.currentWind=null;this.currentSound=acousticField(d,{source:this.source,reference:this.reference,frequency:this.frequency,sourceHeight:this.sourceHeight,receiverHeight:this.receiverHeight,screening:this.screening});
      this.paint(this.currentSound.levels,35,95,soundColors);this.arrows.visible=false;this.trails.visible=false;
      if(this.source>=0){const p=cellPosition(d,this.source);this.sourceMark.position.set(p.x,this.en.city.height(p.x,p.z)+8,p.z);this.sourceMark.visible=true;}
      this.status='Acoustic field ready';this.refreshHud();this.paintPlan();
    }
  }
  private paint(field:Float32Array,lo:number,hi:number,colors:string[]){
    const d=this.district!;const p:number[]=[],c:number[]=[];const half=d.step/2;
    // Terrain-draped cells; solid footprints have no colored cells.
    for(let k=0;k<field.length;k++){if(solid(d,k)||!Number.isFinite(field[k]))continue;
      const q=cellPosition(d,k),color=ramp(colors,(field[k]-lo)/(hi-lo));
      for(const [u,v] of [[-1,-1],[1,-1],[1,1],[-1,-1],[1,1],[-1,1]]){const x=q.x+half*u,z=q.z+half*v;p.push(x,Math.max(this.en.city.height(x,z),d.ground[k])+4.5,z);c.push(color.r,color.g,color.b);}
    }
    if(!p.length)throw new Error('No valid fluid cells');this.surface.geometry.dispose();this.surface.geometry=new THREE.BufferGeometry().setAttribute('position',new THREE.Float32BufferAttribute(p,3)).setAttribute('color',new THREE.Float32BufferAttribute(c,3));this.surface.visible=true;
  }
  private paintPlan(){
    const d=this.district,ctx=this.plan.getContext('2d');if(!d||!ctx)return;
    const w=this.plan.width,h=this.plan.height,dx=w/d.n,dy=h/d.n;
    const field=this.mode==='wind'?this.currentWind?.mag:this.currentSound?.levels;
    ctx.fillStyle='#18232e';ctx.fillRect(0,0,w,h);if(!field||!this.surface.visible)return;
    const colors=this.mode==='wind'?windColors:soundColors,lo=this.mode==='wind'?0:35,hi=this.mode==='wind'?this.speed*2:95;
    const palette=Array.from({length:256},(_,i)=>'#'+ramp(colors,i/255).getHexString());
    for(let k=0;k<field.length;k++){const v=field[k];if(solid(d,k)||!Number.isFinite(v))continue;ctx.fillStyle=palette[Math.max(0,Math.min(255,Math.round(255*(v-lo)/(hi-lo))))];ctx.fillRect(Math.floor(k%d.n*dx),Math.floor(Math.floor(k/d.n)*dy),Math.ceil(dx),Math.ceil(dy));}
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
    if(solid(d,k)){this.notice='Choose an open cell, not a building footprint.';this.refreshHud();this.refreshPanel();return;}
    if(this.arm==='source'){this.source=k;this.arm=null;this.notice='';this.draw();this.refreshPanel();return;}
    this.probe=k;const q=cellPosition(d,k);this.probeMark.position.set(q.x,this.en.city.height(q.x,q.z)+7,q.z);this.probeMark.visible=true;
    if(this.mode==='wind'&&this.currentWind)this.reading='Probe: '+this.currentWind.mag[k].toFixed(2)+' m/s';
    else if(this.mode==='sound'&&this.currentSound)this.reading='Probe: '+this.currentSound.levels[k].toFixed(1)+' dB modelled · '+this.currentSound.screen[k].toFixed(1)+' dB screening';
    this.arm=null;this.notice='';this.refreshHud();this.refreshPanel();this.paintPlan();
  }
  private refreshHud(){
    this.hud.hidden=this.mode==='off';
    const d=this.district,b=d?this.basis.get(d.id):null,wind=this.mode==='wind';
    const ticks=wind?['0',this.speed.toFixed(0),String(this.speed*2)+'+ m/s']:['35','65','95+ dB'];
    this.hud.replaceChildren(...[h('div',{class:'legend-head'},h('strong',{},wind?'Wind speed · modelled':'Sound level · modelled'),h('button',{'aria-label':'Hide physics field',onclick:()=>{void this.setMode('off').then(()=>this.refreshPanel());}},'×')),
      d?h('small',{},d.label+' · '+d.step+' m grid'):null, this.dataError?h('p',{class:'physics-error'},this.dataError):null, this.status?h('p',{class:'physics-readout'},this.status):null,
      h('div',{class:'physics-ramp',style:'background:linear-gradient(90deg,'+(wind?windColors:soundColors).join(',')+')'}),h('div',{class:'physics-ticks'},...ticks.map(v=>h('span',{},v))),
      wind&&b?h('small',{},(b.converged?'Potential converged':'Iteration cap reached')+' · max residual '+b.residual.toExponential(1)+' (grid units)'):null,
      this.reading?h('p',{class:'physics-readout'},this.reading):null,this.notice?h('p',{class:'quiet'},this.notice):null,this.arm?h('p',{class:'physics-readout'},this.arm==='source'?'Click an open map cell to place the source.':'Click an open map cell to probe.'):null,
      h('small',{},'Educational estimate · not validated CFD / noise mapping')].filter(Boolean) as Node[]);
  }
  private render(el:HTMLElement){
    const d=this.district,b=d?this.basis.get(d.id):null;
    const section=(s:string)=>h('div',{class:'dh'},h('h2',{},s));
    const btn=(label:string,fn:()=>void,on=false)=>h('button',{class:on?'on':'',onclick:fn},label);
    const slider=(label:string,min:number,max:number,step:number,value:number,unit:string,change:(v:number)=>void)=>{const val=h('span',{},value+unit);return h('label',{class:'north-range'},label,val,h('input',{type:'range',min,max,step,value:String(value),'aria-label':label,oninput:(e:Event)=>{const v=+(e.target as HTMLInputElement).value;val.textContent=v+unit;change(v);}}));};
    const option=(label:string,on:boolean,change:(v:boolean)=>void)=>h('label',{class:'phys-check'},h('input',{type:'checkbox',checked:on,onchange:(e:Event)=>change((e.target as HTMLInputElement).checked)}),label);
    const choose=(m:Mode)=>void this.setMode(m).then(()=>this.refreshPanel());
    el.replaceChildren(...[section('Physics Lab'),h('p',{class:'quiet'},'Numerical educational models on mapped footprints and terrain. Choose a study area.'),
      this.districts.length?h('select',{class:'phys-select','aria-label':'Study area',onchange:(e:Event)=>{const q=this.districts.find(q=>q.id===(e.target as HTMLSelectElement).value);if(q)this.selectDistrict(q);this.refreshPanel();}},...this.districts.map(q=>h('option',{value:q.id,selected:q===d},q.label))):h('p',{class:'quiet'},this.dataError||this.status||'Loading study areas…'),
      h('div',{class:'chips'},btn('Wind field',()=>choose('wind'),this.mode==='wind'),btn('Acoustic map',()=>choose('sound'),this.mode==='sound'),btn('Off',()=>choose('off'),this.mode==='off')),
      this.dataError?btn('Retry loading physics data',()=>void this.setMode(this.mode==='off'?'wind':this.mode)):null,
      this.status?h('p',{class:'phys-readout',role:'status'},this.status):null,
      this.mode!=='off'&&d?h('div',{class:'chips'},btn('Centre on study area',()=>this.centre())):null,
      this.mode!=='off'&&d&&this.surface.visible?h('figure',{class:'physics-preview'},this.plan,h('figcaption',{},'North-up plan · click an open cell to probe'),this.reading?h('p',{class:'phys-readout'},this.reading):null):null,
      this.mode==='wind'?section('Potential flow'):null,
      this.mode==='wind'?h('p',{class:'quiet'},'Solve ∇²φ = 0 on an 8 m masked grid. Solid faces have zero normal flux; velocity is the gradient of potential. No viscosity, turbulence, vertical flow or validated pedestrian comfort.'):null,
      this.mode==='wind'?slider('Wind from',0,359,1,this.from,'°',v=>{this.from=v;this.scheduleDraw();}):null,
      this.mode==='wind'?slider('Reference wind',1,25,1,this.speed,' m/s',v=>{this.speed=v;this.scheduleDraw();}):null,
      this.mode==='wind'?btn('Use available weather wind',()=>{const w=this.clock.weather();if(Number.isFinite(w?.windMps)&&Number.isFinite(w?.windDir)){this.from=Math.round(w.windDir+360)%360;this.speed=Math.max(1,Math.min(25,Math.round(w.windMps)));this.draw();this.notice='Input from available weather model; capped at 25 m/s.';}else this.notice='Weather input unavailable.';this.refreshHud();this.refreshPanel();}):null,
      this.mode==='wind'?option('Velocity arrows',this.vectors,v=>{this.vectors=v;this.arrows.visible=v&&this.surface.visible;this.paintPlan();}):null,
      this.mode==='wind'?option('Animated tracers (3× time)',this.tracers,v=>{this.tracers=v;this.trails.visible=v&&this.surface.visible;}):null,
      this.mode==='wind'&&b?h('p',{class:'phys-readout'},'Iterations: '+b.iterations+' · residual '+b.residual.toExponential(2)+(b.converged?' · converged':' · iteration cap')):null,
      this.mode==='sound'?section('Outdoor acoustics'):null,
      this.mode==='sound'?h('p',{class:'quiet'},'Ideal source, 3D spherical spreading and optional single-edge Fresnel screening by approximate mapped heights and terrain. No ground impedance, reflections, atmospheric absorption or calibrated noise source.'):null,
      this.mode==='sound'?slider('Reference level at 10 m',55,105,1,this.reference,' dB',v=>{this.reference=v;this.scheduleDraw();}):null,
      this.mode==='sound'?h('label',{class:'phys-select-label'},'Frequency',h('select',{class:'phys-select','aria-label':'Frequency',onchange:(e:Event)=>{this.frequency=+(e.target as HTMLSelectElement).value;this.draw();}},...[125,250,500,1000,2000,4000].map(v=>h('option',{value:v,selected:v===this.frequency},v+' Hz')))):null,
      this.mode==='sound'?slider('Source height',1,12,.5,this.sourceHeight,' m',v=>{this.sourceHeight=v;this.scheduleDraw();}):null,
      this.mode==='sound'?slider('Receiver height',1,12,.5,this.receiverHeight,' m',v=>{this.receiverHeight=v;this.scheduleDraw();}):null,
      this.mode==='sound'?option('Building / terrain screening',this.screening,v=>{this.screening=v;this.draw();}):null,
      this.mode==='sound'?btn('Place sound source',()=>{this.arm='source';this.notice='';this.refreshHud();this.refreshPanel();}):null,
      this.mode!=='off'?section('Map controls'):null,
      this.mode!=='off'?slider('Field opacity',.25,1,.05,this.opacity,'',v=>{this.opacity=v;this.surface.material.opacity=v;}):null,
      this.mode!=='off'?btn('Probe a cell',()=>{this.arm='probe';this.notice='';this.refreshHud();this.refreshPanel();}):null,
      this.mode!=='off'?h('p',{class:'quiet'},'Click an open ground cell. Colours exclude solid footprints; the displayed overlay is raised slightly for visibility, not a vertical CFD slice.'):null,
      this.notice?h('p',{class:'quiet'},this.notice):null].filter(Boolean) as Node[]);this.paintPlan();
  }
}
