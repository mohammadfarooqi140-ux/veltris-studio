import {test,expect} from 'bun:test';
import {resolve} from 'node:path';
import {Broker} from '../app/broker';
import type {Args,Scene} from '../app/contracts';

test('broker + native: review is read-only, an accepted group undoes as one, stale plans and failed stages leave no residue',async()=>{
  const broker=new Broker(resolve(import.meta.dir,'..'));
  let id=0;
  const call=(op:string,args:Args={},expected_revision?:number)=>broker.run({id:++id,op,args,expected_revision});
  async function pass(op:string,args:Args={},rev?:number):Promise<any>{
    const r=await call(op,args,rev);
    if(!r.ok)throw Error(op+' '+r.error?.code+': '+r.error?.message);
    return r.result;
  }
  try{
    const s:Scene=await pass('query_scene');
    const start=broker.status();
    const p=await pass('ai_propose',{intent:'Place three wooden barrels with metal hoops',mode:'Eco'},s.revision);
    expect(p.source).toBe('offline-procedural');
    expect(p.diff.added).toHaveLength(13);
    expect(p.diff.meshes).toHaveLength(3);
    expect(p.feedback.changedPixels).toBeGreaterThan(20);
    expect(p.before.base64).toStartWith('iVBOR');
    expect(p.after.base64).toStartWith('iVBOR');
    expect((await pass('query_scene'))).toEqual(s);
    expect(broker.status().seq).toBe(start.seq);
    expect(broker.status().dirty).toBe(start.dirty);
    const a={proposal_id:p.proposal_id,digest:p.digest,approve:true};
    expect((await call('ai_apply',{...a,digest:'no'},s.revision)).ok).toBe(false);
    const result=await pass('ai_apply',a,s.revision);
    expect(result.applied).toBe(true);
    expect((await call('ai_apply',a,s.revision)).ok).toBe(false);
    const context=await pass('ai_context',{query:'barrel'});
    expect(context.history[0].sha256).toEqual(p.planHash);
    expect(context.revision).toBe(s.revision+1);
    expect(context.matches).toBeGreaterThan(1);
    const more=await pass('ai_propose',{intent:'Add a wooden barrel',iterations:4},context.revision);
    expect(more.feedback.corrections.length).toBeGreaterThan(0);
    await pass('undo');
    const undone:Scene=await pass('query_scene');
    expect(undone.objects).toEqual(s.objects);
    expect(undone.metadata).toEqual(s.metadata);
    expect((await call('ai_apply',{proposal_id:more.proposal_id,digest:more.digest,approve:true},context.revision)).ok).toBe(false);
    expect(await pass('query_scene')).toEqual(undone);
    const dupe={op:'create_object',args:{id:'double',kind:'group'}};
    expect((await call('ai_propose',{intent:'Reject a duplicate',commands:[dupe,dupe]},undone.revision)).ok).toBe(false);
    expect(await pass('query_scene')).toEqual(undone);
    await pass('redo');
    const restored:Scene=await pass('query_scene');
    expect(restored.objects.map(o=>o.id)).toContain('studio.cooper.1.1.hoops');
    const commands=[{op:'transform_object',args:{id:'studio.cooper.1.1',position:[-2,0,0]}}];
    const changed=await pass('ai_propose',{intent:'Separate the first barrel',commands},restored.revision);
    expect(changed.source).toBe('external-structured');
    expect(changed.diff.changed).toEqual(['studio.cooper.1.1']);
    expect(changed.diff.affected).toContain('studio.cooper.1.1.hoops');
    await pass('ai_apply',{proposal_id:changed.proposal_id,digest:changed.digest,approve:true},restored.revision);
    expect((await pass('query_scene') as Scene).objects.find(o=>o.id==='studio.cooper.1.1')?.transform.position).toEqual([-2,0,0]);
    const revision=(await pass('query_scene')).revision;
    const camera=await pass('ai_propose',{intent:'Compare a close camera',
      commands:[{op:'create_camera',args:{id:'review.lens',position:[1,1,2.45],target:[0,.45,0],fov:44}}]},revision);
    expect(camera.feedback.camera).toBe('review.lens');
    expect(camera.feedback.changedPixels).toBeGreaterThan(0);
    await pass('ai_cancel',{proposal_id:camera.proposal_id});
    expect((await pass('query_scene')).revision).toBe(revision);
  }finally{broker.close();}
},90000);
