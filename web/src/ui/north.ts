import * as THREE from 'three';
import { U } from '../engine/env.ts';
import type { Engine } from '../engine/engine.ts';
import type { Clock } from './clock.ts';
import type { App } from './app.ts';
import { h } from './dom.ts';
import { activeService, serviceDay, shapePoint, tripDistance, windVector, relativeDb, type Schedule, type Obstacle } from '../engine/north-model.ts';

type Physics = {center:[number,number];radius:number;obstacles:Obstacle[]};
type Preset = 'actual'|'winter'|'summer'|'aurora';
const year = () => new Date().getUTCFullYear();
const P = {
  winter: () => Date.UTC(year(),11,21,14,30),
  summer: () => Date.UTC(year(),5,21,1,30),
  aurora: () => Date.UTC(year(),11,21,23,30),
};
const scenes = [
  ['Hallgrímskirkja', {x:773,z:535,dist:550,az:26,tilt:19}],
  ['Harpa', {x:478,z:-425,dist:880,az:155,tilt:24}],
  ['Old Harbour', {x:24,z:-565,dist:1500,az:128,tilt:28}],
  ['Tjörnin', {x:5,z:241,dist:950,az:30,tilt:37}],
  ['Perlan', {x:1148,z:1935,dist:720,az:338,tilt:24}],
  ['Reykjavík', {x:350,z:45,dist:4800,az:12,tilt:26}]
] as const;
const link = 'https://www.straeto.is/en/open-data';

