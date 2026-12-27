import { describe, expect, it } from 'vitest';
import { activeService, serviceDay, shapePoint, tripDistance, windVector, relativeDb, type Schedule } from '../../../web/src/engine/north-model.ts';
describe('Reykjavík reduced models',()=>{
  it('uses UTC Iceland service dates and exception overrides',()=>{
    const day=serviceDay(Date.UTC(2026,11,27,12));
    const s:Schedule={v:1,shapes:{},trips:[],calendar:{a:['20261201','20261231',0,0,0,0,0,0,1]},exceptions:{}};
    expect(day.day).toBe('20261227'); expect(day.weekday).toBe(6); expect(activeService(s,'a',day)).toBe(true);
    s.exceptions[day.day]={a:2,b:1};expect(activeService(s,'a',day)).toBe(false);expect(activeService(s,'b',day)).toBe(true);
    expect(activeService(s,'a',serviceDay(Date.UTC(2027,0,3)))).toBe(false);
  });
  it('interpolates travel between stops, waits during scheduled dwell and excludes inactive trips',()=>{
    const stops:[number,number,number][]=[[0,10,0],[30,45,100],[60,60,200]];
    expect(tripDistance(stops,20)).toBe(50);expect(tripDistance(stops,40)).toBe(100);expect(tripDistance(stops,61)).toBeNull();
    expect(shapePoint([[0,0,0],[100,100,0]],25).x).toBe(25);
  });
  it('uses meteorological wind from north toward south, perturbing flow around a circular obstacle',()=>{
    expect(windVector(0,0,0,10,[])).toEqual([0,10]);
    expect(windVector(0,0,0,10,[[0,0,5]])).toEqual([0,0]);
    expect(windVector(5.1,0,0,10,[[0,0,5]])[1]).toBeGreaterThan(10);
  });
  it('models -6 dB per distance doubling, without claiming measured levels',()=>{
    expect(relativeDb(10)).toBeCloseTo(0);expect(relativeDb(20)).toBeCloseTo(-6.0206);expect(relativeDb(100)).toBeCloseTo(-20);
  });
});
