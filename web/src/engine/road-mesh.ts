/**
 * Repair legacy road ribbons using the *rendered* land mesh, not the coarser
 * height grid. All clipping is in local tile metres (x east, z south).
 * Only at-grade ribbons are repaired; separately baked bridge decks stay intact.
 */
import type {Sections} from './codec.ts';
type V={x:number;y:number;z:number;a:number;s:number};
type Tri={v:[V,V,V];minX:number;maxX:number;minZ:number;maxZ:number;den:number};
const Q=16, BIN=32, EPS=1e-7;
const cross=(a:V,b:V,c:V)=>(b.x-a.x)*(c.z-a.z)-(b.z-a.z)*(c.x-a.x);
const lerp=(a:V,b:V,t:number):V=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,z:a.z+(b.z-a.z)*t,a:a.a+(b.a-a.a)*t,s:a.s+(b.s-a.s)*t});
const vertex=(p:Int16Array,a:Uint8Array,i:number,dx=0,dz=0):V=>({x:p[i*4]/Q+dx,y:p[i*4+1]/Q,z:p[i*4+2]/Q+dz,a:a[i*4+1],s:p[i*4+3]});
const road=(m:number,w:number)=>w>0&&(m===17||(m>=27&&m<=35)||m===39);
const motor=(m:number)=>m>=30&&m<=32;
const key=(x:number,z:number)=>x+','+z;
export class LandSurface {
  private bins=new Map<string,Tri[]>();
  constructor(s:Sections){
    const p=s.bp as Int16Array|undefined,a=s.ba as Uint8Array|undefined,i=s.bi as Uint16Array|Uint32Array|undefined;
    if(!p||!a||!i)return;
    for(let j=0;j<i.length;j+=3){
      const m=a[i[j]*4];if(m!==0&&m!==20)continue; // land and solid pier top only
      const v:[V,V,V]=[vertex(p,a,i[j]),vertex(p,a,i[j+1]),vertex(p,a,i[j+2])],den=cross(...v);
      if(Math.abs(den)<EPS)continue; // vertical seawalls and degenerate triangles
      const t:Tri={v,minX:Math.min(...v.map(q=>q.x)),maxX:Math.max(...v.map(q=>q.x)),minZ:Math.min(...v.map(q=>q.z)),maxZ:Math.max(...v.map(q=>q.z)),den};
      for(let z=Math.floor(t.minZ/BIN);z<=Math.floor(t.maxZ/BIN);z++)for(let x=Math.floor(t.minX/BIN);x<=Math.floor(t.maxX/BIN);x++){
        const k=key(x,z),b=this.bins.get(k);if(b)b.push(t);else this.bins.set(k,[t]);
      }
    }
  }
  candidates(x0:number,z0:number,x1:number,z1:number){
    const out=new Set<Tri>();
    for(let z=Math.floor(z0/BIN);z<=Math.floor(z1/BIN);z++)for(let x=Math.floor(x0/BIN);x<=Math.floor(x1/BIN);x++)
      for(const t of this.bins.get(key(x,z))??[])if(t.maxX>=x0-EPS&&t.minX<=x1+EPS&&t.maxZ>=z0-EPS&&t.minZ<=z1+EPS)out.add(t);
    return out;
  }
  height(x:number,z:number):number|null{
    const p:V={x,z,y:0,a:0,s:0};let found:number|null=null;
    for(const t of this.candidates(x,z,x,z)){
      const a=cross(t.v[1],t.v[2],p)/t.den,b=cross(t.v[2],t.v[0],p)/t.den,c=1-a-b;
      if(a>=-EPS&&b>=-EPS&&c>=-EPS){const y=a*t.v[0].y+b*t.v[1].y+c*t.v[2].y;found=found===null?y:Math.max(found,y);}
    }return found;
  }
}
export type SurfacePart={dx:number;dz:number;land:LandSurface};
function clip(poly:V[],t:Tri):V[]{
  const sign=Math.sign(t.den);
  for(let k=0;k<3&&poly.length;k++){
    const a=t.v[k],b=t.v[(k+1)%3],out:V[]=[];
    let prev=poly[poly.length-1],d0=cross(a,b,prev)*sign;
    for(const cur of poly){
      const d1=cross(a,b,cur)*sign;
      if((d0>=-EPS)!==(d1>=-EPS))out.push(lerp(prev,cur,d0/(d0-d1)));
      if(d1>=-EPS)out.push(cur);prev=cur;d0=d1;
    }poly=out;
  }return poly;
}
function project(t:Tri,v:V):V{
  const a=cross(t.v[1],t.v[2],v)/t.den,b=cross(t.v[2],t.v[0],v)/t.den;
  return {...v,y:a*t.v[0].y+b*t.v[1].y+(1-a-b)*t.v[2].y+.012};
}
function bounds(v:V[]){return [Math.min(...v.map(p=>p.x)),Math.min(...v.map(p=>p.z)),Math.max(...v.map(p=>p.x)),Math.max(...v.map(p=>p.z))] as const;}
export function neededNeighbours(s:Sections):Set<string>{
  const found=new Set<string>(),p=s.op as Int16Array|undefined,a=s.oa as Uint8Array|undefined;
  if(!p||!a)return found;
  // Include both cardinal neighbours and a corner when a strip crosses two edges.
  for(let i=0;i<p.length;i+=4)if(road(a[i],a[i+2])){
    const dx=p[i]<-8000?-1:p[i]>8000?1:0,dz=p[i+2]<-8000?-1:p[i+2]>8000?1:0;
    if(dx)found.add(key(dx,0));if(dz)found.add(key(0,dz));if(dx&&dz)found.add(key(dx,dz));
  }return found;
}
function surfaceHeight(parts:SurfacePart[],x:number,z:number):number|null{
  for(const p of parts){const u=x-p.dx,v=z-p.dz;if(Math.abs(u)>500+EPS||Math.abs(v)>500+EPS)continue;const y=p.land.height(u,v);if(y!==null)return y;}
  return null;
}
/** Lane records: x0,y0,z0,x1,y1,z1, along0,along1, material,lane,direction.
 * Derive only from paired strip triangles; caps and polygons are never routes. */
