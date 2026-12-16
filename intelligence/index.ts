import {createHash,randomUUID} from 'node:crypto';
import type {Args,Reply,Scene} from '../app/contracts';
import {ensure,record,only,Fault} from '../app/guard';
import {context,receipt,diff,integer,phrase,type Source,type PlanProvider} from './context';
import {verifyCommands,costPlan,capabilities} from './validation';
import {procedural,recipeExamples,type Recipe} from './recipes';
import {feedback} from './visual';
export type {Edit,Plan,PlanProvider,Context,Source} from './context';

export type CreationHost={
  call:(op:string,args:Args,expectedRevision?:number)=>Promise<Reply>;
  mode?:()=>unknown;
  provider?:PlanProvider;
};
const sha=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const routes=new Set(['ai_context','ai_propose','ai_review','ai_cancel','ai_apply']);
const liveMs=20*60*1000;
function checkpoint(signal?:AbortSignal){
  if(signal?.aborted)throw new Fault('ai_cancelled','Cancelled without applying.');
}
function steps(value:unknown){
  ensure(Array.isArray(value)&&value.length>=1&&value.length<=12,'A plan needs 1 to 12 steps.');
  return value.map(t=>phrase(t,240));
}
async function providerPlan(p:PlanProvider,before:Scene,intent:string,signal?:AbortSignal){
  const deadline=AbortSignal.timeout(30000);
  const stop=signal?AbortSignal.any([signal,deadline]):deadline;
  const wait=()=>new Promise<never>((_,reject)=>{
    const abort=()=>reject(new Fault('ai_cancelled','Provider timed out or was cancelled.'));
    if(stop.aborted)abort();else stop.addEventListener('abort',abort,{once:true});
  });
  const plan=await Promise.race([p.propose({intent,revision:before.revision,
    context:context(before,intent,40),tools:capabilities()},stop),wait()]);
  ensure(record(plan),'The provider must return one structured plan.');
  only(plan,['revision','steps','commands']);
  ensure(plan.revision===before.revision,'Provider inspected an outdated scene.','ai_stale');
  return {steps:steps(plan.steps),commands:plan.commands};
}

