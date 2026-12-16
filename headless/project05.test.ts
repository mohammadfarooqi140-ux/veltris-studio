import {strict as assert} from 'node:assert';
import {test,expect} from 'bun:test';
import {copyFileSync,existsSync,mkdirSync,mkdtempSync,readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import type {Args} from '../app/contracts';
import {Engine,encodeReply,location} from './engine';
import {makeHarbour05} from '../world05/index';

test('P05 headless actor and integrated harbour: staged edits, native save, timed poses and real PNG',async()=>{
 const work=resolve(location,'.build');mkdirSync(work,{recursive:true});
 const root=mkdtempSync(join(work,'p05-headless-'));
 const exe=process.platform==='win32'?'veltris-core.exe':'veltris-core';
 const staged=join(work,'p3-native','release',exe);
 mkdirSync(join(root,'bin'));
 copyFileSync(existsSync(staged)?staged:join(location,'core','target','release',exe),join(root,'bin',exe));
 let engine=new Engine(root),n=0;
 const call=async(op:string,args:Args={},expected_revision?:number,error?:string)=>{
  const r=await engine.run({id:++n,op,args,expected_revision});
  expect(Buffer.byteLength(encodeReply(r))).toBeLessThanOrEqual(65536);
  if(error){assert.equal(r.error?.code,error,JSON.stringify(r));return {} as Args}
  assert(r.ok,op+' '+JSON.stringify(r.error));return r.result as Args;
 };
 try{
  expect((await call('version')).project).toBeGreaterThanOrEqual(5);
  await call('session_create',{name:'p05-actor-smoke',brief:{request:'Make and stage one editable, rigged adult sailor for a harbour film.'}});
  const rev=()=>call('stats').then(x=>Number(x.revision));
  let r=await rev();
  await call('project05_character',{options:{id:'invalid',unknown:true}},r,'invalid_request');
  const candidate=await call('project05_actor',{options:{id:'operator-sailor'}},r);
  assert(typeof candidate.token==='string');
  const preview=await call('candidate_preview',{token:candidate.token},r);
  assert(Number(preview.objects)>=50);
  expect(await rev()).toBe(r);
  await call('candidate_apply',{token:candidate.token},r);
  r=await rev();
  await call('candidate_apply',{token:candidate.token},r,'candidate_stale');
  const skin=await call('save_project',{name:'Operator sailor'},r);
  const saved=readFileSync(join(root,String(skin.file)));
  assert(saved.includes(Buffer.from('operator-sailor')));
  assert(saved.includes(Buffer.from('"skins"')));
  engine.close();engine=new Engine(root);
  await call('session_create',{name:'p05-harbour-smoke',brief:{request:'Assemble one editable integrated harbour for a bounded independent smoke test.'}});
  r=await rev();
  const plan=makeHarbour05({detail:'eco'});
  assert(plan.commands.length>256);
  await call('transaction',{commands:plan.commands,name:'Build editable integrated harbour'},r);
  r=await rev();
  const a=await call('project05_harbour_pose',{time:0},r),b=await call('project05_harbour_pose',{time:6},r);
  expect(a.objects).not.toEqual(b.objects);
  await call('project05_harbour_render',{time:3.8,width:160,height:96,folder:'harbour-smoke'},r);
  const png=readFileSync(join(root,'deliveries','harbour-smoke','harbour.png'));
  assert.equal(png.toString('ascii',1,4),'PNG');
  expect(await rev()).toBe(r);
  const baked=await call('project05_harbour_export',{folder:'baked-harbour',profile:'game'},r);
  const glb=readFileSync(join(root,'deliveries','baked-harbour','harbour.glb'));
  assert.equal(glb.toString('ascii',0,4),'glTF');
  assert(((baked.exchange as Args).targets as unknown[]).length>=3);
  expect(await rev()).toBe(r);
  await call('project05_harbour_pose',{time:9},r,'invalid_request');
 }finally{engine.close();}
},120000);