export const LANE_STRIDE=11;
export function extractLanes(p:Int16Array|undefined,a:Uint8Array|undefined,i:Uint16Array|Uint32Array|undefined,parts:SurfacePart[]|null):Float32Array {
  const out:number[]=[];if(!p||!a||!i)return new Float32Array();
  for(let j=0;j+5<i.length;j+=3){
    const b=i[j+2],m=a[b*4];
    if(!motor(m)||i[j]!==b+1||i[j+1]!==b+3||i[j+3]!==b||i[j+4]!==b+3||i[j+5]!==b+2||a[b*4+1]!==0||a[(b+1)*4+1]!==255||a[(b+2)*4+1]!==0||a[(b+3)*4+1]!==255)continue;
    j+=3;
    const l0=vertex(p,a,b),r0=vertex(p,a,b+1),l1=vertex(p,a,b+2),r1=vertex(p,a,b+3),flags=a[b*4+3],n=Math.max(1,Math.min(6,flags&15)),one=!!(flags&16);
    const s0=l0.s/4;let s1=l1.s/4;if(s1<s0-4000)s1+=8000;if(s1-s0<.05)continue;
    const len=Math.hypot((l1.x+r1.x-l0.x-r0.x)/2,(l1.z+r1.z-l0.z-r0.z)/2);if(len<.08||len>220)continue;
    const steps=Math.max(1,Math.ceil(len/5));
    for(let lane=0;lane<n;lane++){
      const f=(lane+.5)/n,dir=one||lane>=n/2?1:-1,A=lerp(l0,r0,f),B=lerp(l1,r1,f);
      for(let it=0;it<steps;it++){
        const u=it/steps,v=(it+1)/steps,P=lerp(A,B,u),R=lerp(A,B,v);
        const y0=parts?surfaceHeight(parts,P.x,P.z):P.y,y1=parts?surfaceHeight(parts,R.x,R.z):R.y;
        // A lane stops at unsupported shore, never drives over a missing road.
        if(y0===null||y1===null||parts&&surfaceHeight(parts,(P.x+R.x)/2,(P.z+R.z)/2)===null)continue;
        out.push(P.x,y0+.04,P.z,R.x,y1+.04,R.z,s0+(s1-s0)*u,s0+(s1-s0)*v,m,lane,dir);
      }
    }
  }return Float32Array.from(out);
}
/** Produce a non-quantized overlay (normalized pos4) with exact triangle
 * clipping; the original geographic polygons and bridge meshes are retained. */
export function repairRoads(s:Sections,parts:SurfacePart[]){
  const p=s.op as Int16Array|undefined,a=s.oa as Uint8Array|undefined,i=s.oi as Uint16Array|Uint32Array|undefined;
  const lanes=extractLanes(p,a,i,parts),bridge=extractLanes(s.sp,s.sa,s.si,null);
  const traffic=new Float32Array(lanes.length+bridge.length);traffic.set(lanes);traffic.set(bridge,lanes.length);
  if(!p||!a||!i)return {traffic,original:0,repaired:0};
  const pos:number[]=[],attr:number[]=[],idx:number[]=[],keep=new Map<number,number>();
  const orig=(n:number)=>{let k=keep.get(n);if(k!==undefined)return k;k=pos.length/4;keep.set(n,k);for(let m=0;m<4;m++){pos.push(p[n*4+m]/32767);attr.push(a[n*4+m]);}return k;};
  let original=0,repaired=0;
  for(let j=0;j<i.length;j+=3){
    const m=a[i[j]*4],width=a[i[j]*4+2],flags=a[i[j]*4+3];
    if(!road(m,width)){idx.push(orig(i[j]),orig(i[j+1]),orig(i[j+2]));continue;}
    original++;
    const world=[vertex(p,a,i[j]),vertex(p,a,i[j+1]),vertex(p,a,i[j+2])],bb=bounds(world);
    if(Math.abs(cross(world[0],world[1],world[2]))<EPS)continue;
    for(const part of parts){
      if(bb[2]<part.dx-500||bb[0]>part.dx+500||bb[3]<part.dz-500||bb[1]>part.dz+500)continue;
      const v=world.map(q=>({...q,x:q.x-part.dx,z:q.z-part.dz}));
      for(const t of part.land.candidates(bb[0]-part.dx,bb[1]-part.dz,bb[2]-part.dx,bb[3]-part.dz)){
        const poly=clip(v,t);if(poly.length<3)continue;
        const start=pos.length/4,good:number[]=[];
        for(let k=1;k+1<poly.length;k++)if(Math.abs(cross(poly[0],poly[k],poly[k+1]))>1e-5)good.push(start,start+k,start+k+1);
        if(!good.length)continue;
        for(const q of poly){const z=project(t,q);pos.push((z.x+part.dx)*Q/32767,z.y*Q/32767,(z.z+part.dz)*Q/32767,z.s/32767);attr.push(m,Math.round(Math.max(0,Math.min(255,z.a))),width,flags);}
        idx.push(...good);repaired+=good.length/3;
      }
    }
  }
  s.op=Float32Array.from(pos);s.oa=Uint8Array.from(attr);s.oi=pos.length/4<65536?Uint16Array.from(idx):Uint32Array.from(idx);
  return {traffic,original,repaired};
}
