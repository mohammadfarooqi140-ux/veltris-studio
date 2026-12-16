import {test,expect} from 'bun:test';
import {strict as assert} from 'node:assert';
import {existsSync,lstatSync,realpathSync,copyFileSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {Broker} from '../app/broker';
import type {Args,Scene} from '../app/contracts';
import {Refinement} from './session';
import {Ledger,sha} from './ledger';
import {publishCopy} from '../headless/workspace';

const root=realpathSync(resolve(import.meta.dir,'..'));
function sandbox(){
  const base=join(root,'.build');
  if(!existsSync(base))mkdirSync(base);
  assert(lstatSync(base).isDirectory()&&realpathSync(base)===base);
  const path=mkdtempSync(join(base,'refinement-test-'));
  const exe=process.platform==='win32'?'veltris-core.exe':'veltris-core';
  mkdirSync(join(path,'bin'));
  copyFileSync(join(root,'core','target','release',exe),join(path,'bin',exe));
  return path;
}
function caller(path:string){
  const broker=new Broker(path,{extensions:true}),handle=new Refinement(path,broker);
  let id=0;
  const call=async(op:string,args:Args={},expected_revision?:number,error?:string)=>{
    const r=await handle.run({id:++id,op,args,expected_revision},c=>c.op==='save_project'?publishCopy(path,broker,c):broker.run(c));
    if(error){assert(!r.ok,'Expected '+op+' to fail.');assert.equal(r.error?.code,error,JSON.stringify(r.error));return {} as Args}
    assert(r.ok,op+': '+JSON.stringify(r.error));return r.result as Args;
  };
  return {broker,call};
}
const base={name:'work',brief:{request:'Correct the placement of one brass accent.',components:['pin','support']}};
const parts={commands:[
  {op:'upsert_material',args:{id:'brass',base_color:[.8,.4,.1,1]}},
  {op:'create_primitive',args:{id:'pin',material_id:'brass',primitive:'box',position:[0,0,-1],scale:[.55,.55,.55]}},
  {op:'create_primitive',args:{id:'support',material_id:'brass',primitive:'box',position:[0,0,1]}}
]};
test('Durable fork, immutable original, optimistic conflict, selective undo, redo and failed edit receipt',async()=>{
  const path=sandbox();
  const a=caller(path),b=caller(path),c=caller(path);
  try{
    const initial=await a.call('session_create',base);
    await a.call('transaction',parts,1);
    await a.call('save_project',{name:'Source'},2);
    const source=join(path,'projects','Source.veltris.json');
    const sourceHash=sha(readFileSync(source));
    await b.call('session_create',{...base,name:'fork',source:'Source'});
    await b.call('save_project',{name:'Source'},2,'protected_project');
    await b.call('transform_object',{id:'pin',position:[2,0,-1]},2);
    await b.call('transform_object',{id:'support',position:[0,1,1]},3);
    const previous=await b.call('session_status');
    await b.call('session_undo',{object_id:'pin',version:0,if_sha256:previous.sha256},4);
    const inspect=async()=>{
      const s=(await b.broker.run({id:0,op:'query_scene'})).result as Scene;
      return s.objects.map(o=>o.transform.position);
    };
    expect(await inspect()).toEqual([[0,0,-1],[0,1,1]]);
    await b.call('undo',{},5);
    expect(await inspect()).toEqual([[2,0,-1],[0,1,1]]);
    await b.call('redo',{},6);
    expect(await inspect()).toEqual([[0,0,-1],[0,1,1]]);
    await b.call('session_restore',{version:0},7);
    expect(await inspect()).toEqual([[0,0,-1],[0,0,1]]);
    const e=await b.call('session_history',{limit:40});
    expect((e.items as Args[]).some(i=>i.problem==='protected_project')).toBe(true);
    expect(sha(readFileSync(source))).toBe(sourceHash);
    expect(new Ledger(path,'work').versions[0].sha256).toBe(String(initial.sha256));
    await c.call('session_resume',{name:'work'});
    await a.call('update_object',{id:'pin',name:'lamp'},2);
    await c.call('transform_object',{id:'pin',position:[5,5,5]},2,'session_conflict');
    await c.call('session_resume',{name:'work',if_sha256:'b'.repeat(64)},undefined,'session_conflict');
    expect((await c.call('session_resume',{name:'work'})).revision).toBe(3);
  }finally{for(const state of [a,b,c])state.broker.close()}
},90000);

test('Interrupted write ignored; corrupted head never accepted; explicit recovery advances both version and revision',async()=>{
  const p=sandbox(),a=caller(p),b=caller(p);
  try{
    await a.call('session_create',base);
    await a.call('transaction',parts,1);
    const dir=join(p,'.veltris','sessions','work');
    assert(realpathSync(dir)===dir);
    mkdirSync(join(dir,'pending-interrupted'));
    const target=join(dir,'r00001','scene.gz');
    assert(realpathSync(target)===target&&lstatSync(target).nlink===1);
    writeFileSync(target,'deliberately damaged test-only checkpoint');
    await b.call('session_resume',{name:'work'},undefined,'session_integrity');
    const restored=await b.call('session_resume',{name:'work',recover_version:0});
    expect(restored.revision).toBe(3);expect(restored.version).toBe(2);
    expect((await b.broker.run({id:1,op:'stats'})).result).toMatchObject({objects:0});
  }finally{a.broker.close();b.broker.close()}
},90000);

test('Proposal restart cannot transfer approval; regenerated previews require own reviewed digest',async()=>{
  const p=sandbox(),a=caller(p),b=caller(p);
  try{
    await a.call('session_create',base);
    await a.call('transaction',parts,1);
    const proposal=await a.call('ai_propose',{intent:'Shift brass pin to the side.',commands:[{op:'transform_object',args:{id:'pin',position:[2,0,-1]}}]},2);
    await b.call('session_resume',{name:'work'});
    const old={proposal_id:proposal.proposal_id,digest:proposal.digest,approve:true};
    await b.call('ai_apply',old,2,'ai_missing');
    const fresh=await b.call('session_revalidate',{proposal_id:proposal.proposal_id},2);
    assert(fresh.proposal_id!==proposal.proposal_id&&fresh.digest!==proposal.digest&&fresh.requires_fresh_approval);
    await b.call('ai_apply',{...old,proposal_id:fresh.proposal_id},2,'ai_approval');
    expect((await b.call('session_status')).revision).toBe(2);
    await b.call('ai_apply',{proposal_id:fresh.proposal_id,digest:fresh.digest,approve:true},2);
    await b.call('session_revalidate',{proposal_id:fresh.proposal_id},3,'ai_stale');
  }finally{a.broker.close();b.broker.close()}
},90000);

test('Measured visibility, no-change rejection, failure budget, harmful overlap rejection and targeted repair',async()=>{
  const p=sandbox(),a=caller(p);
  try{
    await a.call('session_create',base);await a.call('transaction',parts,1);
    const before=await a.call('session_audit',{view:'front'},2);
    expect((before.defects as Args[]).some(i=>i.code==='not-visible'&&i.id==='pin')).toBe(true);
    const target={object_id:'pin',goal:'visibility',min_pixels:60};
    const stuck={...target,offsets:[[0,0,0],[0,0,0],[0,0,2]]};
    const rejected=await a.call('session_refine',stuck,2);
    expect(rejected.decision).toBe('escalate');
    expect((rejected.attempts as Args[]).map(i=>i.decision)).toEqual(['no-visible-change','duplicate-skipped','new-overlap']);
    await a.call('session_refine',stuck,2,'approach_exhausted');
    expect((await a.call('session_status')).revision).toBe(2);
    const changed=await a.call('session_refine',{...target,offsets:[[1,0,0]]},2);
    expect(changed.applied).toBe(true);expect(changed.unrelated_before).toBe(changed.unrelated_after);
    expect(changed.changed_pixels as number).toBeGreaterThan(0);
    const after=await a.call('session_audit',{view:'front'},3);
    expect(after.defect_count).toBe(0);
  }finally{a.broker.close()}
},90000);
