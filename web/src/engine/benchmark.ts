/** Browser-local measurement. RAF intervals include CPU, GPU, scheduling and
 * refresh pacing; they are not a direct GPU timer or a theoretical GPU test. */
export interface FrameSample {
  ms:number; calls:number; triangles:number; tiles:number; decodedMB:number;
  pending:number; width:number; height:number; tier:string; scale:number;
}
export interface BenchmarkResult {
  durationSeconds:number; frames:number; meanFps:number; medianMs:number; p95Ms:number;
  worstMs:number; averageCalls:number; averageTriangles:number; peakDecodedMB:number;
  peakTiles:number; peakPending:number; tiers:Record<string,number>;
  resolutions:string[]; note:string;
}
const round=(n:number)=>Math.round(n*100)/100;
export function summarise(samples:FrameSample[]):BenchmarkResult|null {
  if(!samples.length)return null;
  const times=samples.map(s=>s.ms).sort((a,b)=>a-b),total=times.reduce((a,b)=>a+b,0);
  const pct=(p:number)=>times[Math.min(times.length-1,Math.max(0,Math.ceil(times.length*p)-1))];
  const mean=(get:(s:FrameSample)=>number)=>samples.reduce((n,s)=>n+get(s),0)/samples.length;
  const tiers:Record<string,number>={};
  for(const s of samples)tiers[s.tier]=(tiers[s.tier]??0)+1;
  return {
    durationSeconds:round(total/1000),frames:samples.length,meanFps:round(1000*samples.length/total),
    medianMs:round(pct(.5)),p95Ms:round(pct(.95)),worstMs:round(times[times.length-1]),
    averageCalls:Math.round(mean(s=>s.calls)),averageTriangles:Math.round(mean(s=>s.triangles)),
    peakDecodedMB:Math.max(...samples.map(s=>s.decodedMB)),peakTiles:Math.max(...samples.map(s=>s.tiles)),
    peakPending:Math.max(...samples.map(s=>s.pending)),tiers,
    resolutions:[...new Set(samples.map(s=>s.width+'×'+s.height))],
    note:'RAF frame intervals on this device; triangle/call counters include render passes. Decoded tile memory is an estimate, not measured VRAM. No data uploaded.'
  };
}
export class RenderBenchmark {
  samples:FrameSample[]=[];active=false;remaining=0;result:BenchmarkResult|null=null;private elapsed=0;private duration=20;
  begin(seconds=20){this.samples=[];this.elapsed=0;this.duration=Math.max(1,seconds);this.remaining=this.duration;this.active=true;this.result=null;}
  sample(s:FrameSample){if(!this.active||!Number.isFinite(s.ms)||s.ms<=0)return;
    this.samples.push(s);this.elapsed+=s.ms/1000;this.remaining=Math.max(0,this.duration-this.elapsed);
    if(this.elapsed>=this.duration||this.samples.length>=5000){this.active=false;this.result=summarise(this.samples);this.remaining=0;}
  }
  cancel(){this.active=false;this.remaining=0;this.samples=[];this.result=null;}
}