/** Lives inside the broker: retained proposals are never deserialized from a client. */
export class CreationStudio {
  private pending=new Map<string,{expires:number,scene:string,proposal:Awaited<ReturnType<CreationStudio['prepare']>>}>();
  constructor(private host:CreationHost){}
  handles(op:string){return routes.has(op);}
  private async native<T>(op:string,args:Args,rev?:number):Promise<T>{
    const reply=await this.host.call(op,args,rev);
    if(!reply.ok)throw new Fault(reply.error?.code??'ai_native',reply.error?.message??'Native request failed.');
    return reply.result as T;
  }
  private async prepare(before:Scene,args:Args,signal?:AbortSignal){
    only(args,['intent','iterations','camera_id','focus_id','mode','commands','steps','provider']);
    const intent=phrase(args.intent,440);
    const iterations=integer(args.iterations??3,0,4,'iterations');
    const camera=args.camera_id===undefined?undefined:phrase(args.camera_id,112);
    let recipe:Recipe,source:Source,provider:string|null=null;
    if(args.commands!==undefined){
      ensure(!('provider' in args),'Choose one plan source.');
      source='external-structured';
      recipe={commands:verifyCommands(args.commands,source),steps:steps(args.steps??['Review the submitted native edits.'])};
    }else{
      ensure(!('steps' in args),'Steps require explicit commands.');
      if(args.provider!==undefined){
        const p=this.host.provider;
        ensure(p&&p.id===args.provider,'No such host-registered provider.','ai_provider');
        provider=p.id;
        source='model-adapter';
        recipe=await providerPlan(p,before,intent,signal);
      }else{
        source='offline-procedural';
        recipe=await procedural(before,intent,iterations);
      }
    }
    checkpoint(signal);
    const edits=verifyCommands(recipe.commands,source);
    const revision=before.revision;
    const planHash=sha({revision,intent,source,provider,steps:recipe.steps,edits});
    const commands=[...edits,receipt(before,{intent,source,base:revision,commands:edits.length,sha256:planHash})];
    const cost=costPlan(before,commands,args.mode??this.host.mode?.()??'Balanced');
    const staged=await this.native<Scene>('preview_transaction',{commands},revision);
    checkpoint(signal);
    ensure(staged.id===before.id,'Preview returned a different project.','ai_stale');
    const target=costPlan(staged,commands,cost.mode);
    cost.estimatedBytes=Math.max(cost.estimatedBytes,target.estimatedBytes);
    const changes=diff(before,staged);
    if(changes.affected.includes('weather.harbour')){
      // Driven surfaces change at evaluation time, not in the saved mesh table.
      const {dynamicObjects}=await import('../simulation/index');
      const windIds=new Set<string>(dynamicObjects);
      const ids=staged.objects.filter(o=>windIds.has(o.id)).map(o=>o.id);
      changes.affected=[...new Set([...changes.affected,...ids])];
    }
    ensure(changes.affected.length+changes.meshes.length+changes.materials.length+changes.metadata.length>0,
      'The submitted edits make no content changes.','ai_no_change');
    if(args.focus_id!==undefined){
      const id=phrase(args.focus_id,112);
      ensure(!camera&&staged.objects.some(o=>o.id===id),'Choose a valid target ID or a review camera, not both.');
      recipe={...recipe,focus:id,view:undefined};
    }
    const image=await feedback(before,staged,changes,recipe,cost,camera);
    checkpoint(signal);
    const proposal_id=randomUUID();
    const name='Creation: '+(intent.length<=80?intent:intent.slice(0,78).replace(/\s+\S*$/,'')+'…');
    const snapshot=sha(before);
    const digest=sha({scene:before.id,snapshot,proposal_id,revision,intent,source,provider,name,steps:recipe.steps,commands});
    return {proposal_id,revision,digest,snapshot,intent,source,provider,name,steps:recipe.steps,commands,cost,
      diff:changes,planHash,...image};
  }
  async run(op:string,args:Args,expected?:number,signal?:AbortSignal){
    ensure(this.handles(op),'Unknown creation route.','ai_forbidden');
    checkpoint(signal);
    for(const [key,p] of this.pending)if(Date.now()>=p.expires)this.pending.delete(key);
    if(op==='ai_context'){
      only(args,['query','limit','offset']);
      const s=await this.native<Scene>('query_scene',{},expected);
      const q=args.query==null||args.query===''?'':phrase(args.query);
      return {...context(s,q,integer(args.limit??24,1,80,'limit'),integer(args.offset??0,0,1000000,'offset')),
        tools:capabilities(),examples:recipeExamples.slice(),provider:this.host.provider?.id??null,
        offline:'Explicit grammar and procedural geometry. Not model reasoning.'};
    }
    if(op==='ai_propose'){
      const rev=integer(expected,0,Number.MAX_SAFE_INTEGER,'expected_revision');
      const before=await this.native<Scene>('query_scene',{},rev);
      ensure(rev===before.revision,'Refresh the context before proposing edits.','ai_stale');
      checkpoint(signal);
      const proposal=await this.prepare(before,args,signal);
      checkpoint(signal);
      if(this.pending.size>=4)this.pending.delete(this.pending.keys().next().value!);
      this.pending.set(proposal.proposal_id,{expires:Date.now()+liveMs,scene:before.id,proposal});
      return structuredClone(proposal);
    }
    only(args,op==='ai_apply'?['proposal_id','digest','approve']:['proposal_id']);
    const key=phrase(args.proposal_id,52);
    const entry=this.pending.get(key);
    ensure(entry,'Proposal expired, cancelled, consumed or unknown.','ai_missing');
    const p=entry.proposal;
    if(op==='ai_cancel'){
      this.pending.delete(key);return {cancelled:true,proposal_id:key};
    }
    if(op==='ai_review')return structuredClone(p);
    ensure(args.approve===true&&args.digest===p.digest,'Supply explicit approval and the exact reviewed digest.','ai_approval');
    ensure(expected===p.revision,'Approval must match the inspected revision.','ai_stale');
    // Consume before crossing an async boundary. Never retry uncertain writes.
    this.pending.delete(key);
    const scene=await this.native<Scene>('query_scene',{},p.revision);
    ensure(scene.id===entry.scene&&scene.revision===p.revision&&sha(scene)===p.snapshot,'The scene changed. Request a new preview.','ai_stale');
    checkpoint(signal);
    const result=await this.native<unknown>('transaction',{name:p.name,commands:p.commands},p.revision);
    return {proposal_id:key,applied:true,name:p.name,source:p.source,digest:p.digest,result};
  }
}
