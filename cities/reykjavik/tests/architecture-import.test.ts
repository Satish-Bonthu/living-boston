import { describe, expect, it } from 'vitest';
import { inspectGLB, matchBuildingRun, MAX_IMAGES, MAX_TRIANGLES } from '../../../web/src/engine/architecture-import.ts';
function glb(overrides:any={}){
 const doc={asset:{version:'2.0'},buffers:[{byteLength:36}],bufferViews:[{buffer:0,byteLength:36}],accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3'}],meshes:[{primitives:[{attributes:{POSITION:0}}]}],nodes:[{mesh:0}],scenes:[{nodes:[0]}],scene:0,...overrides};
 const txt=new TextEncoder().encode(JSON.stringify(doc)),n=(txt.length+3)&~3,b=new ArrayBuffer(12+8+n+8+36),d=new DataView(b);d.setUint32(0,0x46546c67,true);d.setUint32(4,2,true);d.setUint32(8,b.byteLength,true);d.setUint32(12,n,true);d.setUint32(16,0x4e4f534a,true);new Uint8Array(b,20,n).fill(32);new Uint8Array(b,20,txt.length).set(txt);d.setUint32(20+n,36,true);d.setUint32(24+n,0x004e4942,true);return b;
}
describe('local model preflight',()=>{
 it('accepts a local standalone static GLB',()=>expect(inspectGLB(glb())).toEqual({triangles:1,images:0}));
 it('rejects external buffers and nested URI references',()=>{expect(()=>inspectGLB(glb({buffers:[{byteLength:36,uri:'https://example.com/private.bin'}]}))).toThrow(/URI/);expect(()=>inspectGLB(glb({images:[{uri:'../../../private.png'}]}))).toThrow(/URI/);});
 it('rejects remote decoder extensions, animation, cycles and excess triangles',()=>{expect(()=>inspectGLB(glb({extensionsUsed:['KHR_draco_mesh_compression']}))).toThrow(/extension/);expect(()=>inspectGLB(glb({animations:[{}]}))).toThrow(/Static/);expect(()=>inspectGLB(glb({nodes:[{mesh:0,children:[0]}]}))).toThrow(/hierarchy/);expect(()=>inspectGLB(glb({accessors:[{count:(MAX_TRIANGLES+1)*3}]}))).toThrow(/triangles/);});
 it('allows detailed facades while retaining a finite image limit',()=>{const images=Array.from({length:MAX_IMAGES},()=>({bufferView:0,mimeType:'image/jpeg'}));expect(inspectGLB(glb({images})).images).toBe(MAX_IMAGES);expect(()=>inspectGLB(glb({images:[...images,images[0]]}))).toThrow(/resource limit/);});
 it('rejects truncated GLB and binary range overflow',()=>{expect(()=>inspectGLB(glb().slice(0,-1))).toThrow(/valid GLB/);expect(()=>inspectGLB(glb({bufferViews:[{buffer:0,byteLength:100}]}))).toThrow(/range/);});
});
function fixture(){return {p:new Int16Array([0,0,0,0,160,160,0,0,0,160,-160,0,320,0,0,0,480,160,0,0,320,160,-160,0]),a:new Uint8Array([1,0,0,0,1,0,0,0,1,0,0,0,2,0,0,0,2,0,0,0,2,0,0,0]),sem:new Uint8Array(24),i:new Uint16Array([0,1,2,3,4,5]),info:new Int16Array([0,0,40,40,0,40,0,80,0,120,40,0,40,1])};}
describe('single exact building surgery',()=>{
 it('removes only the requested whole run, preserving original indices',()=>{const f=fixture(),r=matchBuildingRun(f,0)!;expect(r.count).toBe(3);expect(r.removedTriangles).toBe(1);expect([...r.filtered.slice(0,r.count)]).toEqual([3,4,5]);expect([...r.original]).toEqual([0,1,2,3,4,5]);});
 it('rejects duplicate records, ambiguous runs and cross-run triangles',()=>{const f=fixture();f.info.set(f.info.slice(0,7),7);expect(matchBuildingRun(f,0)).toBeNull();const g=fixture();g.a.fill(1);g.a.fill(0,1,4);expect(matchBuildingRun(g,0)).toBeNull();const j=fixture();j.i[2]=3;expect(matchBuildingRun(j,0)).toBeNull();});
 it('rejects a mismatched record instead of masking neighbouring geometry',()=>{const f=fixture();f.info[2]+=20;expect(matchBuildingRun(f,0)).toBeNull();});
});
