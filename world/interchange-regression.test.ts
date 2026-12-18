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
