// Author, verify, serialize and export the three original, editable studies.
// Rendering is a separate, optional step; no render jobs here.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Engine, location } from '../../headless/engine.ts';
import { hero, names, elbowDegrees } from './hero.mjs';
import { rad } from './workshop.mjs';

const token=randomUUID().slice(0,8);
const args=process.argv.slice(2);
assert(!args.length||(args.length===1&&Object.hasOwn(names,args[0])),
  'Usage: bun --no-env-file examples/showcase091/generate.mjs [camera|coast|lamp]');
const requests={
  camera:'Build a vintage camera with a knurled focus ring and walnut grip.',
  lamp:'Rotate the lamp elbow 35 degrees. Keep the lower linkage and desk fixed.',
  coast:'Reveal a coastal observatory on a warm limestone headland.'
};
function client() {
  const engine=new Engine();
  let id=0;
  return {
    async run(op,args={},expected_revision) {
      const result=await engine.run({id:++id,op,args,expected_revision});
      if(!result.ok)throw Error(op+': '+JSON.stringify(result.error));
      assert(!result.result.paged,'Unexpected paginated response: '+op);
      return result.result;
    },
    close(){engine.close();}
  };
}
function readback(ref) {
  const data=readFileSync(resolve(location,ref.file));
  assert.equal(createHash('sha256').update(data).digest('hex'),ref.sha256);
  return data;
}
function scene(ref) {
  const record=JSON.parse(readback(ref));
  return record.scene??record;
}
function proveHinge(before,after){
  const a=scene(before), b=scene(after);
  assert.equal(a.objects.length,b.objects.length);
  assert.deepEqual(a.meshes,b.meshes);
  assert.deepEqual(a.materials,b.materials);
  const h=a.objects.find(o=>o.id==='elbow');
  assert(Math.abs(h.transform.rotation[2]-rad(elbowDegrees(0)))<1e-6);
  h.transform.rotation[2]=b.objects.find(o=>o.id==='elbow').transform.rotation[2];
  assert(Math.abs(h.transform.rotation[2]-rad(elbowDegrees(1)))<1e-6);
  assert.deepEqual(a.objects,b.objects);
  console.log(JSON.stringify({edit:'elbow',deltaDegrees:35,unchangedTransforms:a.objects.length-1,
    identicalMeshes:a.meshes.length,identicalMaterials:a.materials.length}));
}
async function build(which) {
  const stem={camera:'drift-35',lamp:'tidekeeper',coast:'cala'}[which];
  const {commands,scene:packet}=hero(which,which==='camera'?.23:which==='coast'?.53:0);
  const {run,close}=client(), files=[];
  try {
    await run('session_create',{name:stem+'-'+token,brief:{request:requests[which]}});
    for(let i=0;i<commands.length;i+=200) {
      const batch=commands.slice(i,i+200);
      const start=(await run('stats')).revision;
      const preview=await run('preview_transaction',{commands:batch},start);
      assert(preview.preview_only);
      assert.equal((await run('stats')).revision,start);
      await run('transaction',{name:names[which]+' / '+(i/200+1),commands:batch},start);
    }
    const state=await run('validate_scene');
    assert(state.valid);
    assert.equal(state.objects,packet.objects.length);
    assert.equal(state.meshes,packet.meshes.length);
    const save=(label,rev)=>run('save_project',{name:label+'-'+token},rev);
    if(which==='lamp'){
      files.push(await save('tidekeeper-before',state.revision));
      const change={op:'transform_object',args:{id:'elbow',rotation:[0,0,rad(elbowDegrees(1))]}};
      await run('preview_transaction',{commands:[change]},state.revision);
      await run(change.op,change.args,state.revision);
      const final=await run('validate_scene');
      assert(final.valid);
      files.push(await save('tidekeeper-after',final.revision));
      proveHinge(...files);
    } else files.push(await save(stem,state.revision));
  } finally {close();}
  for(const ref of files){
    const source=scene(ref);
    const fresh=client();
    try {
      await fresh.run('open_project',{name:ref.name});
      const check=await fresh.run('validate_scene');
      assert(check.valid);
      assert.equal(check.revision,source.revision);
      assert.equal(check.objects,source.objects.length);
      assert.equal(check.meshes,source.meshes.length);
      if(which==='lamp'){
        const elbow=await fresh.run('query_object',{id:'elbow'},check.revision);
        assert.equal(elbow.transform.rotation[2],source.objects.find(o=>o.id==='elbow').transform.rotation[2]);
      }
      const glb=await fresh.run('export_living_glb',{name:ref.name,profile:'archive'},check.revision);
      const data=readback(glb);
      assert.equal(data.toString('ascii',0,4),'glTF');
      assert.equal(data.readUInt32LE(4),2);
      assert.equal(data.readUInt32LE(8),data.length);
      const doc=JSON.parse(data.toString('utf8',20,20+data.readUInt32LE(12)));
      assert(doc.meshes.length>0);
      console.log(JSON.stringify({study:which,native:ref.file,nativeSha256:ref.sha256,
        objects:check.objects,meshes:check.meshes,revision:check.revision,
        glb:glb.file,glbSha256:glb.sha256,glbBytes:data.length,warnings:glb.warnings}));
    } finally {fresh.close();}
  }
}
for(const which of args.length?args:['lamp','camera','coast'])await build(which);
