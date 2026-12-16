import {randomUUID} from "node:crypto";
import {type Task,type Result,estimatedBytes,digest,resultOf} from "./kernel";
import {type Backend,runTask} from "./runner";
import {ComputeError,check,MB,type Mode,type Policy,type Pressure} from "./profiles";
import {type DerivedCache} from "./cache";

export type Priority="interactive"|"normal"|"background";
type State="queued"|"running"|"completed"|"cancelled"|"failed";
interface Job {
  id:string;mode:Mode;kind:Task["kind"];priority:Priority;state:State;progress:number;
  attempts:number;backend:Backend;cached:false|"ram"|"disk";submitted:number;started?:number;
  ended?:number;error?:string;requestedMB:number;size?:number;reason:string;
}
type Ticket={job:Job;key:string;task:Task;abort:AbortController;policy:Policy;retries:number;bytes:number};
export interface Quota {
  policy:Policy;pressure:Pressure; availableMB:number; interacting:boolean; previewBytes?:number;
}
const rank={interactive:0,normal:1,background:2};
const inactive=(j:Job)=>j.state!=="running"&&j.state!=="queued";
function view(j:Job){
  const {submitted,started,ended,...fields}=j;
  return {...fields,elapsedMs:Math.round((ended??performance.now())-submitted),
    queueMs:Math.round((started??ended??performance.now())-submitted)};
}
type Runner=typeof runTask;

