import { expect, test } from 'vitest';
import { RenderBenchmark,summarise, type FrameSample } from '../web/src/engine/benchmark.ts';
const sample=(ms:number):FrameSample=>({ms,calls:5,triangles:400,tiles:8,decodedMB:30,pending:0,width:800,height:600,tier:'low',scale:1});
test('uses summed actual frame intervals, not a mean of instantaneous FPS',()=>{
 const r=summarise([sample(10),sample(20),sample(30),sample(40)])!;
 expect(r.meanFps).toBe(40);expect(r.p95Ms).toBe(40);expect(r.averageTriangles).toBe(400);
});
test('terminates a timed run and permits cancellation',()=>{
 const b=new RenderBenchmark();b.begin(1);
 for(let i=0;i<50;i++)b.sample(sample(20));
 expect(b.active).toBe(false);expect(b.result?.meanFps).toBe(50);
 b.begin();b.cancel();expect(b.result).toBeNull();expect(b.active).toBe(false);
});