class Soundscape {
  context: AudioContext|null=null;
  async start() {
    if(this.context) return; const c=new AudioContext(); this.context=c;
    try {
      await c.resume(); if(this.context!==c)return;
      const buf=c.createBuffer(1,c.sampleRate*5,c.sampleRate), data=buf.getChannelData(0);
      let z=0; for(let i=0;i<data.length;i++){ z=.94*z+.06*(Math.random()*2-1);data[i]=z; }
      const source=c.createBufferSource(), filter=c.createBiquadFilter(), gain=c.createGain();
      source.buffer=buf;source.loop=true;filter.type='lowpass';filter.frequency.value=520;gain.gain.value=.19;
      source.connect(filter).connect(gain).connect(c.destination);
      const surf=c.createBiquadFilter(), swell=c.createGain(), tide=c.createOscillator(), amount=c.createGain();
      surf.type='bandpass';surf.frequency.value=190;surf.Q.value=.55;swell.gain.value=.13;
      source.connect(surf).connect(swell).connect(c.destination);tide.frequency.value=.19;amount.gain.value=.08;
      tide.connect(amount).connect(swell.gain);tide.start();source.start();
      const wave=c.createOscillator(), depth=c.createGain();wave.frequency.value=.12; depth.gain.value=150; wave.connect(depth).connect(filter.frequency);wave.start();
    } catch { this.stop(); throw new Error('Audio unavailable'); }
  }
  stop(){const c=this.context;this.context=null;if(c)void c.close().catch(()=>{});}
}
export class NorthernExperiences {
  preset:Preset='actual'; private playing=false; private shot=0; private next=0; private sound=new Soundscape();
  private physics:Physics|null=null; private schedule:Schedule|null=null; private busesOn=false; private loadingBuses=false;
  private mode:'off'|'wind'|'sound'='off'; private from=225; private speed=8; private lastBus=0;
  private busMesh:THREE.InstancedMesh; private wind:THREE.LineSegments; private acoustic:THREE.LineSegments;
  private hud=h('section',{class:'north-hud',hidden:true,'aria-label':'Northern experience status'});
  private notice=''; private busCount=0; private geoPromise:Promise<void>|null=null;
  constructor(private en:Engine,private clock:Clock,private app:App) {
    this.busMesh=new THREE.InstancedMesh(new THREE.BoxGeometry(3.1,3.4,12),new THREE.MeshBasicMaterial({color:0xffce49}),500);
    this.busMesh.count=0;this.busMesh.frustumCulled=false;this.busMesh.visible=false;en.scene.add(this.busMesh);
    this.wind=new THREE.LineSegments(new THREE.BufferGeometry(),new THREE.LineBasicMaterial({color:0x60deff,transparent:true,opacity:.88,depthTest:false}));this.wind.visible=false;this.wind.renderOrder=60;this.wind.frustumCulled=false;en.scene.add(this.wind);
    this.acoustic=new THREE.LineSegments(new THREE.BufferGeometry(),new THREE.LineBasicMaterial({color:0xffb65c,transparent:true,opacity:.8,depthTest:false}));this.acoustic.visible=false;this.acoustic.renderOrder=61;this.acoustic.frustumCulled=false;en.scene.add(this.acoustic);
    app.root.append(this.hud);app.northernPanel=(drawer)=>this.render(drawer);
    const old=en.rig.onUser; en.rig.onUser=()=>{old?.(); if(this.playing)this.stop();};
    clock.onChange.push(()=>{if(clock.seasonalTime==null&&this.preset!=='actual'){this.preset='actual';U.uAurora.value=0;this.status();}else if(clock.preview!=='aurora'){U.uAurora.value=0;} });
    en.onFrame.push((dt,t)=>this.tick(dt,t));
    document.addEventListener('visibilitychange',()=>{if(document.hidden){this.sound.stop();this.status();}});
  }
  private status() {
    const lines:string[]=[];
    if(this.preset!=='actual')lines.push(this.preset==='aurora'?'Aurora · artistic simulation':this.preset==='winter'?'Winter · seasonal preview':'Midnight twilight · seasonal preview');
    if(this.playing)lines.push('Guided flight · '+scenes[Math.max(0,this.shot-1)]?.[0]);
    if(this.busesOn)lines.push('Scheduled buses · '+this.busCount+' estimated (not live GPS) · Based on data from ASHB');
    if(this.mode!=='off')lines.push(this.mode==='wind'?'Wind · simplified 2D model (not CFD)':'Acoustics · free-field relative dB (not a noise map)');
    if(this.notice)lines.push(this.notice);
    this.hud.hidden=!lines.length&&!this.sound.context;
    this.hud.replaceChildren(...lines.map(s=>h('p',{},s))); if(this.playing)this.hud.append(h('button',{onclick:()=>this.stop()},'Stop flight')); if(this.sound.context)this.hud.append(h('button',{onclick:()=>{this.sound.stop();this.status();}},'Mute ambience')); if(this.mode!=='off')this.hud.append(h('button',{onclick:()=>{void this.setPhysics('off');}},'Hide model'));
  }
  setPreset(p:Preset) {
    this.preset=p;this.clock.preview=p==='winter'?'snow':p==='summer'?'summer':p==='aurora'?'aurora':null;
    this.clock.setSeasonal(p==='actual'?null:P[p]());U.uAurora.value=p==='aurora'?1:0; this.en.rig.cam.fov=p==='aurora'?56:20; this.en.rig.cam.updateProjectionMatrix();
    if(p==='aurora')this.en.rig.flyTo({x:500,z:200,dist:3000,az:0,tilt:12},3);
    this.status();
  }
  start() { if(this.app.ambient)this.app.setAmbient(false);this.en.rig.follow=null;this.en.rig.drift=0;this.playing=true;this.shot=0;this.next=0;this.app.close();this.status();}
  stop(){this.playing=false;this.en.rig.snap(this.en.rig.pose);this.status();}
  async toggleSound(){try {if(this.sound.context)this.sound.stop();else await this.sound.start();this.notice='';}catch{this.notice='Audio unavailable on this device.';}this.status();}
  async toggleBuses() {
    if(this.loadingBuses)return;
    if(this.busesOn){this.busesOn=false;this.busMesh.visible=false;this.status();return;}
    this.loadingBuses=true;this.notice='Loading timetable…';this.status();
    try {
      if(!this.schedule){const r=await fetch('/city/scheduled.json?v='+this.en.city.version);if(!r.ok)throw Error('missing');const d=await r.json();if(d.v!==1||!d.trips||!d.shapes||!d.calendar)throw Error('bad timetable');this.schedule=d;}
      this.busesOn=true;this.busMesh.visible=true;this.lastBus=0;this.notice='';
    }catch{this.notice='Timetable unavailable. Install the Phase 2 city archive.';}
    finally{this.loadingBuses=false;this.status();}
  }
  private updateBuses(){
    const s=this.schedule;if(!s)return;
    const t=this.clock.now(), days=[serviceDay(t),serviceDay(t-86400000)];days[1].second+=86400;
    let n=0, valid=false; const o=new THREE.Object3D();
    for(const [_route,service,shape,stops] of s.trips){
      for(const d of days){
        if(!activeService(s,service,d))continue;valid=true;const dist=tripDistance(stops,d.second);if(dist===null)continue;
        const path=s.shapes[shape];if(!path||path.length<2)continue;
        const p=shapePoint(path,dist);if(Math.abs(p.x)>18000||Math.abs(p.z)>18000)continue;
        o.position.set(p.x,this.en.city.height(p.x,p.z)+2,p.z);o.rotation.set(0,p.az,0);o.updateMatrix();this.busMesh.setMatrixAt(n++,o.matrix);if(n>=500)break;
      }if(n>=500)break;
    }
    this.busMesh.count=n;this.busMesh.instanceMatrix.needsUpdate=true;const before=this.busCount;this.busCount=n;
    const next=valid?'':'No timetable service for this date (may be expired).';if(before!==n||this.notice!==next){this.notice=next;this.status();}
  }
  async setPhysics(mode:'off'|'wind'|'sound'){
    this.mode=mode;this.wind.visible=false;this.acoustic.visible=false;
    if(mode==='off'){this.status();return;}
    if(!this.physics){
      this.notice='Loading mapped obstacles…';this.status();
      this.geoPromise??=fetch('/city/physics.json?v='+this.en.city.version).then(async r=>{if(!r.ok)throw Error();this.physics=await r.json();}).catch(()=>{this.geoPromise=null;this.notice='Physics data unavailable. Install the Phase 2 tiles.';});
      await this.geoPromise;
    }
    if(!this.physics){this.mode='off';this.status();return;}
    if(this.mode!==mode)return;
    this.notice='';const [x,z]=this.physics.center;this.en.rig.flyTo({x,z,dist:1300,az:0,tilt:66},3);
    if(mode==='sound')this.drawAcoustic();else this.drawWind();
    this.status();
  }
  private replaceLine(mesh:THREE.LineSegments,p:number[]){mesh.geometry.dispose();mesh.geometry=new THREE.BufferGeometry().setAttribute('position',new THREE.Float32BufferAttribute(p,3));mesh.visible=true;}
  private drawWind(){
    const m=this.physics;if(!m)return;const p:number[]=[];const [cx,cz]=m.center;
    // Sample a 2D field at 30 m intervals. Arrow length indicates relative modeled velocity.
    for(let z=cz-m.radius;z<=cz+m.radius;z+=32)for(let x=cx-m.radius;x<=cx+m.radius;x+=32){
      const [u,v]=windVector(x,z,this.from,this.speed,m.obstacles), mag=Math.hypot(u,v);if(mag<.05)continue;
      const scaler=1.2, ex=x+u*scaler,ez=z+v*scaler, y=this.en.city.height(x,z)+15;
      p.push(x,y,z,ex,y,ez);const a=Math.atan2(v,u),l=Math.min(5,mag*.65);
      p.push(ex,y,ez,ex-l*Math.cos(a-.6),y,ez-l*Math.sin(a-.6),ex,y,ez,ex-l*Math.cos(a+.6),y,ez-l*Math.sin(a+.6));
    }this.replaceLine(this.wind,p);
  }
  private drawAcoustic(){const m=this.physics;if(!m)return;const [cx,cz]=m.center,p:number[]=[];
    for(const r of [10,20,40,80,160,320])for(let i=0;i<96;i++)for(const k of [i,i+1]){const a=k*Math.PI/48,x=cx+r*Math.cos(a),z=cz+r*Math.sin(a);p.push(x,this.en.city.height(x,z)+8,z);}
    this.replaceLine(this.acoustic,p);
  }
  private tick(dt:number,t:number){
    // The miniature's usual 20° lens cannot see above the horizon at its minimum tilt.
    // A wide sky lens reveals the auroral curtains and restores the original lens on exit.
    const cam=this.en.rig.cam, target=U.uAurora.value>0?56:20;
    if(Math.abs(cam.fov-target)>.05){cam.fov+=(target-cam.fov)*(1-Math.exp(-dt*3));cam.updateProjectionMatrix();}
    if(this.playing&&t>=this.next){if(this.shot>=scenes.length){this.playing=false;this.status();}else{const [,p]=scenes[this.shot++];this.en.rig.flyTo(p,6);this.next=t+12000;this.status();}}
    if(this.busesOn&&t-this.lastBus>1000){this.lastBus=t;this.updateBuses();}
  }
  private render(el:HTMLElement) {
    const section=(label:string)=>h('div',{class:'dh'},h('h2',{},label));
    const btn=(label:string,fn:()=>void,active=false)=>h('button',{class:active?'on':'',onclick:fn},label);
    const redraw=()=>this.render(el);
    const speed=h('input',{type:'range',min:1,max:20,step:1,value:String(this.speed),'aria-label':'Wind speed',oninput:(e:Event)=>{this.speed=+(e.target as HTMLInputElement).value;vel.textContent=this.speed+' m/s';if(this.mode==='wind')this.drawWind();}});
    const vel=h('span',{},this.speed+' m/s');
    const direction=h('input',{type:'range',min:0,max:359,value:String(this.from),'aria-label':'Wind from direction',oninput:(e:Event)=>{this.from=+(e.target as HTMLInputElement).value;dir.textContent=this.from+'°';if(this.mode==='wind')this.drawWind();}});
    const dir=h('span',{},this.from+'°');
    el.replaceChildren(section('Northern experiences'),h('p',{class:'quiet'},'Reykjavík, beyond the ordinary map. Previews do not change live vehicle time.'),
      section('Icelandic light'),h('div',{class:'chips'},...([['Actual','actual'],['Winter snow','winter'],['Midnight twilight','summer'],['Northern Lights','aurora']] as [string,Preset][]).map(([n,p])=>btn(n,()=>{this.setPreset(p);redraw();},this.preset===p))),
      h('p',{class:'quiet'},'Solstice lighting uses Reykjavík’s solar geometry. Summer shows local solar midnight (01:30 UTC), when the sun dips below the horizon. Aurora and weather are artistic simulations.'),
      section('Guided flight'),h('div',{class:'chips'},btn(this.playing?'Stop':'Play 72-second flight',()=>{if(this.playing){this.stop();redraw();}else this.start();},this.playing),btn(this.sound.context?'Mute ambience':'Wind & surf ambience',()=>void this.toggleSound().then(redraw),!!this.sound.context)),
      h('p',{class:'quiet'},'Six landmark views. Move the camera to interrupt. Optional synthesized wind and surf, not a field recording.'),
      section('Living city'),h('div',{class:'chips'},btn(this.busesOn?'Hide scheduled buses':'Show scheduled buses',()=>void this.toggleBuses().then(redraw),this.busesOn)),
      h('p',{class:'quiet'},'Estimated positions from timetable and route shapes, not live GPS. ',h('a',{href:link,target:'_blank',rel:'noopener noreferrer'},'Based on data from ASHB'),'. Live access needs approval. Actual aircraft, harbour and weather feeds retain their source status.'),
      section('Physics lab'),h('div',{class:'chips'},btn('Wind field',()=>void this.setPhysics('wind').then(redraw),this.mode==='wind'),btn('Acoustic spreading',()=>void this.setPhysics('sound').then(redraw),this.mode==='sound'),btn('Off',()=>void this.setPhysics('off').then(redraw),this.mode==='off')),
      h('p',{class:'quiet'},'Wind: arrow length indicates modeled velocity. Equivalent-area circular obstacles from mapped footprints, inviscid 2D potential flow; no turbulence, vertical flow, or validation.'),
      h('label',{class:'north-range'},'Wind from ',dir,direction),h('label',{class:'north-range'},'Speed ',vel,speed),
      btn('Use available weather wind',()=>{const w=this.clock.weather();if(Number.isFinite(w?.windMps)&&Number.isFinite(w?.windDir)){this.speed=Math.max(1,Math.min(20,Math.round(w.windMps)));this.from=Math.round(w.windDir)%360;if(this.mode==='wind')this.drawWind();this.notice='Wind input from available weather model (clamped to slider range).';}else this.notice='No weather wind available.';this.status();redraw();}),
      h('p',{class:'quiet'},'Acoustics: ideal point source near Hallgrímskirkja; free-field spherical spreading relative to 10 m. Ignores buildings, ground, reflections and atmospheric absorption.'),
      h('p',{class:'north-scale'},...[10,20,40,80,160,320].map(r=>h('span',{},r+' m: '+Math.round(relativeDb(r))+' dB'))),
      h('p',{class:'quiet'},'Educational only; not a measured or validated urban flow or noise map.'));
  }
}
