import {resolve} from "node:path";
import {Adaptive,ComputeError,check,inRange,MB,modes,modeOf,only,policyFor,pressure,record,settingsOf,
  type Mode,type Policy,type Settings} from "./profiles";
import {DerivedCache,SavedProfiles,profileName} from "./cache";
import {taskOf} from "./kernel";
import {sessionRun} from "./process";
import {Monitor,sampleOf,type Sample} from "./resources";
import {PreviewCache} from "./preview";
import {Scheduler,type Quota} from "./scheduler";

const ops=["set_computation_mode","compute_status","compute_plan","compute_sample","submit_job",
  "worker_discover","compute_strategy","job_status","job_result","cancel_job","save_profile","load_profile"];
type PlanArgs={mode?:unknown;settings?:unknown;name?:unknown};
export class ComputeManager {
  private mode:Mode="Eco";
  private custom:Settings={};
  private readonly cache:DerivedCache;
  private readonly previews=new PreviewCache();
  private readonly profiles:SavedProfiles;
  private readonly scheduler:Scheduler;
  private readonly monitor:Monitor;
  private adaptation=new Adaptive();
  private sample:Sample={};
  private lastSample=-Infinity;
  private discovery?:AbortController;
  private closed=false;
  constructor(options:{dir?:string}={}) {
    const dir=resolve(options.dir??resolve(import.meta.dir,"../.veltris/compute"));
    this.monitor=new Monitor(import.meta.dir);
    this.profiles=new SavedProfiles(dir);
    this.cache=new DerivedCache(dir);
    this.scheduler=new Scheduler(()=>this.quota(),this.cache);
    this.quota();
  }
  handles(op:string){return ops.includes(op);}
  private configure(args:PlanArgs,required=false){
    const m=args.mode===undefined&&!required?this.mode:modeOf(args.mode);
    check(m==="Custom" || args.name===undefined,"Named profiles require Custom mode");
    const base=args.name!==undefined?this.profiles.get(profileName(args.name)):m==="Custom"?this.custom:{};
    const s=args.settings!==undefined?settingsOf(args.settings):{};
    check(m==="Custom"||Object.keys(s).length===0,"Pass manual settings in Custom mode");
    return {mode:m,settings:{...base,...s}};
  }
  private effective(m:Mode,s:Settings) {
    const resources=this.monitor.read(), policy=policyFor(m,s,resources,this.adaptation.level);
    const sample=this.sample;
    if(sample.maxTextureSize && sample.maxTextureSize>=32)
      policy.textureSize=Math.min(policy.textureSize,Math.floor(sample.maxTextureSize));
    if(sample.gpuBudgetMB && (sample.textureBytes??0)+(sample.geometryBytes??0)>.8*sample.gpuBudgetMB*MB){
      policy.textureSize=Math.min(policy.textureSize,512);
      policy.maxTriangles=Math.min(policy.maxTriangles,120000);
      policy.renderScale=Math.min(policy.renderScale,.75);
    }
    return policy;
  }
  plan(mode?:unknown,settings?:unknown):Policy{
    const c=this.configure({mode,settings});return this.effective(c.mode,c.settings);
  }
  private quota():Quota{
    const r=this.monitor.read(),policy=this.plan();
    const previewMB=Math.min(16, Math.floor(policy.cacheMB/4));
    this.previews.resize(previewMB);
    this.cache.configure(policy.cacheMB-previewMB,policy.diskMB);
    return {policy,pressure:pressure(r),availableMB:r.availableMB,
      previewBytes:this.previews.stats().memoryBytes,
      interacting:!!this.sample.interacting&&performance.now()-this.lastSample<1200};
  }
  /** Cache only pure native results. Skip this for expected_revision and side-effecting operations. */
  async preview<T>(args:unknown,load:()=>Promise<T>) {this.quota();return this.previews.get(args,load);}
  /** Call on every possible mutation/reload of the authoritative scene. */
  invalidatePreviews(){this.previews.invalidate();}
  status(){
    const q=this.quota();
    return {mode:this.mode,policy:q.policy,hardware:{...this.monitor.hardware},
      usage:this.monitor.read(),cache:this.cache.stats(),previewCache:this.previews.stats(),pressure:q.pressure,
      viewport:{...this.sample},activeInteraction:q.interacting,
      adaptiveLevel:this.adaptation.level,profiles:[...modes],customProfiles:this.profiles.names(),
      profileReadError:this.profiles.readError,jobs:this.scheduler.list(),scheduler:this.scheduler.metrics()};
  }
  private observe(data:unknown){
    const sample=sampleOf(data);
    this.sample=sample;this.lastSample=performance.now();
    const policy=this.plan(),usage=this.monitor.read();
    if(policy.adaptive && (sample.frameMs || sample.fps || sample.triangles)){
      const frame=sample.frameMs||(sample.fps?1000/sample.fps:0);
      const overloaded=(sample.triangles??0)>policy.maxTriangles*1.25
        ||frame>1250/policy.fps || (usage.cpuPercent??0)>94 || pressure(usage)!=="normal";
      this.adaptation.update(overloaded,frame>0&&frame<=1050/policy.fps&&(usage.cpuPercent??0)<75,this.lastSample);
    }
    return this.status();
  }
  async command(op:string,args:unknown={}) {
    record(args);
    check(!this.closed,"Compute manager closed","CANCELLED");
    switch(op){
      case "compute_status":only(args,[]);return this.status();
      case "compute_sample":return this.observe(args);
      case "compute_plan":
      case "set_computation_mode":{
        only(args,["mode","settings","name"]);
        const c=this.configure(args,op==="set_computation_mode");
        if(op==="compute_plan")return {mode:c.mode,policy:this.effective(c.mode,c.settings)};
        if(c.mode==="Custom")this.custom=c.settings;
        this.mode=c.mode;this.adaptation=new Adaptive();
        return this.status();
      }
      case "save_profile":{
        only(args,["name","settings"]);
        this.profiles.save(profileName(args.name),args.settings===undefined?this.custom:settingsOf(args.settings));
        return this.status();
      }
      case "load_profile":{
        only(args,["name"]);this.custom=this.profiles.get(profileName(args.name));
        this.mode="Custom";this.adaptation=new Adaptive();return this.status();
      }
      case "worker_discover":{
        only(args,["mode","settings","name"]);
        const c=this.configure(args),p=this.effective(c.mode,c.settings);
        check(p.allowWorker,"Enable Distributed or Custom.allowWorker","WORKER_DISABLED");
        const active=this.scheduler.metrics(),q=this.quota();
        check(!this.discovery&&!active.running&&!active.queued,"Retry discovery when the compute lane is free","BUSY");
        check(q.pressure!=="critical"&&q.availableMB>=96,"Memory pressure","RESOURCE_LIMIT");
        this.discovery=new AbortController();
        try {return {mode:c.mode,worker:structuredClone(await sessionRun(this.discovery.signal))}}
        finally{this.discovery=undefined}
      }
      case "compute_strategy":
      case "submit_job":{
        check(!this.discovery,"Worker discovery in progress","BUSY");
        const {mode,settings,name,priority="normal",retries=1,...raw}=args;
        const c=this.configure({mode,settings,name}),p=this.effective(c.mode,c.settings);
        check(priority==="interactive"||priority==="background"||priority==="normal","Invalid priority");
        check(inRange(retries,0,2),"Retries must be 0..2");
        check(!("quality" in raw),"Select a computation profile for quality");
        const task=taskOf(raw,p);
        if(op==="compute_strategy")return {mode:c.mode,globalMode:this.mode,kind:task.kind,
          ...(task.kind==="bake_checker"?{size:task.size,quality:task.quality}:{}),
          ...this.scheduler.strategy(task,c.mode,p)};
        return this.scheduler.submit(task,c.mode,p,priority,retries);
      }
      case "job_status":only(args,["id"]);return this.scheduler.get(args.id);
      case "job_result":only(args,["id"]);return this.scheduler.result(args.id);
      case "cancel_job":only(args,["id"]);return this.scheduler.cancel(args.id);
      default:throw new ComputeError("UNKNOWN_OPERATION","Unknown compute operation");
    }
  }
  close(){this.closed=true;this.discovery?.abort();this.scheduler.close();}
}
