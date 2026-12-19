import {existsSync} from 'node:fs';
import type {Args,Command,Reply,Scene} from './contracts';
import {CorePipe} from './native';
import {sessionPath} from './session-path';
import {authorizeNative,ensure,Fault,failure,nativeName,only,parse,queries,stem,Store} from './guard';
export {failure} from './guard';
import {parseObj} from './obj';
import {ComputeManager} from '../compute/manager.ts';
// Cold start: ./render, ./region and ./living-export statically pull
// viewport/cpu + world/spatial, i.e. three.module.js (1.24 MB, ~45 ms of
// the ~105 ms MCP startup on the profiling VM, more cold on Windows).
// Only render_view / render_region / export_living_glb need them, so
// dispatch() dynamic-imports them on first use (same pattern as
// ./extensions and ../intelligence below). The first such op pays the
// import once; every other op never loads three at all.
import type {CreationStudio} from '../intelligence/index';

export class Broker {
  private core:CorePipe;
  private compute=new ComputeManager();
  private creation?:CreationStudio;
  readonly files:Store;
  private queue=Promise.resolve();
  private pending=0;
  private seq=0;
  private project:string|null=null;
  private dirty=false;
  private history:{op:string;ok:boolean;duration:number;error?:string;time:number}[]=[];
  constructor(private root:string,private config:{extensions?:boolean;signal?:AbortSignal;progress?:(event:unknown)=>void}={}) {this.files=new Store(root);this.core=new CorePipe(root);}
  // Internal CLI session checkpoint operations. These are not registered as public broker commands.
  async sessionSave(path:string,expected:number):Promise<void>{
    ensure(this.config.extensions===true,'Sessions require the locally opted-in broker','forbidden');
    const next=this.queue.then(async()=>{
      const reply=await this.core.call('save_scene',{path:sessionPath(this.root,path,true)},expected);
      if(!reply.ok)throw new Fault(reply.error!.code,reply.error!.message);
    });
    this.queue=next.then(()=>{},()=>{});return next;
  }
  async sessionLoad(path:string):Promise<void>{
    ensure(this.config.extensions===true,'Sessions require the locally opted-in broker','forbidden');
    const next=this.queue.then(async()=>{
      const reply=await this.core.call('load_scene',{path:sessionPath(this.root,path,false)});
      if(!reply.ok)throw new Fault(reply.error!.code,reply.error!.message);
      this.project=null;this.dirty=false;this.seq++;this.creation=undefined;this.compute.invalidatePreviews();
    });
    this.queue=next.then(()=>{},()=>{});return next;
  }
  close(){this.compute.close();this.core.close();}
  async closeAndWait(){this.compute.close();await this.core.closeAndWait();}
  status() {
    return {seq:this.seq,project:this.project,dirty:this.dirty,pending:this.pending,corePid:this.core.pid,
      history:this.history,compute:this.compute.status()};
  }
  async run(input:unknown):Promise<Reply> {
    const start=performance.now();
    let request:Command;
    try{request=parse(input);}catch(e){return failure(e);}
    const {id,op,args,expected_revision}=request;
    let reply:Reply;
    try {
      if(this.compute.handles(op)) {
        ensure(expected_revision===undefined,'Resource commands do not use scene revisions');
        const result=await this.compute.command(op,args);
        reply={id,ok:true,result};
      }else {
        ensure(this.pending<16,'Command queue full. Please retry later.','busy');
        this.pending++;
        const next=this.queue.then(()=>this.dispatch(nativeName(op),args,expected_revision));
        this.queue=next.then(()=>{},()=>{});
        try{reply={...await next,id};}finally{this.pending--;}
      }
    }catch(e){ reply=failure(e,id); }
    const ms=Math.round((performance.now()-start)*100)/100;
    reply.meta={ms,seq:this.seq,project:this.project,dirty:this.dirty};
    if(!['query_scene','compute_sample','compute_status','ping','job_status','job_result'].includes(op)||!reply.ok) {
      this.history.unshift({op,ok:reply.ok,duration:ms,error:reply.error?.message?.slice(0,300),time:Date.now()});
      this.history.length=Math.min(40,this.history.length);
    }
    return reply;
  }

