/** Pure, deliberately reduced educational models. Coordinates are metres east/south. */
export type Obstacle = [x: number, z: number, radius: number];
export type Shape = [distance: number, x: number, z: number][];
export type Stop = [arrival: number, departure: number, distance: number];
export type Schedule = {
  v: 1; shapes: Record<string, Shape>; trips: [string,string,string,Stop[]][];
  calendar: Record<string,[string,string,...number[]]>; exceptions: Record<string,Record<string,number>>;
};
export function serviceDay(t: number) {
  const d = new Date(t), iso = d.toISOString();
  return { day: iso.slice(0,10).replace(/-/g,''), weekday: (d.getUTCDay()+6)%7, second: d.getUTCHours()*3600+d.getUTCMinutes()*60+d.getUTCSeconds()+d.getUTCMilliseconds()/1000 };
}
export function activeService(s: Schedule, id: string, d: ReturnType<typeof serviceDay>) {
  const e=s.exceptions[d.day]?.[id]; if(e===1)return true; if(e===2)return false;
  const c=s.calendar[id]; return !!c && d.day>=c[0] && d.day<=c[1] && c[2+d.weekday]===1;
}
export function tripDistance(stops: Stop[], second: number): number | null {
  if (!stops.length || second<stops[0][0] || second>stops[stops.length-1][1]) return null;
  for(let i=0;i<stops.length;i++){
    const [a,d,x]=stops[i]; if(second>=a&&second<=d)return x;
    const n=stops[i+1]; if(n&&second>d&&second<n[0])return x+(n[2]-x)*(second-d)/(n[0]-d);
  }
  return null;
}
export function shapePoint(shape: Shape, distance: number) {
  let lo=0,hi=shape.length-1;
  while(hi-lo>1){const m=(lo+hi)>>1;if(shape[m][0]<=distance)lo=m;else hi=m;}
  const a=shape[lo],b=shape[hi], f=Math.min(1,Math.max(0,(distance-a[0])/Math.max(.0001,b[0]-a[0])));
  return {x:a[1]+(b[1]-a[1])*f,z:a[2]+(b[2]-a[2])*f,az:Math.atan2(b[1]-a[1],b[2]-a[2])};
}
/** Potential flow around equivalent-area circles, superposed perturbations, no viscosity/turbulence. */
export function windVector(x:number,z:number,from:number,speed:number,obstacles:Obstacle[]): [number,number] {
  const a=from*Math.PI/180, u=-Math.sin(a)*speed,v=Math.cos(a)*speed; let du=0,dv=0;
  for(const [cx,cz,r] of obstacles){
    const dx=x-cx,dz=z-cz, q=dx*dx+dz*dz;
    if(q<=r*r)return [0,0];
    if(q>r*r*36)continue;
    const k=r*r/(q*q), c=dx*dx-dz*dz, s=2*dx*dz;
    du-=k*(u*c+v*s); dv-=k*(u*s-v*c);
  }
  const vx=u+du,vz=v+dv, norm=Math.hypot(vx,vz), cap=Math.max(speed*2.5,.01);
  return norm>cap?[vx*cap/norm,vz*cap/norm]:[vx,vz];
}
/** Relative sound pressure level from spherical spreading, compared to 10 m. */
export const relativeDb=(distance:number, reference=10)=>-20*Math.log10(Math.max(reference,distance)/reference);
