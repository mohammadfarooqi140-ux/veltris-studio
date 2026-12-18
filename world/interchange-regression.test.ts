// Interchange regression tests: doubleSided/emissive export, hidden-object
// and track warnings, and textured GLB re-import with master texture.
// Run: bun test world/interchange-regression.test.ts interop06/index.test.ts world/world.test.ts
import {test,expect} from 'bun:test';
import {exportGlb} from './glb';
import {importStaticGlb} from './import';
import type {Scene,Entity} from '../app/contracts';

function fixture(withAnimation=false):Scene{
  const make=(id:string,parent_id:string|null,visible=true,mesh=false):Entity=>({
    id,name:id,parent_id,kind:mesh?'mesh':'group',locked:false,visible,metadata:{},
    mesh_id:mesh?'panel':null,material_id:mesh?'mat':null,
    transform:{position:[0,0,0],rotation:[0,0,0],scale:[1,1,1]}});
  return {id:'test',schema_version:1,revision:1,name:'fixture',
    metadata:withAnimation?{animation:{version:1,active:'clip',rigs:[],clips:[{
      id:'clip',name:'Clip',duration:1,loop:false,tracks:[
        {target:'hidden',channel:'position',keys:[{time:0,value:[0,0,0]},{time:1,value:[1,0,0]}]},
        {target:'mesh',channel:'position',keys:[{time:0,value:[0,0,0]},{time:1,value:[0,1,0]}]}]}]}}:{},
    materials:[{id:'mat',name:'mat',base_color:[1,0,0,1],roughness:.5,metallic:0,
      emissive:[.2,.3,.4]} as Scene['materials'][number]],
    objects:[make('root',null),make('mesh','root',true,true),make('hidden','root',false,true)],
    meshes:[{id:'panel',positions:[0,0,0,1,0,0,1,1,0,0,1,0],normals:[],
      uvs:[0,0,1,0,1,1,0,1],indices:[0,1,2,0,2,3]}]} as Scene;
}
const docOf=(bytes:Buffer)=>JSON.parse(bytes.toString('utf8',20,20+bytes.readUInt32LE(12)));

test('interchange: export declares doubleSided and emissive; both re-import',()=>{
  const {bytes}=exportGlb(fixture());
  const doc=docOf(bytes);
  expect(doc.materials[0].doubleSided).toBe(true);
  expect(doc.materials[0].emissiveFactor).toEqual([.2,.3,.4]);
  const plan=importStaticGlb(bytes,'roundtrip');
  const mat=plan.commands.find(c=>c.op==='create_material');
  expect(mat?.args.emissive).toEqual([.2,.3,.4]);
});

test('interchange: hidden objects and their tracks warn instead of vanishing silently',()=>{
  const {bytes,warnings}=exportGlb(fixture(true));
  expect(warnings.some(w=>w.includes('hidden object'))).toBe(true);
  expect(warnings.some(w=>w.includes('missing or hidden'))).toBe(true);
  const doc=docOf(bytes);
  expect(doc.nodes.map((n:{name:string})=>n.name)).not.toContain('hidden');
  expect(doc.animations[0].channels).toHaveLength(1);
});

import {weatheredLimestone} from '../materials/masters.mjs';
test('interchange: own textured GLB re-imports with master texture and warnings',()=>{
  const scene=fixture();
  scene.materials=[weatheredLimestone('mat') as Scene['materials'][number]];
  const {bytes}=exportGlb(scene,'archive');
  const doc=docOf(bytes);
  expect(doc.images.length).toBeGreaterThan(0);
  const plan=importStaticGlb(bytes,'textured');
  const mat=plan.commands.find(c=>c.op==='create_material');
  expect((mat?.args.master_base as {mime:string}).mime).toBe('image/png');
  expect(plan.stats.textures).toBe(1);
  expect(plan.warnings.some(w=>w.includes('master only'))).toBe(true);
});

