/** Educational 2D inviscid potential flow and an approximate single-screen acoustic model.
 * East and south are positive x/z; each cell is a mapped footprint sample, not a surveyed mesh.
 */
export type District = {id:string;label:string;x0:number;z0:number;n:number;step:number;building:number[];ground:number[]};
export type WindBasis = {eastX:Float32Array;eastZ:Float32Array;southX:Float32Array;southZ:Float32Array;iterations:number;residual:number;converged:boolean};
/** Reject wrong-version, malformed or missing city physics data before any calculation. */
export function parsePhysicsGrid(value:unknown):District[]{
  const data=value as {v?:number;districts?:unknown[]}|null;
  if(data?.v!==2||!Array.isArray(data.districts)||!data.districts.length)throw new Error('Phase 3 physics data required (grid version 2).');
  const ids=new Set<string>();
  for(const input of data.districts){
    const d=input as District|null;
    if(!d||typeof d.id!=='string'||!d.id||ids.has(d.id)||typeof d.label!=='string'||!Number.isInteger(d.n)||d.n<3||d.n>301||!Number.isFinite(d.step)||d.step<=0||!Number.isFinite(d.x0)||!Number.isFinite(d.z0)||!Array.isArray(d.building)||!Array.isArray(d.ground)||d.building.length!==d.n*d.n||d.ground.length!==d.n*d.n||!d.building.every(v=>Number.isFinite(v)&&v>=0)||!d.ground.every(Number.isFinite)||!d.building.some(v=>v===0))throw new Error('Invalid physics study grid.');
    ids.add(d.id);
  }
  return data.districts as District[];
}
export const solid=(d:District,i:number)=>d.building[i]>0;
export function cellAt(d:District,x:number,z:number){const i=Math.round((x-d.x0)/d.step),j=Math.round((z-d.z0)/d.step);return i>=0&&j>=0&&i<d.n&&j<d.n?j*d.n+i:-1;}
export function cellPosition(d:District,k:number){return {x:d.x0+(k%d.n)*d.step,z:d.z0+Math.floor(k/d.n)*d.step};}
export function nearestOpen(d:District,x:number,z:number){let best=-1,dist=Infinity;for(let k=0;k<d.n*d.n;k++){if(solid(d,k))continue;const p=cellPosition(d,k),r=(p.x-x)**2+(p.z-z)**2;if(r<dist){best=k;dist=r;}}return best;}
/** Solve a unit imposed velocity with outer Dirichlet potential and impermeable obstacle faces.
 * Red-black SOR for the masked five-point Laplacian. Potential measured in grid-cell units;
 * edge differences are normalized velocity. Skipping a solid neighbour imposes zero normal flux.
 */
