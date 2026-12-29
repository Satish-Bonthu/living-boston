/** Lossless index raster: 10-bit land zone and 14-bit housing project.
 * Raster rows run north to south in the renderer's local x/z frame. */
export interface PlanRaster {file:string;x:number;z:number;width:number;height:number;step:number}
export interface PlanCategory {id:number;code:string;label:string;name:string;color:string}
export interface PlanZone {id:number;sourceId:number;category:number;code:string;name:string;areaHa:number;center:[number,number]}
export interface PlanProject {id:number;sourceId:number;name:string;units:number|null;completion:string;status:string;district:string;areaHa:number;center:[number,number]}
export interface PlanManifest {version:number;captured:string;credit:string;sources:{name:string;url:string;license:string}[];categories:PlanCategory[];zones:PlanZone[];projects:PlanProject[];rasters:PlanRaster[];sourceCounts:number[]}
export type PlanPixel={zone:number;project:number};
export const decodePlan=(r:number,g:number,b:number):PlanPixel=>({zone:r+256*(g&3),project:(g>>2)+64*b});
export const covers=(r:PlanRaster,x:number,z:number)=>x>=r.x&&x<r.x+r.width*r.step&&z>=r.z&&z<r.z+r.height*r.step;
export function planPixel(r:PlanRaster,bytes:Uint8Array|Uint8ClampedArray,x:number,z:number):PlanPixel{
  if(!covers(r,x,z))return {zone:0,project:0};
  const i=4*(Math.floor((z-r.z)/r.step)*r.width+Math.floor((x-r.x)/r.step));
  return decodePlan(bytes[i],bytes[i+1],bytes[i+2]);
}
export const chooseRaster=<T extends PlanRaster>(rs:T[],x:number,z:number)=>rs.filter(r=>covers(r,x,z)).sort((a,b)=>a.step-b.step)[0];
/** Sample same nearest indexed cells on the GPU as the CPU picker. */
export const PLANNING_FRAG=/* glsl */`
uniform float uPlanMode,uPlanFilter,uPlanZone,uPlanProject,uPlanBuilding,uPlanFine;
uniform sampler2D uPlanCoarseTex,uPlanFineTex,uPlanPalette;
uniform vec4 uPlanCoarseBox,uPlanFineBox;
bool planInside(vec2 uv){return all(greaterThanEqual(uv,vec2(0.)))&&all(lessThan(uv,vec2(1.)));}
vec2 planIDs(vec2 pos){
  vec2 uv=(pos-uPlanFineBox.xy)/uPlanFineBox.zw;vec3 rgb;
  if(uPlanFine>.5&&planInside(uv))rgb=texture2D(uPlanFineTex,uv).rgb;
  else{uv=(pos-uPlanCoarseBox.xy)/uPlanCoarseBox.zw;if(!planInside(uv))return vec2(0.);rgb=texture2D(uPlanCoarseTex,uv).rgb;}
  vec3 b=floor(rgb*255.+.5);return vec2(b.r+mod(b.g,4.)*256.,floor(b.g/4.)+64.*b.b);
}
vec3 planColor(vec3 base,vec2 pos,float strength){
  if(uPlanMode<.5||uStudioLook>1.5)return base;
  vec2 ids=planIDs(pos);
  vec3 col=mix(base,vec3(dot(base,vec3(.25,.65,.10))),.6);
  if(ids.x>0.&&uPlanMode!=2.){
    vec4 pal=texture2D(uPlanPalette,vec2((ids.x+.5)/1024.,.5));float cat=floor(pal.a*255.+.5);
    if(uPlanFilter<0.||abs(cat-uPlanFilter)<.5){
      col=mix(col,pal.rgb,strength);
      if(abs(ids.x-uPlanZone)<.5)col=mix(col,vec3(.96,.88,.33),.35);
    }
  }
  float stepM=max(2.,min(16.,max(length(dFdx(pos)),length(dFdy(pos)))));
  if(ids.y>0.&&uPlanMode>1.5){
    float edge=0.;
    if(abs(planIDs(pos+vec2(stepM,0.)).y-ids.y)>.5||abs(planIDs(pos-vec2(stepM,0.)).y-ids.y)>.5||
       abs(planIDs(pos+vec2(0.,stepM)).y-ids.y)>.5||abs(planIDs(pos-vec2(0.,stepM)).y-ids.y)>.5)edge=1.;
    vec3 accent=mix(vec3(.93,.30,.055),vec3(.95,.65,.12),edge);
    if(abs(ids.y-uPlanProject)<.5)accent=vec3(1.,.78,.12);
    col=mix(col,accent,mix(strength*.85,.92,edge));
  }
  return col;
}
`;
