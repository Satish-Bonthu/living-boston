import {describe,it,expect} from 'vitest';
import {decodePlan,planPixel,chooseRaster} from '../web/src/engine/planning-data.ts';
import {readFileSync} from 'node:fs';
import type {PlanManifest} from '../web/src/engine/planning-data.ts';
describe('municipal planning index',()=>{
 it('decodes independent zone and housing identifiers without truncation',()=>{
   for(const [zone,project] of [[0,0],[827,650],[1023,16383],[2,64]]){
     expect(decodePlan(zone&255,(zone>>8)|((project&63)<<2),project>>6)).toEqual({zone,project});
   }
 });
 it('matches raster direction and does not clamp outside the coverage',()=>{
   const r={file:'x',x:-4,z:-8,width:2,height:2,step:4};
   const bytes=new Uint8Array([1,4,0,255,2,8,0,255,3,12,0,255,4,16,0,255]);
   expect(planPixel(r,bytes,-3,-7)).toEqual({zone:1,project:1});
   expect(planPixel(r,bytes,1,-3)).toEqual({zone:4,project:4});
   expect(planPixel(r,bytes,4,-3)).toEqual({zone:0,project:0});
   expect(chooseRaster([{...r,step:16},r],-3,-7)).toBe(r);
 });
 it('ships a verifiable record index and two PNGs',()=>{
   const root='cities/reykjavik/static/planning/';
   const m:PlanManifest=JSON.parse(readFileSync(root+'manifest.json','utf8'));
   expect(m.zones.length).toBeGreaterThan(800);expect(m.projects.length).toBeGreaterThan(600);
   expect(m.zones.every((z,i)=>z.id===i+1&&z.center.every(Number.isFinite)&&m.categories.some(c=>c.id===z.category))).toBe(true);
   expect(m.projects.every((p,i)=>p.id===i+1&&p.center.every(Number.isFinite))).toBe(true);
   expect(m.sources.length).toBe(2);
   for(const r of m.rasters){const b=readFileSync(root+r.file);expect(b.readUInt32BE(16)).toBe(r.width);expect(b.readUInt32BE(20)).toBe(r.height);}
 });
});