export class Scheduler {
  private jobs=new Map<string,Job>();
  private done=new Map<string,{result:Result;bytes:number}>();
  private pending:Ticket[]=[];
  private active=new Map<string,Ticket>();
  private scheduled=false;
  private reserved=0;
  private doneBytes=0;
  private highWater=0;
  constructor(private quota:()=>Quota,private cache:DerivedCache,private runner:Runner=runTask){}
  private expire(){
    while(this.jobs.size>=96) {
      const old=[...this.jobs.values()].find(inactive);if(!old)break;
      this.forget(old.id);this.jobs.delete(old.id);
    }
  }
  private forget(id:string){
    const entry=this.done.get(id);
    if(entry){this.doneBytes-=entry.bytes;this.done.delete(id);}
  }
  private remember(id:string,r:Result){
    const bytes=Buffer.byteLength(JSON.stringify(r))*2+256;
    this.done.set(id,{result:r,bytes});this.doneBytes+=bytes;
    while(this.doneBytes>8*MB||this.done.size>32) {
      const k=this.done.keys().next().value;if(!k)break;
      this.forget(k);
    }
  }
  private find(id:unknown) {
    const j=typeof id==="string"?this.jobs.get(id):undefined;
    check(j,"Unknown job ID","NOT_FOUND");return j;
  }
  list(){return [...this.jobs.values()].slice(-96).map(view).reverse();}
  metrics(){return {running:this.active.size,queued:this.pending.length,peakConcurrency:this.highWater,
    reservedBytes:this.reserved,resultBytes:this.doneBytes};}
  get(id:unknown){return view(this.find(id));}
  result(id:unknown){
    const j=this.find(id),r=this.done.get(j.id);
    check(j.state==="completed","Job has no completed result","NOT_READY");
    check(r,"Result expired. Submit the same operation to recall or regenerate it.","RESULT_EXPIRED");
    return structuredClone(r.result);
  }
  cancel(id:unknown){
    const job=this.find(id);
    if(inactive(job))return view(job);
    const active=this.active.get(job.id);
    if(active)active.abort.abort();
    else{
      const i=this.pending.findIndex(t=>t.job.id===job.id);
      if(i>=0){this.reserved-=this.pending[i]!.bytes;this.pending.splice(i,1);}
    }
    job.state="cancelled";job.ended=performance.now();return view(job);
  }
  close(){for(const j of this.jobs.values())if(!inactive(j))this.cancel(j.id);}
  strategy(task:Task,mode:Mode,policy:Policy){
    const q=this.quota();
    check(q.pressure!=="critical","System memory reserve reached","RESOURCE_LIMIT");
    check(this.pending.length+this.active.size<32,"Job queue is full","RESOURCE_LIMIT");
    const backend:Backend=mode==="Distributed"||policy.allowWorker?"local-stdio":
      policy.workers>1||estimatedBytes(task)>6*MB?"thread":"cooperative";
    check(backend!=="local-stdio"||policy.allowWorker,"Local process permission required","WORKER_DISABLED");
    const bytes=estimatedBytes(task)+(backend==="cooperative"?0:48*MB);
    const ceiling=Math.min(policy.memoryMB,q.policy.memoryMB,q.availableMB*.5)*MB;
    check(this.reserved+bytes+this.doneBytes+this.cache.stats().memoryBytes+(q.previewBytes??0)<=ceiling,
      "Job exceeds the current compute budget","RESOURCE_LIMIT");
    const reason=backend==="local-stdio"?"Isolated CPU process explicitly enabled for this profile":
      backend==="thread"?(policy.workers>1?"Parallel CPU budget available":"Task exceeds 6 MiB cooperative threshold"):
      "Small task under a one-lane budget; yield cooperatively without a worker";
    return {backend,reason,bytes,ceiling,workBytes:estimatedBytes(task),remote:false,paid:false,
      threads:1,profileWorkers:policy.workers,availableLanes:Math.min(policy.workers,q.policy.workers,q.interacting?1:16),
      deadlineMs:backend==="cooperative"?null:30000};
  }
  submit(task:Task,mode:Mode,policy:Policy,priority:Priority,retries:number){
    const {backend,reason,bytes}=this.strategy(task,mode,policy);
    const key=digest("v1:"+JSON.stringify(task));
    const j:Job={id:randomUUID(),mode,kind:task.kind,priority,state:"queued",progress:0,
      attempts:0,backend,reason,cached:false,submitted:performance.now(),requestedMB:Math.ceil(bytes/MB),
      ...(task.kind==="bake_checker"?{size:task.size}:{})};
    this.expire();this.jobs.set(j.id,j);
    this.pending.push({job:j,key,task,abort:new AbortController(),policy,retries,bytes});this.reserved+=bytes;
    this.pump();return view(j);
  }
  private pump(){
    if(this.scheduled)return;
    this.scheduled=true;
    setImmediate(()=>{
      this.scheduled=false;
      this.pending.sort((a,b)=>rank[a.job.priority]-rank[b.job.priority]);
      while(this.pending.length){
        const t=this.pending[0]!,q=this.quota(),job=t.job;
        if(q.pressure==="critical" || t.bytes>q.policy.memoryMB*MB) {
          this.pending.shift(); this.reserved-=t.bytes;
          job.state="failed";job.error="RESOURCE_LIMIT: memory pressure";job.ended=performance.now();continue;
        }
        const cap=Math.min(q.policy.workers,t.policy.workers,q.interacting?1:16);
        if(this.active.size>=cap)return;
        if(job.priority==="background"){
          const active=[...this.active.values()].filter(a=>a.job.priority==="background").length;
          if(active>=Math.min(t.policy.backgroundJobs,q.policy.backgroundJobs))return;
        }
        // Coalesce repeated work through the result cache when the first caller finishes.
        if([...this.active.values()].some(a=>a.key===t.key))return;
        this.pending.shift();this.active.set(job.id,t);this.highWater=Math.max(this.highWater,this.active.size);
        job.started=performance.now();job.state="running";
        this.run(t).finally(()=>{this.active.delete(job.id);this.reserved-=t.bytes;this.pump();});
      }
    });
  }
  private async run(t:Ticket){
    const {job:j,task,key,abort}=t;
    try{
      const hit=this.cache.get(key,task);
      let output=hit?.result;
      if(hit)j.cached=hit.source;
      while(!output){
        if(abort.signal.aborted)return;
        j.attempts++;
        try {
          const raw=await this.runner(j.backend,key,task,abort.signal,p=>{
            if(!abort.signal.aborted)j.progress=Math.max(j.progress,Math.min(.99,p));
          });
          output=resultOf(raw,task);
        }catch(e){
          if(abort.signal.aborted)return;
          if(!(e instanceof ComputeError) || e.code!=="WORKER_FAILED" || j.attempts>t.retries)throw e;
          await Bun.sleep(40*j.attempts);
        }
      }
      if(abort.signal.aborted)return;
      if(!hit)this.cache.put(key,output);
      this.remember(j.id,output);
      j.progress=1;j.state="completed";
    }catch(e){
      if(!abort.signal.aborted) {
        j.state="failed";
        j.error=e instanceof ComputeError?e.code+": "+e.message:"Operation failed";
      }
    } finally {j.ended??=performance.now();}
  }
}
