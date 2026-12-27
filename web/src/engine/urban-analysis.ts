import {solid, windComponents,type District,type WindBasis} from './urban-physics.ts';
export type Climate={v:1;source:string;sourceUrl:string;requested:number[];modelCell:number[];period:string[];samples:number;hours:number;step:number;sectors:number;counts:number[][]};
export function parseClimate(x:unknown):Climate {
  const d=x as Climate;
  if(!d||d.v!==1||d.sectors!==16||!(d.step>0)||!Number.isInteger(d.samples)||d.samples<=0||!Array.isArray(d.counts)||d.counts.length!==16||!d.counts.every(c=>Array.isArray(c)&&c.length===d.counts[0].length&&c.every(n=>Number.isInteger(n)&&n>=0))||d.counts.reduce((s,c)=>s+c.reduce((a,b)=>a+b,0),0)!==d.samples)throw Error('Invalid regional wind climatology');
  return d;
}
export function windRose(c:Climate){return c.counts.map(counts=>100*counts.reduce((a,b)=>a+b,0)/c.samples);}
/** Sector-conditioned exceedance with linear potential-flow speed ratios. Regional 10 m
 * wind is treated as the imposed model reference, not a street-level observation. */
export function exposureField(d:District,b:WindBasis,c:Climate,threshold:number):Float32Array{
  const n=d.n*d.n,field=new Float32Array(n),tails=c.counts.map(counts=>{const a=new Float64Array(counts.length+1);for(let i=counts.length-1;i>=0;i--)a[i]=a[i+1]+counts[i];return a;});
  for(let k=0;k<n;k++)if(solid(d,k))field[k]=NaN;
  for(let s=0;s<c.sectors;s++){
    const w=windComponents(b,s*360/c.sectors,1),t=tails[s];
    for(let k=0;k<n;k++){if(solid(d,k)||w.mag[k]<=1e-8)continue;const first=Math.max(0,Math.floor(threshold/(w.mag[k]*c.step)+1e-7)+1);if(first<t.length)field[k]+=100*t[first]/c.samples;}
  }
  return field;
}
export type FieldStats={min:number;mean:number;max:number;p95:number;count:number};
export function fieldStats(f:Float32Array):FieldStats{
  const a=Array.from(f).filter(Number.isFinite);if(!a.length)return {min:NaN,mean:NaN,max:NaN,p95:NaN,count:0};a.sort((a,b)=>a-b);
  return {min:a[0],mean:a.reduce((x,y)=>x+y,0)/a.length,max:a[a.length-1],p95:a[Math.floor(.95*(a.length-1))],count:a.length};
}
/** Approximate solar position from NOAA's fractional-year declination/equation of time.
 * UTC, longitude east-positive, elevation geometric (no refraction). */
export function solarPosition(utc:number,lat:number,lon:number){
  const date=new Date(utc),year=date.getUTCFullYear(),day=(Date.UTC(year,date.getUTCMonth(),date.getUTCDate())-Date.UTC(year,0,1))/86400000+1;
  const hour=date.getUTCHours()+date.getUTCMinutes()/60+date.getUTCSeconds()/3600,rad=Math.PI/180,days=(Date.UTC(year+1,0,1)-Date.UTC(year,0,1))/86400000;
  const g=2*Math.PI/days*(day-1+(hour-12)/24),eq=229.18*(.000075+.001868*Math.cos(g)-.032077*Math.sin(g)-.014615*Math.cos(2*g)-.040849*Math.sin(2*g));
  const dec=.006918-.399912*Math.cos(g)+.070257*Math.sin(g)-.006758*Math.cos(2*g)+.000907*Math.sin(2*g)-.002697*Math.cos(3*g)+.00148*Math.sin(3*g);
  const ha=((hour*60+eq+4*lon)/4-180)*rad,phi=lat*rad;
  const altitude=Math.asin(Math.min(1,Math.max(-1,Math.sin(phi)*Math.sin(dec)+Math.cos(phi)*Math.cos(dec)*Math.cos(ha))))/rad;
  const azimuth=(Math.atan2(Math.sin(ha),Math.cos(ha)*Math.sin(phi)-Math.tan(dec)*Math.cos(phi))/rad+180+360)%360;
  return {altitude,azimuth};
}
export type SolarHorizon={bins:number;angles:Float32Array;roofs:boolean};
/** Ray-march local DSM in 10° azimuth bins; only in-domain structures and terrain.
 * Roof receiver uses the mapped/estimated top, ground receiver 1.5 m AGL.
 * Exclude own raster column; outside the study domain is an unobstructed horizon. */
