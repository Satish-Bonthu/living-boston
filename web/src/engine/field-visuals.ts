/** Visual post-processing only. Operates on the supplied grid and never
 * modifies samples, probes or exported fields. Coordinates are grid-centre units. */
import {solid,type District} from './urban-physics.ts';
export type GridPoint=[number,number];
type VectorField={x:Float32Array;z:Float32Array};
function open(d:District,x:number,z:number){const i=Math.round(x),j=Math.round(z);return i>=0&&i<d.n&&j>=0&&j<d.n&&!solid(d,j*d.n+i);}
function direction(d:District,v:VectorField,x:number,z:number):GridPoint|null{
  if(!open(d,x,z))return null;const i=Math.floor(x),j=Math.floor(z);let sx=0,sz=0,w=0;
  for(let a=0;a<2;a++)for(let b=0;b<2;b++){
    const q=i+a,r=j+b;if(q<0||r<0||q>=d.n||r>=d.n)continue;const k=r*d.n+q;
    if(solid(d,k)||!Number.isFinite(v.x[k])||!Number.isFinite(v.z[k]))continue;
    const p=(1-Math.abs(x-q))*(1-Math.abs(z-r));sx+=v.x[k]*p;sz+=v.z[k]*p;w+=p;
  }
  const m=Math.hypot(sx,sz);return w>0&&m/w>.035?[sx/m,sz/m]:null;
}
/** Bidirectional midpoint integration of horizontal velocity. Stop at solid
 * cells, domain edges or stagnation; no extrapolation through obstacles. */
export function streamlines(d:District,v:VectorField,spacing=8):GridPoint[][]{
  const paths:GridPoint[][]=[],occupied=new Set<string>(),h=.28,bin=Math.max(2,Math.floor(spacing/2));
  const binKey=(x:number,z:number)=>Math.floor(x/bin)+','+Math.floor(z/bin);
  const trace=(seed:GridPoint,sign:number)=>{
    const path:GridPoint[]=[];let [x,z]=seed;
    for(let it=0;it<230;it++){
      const a=direction(d,v,x,z);if(!a)break;
      const mid:[number,number]=[x+a[0]*h*sign/2,z+a[1]*h*sign/2],b=direction(d,v,...mid);if(!b)break;
      const q:[number,number]=[x+b[0]*h*sign,z+b[1]*h*sign];
      if(!open(d,...q)||!open(d,(x+q[0])/2,(z+q[1])/2)||!open(d,x+(q[0]-x)*.25,z+(q[1]-z)*.25)||!open(d,x+(q[0]-x)*.75,z+(q[1]-z)*.75))break;
      if(it>5&&occupied.has(binKey(...q)))break;
      path.push(q);[x,z]=q;
      if(it>15&&Math.hypot(x-seed[0],z-seed[1])<h*.9)break;
    }return path;
  };
  for(let j=1;j<d.n-1;j+=spacing)for(let i=1;i<d.n-1;i+=spacing){
    if(paths.length>=180)return paths;
    const x=i+((Math.floor(j/spacing)%2)*spacing*.38),z=j;
    if(!open(d,x,z)||occupied.has(binKey(x,z)))continue;
    const seed:GridPoint=[x,z],p=[...trace(seed,-1).reverse(),seed,...trace(seed,1)];
    if(p.length<8)continue;
    for(const q of p)occupied.add(binKey(...q));paths.push(p);
  }return paths;
}
/** Triangulated isolines only where all four samples are valid. This
 * intentionally leaves breaks at masked solid cells. */
export function isolines(d:District,field:Float32Array,levels:number[]):{level:number;segments:[GridPoint,GridPoint][]}[]{
  const out=levels.map(level=>({level,segments:[] as [GridPoint,GridPoint][]}));
  for(let j=0;j<d.n-1;j++)for(let i=0;i<d.n-1;i++){
    const k=j*d.n+i,vs=[field[k],field[k+1],field[k+d.n+1],field[k+d.n]];
    if(!vs.every(Number.isFinite))continue;
    const ps:GridPoint[]=[[i,j],[i+1,j],[i+1,j+1],[i,j+1]];
    for(const o of out)for(const tri of [[0,1,2],[0,2,3]]){
      const hits:GridPoint[]=[];
      for(let e=0;e<3;e++){const a=tri[e],b=tri[(e+1)%3],x=vs[a],y=vs[b];if((x<o.level)===(y<o.level))continue;
        const t=(o.level-x)/(y-x);hits.push([ps[a][0]+t*(ps[b][0]-ps[a][0]),ps[a][1]+t*(ps[b][1]-ps[a][1])]);}
      if(hits.length===2&&Math.hypot(hits[0][0]-hits[1][0],hits[0][1]-hits[1][1])>1e-6)o.segments.push([hits[0],hits[1]]);
    }
  }return out;
}
