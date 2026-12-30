/** Fetches, decodes and repairs near-ground tiles off the main thread. */
import { decodeTile } from './codec.ts';
import {LandSurface,neededNeighbours,repairRoads,unpackLanes,type SurfacePart} from './road-mesh.ts';
const post = postMessage as unknown as (m: unknown, t?: Transferable[]) => void;
type Neighbour={dx:number;dz:number;url:string};
const landCache=new Map<string,Promise<LandSurface>>();
async function decode(url:string){const r=await fetch(url);if(!r.ok)throw new Error(String(r.status));return decodeTile(await r.arrayBuffer());}
function remember(url:string,p:Promise<LandSurface>){
  landCache.set(url,p);if(landCache.size>36)landCache.delete(landCache.keys().next().value!);
  return p;
}
function land(url:string){return landCache.get(url)??remember(url,decode(url).then(d=>new LandSurface(d.s)));}
onmessage=async(e:MessageEvent<{id:number;url:string;repair?:boolean;neighbours?:Neighbour[]}>)=>{
  const {id,url,repair,neighbours}=e.data;
  try{
    const {head,s}=await decode(url);
    if(head.surfaceConforming){
      s.traffic=unpackLanes(s.lp);delete s.lp;
    }else if(repair){
      const own=new LandSurface(s);remember(url,Promise.resolve(own));
      const parts:SurfacePart[]=[{dx:0,dz:0,land:own}],need=neededNeighbours(s);
      // Missing neighbour data leaves the unsupported extension clipped; do not invent land.
      await Promise.all((neighbours??[]).filter(n=>need.has(n.dx+','+n.dz)).map(async n=>{
        try{const l=await land(n.url);parts.push({dx:n.dx*1000,dz:n.dz*1000,land:l});}catch{/* unavailable neighbour */}
      }));
      const result=repairRoads(s,parts);s.traffic=result.traffic;
      head.roadRepair={original:result.original,repaired:result.repaired};
    }
    let bytes=0;const transfers=Object.values(s).map((a:any)=>{bytes+=a.byteLength;return a.buffer as ArrayBuffer;});
    post({id,head,s,bytes},transfers);
  }catch(err){post({id,error:String(err)});}
};