// Fix 2 regression: decoded-accessor budget is a bounded, named diagnostic —
// distinct from corruption — and animated GLBs are rejected before any decode.
function budgetGlb(indexCount:number,extra:Record<string,unknown>={},accessorPatch:Record<string,unknown>={}):Buffer{
  const verts=10000,pos=new Float32Array(verts*3),idx=new Uint16Array(indexCount);
  for(let i=0;i<verts;i++){pos[i*3]=i%100;pos[i*3+1]=Math.floor(i/100);pos[i*3+2]=0;}
  for(let i=0;i<indexCount;i++)idx[i]=i%verts;
  const bin=Buffer.concat([Buffer.from(pos.buffer),Buffer.from(idx.buffer)]);
  const doc={asset:{version:'2.0'},scene:0,scenes:[{nodes:[0,1,2,3]}],
    nodes:[0,1,2,3].map(mesh=>({mesh})),
    meshes:[0,1,2,3].map(()=>({primitives:[{attributes:{POSITION:0},indices:1}]})),
    accessors:[{bufferView:0,componentType:5126,count:verts,type:'VEC3',...accessorPatch},
               {bufferView:1,componentType:5123,count:indexCount,type:'SCALAR'}],
    bufferViews:[{buffer:0,byteOffset:0,byteLength:pos.byteLength},
                 {buffer:0,byteOffset:pos.byteLength,byteLength:idx.byteLength}],
    buffers:[{byteLength:bin.length}],...extra};
  const json=Buffer.from(JSON.stringify(doc));
  const jsonPad=(4-json.length%4)%4,binPad=(4-bin.length%4)%4;
  const out=Buffer.alloc(12+8+json.length+jsonPad+8+bin.length+binPad);
  out.writeUInt32LE(0x46546c67,0);out.writeUInt32LE(2,4);out.writeUInt32LE(out.length,8);
  out.writeUInt32LE(json.length+jsonPad,12);out.write('JSON',16);json.copy(out,20);
  out.fill(0x20,20+json.length,20+json.length+jsonPad);
  const binAt=20+json.length+jsonPad;
  out.writeUInt32LE(bin.length+binPad,binAt);out.writeUInt32LE(0x004e4942,binAt+4);bin.copy(out,binAt+8);
  return out;
}
test('import budget: just below cap imports, just above is a budget diagnostic not corruption',()=>{
  // Per mesh: 10000 VEC3 positions (30000 scalars) + indices; 4 meshes share accessors.
  const below=budgetGlb(27498); // 4*(30000+27498)=229992 <= 230000
  const plan=importStaticGlb(below,'below');
  expect(plan.stats.meshDefinitions).toBe(4);
  const above=budgetGlb(27501); // 4*(30000+27501)=230004 > 230000
  expect(()=>importStaticGlb(above,'above')).toThrow(/decoded accessor budget exceeded \(230004 > 230000\)/);
  expect(()=>importStaticGlb(above,'above')).not.toThrow(/Invalid accessor buffer slice/);
  // No state corruption: the valid asset still imports after the rejection.
  expect(importStaticGlb(below,'again').stats.meshDefinitions).toBe(4);
});
test('import budget: malformed slice and animated GLB fail distinctly and fast (no hang)',()=>{
  const malformed=budgetGlb(27498,{},{byteOffset:999999});
  expect(()=>importStaticGlb(malformed,'bad')).toThrow(/Invalid accessor buffer slice|outside|bounds/);
  expect(()=>importStaticGlb(malformed,'bad')).not.toThrow(/budget exceeded/);
  const animated=budgetGlb(27498,{animations:[{channels:[],samplers:[]}]});
  const t0=performance.now();
  expect(()=>importStaticGlb(animated,'anim')).toThrow(/animations/);
  expect(performance.now()-t0).toBeLessThan(1000);
  // Still healthy afterwards.
  expect(importStaticGlb(budgetGlb(27498),'ok').stats.meshDefinitions).toBe(4);
});
