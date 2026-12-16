/** One authoring boundary around validated Broker commands. No network,
 * prompt execution, provider installation or implicit approval. */
import {readdirSync,lstatSync} from 'node:fs';
import {join} from 'node:path';
import type {Args,Command,Reply,Scene} from '../app/contracts';
import {Broker,failure} from '../app/broker';
import {ensure,Fault,only,record,stem} from '../app/guard';
import {integer,phrase} from '../intelligence/context';
import {Ledger,limits,safeName,safeRead,sessionsRoot,sha,type Entry} from './ledger';

type Spec={about:string,args:Record<string,string>,kind:'read'|'edit'|'file'|'job'|'session'};
const spec=(about:string,args:Record<string,string>={},kind:Spec['kind']='session'):Spec=>({about,args,kind});
const pin={'if_sha256?':'also pin the SHA256 of the active native checkpoint'};
export const operations:Record<string,Spec>={
  session_list:spec('List committed named scratch sessions.',{'offset?':'0-based','limit?':'1..40'},'read'),
  session_create:spec('Start blank or fork a read-only native project; retain an immutable baseline.',{name:'lowercase slug, 1..48',brief:'{request, direction?, requirements?, references?, components?, proportions?, materials?, animation?, performance?, acceptance?, limitations?}','source?':'existing project basename'}),
  session_resume:spec('Verify a durable journal and load a scratch checkpoint. No approval survives.',{name:'session slug','recover_version?':'older checkpoint, creating a new undo root; prior versions remain addressable',...pin}),
  session_status:spec('Report head, fork, journal and limits; optionally include the creative brief.',{'brief?':'boolean'},'read'),
  session_history:spec('Read version and evidence journal newest first.',{'offset?':'0-based','limit?':'1..40','versions_only?':'boolean','detail?':'boolean'},'read'),
  session_checkpoint:spec('Label the current durable revision.',{label:'1..120 characters',...pin}),
  session_restore:spec('Restore a complete earlier checkpoint as a new revision.',{version:'0-based snapshot index',...pin}),
  session_undo:spec('Restore one leaf object’s placement, visibility, name and material link only.',{version:'0-based snapshot index',object_id:'stable ID',...pin}),
  session_revalidate:spec('Re-run a saved proposal request against this unchanged revision; new review and approval required.',{proposal_id:'expired or interrupted ID',...pin}),
  session_record:spec('Journal a defect, correction plan, limitation, or external verification.',{kind:'defect|plan|correction|verification|limitation',note:'brief observation','object_id?':'component ID','evidence_step?':'earlier journal step',...pin}),
  session_review:spec('Attach actual external visual observations for the current rendered revision.',{reviewer:'reviewer label',evidence_step:'current inspection, delivery or correction record',ratings:'all eight criteria from session_status.visual_contract, each a written observation',decision:'accept|revise|blocked',...pin}),
  session_audit:spec('Run bounded technical acceptance checks. Not artistic approval.',{'required?':'object IDs, defaults to brief.components','proportions?':'[{id,min:[x,y,z],max:[x,y,z]}] world bounds','contacts?':'[{id,ground,tolerance}] in world Y','no_overlap?':'[[objectA,objectB]] world bounds','view?':'named inspection view, default front','camera_id?':'native camera ID','require_animation?':'boolean','max_triangles?':'unique mesh budget',...pin}),
  session_refine:spec('Try bounded local translations against a measurable defect. Commit only a passing candidate.',{object_id:'unlocked, unparented leaf mesh',goal:'visibility|contact','view?':'front, right, top or isometric','min_pixels?':'visible pixels at 320x320','ground?':'floor Y, default 0','offsets?':'1..6 alternative XYZ offsets from original position',...pin})
};
const visual=['artistic_coherence','reference_fidelity','silhouette_quality','believable_construction','material_realism','intentional_detailing','motion_quality','creative_intent'];
function brief(v:unknown){
  ensure(record(v),'Expected a structured creative brief with request.');
  const keys=['requirements','references','components','proportions','materials','animation','performance','acceptance','limitations'];
  only(v,['request','direction',...keys]);
  const result:Args={request:phrase(v.request,1800)};
  if(v.direction!==undefined)result.direction=phrase(v.direction,640);
  for(const key of keys){
    const value=v[key]??[];
    ensure(Array.isArray(value)&&value.length<=48,'Use up to 48 plain strings for '+key);
    result[key]=value.map(a=>phrase(a,key==='components'?96:320));
  }
  ensure(Buffer.byteLength(JSON.stringify(result))<=24000,'Brief exceeds 24 KB.');
  return result;
}
function page(items:unknown[],args:Args){
  const offset=integer(args.offset??0,0,100000,'offset'),count=integer(args.limit??10,1,40,'limit');
  const out:unknown[]=[];
  let bytes=0;
  for(const item of items.slice(offset,offset+count)){
    bytes+=Buffer.byteLength(JSON.stringify(item));if(out.length&&bytes>48000)break;
    out.push(item);
  }
  return {items:out,total:items.length,next_offset:offset+out.length<items.length?offset+out.length:null};
}
async function get<T>(broker:Broker,op:string,args:Args={},expected_revision?:number){
  const r=await broker.run({op,args,id:0,expected_revision});
  if(!r.ok)throw new Fault(r.error!.code,r.error!.message);
  return r.result as T;
}
function stacks(l:Ledger){
  const done:number[]=[],redo:number[]=[];
  for(const e of l.entries){
    if(!e.snapshot)continue;
    if(e.op==='undo'||e.op==='undo_operation'){redo.push(done.pop()!);continue}
    if(e.op==='redo'||e.op==='redo_operation'){done.push(redo.pop()!);continue}
    if(e.op==='session_resume'&&e.detail.recover_version===undefined)continue;
    // Explicit damaged-head recovery starts a fresh undo branch. Older
    // checkpoints stay addressable via session_restore. Preserve the previous
    // stack semantics for journals created before this marker existed.
    if(e.op==='session_resume'&&e.detail.history_root===true){
      done.length=0;redo.length=0;
    }
    done.push(e.snapshot.version);redo.length=0;
  }
  return {done,redo};
}
function metadata(e:Entry){
  return {step:e.step,at:e.at,op:e.op,ok:e.ok,checkpoint:e.snapshot,revision:e.detail.revision,proposal_id:e.detail.proposal_id,label:e.detail.label,problem:e.detail.code};
}
function summary(l:Ledger){
  const {done,redo}=stacks(l);
  const first=l.entries[0].detail;
  return {name:l.name,revision:l.head.revision,sha256:l.head.sha256,version:l.head.version,step:l.entries.length-1,
    stored_bytes:l.size,undo_steps:done.length-1,redo_steps:redo.length,source:first.source??null,
    limits,visual_contract:visual,approval:'runtime-only; session_revalidate reissues a fresh unapproved preview'};
}
const attrs=(op:string)=>Object.keys(operations[op].args).map(k=>k.replace(/\?$/,''));
type Next=(cmd:Command)=>Promise<Reply>;
export class Refinement {
  private ledger?:Ledger;
  private busy=false;
  constructor(private root:string,private broker:Broker){}
  active(){return !!this.ledger}
  async run(cmd:Command,next:Next):Promise<Reply>{
    if(this.busy)return failure(new Fault('busy','Wait for the prior session operation.'),cmd.id);
    this.busy=true;
    try{return await this.route(cmd,next)}
    catch(err){
      if(['session_conflict','session_integrity','session_path'].includes((err as Fault).code))this.ledger=undefined;
      return failure(err,cmd.id);
    }finally{this.busy=false}
  }
  private async route(cmd:Command,next:Next):Promise<Reply>{
    const {id,op,args,expected_revision:expected}=cmd;
    const ok=(result:unknown):Reply=>({id,ok:true,result});
    if(op.startsWith('session_')){
      ensure(Object.hasOwn(operations,op),'Unknown session operation.','unknown_operation');
      only(args,attrs(op));
    }
    if(op==='session_list'){
      const path=sessionsRoot(this.root);
      const candidates=readdirSync(path,{withFileTypes:true}).filter(d=>d.isDirectory()&&!d.isSymbolicLink()&&/^[a-z0-9][a-z0-9_-]{0,47}$/.test(d.name)&&lstatSync(join(path,d.name,'r00000'),{throwIfNoEntry:false})?.isDirectory()).map(d=>d.name).sort();
      return ok(page(candidates,args));
    }
    if(op==='session_create'||op==='session_resume'){
      ensure(!this.active(),'A session is active. Start a new process to switch sessions.','session_active');
      const name=safeName(args.name);
      if(op==='session_create'){
        ensure(expected===undefined,'session_create does not take a revision.');
        const b=brief(args.brief),src=args.source===undefined?undefined:stem(args.source);
        Ledger.assertAvailable(this.root,name);
        const source=src?{name:src,sha256:sha(safeRead(this.broker.files.file(src)))}:null;
        const initial=src?await get<{revision:number}>(this.broker,'open_project',{name:src}):
          await get<{revision:number}>(this.broker,'new_scene',{id:'work.'+name,name});
        if(source)ensure(source.sha256===sha(safeRead(this.broker.files.file(src))),'Source changed while forking.','session_conflict');
        const l=new Ledger(this.root,name,true);
        const bytes=await l.capture(this.broker,initial.revision);
        l.commit({op,ok:true,detail:{brief:b,source,revision:initial.revision}},bytes);
        this.ledger=l;
      }else{
        const l=new Ledger(this.root,name);
        ensure(expected===undefined||expected===l.head.revision,'Current session revision: '+l.head.revision,'revision_conflict');
        ensure(args.if_sha256===undefined||args.if_sha256===l.head.sha256,'Checkpoint SHA mismatch.','session_conflict');
        const recovery=args.recover_version===undefined?undefined:integer(args.recover_version,0,l.head.version-1,'recover_version');
        const v=recovery??l.head.version;
        if(recovery!==undefined)l.checkSpace(true);
        await l.restore(this.broker,v,recovery!==undefined);
        const {revision}=await get<{revision:number}>(this.broker,'validate_scene');
        const saved=await l.capture(this.broker,revision);
        if(revision===l.head.revision){
          ensure(sha(saved)===l.head.sha256,'Round trip changed the native checkpoint.','session_integrity');
          l.assertCurrent();
        }else{
          l.commit({op,ok:true,detail:{revision,recover_version:recovery,history_root:recovery!==undefined||undefined}},saved);
        }
        this.ledger=l;
      }
      return ok(summary(this.ledger));
    }
    const l=this.ledger;
    if(!l){
      ensure(!op.startsWith('session_'),'Start or resume an authoring session.','session_required');
      return next(cmd); // The outer CLI independently gates non-session edits.
    }
    l.assertCurrent();
    if(op==='session_status'){
      ensure(args.brief===undefined||typeof args.brief==='boolean','Expected boolean brief.');
      return ok({...summary(l),brief:args.brief?l.entries[0].detail.brief:undefined});
    }
    if(op==='session_history'){
      ensure([args.versions_only,args.detail].every(v=>v===undefined||typeof v==='boolean'),'Expected boolean history flags.');
      const all=l.entries.filter(e=>!args.versions_only||e.snapshot).reverse().map(e=>args.detail?{...metadata(e),detail:e.detail}:metadata(e));
      return ok(page(all,args));
    }
    if(op==='ai_context'||op==='ai_review'||op==='preview_transaction')return next(cmd);
    const rev=l.head.revision,snapshot=l.head.sha256;
    const reads=['render_view','render_region','inspect_views','render_delivery','save_project','save_scene','export_asset','export_living_glb','ai_cancel'];
    const mutating=!op.startsWith('session_')&&!reads.includes(op)&&op!=='ai_propose'||
      ['session_refine','session_undo','session_restore'].includes(op);
    ensure((reads.includes(op)&&expected===undefined)||expected===rev,'Current session revision: '+rev,'revision_conflict');
    if(op.startsWith('session_'))ensure(args.if_sha256===undefined||args.if_sha256===snapshot,'Current checkpoint SHA differs.','revision_conflict');
    const guardSave=()=>{
        if((op==='save_project'||op==='save_scene')){
          const name=stem(args.name??args.path);
          ensure(!args.overwrite,'Session save-as never permits overwrite.','protected_project');
          const src=l.entries[0].detail.source;
          ensure(!record(src)||String(src.name).toLowerCase()!==name.toLowerCase(),'Never overwrite a fork source.','protected_project');
        }
    };
    if(!mutating&&['save_project','save_scene','export_asset','export_living_glb'].includes(op)&&
      (l.versions.length===limits.versions||l.entries.length===limits.steps||l.size>=limits.stored-limits.event)){
      guardSave();return next(cmd);
    } // Emergency save-as remains available after journal saturation.
    l.checkSpace(mutating);
    await get(this.broker,'ping',{},rev);
    const detail:Args={revision:rev,base_sha256:snapshot};
    let request:Buffer|undefined,reply:Reply|undefined;
    let commitStarted=false,changed=false;
    try{
      if(op==='session_checkpoint'){
        detail.label=phrase(args.label,120);
        reply=ok({label:detail.label,version:l.head.version,revision:rev,sha256:snapshot});
      }else if(op==='session_record'||op==='session_review'){
        if(args.evidence_step!==undefined){
          const e=l.entries[integer(args.evidence_step,0,l.entries.length-1,'evidence_step')];
          ensure(e.ok,'Evidence must reference a successful record.');
          if(op==='session_review')ensure((['inspect_views','render_delivery'].includes(e.op)||e.op==='session_refine'&&record(e.detail.original))&&
            (e.snapshot?.revision??e.detail.revision)===rev,'Review needs rendered evidence from this revision.');
          detail.evidence_step=e.step;
        }
        if(op==='session_review'){
          ensure(args.evidence_step!==undefined&&record(args.ratings),'Provide evidence_step and a written observation for each review criterion.');
          only(args.ratings,visual);
          ensure(typeof args.decision==='string'&&['accept','revise','blocked'].includes(args.decision),'Expected accept, revise or blocked.');
          const ratings:Args={};
          for(const key of visual)ratings[key]=phrase(args.ratings[key],500);
          Object.assign(detail,{reviewer:phrase(args.reviewer,100),ratings,decision:args.decision,provenance:'operator supplied; reviewer independence not attested by software'});
        }else{
          ensure(typeof args.kind==='string'&&['defect','plan','correction','verification','limitation'].includes(args.kind),'Unknown record kind.');
          Object.assign(detail,{kind:args.kind,note:phrase(args.note,1200),object_id:args.object_id===undefined?undefined:phrase(args.object_id,96)});
        }
        reply=ok(detail);
      }else if(['undo','redo','undo_operation','redo_operation','session_restore'].includes(op)){
        if(op!=='session_restore')only(args,[]);
        const {done,redo}=stacks(l);
        const v=op==='session_restore'?integer(args.version,0,l.head.version-1,'version'):op.startsWith('undo')?done.at(-2):redo.at(-1);
        ensure(v!==undefined,'No matching history entry.','empty_history');
        detail.target_version=v;
        await l.restore(this.broker,v,true);
        changed=true;
        reply=ok({revision:rev+1,version:l.versions.length,restored_version:v,reset:true,ids:[]});
      }else if(op==='session_undo'){
        const v=integer(args.version,0,l.head.version-1,'version'),oid=phrase(args.object_id,96);
        const prior=JSON.parse(l.readScene(v).toString()) as Scene;
        const now=await get<Scene>(this.broker,'query_scene',{},rev);
        const old=prior.objects.find(o=>o.id===oid),subject=now.objects.find(o=>o.id===oid);
        ensure(old&&subject&&!subject.locked&&old.kind===subject.kind&&old.parent_id===subject.parent_id&&old.mesh_id===subject.mesh_id&&
          !now.objects.some(o=>o.parent_id===oid),'Selective restore requires the same unlocked leaf and unchanged parent/mesh.','session_scope');
        const fields=({id,name,transform,visible,material_id}:typeof old)=>({id,name,transform,visible,material_id});
        ensure(JSON.stringify(fields(old))!==JSON.stringify(fields(subject)),'No restorable fields differ.','no_change');
        detail.object_id=oid;detail.target_version=v;detail.fields=Object.keys(fields(old)).slice(1);
        reply=await this.broker.run({id,op:'update_object',args:fields(old),expected_revision:rev});
      }else if(op==='session_revalidate'||op==='ai_propose'){
        let proposal=args;
        if(op==='session_revalidate'){
          const old=phrase(args.proposal_id,64);
          const event=l.entries.findLast(e=>e.ok&&e.detail.proposal_id===old);
          ensure(event?.proposal&&event.detail.revision===rev&&event.detail.base_sha256===snapshot,
            'Cancelled, applied, unknown or stale proposal. Request a fresh preview.','ai_stale');
          proposal=l.readPlan(event.proposal);detail.revalidates=old;
        }
        const data=Buffer.from(JSON.stringify(proposal));
        ensure(data.length<=limits.plan,'Durable proposal request exceeds 1 MiB.','session_full');
        reply=await this.broker.run({id,op:'ai_propose',args:proposal,expected_revision:rev});
        if(reply.ok&&record(reply.result)){
          request=data;
          Object.assign(detail,{proposal_id:reply.result.proposal_id,plan_hash:reply.result.planHash,approval:'not stored'});
          if(op==='session_revalidate')reply.result={...reply.result,revalidated_from:args.proposal_id,requires_fresh_approval:true};
        }
      }else if(op==='session_audit'||op==='session_refine'){
        const {audit,refine}=await import('./quality');
        const scene=await get<Scene>(this.broker,'query_scene',{},rev);
        const result=op==='session_audit'?await audit(this.broker,l,scene,args):await refine(this.broker,l,scene,args);
        Object.assign(detail,result);reply=ok(result);
      }else{
        if(op==='ai_apply'||op==='ai_cancel')detail.proposal_id=phrase(args.proposal_id,64);
        if(op==='ai_apply'){
          const issued=l.entries.findLast(e=>e.ok&&e.detail.proposal_id===args.proposal_id);
          ensure(issued?.proposal&&issued.detail.base_sha256===snapshot,'No live preview in this session.','ai_stale');
        }
        guardSave();
        reply=await next(cmd);
        if(reply.ok){
          if(typeof args.id==='string')detail.object_id=args.id.slice(0,100);
          if(Array.isArray(args.commands))detail.command_count=args.commands.length;
          if(reads.includes(op)&&op!=='ai_cancel'){
            detail.artifact=typeof args.folder==='string'?'deliveries/'+stem(args.folder):args.name;
            if(record(reply.result)){
              const r=reply.result;
              if(typeof r.base64==='string'&&r.mime==='image/png')detail.sha256=sha(Buffer.from(r.base64,'base64'));
              detail.manifest=typeof r.manifest==='string'?r.manifest.slice(0,100):op==='render_delivery'?'manifest.json':undefined;
              if(Array.isArray(r.artifacts))detail.images=r.artifacts.slice(0,32).filter(record).map(i=>({file:i.file,sha256:i.sha256}));
              if(record(r.metadata)&&Array.isArray(r.metadata.issues))detail.issues=r.metadata.issues.slice(0,32).filter(record).map(i=>({id:i.id,code:i.code,view:i.view}));
              if(typeof r.sha256==='string')detail.sha256=r.sha256;
            }
          }
        }
      }
      if(!reply.ok){detail.code=reply.error?.code;detail.message=reply.error?.message.slice(0,500)}
      const {revision}=await get<{revision:number}>(this.broker,'ping');
      changed=revision!==rev;
      ensure(!changed||(reply.ok&&mutating&&revision===rev+1),'Unexpected native mutation. Resume the last committed generation.','session_integrity');
      const raw=changed?await l.capture(this.broker,revision):undefined;
      detail.revision=revision;
      commitStarted=true;
      l.commit({op,ok:reply.ok,detail},raw,request);
      if(reply.ok&&record(reply.result))reply.result={...reply.result,session:{step:l.entries.length-1,version:l.head.version,revision:l.head.revision,sha256:l.head.sha256}};
      return reply;
    }catch(err){
      const out=failure(err,id);
      if(commitStarted||changed){this.ledger=undefined;return out}
      try{
        await get(this.broker,'ping',{},rev);
        l.commit({op,ok:false,detail:{revision:rev,code:out.error!.code,message:out.error!.message.slice(0,500)}});
      }catch{this.ledger=undefined}
      return out;
    }
  }
}