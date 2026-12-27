import * as THREE from 'three';
import { U } from '../engine/env.ts';
import type { Engine } from '../engine/engine.ts';
import type { Clock } from './clock.ts';
import type { App } from './app.ts';
import { h } from './dom.ts';
import { activeService, serviceDay, shapePoint, tripDistance, type Schedule } from '../engine/north-model.ts';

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
  private schedule:Schedule|null=null; private busesOn=false; private loadingBuses=false;
  private lastBus=0;
  private busMesh:THREE.InstancedMesh;
  private hud=h('section',{class:'north-hud',hidden:true,'aria-label':'Northern experience status'});
  private notice=''; private busCount=0; 
  constructor(private en:Engine,private clock:Clock,private app:App) {
    this.busMesh=new THREE.InstancedMesh(new THREE.BoxGeometry(3.1,3.4,12),new THREE.MeshBasicMaterial({color:0xffce49}),500);
    this.busMesh.count=0;this.busMesh.frustumCulled=false;this.busMesh.visible=false;en.scene.add(this.busMesh);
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
    if(this.notice)lines.push(this.notice);
    this.hud.hidden=!lines.length&&!this.sound.context;
    this.hud.replaceChildren(...lines.map(s=>h('p',{},s))); if(this.playing)this.hud.append(h('button',{onclick:()=>this.stop()},'Stop flight')); if(this.sound.context)this.hud.append(h('button',{onclick:()=>{this.sound.stop();this.status();}},'Mute ambience')); 
  }
  setPreset(p:Preset) {
    this.en.setAppearance('live',false);this.preset=p;this.clock.preview=p==='winter'?'snow':p==='summer'?'summer':p==='aurora'?'aurora':null;
    this.clock.setSeasonal(p==='actual'?null:P[p]());U.uAurora.value=p==='aurora'?1:0; this.en.rig.cam.fov=p==='aurora'?56:this.en.city.detail?28:20; this.en.rig.cam.updateProjectionMatrix();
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
  private tick(dt:number,t:number){
    // The miniature's usual 20° lens cannot see above the horizon at its minimum tilt.
    // A wide sky lens reveals the auroral curtains and restores the original lens on exit.
    const cam=this.en.rig.cam, target=U.uAurora.value>0?56:this.en.city.detail?28:20;
    if(Math.abs(cam.fov-target)>.05){cam.fov+=(target-cam.fov)*(1-Math.exp(-dt*3));cam.updateProjectionMatrix(); U.uPx.value=2*Math.tan(cam.fov*Math.PI/360)/this.en.post.h;}
    if(this.playing&&t>=this.next){if(this.shot>=scenes.length){this.playing=false;this.status();}else{const [,p]=scenes[this.shot++];this.en.rig.flyTo(p,6);this.next=t+12000;this.status();}}
    if(this.busesOn&&t-this.lastBus>1000){this.lastBus=t;this.updateBuses();}
  }
  private render(el:HTMLElement) {
    const section=(label:string)=>h('div',{class:'dh'},h('h2',{},label));
    const btn=(label:string,fn:()=>void,active=false)=>h('button',{class:active?'on':'',onclick:fn},label);
    const redraw=()=>this.render(el);
    el.replaceChildren(section('Northern experiences'),h('p',{class:'quiet'},'Reykjavík, beyond the ordinary map. Previews do not change live vehicle time.'),
      section('Icelandic light'),h('div',{class:'chips'},...([['Actual','actual'],['Winter snow','winter'],['Midnight twilight','summer'],['Northern Lights','aurora']] as [string,Preset][]).map(([n,p])=>btn(n,()=>{this.setPreset(p);redraw();},this.preset===p))),
      h('p',{class:'quiet'},'Solstice lighting uses Reykjavík’s solar geometry. Summer shows local solar midnight (01:30 UTC), when the sun dips below the horizon. Aurora and weather are artistic simulations.'),
      section('Guided flight'),h('div',{class:'chips'},btn(this.playing?'Stop':'Play 72-second flight',()=>{if(this.playing){this.stop();redraw();}else this.start();},this.playing),btn(this.sound.context?'Mute ambience':'Wind & surf ambience',()=>void this.toggleSound().then(redraw),!!this.sound.context)),
      h('p',{class:'quiet'},'Six landmark views. Move the camera to interrupt. Optional synthesized wind and surf, not a field recording.'),
      section('Living city'),h('div',{class:'chips'},btn(this.busesOn?'Hide scheduled buses':'Show scheduled buses',()=>void this.toggleBuses().then(redraw),this.busesOn)),
      h('p',{class:'quiet'},'Estimated positions from timetable and route shapes, not live GPS. ',h('a',{href:link,target:'_blank',rel:'noopener noreferrer'},'Based on data from ASHB'),'. Live access needs approval. Actual aircraft, harbour and weather feeds retain their source status.'),
      section('Physics Lab'),h('p',{class:'quiet'},'Wind and acoustic study areas are now in their dedicated Physics Lab toolbar.'),btn('Open Physics Lab',()=>this.app.toggle('physics')),
      section('Building use'),btn('Open building palette',()=>this.app.toggle('building-use')));

  }
}
