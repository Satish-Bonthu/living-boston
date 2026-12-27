import {describe,it,expect} from 'vitest';
import {streamlines,isolines} from '../web/src/engine/field-visuals.ts';
import type {District} from '../web/src/engine/urban-physics.ts';
const grid=(n=24):District=>({id:'test',label:'test',x0:0,z0:0,n,step:8,building:new Array(n*n).fill(0),ground:new Array(n*n).fill(0)});
describe('scientific display interpolation',()=>{
 it('integrates a uniform horizontal field and stops at the mask',()=>{
   const d=grid();for(let j=0;j<d.n;j++)d.building[j*d.n+12]=10;
   const x=new Float32Array(d.n*d.n).fill(1),z=new Float32Array(x.length),paths=streamlines(d,{x,z},5);
   expect(paths.length).toBeGreaterThan(0);
   for(const p of paths){expect(p.length).toBeGreaterThanOrEqual(8);expect(p.every(q=>Math.abs(q[1]-p[0][1])<1e-6&&Math.round(q[0])!==12)).toBe(true);expect(p.every(q=>q[0]<11.5)||p.every(q=>q[0]>=12.5)).toBe(true);}
 });
 it('extracts linear scalar contours without crossing invalid samples',()=>{
   const d=grid(5),field=Float32Array.from({length:25},(_,i)=>i%5);
   field[2*5+2]=NaN;
   const result=isolines(d,field,[1.5]);expect(result[0].segments.length).toBeGreaterThan(0);
   for(const s of result[0].segments)for(const p of s){expect(p[0]).toBeCloseTo(1.5,6);expect(p[1]<1.01||p[1]>2.99).toBe(true);}
   expect(Number.isNaN(field[12])).toBe(true);
 });
});
