import {expect,test,vi} from 'vitest';
import {loadTerrainBuffers,newStartupTimings} from '../web/src/engine/startup.ts';

test('starts base, pilot and shore transfers concurrently before any response settles',async()=>{
  const pending=new Map<string,(r:Response)=>void>();
  const fetcher=vi.fn((url:RequestInfo|URL)=>new Promise<Response>(resolve=>pending.set(String(url),resolve))) as unknown as typeof fetch;
  const result=loadTerrainBuffers('release',true,fetcher);
  const keys=[...pending.keys()];
  expect(keys).toEqual(['/city/height.bin?v=release','/city/pilot-height.bin?v=release','/city/shore.bin?v=release']);
  pending.get(keys[2])!(new Response(new Uint8Array([3])));
  pending.get(keys[0])!(new Response(new Uint8Array([1])));
  pending.get(keys[1])!(new Response(new Uint8Array([2])));
  const {height,pilot,shore}=await result;
  expect([...new Uint8Array(height)]).toEqual([1]);
  expect([...new Uint8Array(pilot!)]).toEqual([2]);
  expect([...new Uint8Array(shore!)]).toEqual([3]);
});
test('tolerates absent optional shore, but fails closed on missing required terrain',async()=>{
  const make=(missing:string)=>vi.fn(async(url:RequestInfo|URL)=>String(url).includes(missing)?new Response('',{status:404}):new Response(new Uint8Array([1]))) as unknown as typeof fetch;
  const noPilot=await loadTerrainBuffers('v',false,make('shore'));
  expect(noPilot.pilot).toBeNull();
  expect(noPilot.shore).toBeNull();
  await expect(loadTerrainBuffers('v',true,make('pilot-height'))).rejects.toThrow('City pilot-height unavailable');
  await expect(loadTerrainBuffers('v',false,make('height'))).rejects.toThrow('City height unavailable');
});
test('startup metrics are independent and unmeasured initially',()=>{
  const a=newStartupTimings(),b=newStartupTimings();
  a.manifestMs=1;
  expect(b.manifestMs).toBeNull();
  expect(a.firstRevealMs).toBeNull();
});
