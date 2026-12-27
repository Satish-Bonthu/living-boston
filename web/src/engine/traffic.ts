/** Geometric representative road traffic. Not GPS tracks, not a traffic solver.
 * Each car is a small instanced model with a body, cabin, wheels and lamps.
 * Lane coordinates come from the actual repaired ground or bridge surface. */
import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {COMMON_FRAG,U} from './env.ts';
import {LANE_STRIDE} from './road-mesh.ts';
import type {Engine} from './engine.ts';

const MAX=1200;
const palette=['#d7dce1','#34495a','#26313a','#9b3d30','#8c979d','#e4e0cf','#526b70','#27507b','#bbb9b0'].map(c=>new THREE.Color(c));
const rand=(n:number)=>{let x=n|0;x=Math.imul(x^(x>>>16),0x45d9f3b);x=Math.imul(x^(x>>>16),0x45d9f3b);return ((x^(x>>>16))>>>0)/4294967296;};
function part(g:THREE.BufferGeometry,id:number){g.deleteAttribute('uv');const n=g.getAttribute('position').count;g.setAttribute('part',new THREE.Float32BufferAttribute(new Float32Array(n).fill(id),1));return g.index?g.toNonIndexed():g;}
/** Bevelled 8-sided cross-sections in ascending z; smooth normals along the shell. */
function shell(rings:[number,number,number,number][],id:number,roofPaint=false){
  const p:number[]=[],idx:number[]=[],mat:number[]=[];
  for(const [z,w,lo,hi]of rings){const b=Math.min(w*.20,.14),h=Math.min((hi-lo)*.35,.13);
    p.push(-w+b,lo,z,w-b,lo,z,w,lo+h,z,w,hi-h,z,w-b,hi,z,-w+b,hi,z,-w,hi-h,z,-w,lo+h,z);}
  for(let j=0;j<rings.length-1;j++)for(let k=0;k<8;k++){const a=j*8+k,b=j*8+(k+1)%8,c=b+8,d=a+8;idx.push(a,b,c,a,c,d);for(let l=0;l<6;l++)mat.push(roofPaint&&k===4?0:id);}
  for(let k=1;k<7;k++){idx.push(0,k+1,k);mat.push(id,id,id);const a=(rings.length-1)*8;idx.push(a,a+k,a+k+1);mat.push(id,id,id);}
  const g=new THREE.BufferGeometry().setAttribute('position',new THREE.Float32BufferAttribute(p,3));g.setIndex(idx);g.computeVertexNormals();const n=g.toNonIndexed();n.setAttribute('part',new THREE.Float32BufferAttribute(mat,1));g.dispose();return n;
}
function model(van:boolean){
  const a:THREE.BufferGeometry[]=[];
  const box=(x:number,y:number,z:number,w:number,h:number,l:number,kind:number)=>{const g=new THREE.BoxGeometry(w,h,l);g.translate(x,y,z);a.push(part(g,kind));};
  a.push(shell([[-2.25,.73,.38,.73],[-1.96,.91,.25,.95],[1.68,.90,.25,.94],[2.20,.76,.38,.68]],0));
  a.push(shell([[-1.55,.65,.93,van?1.54:1.22],[-1.12,.72,.94,van?1.82:1.46],[.63,.71,.94,van?1.80:1.45],[1.20,.62,.92,1.04]],1,true));
  for(const x of [-.86,.86])for(const z of [-1.35,1.38]){
    const wheel=new THREE.CylinderGeometry(.34,.34,.22,10);wheel.rotateZ(Math.PI/2);wheel.translate(x,.34,z);a.push(part(wheel,2));
    const hub=new THREE.CylinderGeometry(.18,.18,.026,8);hub.rotateZ(Math.PI/2);hub.translate(x+Math.sign(x)*.12,.34,z);a.push(part(hub,3));
  }
  for(const x of [-.55,.55]){box(x,.64,2.19,.39,.15,.10,4);box(x,.64,-2.24,.34,.16,.10,5);}
  const g=mergeGeometries(a);for(const q of a)q.dispose();if(!g)throw new Error('Vehicle geometry attributes do not match');return g;
}
const carMaterial=new THREE.ShaderMaterial({uniforms:{...U},vertexShader:/* glsl */`
attribute float part;
varying vec3 vW,vN,vPaint;varying float vPart;
void main(){vec4 p=modelMatrix*instanceMatrix*vec4(position,1.);vW=p.xyz;
  vN=normalize(mat3(modelMatrix)*mat3(instanceMatrix)*normal);vPart=part;vPaint=instanceColor;
  gl_Position=projectionMatrix*viewMatrix*p;}
`,fragmentShader:COMMON_FRAG+/* glsl */`
varying vec3 vW,vN,vPaint;varying float vPart;
void main(){REFLCLIP vec3 N=normalize(vN),V=normalize(cameraPosition-vW);
  vec3 alb=vPaint;float gloss=.28;
  if(vPart>.5&&vPart<1.5){alb=vec3(.035,.065,.085);gloss=.82;}
  else if(vPart>1.5&&vPart<2.5){alb=vec3(.018,.022,.025);gloss=.035;}
  else if(vPart>2.5&&vPart<3.5){alb=vec3(.39,.42,.44);gloss=.45;}
  else if(vPart>3.5&&vPart<4.5){alb=vec3(.84,.88,.95);gloss=.4;}
  else if(vPart>4.5){alb=vec3(.44,.035,.026);gloss=.2;}
  vec3 c=uStudioLook>.5?modelLight(alb,N,vW):lit(alb,N,vW,.83);
  float fr=pow(1.-max(0.,dot(N,V)),3.);vec3 R=reflect(-V,N);
  c+=gloss*(.045+.35*fr)*(uStudioLook>.5?vec3(.50,.63,.70):sky(vec3(R.x,max(.03,R.y),R.z)));
  if(uStudioLook<.5){
    if(vPart>3.5&&vPart<4.5)c+=vec3(1.,.94,.80)*(.18+uLamps*3.2);
    if(vPart>4.5)c+=vec3(1.,.035,.012)*(.09+uLamps*1.8);
  }
  gl_FragColor=vec4(uStudioLook>.5?modelFog(c,vW,cameraPosition):fog(c,vW,cameraPosition),1.);
}`,side:THREE.DoubleSide});
const plane=(w:number,l:number,z=0)=>{const g=new THREE.PlaneGeometry(w,l);g.rotateX(-Math.PI/2);g.translate(0,0,z);return g;};
const footprintVert=`varying vec2 vL;void main(){vL=position.xz;gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);}`;
const shadowMat=new THREE.ShaderMaterial({uniforms:{...U},vertexShader:footprintVert,fragmentShader:`precision highp float;varying vec2 vL;uniform float uStudioLook,uNight;void main(){float d=dot(vL/vec2(1.26,2.65),vL/vec2(1.26,2.65));float a=exp(-2.6*d)*(1.-smoothstep(.68,1.,d));gl_FragColor=vec4(.015,.023,.028,a*mix(.48,.20,uNight*(1.-step(.5,uStudioLook))));}`,transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-2,side:THREE.DoubleSide});
const beamMat=new THREE.ShaderMaterial({uniforms:{...U},vertexShader:footprintVert,fragmentShader:`precision highp float;varying vec2 vL;uniform float uLamps,uWet,uStudioLook;void main(){
 if(uStudioLook>.5)discard;float x=vL.x,z=vL.y;float t=max(z-2.1,0.),w=.22+.16*t;
 float h=(exp(-pow((x-.55)/w,2.))+exp(-pow((x+.55)/w,2.)))*smoothstep(0.,.9,t)*exp(-t*.27)*(1.-smoothstep(9.,14.,t));
 float tail=exp(-dot(vec2(x/.95,(z+2.6)/.68),vec2(x/.95,(z+2.6)/.68)))*(1.-smoothstep(-2.3,-1.9,z));
 vec3 c=vec3(1.,.91,.72)*h*(.7+uWet*.2)+vec3(1.,.035,.018)*tail*.30;
 float k=max(uLamps,uWet*.22);gl_FragColor=vec4(c,k*.74);
 }`,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,side:THREE.DoubleSide,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-2});