function unitPotential(d:District,axis:0|1,maxIterations:number,tol:number) {
  const n=d.n,N=n*n,phi=new Float64Array(N),open=Uint8Array.from(d.building,h=>h>0?0:1),omega=1.82;
  for(let j=0;j<n;j++)for(let i=0;i<n;i++)phi[j*n+i]=axis===0?i:j;
  // Neighbor offsets are precomputed once for the interior fluid cells.
  const ks:number[]=[],ns:number[][]=[],red:number[]=[];
  for(let j=1;j<n-1;j++)for(let i=1;i<n-1;i++){const k=j*n+i;if(!open[k])continue;const a=[k-1,k+1,k-n,k+n].filter(p=>open[p]);if(!a.length)continue;ks.push(k);ns.push(a);red.push((i+j)&1);}
  let residual=Infinity,iterations=0;
  for(let it=1;it<=maxIterations;it++){
    for(let color=0;color<2;color++)for(let m=0;m<ks.length;m++){if(red[m]!==color)continue;const k=ks[m],a=ns[m];let sum=0;for(const p of a)sum+=phi[p];phi[k]+=omega*(sum/a.length-phi[k]);}
    iterations=it;
    if(it%12===0||it===maxIterations){residual=0;for(let m=0;m<ks.length;m++){const k=ks[m],a=ns[m];let sum=0;for(const p of a)sum+=phi[p];residual=Math.max(residual,Math.abs(sum/a.length-phi[k]));}if(residual<tol)break;}
  }
  const x=new Float32Array(N),z=new Float32Array(N);
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){const k=j*n+i;if(!open[k])continue;
    const l=i>0?(open[k-1]?phi[k]-phi[k-1]:0):+ (axis===0);
    const r=i<n-1?(open[k+1]?phi[k+1]-phi[k]:0):+ (axis===0);
    const u=j>0?(open[k-n]?phi[k]-phi[k-n]:0):+ (axis===1);
    const b=j<n-1?(open[k+n]?phi[k+n]-phi[k]:0):+ (axis===1);
    x[k]=(l+r)*.5;z[k]=(u+b)*.5;
  }
  return {x,z,iterations,residual};
}
export function solveWindBasis(d:District,maxIterations=2400,tolerance=.001):WindBasis {
  if(d.n<3||d.building.length!==d.n*d.n)throw new Error('Invalid footprint grid');
  const e=unitPotential(d,0,maxIterations,tolerance),s=unitPotential(d,1,maxIterations,tolerance);
  const residual=Math.max(e.residual,s.residual);
  return {eastX:e.x,eastZ:e.z,southX:s.x,southZ:s.z,iterations:Math.max(e.iterations,s.iterations),residual,converged:residual<tolerance};
}
export function windComponents(b:WindBasis,from:number,speed:number) {
  const a=from*Math.PI/180,u=-Math.sin(a)*speed,v=Math.cos(a)*speed,N=b.eastX.length;
  const x=new Float32Array(N),z=new Float32Array(N),mag=new Float32Array(N);
  for(let k=0;k<N;k++){x[k]=u*b.eastX[k]+v*b.southX[k];z[k]=u*b.eastZ[k]+v*b.southZ[k];mag[k]=Math.hypot(x[k],z[k]);}
  return {x,z,mag};
}
export type AcousticInput = {source:number; reference:number; frequency:number; sourceHeight:number; receiverHeight:number; screening:boolean};
export type AcousticField = {levels:Float32Array; screen:Float32Array};
/** 3D geometrical divergence relative to 10 m and optional approximate single-edge diffraction.
 * Obstacle/terrain elevations are sampled along the direct horizontal ray. The greatest positive
 * path-length excess from an obstructing top is used in a simple Fresnel-number attenuation model.
 * No ground impedance, reflections, multiple edges, turbulence or atmospheric absorption.
 */
export function acousticField(d:District,input:AcousticInput):AcousticField {
  const N=d.n*d.n,levels=new Float32Array(N),screen=new Float32Array(N);
  levels.fill(NaN);if(input.source<0||input.source>=N||solid(d,input.source))return {levels,screen};
  const sp=cellPosition(d,input.source),sy=d.ground[input.source]+input.sourceHeight,lambda=343/input.frequency;
  for(let k=0;k<N;k++){
    if(solid(d,k))continue;const p=cellPosition(d,k),ry=d.ground[k]+input.receiverHeight;
    const dx=p.x-sp.x,dz=p.z-sp.z,h=Math.hypot(dx,dz),direct=Math.hypot(h,ry-sy);
    let excess=0;
    if(input.screening&&h>d.step){
      const steps=Math.ceil(h/(d.step*.5));
      for(let i=1;i<steps;i++){
        const f=i/steps,j=cellAt(d,sp.x+dx*f,sp.z+dz*f);
        if(j<0||j===input.source||j===k)continue;
        const top=d.ground[j]+d.building[j];
        if(top<=sy+(ry-sy)*f)continue;
        const delta=Math.hypot(h*f,top-sy)+Math.hypot(h*(1-f),top-ry)-direct;
        excess=Math.max(excess,delta);
      }
    }
    // Approximate single-barrier insertion loss; bounded because other propagation paths are omitted.
    const loss=excess>0?Math.min(25,10*Math.log10(3+20*2*excess/lambda)):0;
    screen[k]=loss;levels[k]=input.reference-20*Math.log10(Math.max(1,direct)/10)-loss;
  }
  return {levels,screen};
}