  private async dispatch(op:string,input:Args,expected?:number):Promise<Reply> {
    const args={...input};
    if(this.config.extensions&&/^(?:model_|diagnose_mesh$|inspect_views$|craft_|project04_|project05_|project06_|render_delivery$)/.test(op)){
      const {operations,executeExtension}=await import('./extensions');
      ensure(Object.hasOwn(operations,op),'Unknown headless extension','unknown_operation');
      const result=await executeExtension(op,args,{root:this.root,profile:this.compute.status().mode,signal:this.config.signal,progress:this.config.progress,scene:async()=>{
        const bare=await this.core.call('query_scene',{},expected);
        if(!bare.ok)throw new Fault(bare.error!.code,bare.error!.message);
        return bare.result as Scene;
      }});
      return {id:0,ok:true,result};
    }
    if(op.startsWith('ai_')){
      if(!this.creation){
        const {CreationStudio}=await import('../intelligence/index');
        this.creation=new CreationStudio({call:(name,params,rev)=>this.dispatch(name,params,rev),mode:()=>this.compute.status().mode});
      }
      ensure(this.creation.handles(op),'Unknown AI workflow command','unknown_operation');
      return {id:0,ok:true,result:await this.creation.run(op,args,expected)};
    }
    if(op==='export_living_glb'){
      const loaded=await this.core.call('query_scene',{},expected);
      if(!loaded.ok)return loaded;
      const {livingSnapshot}=await import('./living-export');
      return {id:0,ok:true,result:await livingSnapshot(loaded.result as Scene,args,this.files)};
    }
    if(['save_scene','load_scene','recover_scene','export_asset'].includes(op)) {
      only(args,op==='export_asset'?['path','name','overwrite','format']:['path','name','overwrite']);
      ensure(args.format===undefined||args.format==='glb','Only GLB snapshot export is available');
      if(op==='load_scene'||op==='recover_scene')this.compute.invalidatePreviews();
      const glb=op==='export_asset';
      ensure(!(args.path&&args.name),'Specify a name or a basename, not both');
      const name=stem(args.name??args.path??this.project,glb?'.glb':'.veltris.json');
      if(op==='save_scene')ensure(!/^marseille(?:-edited)?$/i.test(name),'The Project 01 benchmarks are protected. Use Save as for your own variant.','protected_project');
      const path=this.files.file(name,glb?'glb':'project');
      ensure(!Object.hasOwn(args,'overwrite')||typeof args.overwrite==='boolean','overwrite must be boolean');
      if((glb||op==='save_scene'&&this.project!==name)&&existsSync(path))ensure(args.overwrite===true,'A file already exists. Choose a different name or explicitly overwrite.','exists');
      const result=await this.core.call(op,{path},expected);
      if(result.ok&&!glb) {
        this.project=name;this.dirty=op==='recover_scene';this.seq++;
      }
      return result;
    }
    if(op==='import_obj') {
      only(args,['source','name','id']);
      const {source,...options}=args;
      const mesh=parseObj(source as string);
      return this.dispatch('create_mesh',{...mesh,...options},expected);
    }
    if(op==='render_region'){
      const snapshot=await this.core.call('query_scene',{},expected);
      if(!snapshot.ok)return snapshot;
      const {region,...view}=args;
      const [{pickRegion},{renderScene}]=await Promise.all([import('./region'),import('./render')]);
      const value=pickRegion(snapshot.result as Scene,region);
      return {id:0,ok:true,result:{...renderScene(value.scene,view),spatial:value.stats}};
    }
    if(op==='render_view') {
      const {renderScene}=await import('./render');
      const scene=await this.core.call('query_scene',{},expected);
      if(!scene.ok)return scene;
      const {time,clip_id,...settings}=args;
      if(time!==undefined){
        ensure(typeof time==='number'&&time>=0&&time<=600,'Expected finite timeline time from 0 to 600 s');
        ensure(clip_id===undefined||typeof clip_id==='string'&&clip_id.length<=94,'Invalid clip identifier');
        const {playbackScene}=await import('./playback');
        return {id:0,ok:true,result:renderScene(playbackScene(scene.result as Scene,time,clip_id as string|undefined,this.compute.status().mode),settings)};
      }
      ensure(clip_id===undefined,'Specify time with clip_id');
      return {id:0,ok:true,result:renderScene(scene.result as Scene,settings)};
    }
    if(op==='generate_preview') {
      const policy=this.compute.plan(args.mode);
      delete args.mode;
      if(args.max_triangles===undefined)args.max_triangles=Math.min(1_200_000,policy.maxTriangles);
    }
    authorizeNative(op,args);
    if(op==='generate_preview'&&expected===undefined) {
      const result=await this.compute.preview(args,async()=>{
        const loaded=await this.core.call(op,args);
        if(!loaded.ok)throw new Fault(loaded.error!.code,loaded.error!.message);
        return loaded.result;
      });
      return {id:0,ok:true,result};
    }
    if(!queries.has(op))this.compute.invalidatePreviews();
    const reply=await this.core.call(op,args,expected);
    if(reply.ok&&!queries.has(op)) {
      this.seq++;this.dirty=true;
      if(op==='new_scene')this.project=null;
    }
    return reply;
  }
}
