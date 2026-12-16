import {test,expect} from 'bun:test';
import type {Scene,Args,Entity} from '../app/contracts';
import {CreationStudio,type Edit,type PlanProvider} from './index';
import {verifyCommands,costPlan} from './validation';
import {context} from './context';
import {barrelCommands} from './cooperage';

const empty=():Scene=>({schema_version:1,name:'Study',id:'study',revision:13,
  metadata:{hidden:'not provider data'},materials:[],objects:[],meshes:[]});
const edit=(id:string):Edit=>({op:'create_object',args:{id,kind:'group'}});
const entity=(id:string):Entity=>({id,name:id,kind:'group',locked:false,visible:true,parent_id:null,
  mesh_id:null,material_id:null,metadata:{privateNotes:'no'},transform:{position:[0,0,0],rotation:[0,0,0],scale:[1,1,1]}});
const input={intent:'Add a pivot',commands:[edit('pivot')]};
function isolated(provider?:PlanProvider) {
  let s=empty();
  const calls:string[]=[];
  const studio=new CreationStudio({provider,call:async(op,args,rev)=>{
    calls.push(op);
    if(rev!==undefined&&rev!==s.revision)return {ok:false,id:0,error:{code:'stale',message:'Revision mismatch'}};
    if(op==='query_scene')return {ok:true,id:0,result:structuredClone(s)};
    if(!['preview_transaction','transaction'].includes(op))throw new Error('Unintended operation.');
    const stage=structuredClone(s);
    for(const c of args.commands as Edit[]){
      if(c.op==='create_object')stage.objects.push(entity(String(c.args.id)));
      if(c.op==='update_metadata')stage.metadata.studio_creation=c.args.value;
    }
    stage.revision++;
    if(op==='transaction')s=stage;
    return {ok:true,id:0,result:stage};
  }});
  return {studio,calls,get:()=>s};
}

test('proposals are immutable snapshots, wrong digest and cancellation do not execute',async()=>{
  const {studio,calls,get}=isolated();
  const p:any=await studio.run('ai_propose',input,13);
  expect(p.source).toBe('external-structured');
  expect(p.diff.added).toEqual(['pivot']);
  expect(get().revision).toBe(13);
  p.commands[0].args.id='changed';
  expect((await studio.run('ai_review',{proposal_id:p.proposal_id}) as any).commands[0].args.id).toBe('pivot');
  await expect(studio.run('ai_apply',{proposal_id:p.proposal_id,digest:'altered',approve:true},13)).rejects.toThrow();
  await expect(studio.run('ai_apply',{proposal_id:p.proposal_id,digest:p.digest,approve:'true'},13)).rejects.toThrow();
  await studio.run('ai_cancel',{proposal_id:p.proposal_id});
  await expect(studio.run('ai_apply',{proposal_id:p.proposal_id,digest:p.digest,approve:true},13)).rejects.toThrow();
  expect(calls.includes('transaction')).toBe(false);
});
test('bounded registered adapter receives no authority, stale replies and aborted attempts cannot execute',async()=>{
  let stale=true;
  const {studio,calls,get}=isolated({id:'unit-test',propose:async(input)=>{
    expect(Object.keys(input).sort()).toEqual(['context','intent','revision','tools']);
    expect(JSON.stringify(input)).not.toContain('not provider data');
    return {revision:input.revision-Number(stale),steps:['Add pivot.'],commands:[edit('pivot')]};
  }});
  const request={intent:'Add pivot',provider:'unit-test'};
  await expect(studio.run('ai_propose',request,13)).rejects.toThrow();
  stale=false;
  await expect(studio.run('ai_propose',request,13,AbortSignal.abort())).rejects.toThrow();
  const p:any=await studio.run('ai_propose',request,13);
  expect(p.source).toBe('model-adapter');
  expect(p.provider).toBe('unit-test');
  const a={proposal_id:p.proposal_id,approve:true,digest:p.digest};
  const approvals=await Promise.allSettled([studio.run('ai_apply',a,13),studio.run('ai_apply',a,13)]);
  expect(approvals.filter(v=>v.status==='fulfilled').length).toBe(1);
  expect(calls.filter(op=>op==='transaction').length).toBe(1);
  expect(get().revision).toBe(14);
  expect(get().objects[0].id).toBe('pivot');
  expect(context(get()).history[0].sha256).toBe(p.planHash);
});
test('semantic index, proposal boundary, compute override, no fallback to execution',async()=>{
  const s=empty();
  s.objects=[entity('ship.main'),entity('house')];
  const projected=context(s,'vessel',1);
  expect(projected.objects[0].id).toBe('ship.main');
  expect(JSON.stringify(projected)).not.toContain('privateNotes');
  expect(costPlan(s,[edit('one')],'eco').estimatedBytes).toBeLessThan(costPlan(s,[edit('one')],'maximum').estimatedBytes);
  expect(costPlan(s,[edit('one')],'Distributed').externalTransfer).toBe(false);
  const {studio,calls}=isolated();
  for(const args of [
    {id:'one',path:'out'}, {id:'one',metadata:{eval:'bad'}}, {id:'one',name:'javascript:alert()'},
    {id:'one',nested:{source_path:'art.png'}}, {id:'one',name:'https://example.invalid/'},
    {id:'one',locked:true},{id:'one',position:[0,Infinity,0]},{id:'one',name:'x'.repeat(513)},
    JSON.parse('{"id":"one","__proto__":{}}')
  ])expect(()=>verifyCommands([{op:'create_object',args}],'external-structured')).toThrow();
  for(const op of ['save_project','load_scene','transaction','eval','unknown','delete_object','update_metadata'])
    await expect(studio.run('ai_propose',{...input,commands:[{op,args:{id:'x'}}]},13)).rejects.toThrow();
  await expect(studio.run('ai_propose',input)).rejects.toThrow();
  await expect(studio.run('ai_propose',{...input,commands:Array(97).fill(edit('one'))},13)).rejects.toThrow();
  await expect(studio.run('ai_propose',{...input,iterations:5},13)).rejects.toThrow();
  await expect(studio.run('ai_propose',{intent:'Invent an unrelated concept'},13)).rejects.toThrow();
  expect(calls.every(op=>op==='query_scene')).toBe(true);
});
test('procedural cooperage mesh masters are reusable and deterministic',()=>{
  const a=barrelCommands(empty(),3,2);
  expect(a.commands.filter(c=>c.op==='create_mesh')).toHaveLength(3);
  expect(verifyCommands(a.commands,'offline-procedural')).toEqual(a.commands);
  expect(barrelCommands(empty(),3,2).origins).toEqual(a.origins);
  expect(a.origins[1][0]-a.origins[0][0]).toBeGreaterThan(.94);
});
test('a replacement scene with the same ID and revision cannot inherit approval',async()=>{
  const {studio,calls,get}=isolated();
  const p:any=await studio.run('ai_propose',input,13);
  get().name='Another document with the same identifiers';
  await expect(studio.run('ai_apply',{proposal_id:p.proposal_id,digest:p.digest,approve:true},13)).rejects.toThrow();
  expect(calls.includes('transaction')).toBe(false);
});