export class RoadTraffic{
  private cars=new THREE.InstancedMesh(model(false),carMaterial,MAX);
  private vans=new THREE.InstancedMesh(model(true),carMaterial,MAX);
  private shadows=new THREE.InstancedMesh(plane(2.6,5.4),shadowMat,MAX);
  private beams=new THREE.InstancedMesh(plane(7,21,6),beamMat,MAX);
  private obj=new THREE.Object3D();private axis=new THREE.Vector3();private up=new THREE.Vector3(0,1,0);private right=new THREE.Vector3();private normal=new THREE.Vector3();private basis=new THREE.Matrix4();private p=new THREE.Vector3();
  count=0;
  constructor(private en:Engine){
    for(const [mesh,order]of [[this.shadows,10],[this.beams,11],[this.cars,12],[this.vans,12]] as const){
      mesh.count=0;mesh.frustumCulled=false;mesh.renderOrder=order;mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);en.scene.add(mesh);
    }
    // Allocate per-instance colour before first shader compilation.
    this.cars.setColorAt(0,palette[0]);this.vans.setColorAt(0,palette[0]);
  }
  update(){
    const en=this.en,mpp=en.mpp,on=U.uTrafficOn.value>.5&&en.studioLook!==2&&mpp<(U.uRoadTrafficMesh.value>.5?3.5:3.15);U.uRoadTrafficMesh.value=on?1:0;
    let n=0,cars=0,vans=0;
    if(on){
      const f=en.rig.focus,range=Math.min(2600,Math.max(520,en.rig.pose.dist*.95)),time=en.time,density=THREE.MathUtils.clamp(U.uTraffic.value,.06,1);
      outer:for(const tile of en.city.trafficTiles){
        if(Math.abs(tile.cx-f.x)>range+710||Math.abs(tile.cz-f.z)>range+710)continue;
        const a=tile.lanes;
        for(let k=0;k<a.length;k+=LANE_STRIDE){
          const x0=a[k]+tile.cx,z0=a[k+2]+tile.cz;
          if(Math.abs(x0-f.x)>range||Math.abs(z0-f.z)>range)continue;
          const y0=a[k+1],x1=a[k+3]+tile.cx,y1=a[k+4],z1=a[k+5]+tile.cz,s0=a[k+6],s1=a[k+7],m=a[k+8],lane=a[k+9],dir=a[k+10];
          const gap=m===32?39:m===31?43:62,speed=m===32?19:m===31?12:8.3,phase=(lane*17+m*11)%gap,offset=dir*time*speed+phase;
          const lo=Math.ceil((s0-offset)/gap),hi=Math.ceil((s1-offset)/gap);
          for(let cell=lo;cell<hi;cell++){
            const seed=cell+lane*7919+m*104729;if(rand(seed)>density*(m===32?.92:m===31?.85:.64))continue;
            const t=(cell*gap+offset-s0)/(s1-s0);if(t<0||t>=1)continue;
            this.p.set(x0+(x1-x0)*t,y0+(y1-y0)*t,z0+(z1-z0)*t);if(!en.frustum.containsPoint(this.p))continue;
            this.axis.set((x1-x0)*dir,(y1-y0)*dir,(z1-z0)*dir).normalize();if(this.axis.lengthSq()<.5)continue;
            this.right.crossVectors(this.up,this.axis).normalize();this.normal.crossVectors(this.axis,this.right).normalize();this.basis.makeBasis(this.right,this.normal,this.axis);
            this.obj.quaternion.setFromRotationMatrix(this.basis);this.obj.position.copy(this.p);this.obj.scale.setScalar(1);this.obj.updateMatrix();
            const van=rand(seed+19)<.13,mesh=van?this.vans:this.cars,i=van?vans++:cars++;
            mesh.setMatrixAt(i,this.obj.matrix);mesh.setColorAt(i,palette[Math.min(palette.length-1,Math.floor(rand(seed+13)*palette.length))]);
            this.obj.position.addScaledVector(this.normal,.035);this.obj.updateMatrix();this.shadows.setMatrixAt(n,this.obj.matrix);
            this.obj.position.addScaledVector(this.normal,.027);this.obj.updateMatrix();this.beams.setMatrixAt(n,this.obj.matrix);
            if(++n>=MAX)break outer;
          }
        }
      }
    }
    this.count=n;
    this.cars.count=cars;this.vans.count=vans;this.shadows.count=n;this.beams.count=en.studioLook===0?n:0;
    for(const mesh of [this.cars,this.vans,this.shadows,this.beams]){mesh.visible=mesh.count>0;if(mesh.count){mesh.instanceMatrix.needsUpdate=true;if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true;}}
  }
}