export function makeHorizon(d:District,roofs:boolean,bins=36):SolarHorizon{
  const n=d.n,N=n*n,angles=new Float32Array(N*bins);angles.fill(NaN);
  for(let k=0;k<N;k++){
    if(roofs!==solid(d,k))continue;
    const i=k%n,j=Math.floor(k/n),base=d.ground[k]+(roofs?d.building[k]+.2:1.5);
    for(let a=0;a<bins;a++){
      const az=a*2*Math.PI/bins,dx=Math.sin(az),dz=-Math.cos(az);let slope=0,last=k;
      // Half-cell sampling reduces skipped diagonal footprints.
      for(let r=.6;r<n*1.5;r+=.5){
        const x=Math.round(i+dx*r),z=Math.round(j+dz*r);if(x<0||z<0||x>=n||z>=n)break;
        const q=z*n+x;if(q===last)continue;last=q;const dist=Math.hypot(x-i,z-j)*d.step;if(dist<1e-8)continue;
        slope=Math.max(slope,(d.ground[q]+d.building[q]-base)/dist);
      }
      angles[k*bins+a]=Math.atan(slope)*180/Math.PI;
    }
  }
  return {bins,angles,roofs};
}
function incident(h:SolarHorizon,k:number,alt:number,az:number){
  if(alt<=0)return false;const a=((az%360+360)%360)/360*h.bins,i=Math.floor(a),f=a-i,o=k*h.bins;
  return alt>h.angles[o+i]*(1-f)+h.angles[o+(i+1)%h.bins]*f;
}
export type SolarMode='instant'|'day'|'year';
export function solarField(d:District,h:SolarHorizon,mode:SolarMode,utc:number,lat:number,lon:number){
  const result=new Float32Array(d.n*d.n);const date=new Date(utc),yr=date.getUTCFullYear(),samples:{altitude:number;azimuth:number;weight:number}[]=[];
  const add=(t:number,weight:number)=>{const s=solarPosition(t,lat,lon);if(s.altitude>0)samples.push({...s,weight});};
  if(mode==='instant')add(utc,1);
  else if(mode==='day'){const start=Date.UTC(yr,date.getUTCMonth(),date.getUTCDate());for(let j=0;j<48;j++)add(start+(j+.5)*1800000,.5);}
  else for(let m=0;m<12;m++){const days=new Date(Date.UTC(yr,m+1,0)).getUTCDate(),start=Date.UTC(yr,m,15);for(let j=0;j<48;j++)add(start+(j+.5)*1800000,.5*days);}
  for(let k=0;k<result.length;k++){if(h.roofs!==solid(d,k)){result[k]=NaN;continue;}let value=0;for(const s of samples)if(incident(h,k,s.altitude,s.azimuth))value+=s.weight;result[k]=value;}
  return {values:result,unobstructed:samples.reduce((a,s)=>a+s.weight,0),sun:solarPosition(utc,lat,lon)};
}
/** Strict interchange format for an external 3D CFD result sampled at known local grid coordinates. */
export type CFDCase={fromDeg:number;referenceMps:number;east:(number|null)[];south:(number|null)[];up:(number|null)[]};
export type CFDData={v:1;districtId:string;label:string;solver:string;heightM:number;n:number;step:number;x0:number;z0:number;cases:CFDCase[]};
export function parseCFD(value:unknown,d:District):CFDData{
  const f=value as CFDData;
  if(!f||f.v!==1||f.districtId!==d.id||f.n!==d.n||f.step!==d.step||f.x0!==d.x0||f.z0!==d.z0||typeof f.label!=='string'||!f.label.trim()||typeof f.solver!=='string'||!f.solver.trim()||!Number.isFinite(f.heightM)||f.heightM<0||!Array.isArray(f.cases)||!f.cases.length||f.cases.length>36)throw Error('CFD file does not match the current sampling grid.');
  for(const c of f.cases){
    if(!c||!Number.isFinite(c.fromDeg)||c.fromDeg<0||c.fromDeg>=360||!Number.isFinite(c.referenceMps)||c.referenceMps<=0)throw Error('Invalid CFD case conditions.');
    for(const a of [c.east,c.south,c.up])if(!Array.isArray(a)||a.length!==d.n*d.n||a.some((v,k)=>solid(d,k)?v!==null&&!Number.isFinite(v):!Number.isFinite(v)))throw Error('CFD components must contain finite values at every open cell.');
  }
  return f;
}
export function cfdComponents(d:District,c:CFDCase){const n=d.n*d.n,x=new Float32Array(n),z=new Float32Array(n),up=new Float32Array(n),mag=new Float32Array(n);for(let k=0;k<n;k++){if(solid(d,k)){mag[k]=NaN;continue;}x[k]=c.east[k]!;z[k]=c.south[k]!;up[k]=c.up[k]!;mag[k]=Math.hypot(x[k],z[k],up[k]);}return {x,z,up,mag};}
