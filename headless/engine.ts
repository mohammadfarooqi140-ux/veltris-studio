/** Public in-process P03 adapter. One engine owns one serialized authoring conversation. */
import {realpathSync} from 'node:fs';
import {resolve} from 'node:path';
import {Broker,failure} from '../app/broker';
import {ensure,Fault,only,parse} from '../app/guard';
import type {Reply,Command} from '../app/contracts';
import {operations as extensions} from '../app/extensions';
import {Refinement,operations as sessions} from '../refinement/session';
import {catalog} from './catalog';
import {Queries,checked,responseLimit} from './queries';
import {Results,isCompiler} from './results';
import {publishCopy} from './workspace';

const operations=catalog(extensions,sessions);
const aliases:Record<string,string>={save_scene:'save_project',load_scene:'open_project',recover_scene:'recover_project',batch:'transaction',undo_operation:'undo',redo_operation:'redo'};
const writes=['save_project','export_asset','export_living_glb'];
const inputs=['open_project','recover_project'];
export const location=resolve(import.meta.dir,'..');
export class Engine{
  private broker:Broker;
  private sessions:Refinement;
  private queries:Queries;
  private results:Results;
  private root:string;
  private epoch=0;
  private queue:Promise<unknown>=Promise.resolve();
  private closed=false;
  private pending=0;
  constructor(root:string=location,private options:{signal?:AbortSignal;progress?:(event:unknown)=>void}={}){
    this.root=realpathSync(root);
    this.broker=new Broker(this.root,{...options,extensions:true});
    try{
      this.sessions=new Refinement(this.root,this.broker);
      this.queries=new Queries(this.broker,operations);
      this.results=new Results(this.root);
    }catch(e){this.broker.close();throw e;}
  }
  close(){this.closed=true;this.broker.close();}
  /** Close and wait for the native worker to exit (required before deleting its directory on Windows). */
  async closeAndWait(){this.closed=true;await this.broker.closeAndWait();}
  run(input:unknown):Promise<Reply>{
    if(this.pending>=16)return Promise.resolve(failure(new Fault('busy','Wait for pending commands before submitting more.')));
    this.pending++;
    const task=this.queue.then(()=>this.perform(input));
    this.queue=task.then(()=>this.pending--,()=>this.pending--);
    return task;
  }
  private async perform(input:unknown):Promise<Reply>{
    let id:Command['id']|null=null;
    try{
      ensure(!this.closed&&!this.options.signal?.aborted,'Headless operation stopped','cancelled');
      const cmd=parse(input);
      id=cmd.id;
      if(Object.hasOwn(aliases,cmd.op))cmd.op=aliases[cmd.op];
      const {op,args,expected_revision}=cmd;
      ensure(!['new_scene','create_project'].includes(op),'Initialize an authorized working copy via session_create instead.','working_copy_required');
      ensure(Object.hasOwn(operations,op),'Unknown operation '+op+'. Use capabilities or describe.','unknown_operation');
      const spec=operations[op];
      if(op==='result_page'){
        ensure(expected_revision===undefined,'Tokens do not use scene revisions');
        return {id,ok:true,result:this.results.page(args)};
      }
      if(inputs.includes(op)){
        ensure(!this.sessions.active(),'Open protected assets in a separate CLI process.','session_active');
        only(args,['name']);ensure(typeof args.name==='string','Existing project basename required');
      }
      if(spec.kind==='edit'){
        ensure(this.sessions.active(),'Call session_create for a new project or source fork; session_resume for your own work.','working_copy_required');
      }
      if(spec.kind==='edit'||writes.includes(op)||op==='candidate_preview'||op==='ai_propose'||(this.sessions.active()&&['project06_image','project06_exchange'].includes(op)))
        ensure(expected_revision!==undefined,'Use the revision from session_status, stats or ping as expected_revision.','revision_required');
      const local=await this.queries.execute(cmd);
      if(local)return this.results.bound(cmd,local,this.epoch);
      let revision:number|undefined;
      if(isCompiler(op))revision=(await checked<{revision:number}>(this.broker,{...cmd,op:'ping',args:{}})).revision;
      const request=op==='candidate_apply'||op==='candidate_preview'?this.results.expand(cmd,this.epoch):cmd;
      const active=this.sessions.active();
      const route=(c:Command)=>writes.includes(c.op)?publishCopy(this.root,this.broker,c):this.broker.run(c);
      const tracked=active&&(spec.kind==='edit'||writes.includes(op)||op.startsWith('ai_')||['preview_transaction','candidate_preview','inspect_views','render_view','render_region','render_delivery','project04_render','project05_harbour_render','project05_harbour_export','project06_image','project06_exchange'].includes(op));
      const reply=op.startsWith('session_')||tracked?await this.sessions.run(request,route):await route(request);
      if(reply.ok&&(spec.kind==='edit'||inputs.includes(op)||['session_create','session_resume','session_restore','session_undo','session_refine'].includes(op))){
        this.queries.invalidate();this.epoch++;
      }
      return this.results.bound(cmd,reply,this.epoch,revision);
    }catch(e){
      const r=failure(e,id);
      if(r.error)r.error={code:String(r.error.code).slice(0,100),message:String(r.error.message).slice(0,1600)};
      return r;
    }
  }
}
export function encodeReply(r:Reply):string{
  const out=JSON.stringify(r);
  if(Buffer.byteLength(out)<=responseLimit)return out;
  return JSON.stringify(failure(new Fault('result_limit','Reply could not be bounded; check session_status before retrying edits.'),r.id));
}
