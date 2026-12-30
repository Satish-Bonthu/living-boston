import {describe,it,expect} from 'vitest';
import {LandSurface,repairRoads,neededNeighbours,extractLanes,LANE_STRIDE,conformOverlay,packLanes,unpackLanes} from '../web/src/engine/road-mesh.ts';
import type {Sections} from '../web/src/engine/codec.ts';
const Q=16;
const packed=(points:number[][])=>new Int16Array(points.flatMap(([x,y,z,s=0])=>[Math.round(x*Q),Math.round(y*Q),Math.round(z*Q),Math.round(s*4)]));
const base=(xmin:number,xmax:number,zmin=-10,zmax=10,h=(x:number,z:number)=>3+x*.125+z*.125):Sections=>({bp:packed([[xmin,h(xmin,zmin),zmin],[xmax,h(xmax,zmin),zmin],[xmax,h(xmax,zmax),zmax],[xmin,h(xmin,zmax),zmax]]),ba:new Uint8Array(16),bi:new Uint16Array([0,1,2,0,2,3])});
const strip=(start:number,end:number,height=15):Sections=>({op:packed([[start,height,-3,0],[start,height,3,0],[end,height,-3,end-start],[end,height,3,end-start]]),oa:new Uint8Array([30,0,24,2,30,255,24,2,30,0,24,2,30,255,24,2]),oi:new Uint16Array([1,3,0,0,3,2])});
describe('terrain-conforming roads',()=>{
 it('clips unsupported shore, follows the terrain plane and retains road attributes',()=>{
   const s={...base(-8,8),...strip(0,14)},land=new LandSurface(s),r=repairRoads(s,[{dx:0,dz:0,land}]);
   expect(r.original).toBe(2);expect(r.repaired).toBeGreaterThan(0);expect(s.op).toBeInstanceOf(Float32Array);
   for(let k=0;k<s.op.length;k+=4){const x=s.op[k]*32767/16,y=s.op[k+1]*32767/16,z=s.op[k+2]*32767/16;expect(x).toBeLessThanOrEqual(8.0001);expect(y).toBeCloseTo(3+x*.125+z*.125+.012,3);expect(s.oa[k]).toBe(30);expect(s.oa[k+2]).toBe(24);}
   // Lane centre support stops before water, and both traffic directions survive.
   const directions=new Set<number>();for(let k=0;k<r.traffic.length;k+=LANE_STRIDE){expect(r.traffic[k]).toBeLessThanOrEqual(8);expect(r.traffic[k+3]).toBeLessThanOrEqual(8);directions.add(r.traffic[k+10]);}
   expect(directions).toEqual(new Set([-1,1]));
 });
 it('uses neighbour land instead of chopping a roadway at a tile boundary',()=>{
   const s={...base(491,500,-10,10,()=>4),...strip(496,506,4)},other=base(-500,-490,-10,10,()=>4);
   expect(neededNeighbours(s)).toContain('1,0');
   const r=repairRoads(s,[{dx:0,dz:0,land:new LandSurface(s)},{dx:1000,dz:0,land:new LandSurface(other)}]);
   expect(Math.max(...Array.from(s.op as Float32Array).filter((_,i)=>i%4===0).map(v=>v*32767/16))).toBeCloseTo(506,3);
   expect(r.traffic.length).toBeGreaterThan(0);
   expect(Math.max(...Array.from(r.traffic).filter((_,i)=>i%LANE_STRIDE===3))).toBeCloseTo(506,3);
 });
 it('leaves elevated bridge decks unmodified and derives bridge lanes',()=>{
   const b=strip(0,20,18),s={...base(-8,8),sp:b.op,sa:b.oa,si:b.oi},original=s.sp;
   const r=repairRoads(s,[{dx:0,dz:0,land:new LandSurface(s)}]);expect(s.sp).toBe(original);
   expect(r.traffic.length).toBeGreaterThan(0);expect(r.traffic[1]).toBeCloseTo(18.04,3);
 });
 it('does not generate traffic along pavements, area triangles or round caps',()=>{
   const b=strip(0,20);b.oa[0]=27;b.oa[4]=27;b.oa[8]=27;b.oa[12]=27;
   expect(extractLanes(b.op,b.oa,b.oi,null).length).toBe(0);
 });
});

describe('offline shared ground surface',()=>{
 it('projects landscape and roads to actual ground with a quantized stand-off',()=>{
   const s=strip(-6,14);for(let k=0;k<s.oa.length;k+=4){s.oa[k]=1;s.oa[k+2]=0;}
   const land=new LandSurface(base(-8,8)),r=conformOverlay([{s,dx:0,dz:0}],land,500);
   expect(r.output).toBeGreaterThan(0);
   for(let j=0;j<r.oi.length;j+=3){
     const p=[r.oi[j],r.oi[j+1],r.oi[j+2]].map(k=>[r.op[k*4]/16,r.op[k*4+1]/16,r.op[k*4+2]/16]);
     const [x,y,z]=[0,1,2].map(k=>p.reduce((v,q)=>v+q[k]/3,0));
     expect(x).toBeLessThanOrEqual(8.0001);expect(land.height(x,z)).not.toBeNull();expect(Math.abs(y-land.height(x,z)!-.125)).toBeLessThan(.08);
   }
 });
 it('rejects a wide miter spike and holds the specified road width',()=>{
   const s=strip(-4,4);s.op[2]=-16*9;s.op[6]=16*9; // excessive source width
   const r=conformOverlay([{s,dx:0,dz:0}],new LandSurface(base(-10,10,-15,15,()=>4)),500);
   expect(r.oi.length).toBeGreaterThan(0);expect(Math.max(...Array.from(r.op).filter((_,i)=>i%4===2).map(v=>Math.abs(v)/16))).toBeLessThanOrEqual(3.0625);
 });
 it('gives the crossing overlay to the actual owner tile',()=>{
   const s=strip(496,506),land=new LandSurface(base(-500,-490,-10,10,()=>4));
   const r=conformOverlay([{s,dx:-1000,dz:0}],land,500);
   expect(r.oi.length).toBeGreaterThan(0);
   expect(Math.min(...Array.from(r.op).filter((_,i)=>i%4===0))/16).toBeGreaterThanOrEqual(-500);
 });
 it('round trips signed lane positions, along-station and direction',()=>{
   const a=Float32Array.from([-499.125,4.125,499.125,498.5,4.5,-2.5,120.5,125,30,1,-1]);
   expect(unpackLanes(packLanes(a))).toEqual(a);
 });
});
