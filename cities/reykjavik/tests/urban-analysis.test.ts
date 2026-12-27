import {describe,it,expect} from 'vitest';
import {parseClimate,windRose,exposureField,solarPosition,makeHorizon,solarField,parseCFD,cfdComponents,fieldStats,type Climate} from '../../../web/src/engine/urban-analysis.ts';
import {solveWindBasis,type District} from '../../../web/src/engine/urban-physics.ts';
const grid=(n=11):District=>({id:'test',label:'Test',x0:0,z0:0,n,step:8,building:Array(n*n).fill(0),ground:Array(n*n).fill(0)});
const data=():Climate=>({v:1,source:'test',sourceUrl:'',requested:[0,0],modelCell:[0,0],period:['2021','2025'],samples:4,hours:4,step:1,sectors:16,counts:Array.from({length:16},(_,i)=>i===4?[0,1,1,1,1]:[0,0,0,0,0])});
describe('Urban Physics Studio',()=>{
 it('uses strict exceedance and directional sample weights',()=>{
  const d=grid(),b=solveWindBasis(d),c=parseClimate(data());expect(windRose(c)[4]).toBe(100);
  expect(exposureField(d,b,c,2)[60]).toBeCloseTo(50);expect(exposureField(d,b,c,4)[60]).toBeCloseTo(0);
  expect(()=>parseClimate({...c,samples:5})).toThrow();
 });
 it('solar position is seasonally and geometrically plausible at Reykjavík',()=>{
  const s=solarPosition(Date.UTC(2026,5,21,13,30),64.1466,-21.9426),w=solarPosition(Date.UTC(2026,11,21,13,30),64.1466,-21.9426);
  expect(s.altitude).toBeGreaterThan(48);expect(s.altitude).toBeLessThan(51);expect(w.altitude).toBeGreaterThan(1);expect(w.altitude).toBeLessThan(4);expect(s.azimuth).toBeCloseTo(180,0);
 });
 it('shadow from a tall wall reduces daytime hours compared with an unobstructed grid',()=>{
  const d=grid(11),open=makeHorizon(d,false),t=Date.UTC(2026,5,21,13,30),k=5*d.n+5;
  expect(solarField(d,open,'day',t,64.1466,-21.9426).values[k]).toBeCloseTo(solarField(d,open,'day',t,64.1466,-21.9426).unobstructed);
  for(let i=0;i<d.n;i++)d.building[7*d.n+i]=40;
  const blocked=makeHorizon(d,false);expect(solarField(d,blocked,'day',t,64.1466,-21.9426).values[k]).toBeLessThan(solarField(d,open,'day',t,64.1466,-21.9426).values[k]);
  const roof=makeHorizon(d,true);expect(Number.isFinite(solarField(d,roof,'day',t,64.1466,-21.9426).values[7*d.n+5])).toBe(true);
  expect(Number.isNaN(solarField(d,roof,'day',t,64.1466,-21.9426).values[k])).toBe(true);
 });
 it('keeps the direct sun field binary and dark at winter midnight',()=>{
   const d=grid(),h=makeHorizon(d,false);
   const f=solarField(d,h,'instant',Date.UTC(2026,11,21),64.1466,-21.9426);
   expect(f.values.every(x=>x===0)).toBe(true);
 });
 it('validates sample alignment and preserves all three imported velocity components',()=>{
  const d=grid(),n=d.n*d.n;
  const f={v:1,districtId:d.id,label:'synthetic regression',solver:'test',heightM:2,n:d.n,step:d.step,x0:d.x0,z0:d.z0,cases:[{fromDeg:270,referenceMps:5,east:Array(n).fill(3),south:Array(n).fill(4),up:Array(n).fill(12)}]};
  const c=parseCFD(f,d),v=cfdComponents(d,c.cases[0]);expect(v.mag[0]).toBeCloseTo(13);expect(v.up[0]).toBe(12);
  expect(()=>parseCFD({...f,x0:1},d)).toThrow();expect(()=>parseCFD({...f,cases:[{...f.cases[0],up:[null]}]},d)).toThrow();
  expect(fieldStats(v.mag).p95).toBe(13);
 });
});
