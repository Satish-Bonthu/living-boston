import { describe, it, expect } from 'vitest';
import { ownerMasked, buildingUse } from '../../../web/src/engine/building-use.ts';
import { acousticField, cellAt, nearestOpen, parsePhysicsGrid, solveWindBasis, windComponents, type District } from '../../../web/src/engine/urban-physics.ts';
const grid=(n=21):District=>({id:'synthetic',label:'Test',x0:0,z0:0,n,step:5,building:new Array(n*n).fill(0),ground:new Array(n*n).fill(0)});
describe('Phase 3 city models',()=>{
  it('masks entire far buildings by original ownership, including a boundary-crossing facade',()=>{
    expect(ownerMasked(1,1)).toBe(true);expect(ownerMasked(2,1)).toBe(false);
    expect(ownerMasked(16,32768)).toBe(true);expect(ownerMasked(0,65535)).toBe(false);
    expect(buildingUse(0).name).toContain('Unknown');
  });
  it('validates the actual physics dataset contract and rejects a Phase 2 or malformed grid',()=>{
    const d=grid();
    expect(parsePhysicsGrid({v:2,districts:[d]})).toEqual([d]);
    expect(()=>parsePhysicsGrid({v:1,districts:[d]})).toThrow('Phase 3');
    expect(()=>parsePhysicsGrid({v:2,districts:[{...d,ground:[]}]})).toThrow('Invalid');
    expect(()=>parsePhysicsGrid({v:2,districts:[{...d,building:d.building.map(()=>8)}]})).toThrow('Invalid');
  });
  it('recovers uniform meteorological inflow exactly on the empty grid',()=>{
    const d=grid(),b=solveWindBasis(d),w=windComponents(b,270,8),k=cellAt(d,50,50);
    expect(b.converged).toBe(true);expect(w.x[k]).toBeCloseTo(8,5);expect(w.z[k]).toBeCloseTo(0,5);
    const n=windComponents(b,0,6);expect(n.z[k]).toBeCloseTo(6,5);
  });
  it('converges around a solid footprint and sets zero velocity inside it',()=>{
    const d=grid(31);for(let j=13;j<18;j++)for(let i=13;i<18;i++)d.building[j*d.n+i]=14;
    const b=solveWindBasis(d),w=windComponents(b,270,8);
    expect(b.converged).toBe(true);expect(w.mag[15*d.n+15]).toBe(0);
    expect(w.mag[11*d.n+15]).toBeGreaterThan(8);
    expect(nearestOpen(d,75,75)).not.toBe(15*d.n+15);
  });
  it('matches 6 dB per doubling of distance in free field',()=>{
    const d=grid(),source=cellAt(d,25,50), a=acousticField(d,{source,reference:85,frequency:500,sourceHeight:2,receiverHeight:2,screening:false});
    expect(a.levels[cellAt(d,35,50)]).toBeCloseTo(85,5);
    expect(a.levels[cellAt(d,45,50)]).toBeCloseTo(78.9794,3);
  });
  it('adds frequency-dependent screening only behind an intervening obstacle',()=>{
    const d=grid(),source=cellAt(d,10,50),receiver=cellAt(d,70,50);
    d.building[cellAt(d,40,50)]=14;
    const input={source,reference:85,frequency:250,sourceHeight:2,receiverHeight:2,screening:true};
    const low=acousticField(d,input),high=acousticField(d,{...input,frequency:2000}),free=acousticField(d,{...input,screening:false});
    expect(low.screen[receiver]).toBeGreaterThan(0);expect(high.levels[receiver]).toBeLessThanOrEqual(low.levels[receiver]);expect(low.levels[receiver]).toBeLessThan(free.levels[receiver]);
    expect(low.screen[cellAt(d,25,50)]).toBe(0);
  });
});
