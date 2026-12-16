import {TorusGeometry} from 'three';
import {exportGlb} from '../world/glb';
import {test,expect} from 'bun:test';
import {mkdirSync,mkdtempSync,copyFileSync,readFileSync,existsSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {strict as assert} from 'node:assert';
import {Engine,encodeReply,location} from './engine';
import type {Args,Reply} from '../app/contracts';
const name=process.platform==='win32'?'veltris-core.exe':'veltris-core';
test('Project 04 operator previews, commits, persists, estimates, renders and verifies an editable studio sample',async()=>{
 const work=resolve(location,'.build');mkdirSync(work,{recursive:true});
 const dir=mkdtempSync(join(work,'p04-operator-'));
 mkdirSync(join(dir,'bin'));const staged=join(work,'p3-native','release',name);
 copyFileSync(existsSync(staged)?staged:join(location,'core','target','release',name),join(dir,'bin',name));
 let engine=new Engine(dir);
 let id=0;
 const call=async(op:string,args:Args={},expected_revision?:number,error?:string)=>{
  const r:Reply=await engine.run({id:++id,op,args,expected_revision});
  expect(Buffer.byteLength(encodeReply(r))).toBeLessThanOrEqual(65536);
  if(error){assert.equal(r.error?.code,error,JSON.stringify(r));return {};}
  assert(r.ok,op+' '+JSON.stringify(r.error));return r.result as Args;
 };
 try{
   expect((await call('version')).project).toBeGreaterThanOrEqual(4);
   expect((await call('describe',{op:'project04_render'})).op).toBe('project04_render');
   await call('session_create',{name:'p04-operator-smoke',brief:{request:'Build an editable ceramic and glass studio gauge.'}});
   const rev=()=>call('stats').then(x=>Number(x.revision));
   let r=await rev();
   await call('create_primitive',{id:'shell',primitive:'sphere',radius:.4,segments:24,rings:12,position:[0,.41,0]},r);
   r=await rev();
   const mat=await call('project04_material',{id:'gauge-shell',kind:'enamel',seed:42,size:128},r);
   await call('candidate_preview',{token:mat.token},r);
   expect(await rev()).toBe(r);
   await call('candidate_apply',{token:mat.token},r);
   r=await rev();
   await call('assign_material',{id:'shell',material_id:'gauge-shell'},r);
   r=await rev();
   const sc=await call('project04_sculpt',{id:'sculpt-copy',sourceId:'shell',name:'Sculpted gauge shell',recipe:{
     steps:[{op:'stroke',brush:'inflate',center:[0,.4,0],radius:.23,strength:.15}]}},r);
   await call('candidate_apply',{token:sc.token},r);
   r=await rev();
   await call('candidate_apply',{token:sc.token},r,'candidate_stale');
   const lathe=await call('project04_geometry',{id:'retaining-ring',name:'Retaining ring',recipe:{shape:'turn',closed:true,sides:16,
     profile:[[.23,0],[.23,.06],[.20,.06],[.20,0]]},placement:{transform:{position:[0,.14,0]}}},r);
   await call('candidate_apply',{token:lathe.token},r);
   r=await rev();
   // Build an independent static import in memory. No prior benchmark files required.
   const dial=new TorusGeometry(.12,.019,8,48);
   const index=dial.getIndex();
   assert(index && index.count===768*3);
   const {bytes:foreign}=exportGlb({
     schema_version:1,id:'dial',revision:0,name:'Dial',metadata:{},
     materials:[{id:'brass',name:'Brass',base_color:[.57,.39,.12,1],metallic:.95,roughness:.31}],
     meshes:[{id:'ring',positions:Array.from(dial.attributes.position.array),indices:Array.from(index.array),
       normals:Array.from(dial.attributes.normal.array),uvs:Array.from(dial.attributes.uv.array)}],
     objects:[{id:'rim',name:'Calibration dial',kind:'mesh',visible:true,locked:false,metadata:{},
       parent_id:null,mesh_id:'ring',material_id:'brass',transform:{position:[0,.42,.405],rotation:[0,0,0],scale:[1,1,1]}}]
   });
   dial.dispose();
   const imported=await call('project04_import_static_glb',{namespace:'acceptance',bytesBase64:foreign.toString('base64')},r);
   await call('candidate_preview',{token:imported.token},r);
   expect(await rev()).toBe(r);
   await call('candidate_apply',{token:imported.token},r);
   r=await rev();
   const pre=await call('project04_estimate',{width:96,height:80,samples:1,bounces:1},r);
   assert.equal((pre.plan as Args).decision,'automatic');
   await call('project04_render',{folder:'should-not-exist',width:2048,height:2048,samples:128,bounces:6},r,'render_budget');
   assert(!existsSync(join(dir,'deliveries','should-not-exist')));
   const draw=await call('project04_render',{folder:'gauge',width:96,height:80,samples:1,bounces:1},r);
   assert.equal(draw.status,'complete');
   const first=(draw.frames as Args[])[0]; assert(first&&typeof first.file==='string');
   const png=readFileSync(join(dir,'deliveries','gauge',first.file));
   assert.equal(png.toString('ascii',1,4),'PNG');
   expect(await rev()).toBe(r);
   const save=await call('save_project',{name:'P04 gauge'},r);
   const out=await call('export_living_glb',{name:'P04 gauge',profile:'archive'},r);
   const bytes=readFileSync(join(dir,String(out.file)));
   assert.equal(bytes.toString('ascii',0,4),'glTF');
   const gltf=JSON.parse(bytes.toString('utf8',20,20+bytes.readUInt32LE(12)));
   assert(gltf.materials.some((m:Args)=>Object.hasOwn(m,'normalTexture')));
   const saved=readFileSync(join(dir,String(save.file)));
   assert(saved.includes(Buffer.from('materials04.surface')));
   engine.close();engine=new Engine(dir);
   await call('open_project',{name:'P04 gauge'});
   assert.equal((await call('find_objects',{filter:'Sculpted gauge shell'})).total,1);
   assert.equal((await call('find_objects',{filter:'Calibration dial'})).total,1);
 }finally{engine.close();}
},120000);
