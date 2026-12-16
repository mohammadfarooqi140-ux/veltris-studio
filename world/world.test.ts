import {test,expect} from 'bun:test';
import {Box3,Vector3} from 'three';
import {exportGlb} from './glb';
import {SpatialIndex} from './spatial';
import {buildingCommands,windowCommands} from './harbour';
import type {Scene,Entity} from '../app/contracts';

function fixture(count=8){
 const make=(id:string,parent_id:string|null,x:number):Entity=>({
  id,name:id,parent_id,kind:parent_id?'mesh':'group',locked:false,visible:true,metadata:{},
  mesh_id:parent_id?'panel':null,material_id:null,
  transform:{position:[x,0,0],rotation:[0,0,0],scale:[1,1,1]}});
 return {id:'test',schema_version:1,revision:2,name:'fixture',metadata:{},materials:[],
  objects:[make('parent',null,-4),...Array.from({length:count},(_,i)=>make('plank.'+i,'parent',i*2))],
  meshes:[{id:'panel',positions:[0,0,0,1,0,0,1,1,1,0,1,1],normals:[],uvs:[0,0,1,0,1,1,0,1],indices:[0,1,2,0,2,3]}]
 } as Scene;
}
test('world: deterministic procedural edits, not unrestricted calls',()=>{
 const scene=fixture();
 const a=buildingCommands(scene,{windows:3,floors:2,seed:741});
 expect(buildingCommands(scene,{windows:3,floors:2,seed:741})).toEqual(a);
 expect(()=>buildingCommands(scene,{windows:99})).toThrow();
 expect(()=>buildingCommands(scene,{seed:-1})).toThrow();
 expect(()=>windowCommands(scene,4)).toThrow();
 expect(a.filter(e=>e.args.name?.toString().startsWith('Casement')).length).toBe(6);
});
test('world: world-space BVH prunes on translated parent; retained nodes never mutate source',()=>{
 const scene=fixture(512);
 scene.objects[4].visible=false;
 const before=JSON.stringify(scene),index=new SpatialIndex(scene);
 const q=index.query(new Box3(new Vector3(1.9,-1,-1),new Vector3(4.25,1,1)));
 expect(q.ids).toEqual(['plank.4']);
 expect(q.tested).toBeLessThan(32);
 const {scene:tile,stats}=index.region([4.5,.5,.5],.5);
 expect(stats.draws).toBe(1);expect(tile.objects.map(o=>o.id)).toEqual(['parent','plank.4']);
 expect(tile.meshes.length).toBe(1);expect(JSON.stringify(scene)).toBe(before);
 expect(()=>index.region([0,0,0],Infinity)).toThrow();
 expect(()=>index.region([0,0,0],3,5)).toThrow();
});
test('world: GLB instance geometry shared, hierarchy preserved, deterministic bytes and capped inputs',()=>{
 const scene=fixture();
 const a=exportGlb(scene),b=exportGlb(scene);
 expect(a.bytes.equals(b.bytes)).toBe(true);
 const doc=JSON.parse(a.bytes.toString('utf8',20,20+a.bytes.readUInt32LE(12)));
 expect(doc.nodes[0].translation).toEqual([-4,0,0]);expect(doc.nodes[0].children.length).toBe(8);
 expect(doc.meshes.length).toBe(1);expect(doc.scenes[0].nodes).toEqual([0]);
 const m=scene.meshes[0];
 m.indices[1]=9;expect(()=>exportGlb(scene)).toThrow();
 m.indices[1]=1;m.positions[0]=NaN;expect(()=>exportGlb(scene)).toThrow();
 m.positions[0]=0;m.uvs.pop();expect(()=>exportGlb(scene)).toThrow();
});
test('world: STEP keys survive float32 rounding; invalid deformation cardinality fails',()=>{
 const scene=fixture();
 const tracks=[{target:'plank.1',channel:'position',interpolation:'step',keys:[{time:0,value:[0,0,0]},{time:.7,value:[5,0,0]},{time:3,value:[8,0,0]}]}];
 const {bytes}=exportGlb(scene,'game',{tracks});
 const size=bytes.readUInt32LE(12);
 const doc=JSON.parse(bytes.toString('utf8',20,20+size)),sampler=doc.animations[0].samplers[0];
 const offset=28+size+doc.bufferViews[doc.accessors[sampler.output].bufferView].byteOffset;
 expect(bytes.readFloatLE(offset+12)).toBe(5);
 expect(()=>exportGlb(scene,'game',{morphs:[{target:'plank.1',times:[0,1],deltas:[[1,2,3],[0,0,0]]}]})).toThrow();
});

import {importStaticGlb} from './import';
import {settlementCommands} from './settlement';
test('world: static import rejects external buffers, oversized lengths and unsupported motion',()=>{
 const source=fixture();
 const {bytes}=exportGlb(source),plan=importStaticGlb(bytes,'model_2');
 expect(plan.stats.nodes).toBe(source.objects.length);expect(plan.stats.meshDefinitions).toBe(1);
 expect(plan.commands.filter(c=>c.op==='create_mesh').length).toBe(1);
 expect(()=>importStaticGlb(bytes,'../malformed')).toThrow();
 const huge=Buffer.from(bytes);huge.writeUInt32LE(0xffffffff,12);
 expect(()=>importStaticGlb(huge)).toThrow();
 const uri=Buffer.from(bytes);
 const len=uri.readUInt32LE(12),json=JSON.parse(uri.toString('utf8',20,20+len));
 json.buffers[0].uri='external.bin';delete json.asset.generator;
 const payload=JSON.stringify(json);expect(Buffer.byteLength(payload)).toBeLessThanOrEqual(len);
 uri.fill(32,20,20+len);uri.write(payload,20);
 expect(()=>importStaticGlb(uri)).toThrow('Only embedded');
 const animated=exportGlb(source,'game',{tracks:[{target:'plank.2',channel:'position',keys:[{time:0,value:[2,0,0]}]}]});
 expect(()=>importStaticGlb(animated.bytes)).toThrow('animations');
 expect(()=>settlementCommands({houses:6})).toThrow();
 expect(()=>settlementCommands({trees:9})).toThrow();
});
