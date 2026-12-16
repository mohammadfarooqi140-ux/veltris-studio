/**
 * Bounded frame execution. This is a trusted local Bun API, not a network
 * authorization service. Draw and approval callbacks are never taken from a scene.
 */
import {existsSync,readFileSync,statSync} from 'node:fs';
import {dirname} from 'node:path';
import type {ScenePacket} from '../viewport/contracts';
import {MB,check,inRange} from '../compute/profiles';
import {Journal,digest} from '../delivery/session';
import {sourceFingerprint} from '../delivery/fingerprint';
import {decodePng} from '../inspection/png';
import {estimateJob,probeHardware,observe,sceneJob,type SceneJob,type Observation} from './policy';
export * from './policy';
export {readLocalTimings,recordLocalTiming} from './timings';
type Plan=ReturnType<typeof estimateJob>;
type Status='complete'|'cancelled'|'paused'|'time-limit'|'approval'|'optimize'|'resource-limit';
export type FrameHooks={timeLimitMs:number;cancelled:()=>boolean;progress:(completed:number,total:number)=>void};
export type Progress={index:number;frames:number;phase:'draw'|'saved'|'cached';fraction:number;elapsedMs:number;remainingMs:number};
type Scope={key:string;kind:'approval'|'exception';maxMs:number};
const receipts=new WeakMap<object,Scope>();
export type Permit=Readonly<{scope:string}>;
/**
 * Only the trusted operator may call this after explicit user consent to the
 * exact plan key and total ceiling. Do not expose this function as a JSON op.
 */
export function afterHumanApproval(key:string,maxMs:number,exceptional=false):Permit {
  check(/^[0-9a-f]{64}$/.test(key)&&inRange(maxMs,1,exceptional?86400000:1800000),'Bad approval scope');
  const p=Object.freeze({scope:key});
  receipts.set(p,{key,maxMs,kind:exceptional?'exception':'approval'});return p;
}
export type Controls={
  outputDir:string;
  /** Stable library/binary fingerprint AND all view/configuration parameters. */
  signature:string;
  draw:(frame:number,h:FrameHooks)=>Buffer;
  history?:readonly Observation[];
  onProgress?:(e:Progress)=>void;
  signal?:AbortSignal;pause?:()=>boolean;permit?:Permit;
};
type Receipt={index:number;file:string;sha256:string;bytes:number;cache:boolean};
type State={version:1;key:string;elapsedMs:number;active:boolean;observations:Observation[]};
export type FrameSummary={status:Status;key:string;plan:Plan;elapsedMs:number;frames:Receipt[];observations:Observation[];peakBunRssMiB:number};
const name=(i:number)=>'frame-'+String(i).padStart(5,'0')+'.png';
/**
 * Time estimates conservatively include the full frame count on first admission.
 * Cache reuse never authorizes a previously blocked full job. An interrupted
 * batch carries billed time forward; a stale in-flight lease fails closed.
 */
export async function runFrames(scene:ScenePacket,request:SceneJob,opt:Controls):Promise<FrameSummary>{
  check(typeof opt.signature==='string'&&opt.signature.length>0&&opt.signature.length<=16384,'Provide a backend and configuration signature');
  const raw=JSON.stringify(scene);
  check(Buffer.byteLength(raw)<=96*MB,'Source payload exceeds 96 MiB');
  const job=sceneJob(scene,request),hw=probeHardware(dirname(opt.outputDir));
  const plan=estimateJob(job,hw,opt.history);
  const key=digest(JSON.stringify({version:'compute04-1',source:digest(raw),job,engine:sourceFingerprint(),signature:opt.signature}));
  const receipt=opt.permit?receipts.get(opt.permit):undefined;
  if(opt.permit)receipts.delete(opt.permit);
  const accepted=receipt?.key===key&&receipt.maxMs>=plan.highMs&&
    (plan.decision!=='optimize'||receipt.kind==='exception');
  const allowance=Math.min(job.timeLimitMs??Infinity,accepted?receipt!.maxMs:(plan.frames>1?60000:600000));
  let peakBunRssMiB=hw.rssMB;
  const frames:Receipt[]=[],observations:Observation[]=[];
  const summary=(status:Status,elapsedMs:number):FrameSummary=>({status,key,plan,elapsedMs,frames,observations,peakBunRssMiB});
  if(plan.decision==='resource-limit'||plan.decision==='time-limit')return summary(plan.decision,0);
  if(plan.decision!=='automatic'&&!accepted)return summary(plan.decision,0);
  if(opt.signal?.aborted)return summary('cancelled',0);
  const cache=new Journal(opt.outputDir,key,plan.diskCapMiB*MB);
  const state='compute-progress.json';
  const start=performance.now();
  let spent=0;
  const elapsed=()=>Math.ceil(spent+performance.now()-start);
  const reserve=Math.min(2500,Math.ceil(allowance*.04));
  const remaining=()=>allowance-elapsed()-reserve;
  let active=false;
  let livePerFrameMs=plan.perFrameMs;
  function checkpoint(phase:Status|'running'){
    const value:State={version:1,key,elapsedMs:elapsed(),active,observations:observations.slice(-96)};
    cache.atomic(state,JSON.stringify({...value,phase,completed:frames.length}));
  }
  function finish(status:Status){
    active=false;checkpoint(status);return summary(status,elapsed());
  }
  const halted=():Status|undefined=>opt.signal?.aborted?'cancelled':opt.pause?.()?'paused':remaining()<=0?'time-limit':undefined;
  try{
    const file=cache.path(state);
    if(existsSync(file)){
      check(statSync(file).size<65536,'Unexpected progress size');
      const previous:State=JSON.parse(readFileSync(file,'utf8'));
      check(previous.key===key&&previous.version===1&&inRange(previous.elapsedMs,0,86400000)&&
        Array.isArray(previous.observations)&&previous.observations.length<=96,'Incompatible checkpoint');
      spent=previous.elapsedMs;
      // A preempted process cannot attest its lost wall time. Require explicit
      // approval before using the same job folder, not a reset by re-launch.
      if(previous.active!==false&&!accepted)return summary('approval',spent);
      observations.push(...previous.observations);
    }
    for(let i=0;i<plan.frames;++i){
      const stop=halted();if(stop)return finish(stop);
      const filename=name(i),cached=cache.lookup(filename);
      const report=(phase:Progress['phase'],fraction=1)=>{
        peakBunRssMiB=Math.max(peakBunRssMiB,Math.ceil(process.memoryUsage().rss/MB));
        opt.onProgress?.({phase,index:i,frames:plan.frames,fraction,elapsedMs:elapsed(),
          remainingMs:Math.ceil(Math.max(0,plan.frames-i-fraction)*livePerFrameMs)});
      };
      if(cached){
        frames.push({index:i,file:filename,sha256:cached.sha256,bytes:cached.size,cache:true});
        report('cached');
        await Bun.sleep(0);
        continue;
      }
      const current=probeHardware(cache.dir);
      const live=estimateJob(job,current,[...(opt.history??[]),...observations],i);
      livePerFrameMs=live.perFrameMs;
      if(live.decision==='resource-limit')return finish('resource-limit');
      if(spent+live.highMs>allowance&&i===0)return finish('time-limit');
      // Once we have actual frame timing, stop a batch that would cross its
      // authorized total. A new approval binds to the same source + settings.
      if(i>0&&elapsed()+live.highMs>allowance)
        return finish(accepted?'time-limit':'approval');
      const budget=remaining();if(budget<=0)return finish('time-limit');
      active=true;checkpoint('running');
      const t=performance.now();
      let data:Buffer;
      try {
        data=opt.draw(i,{timeLimitMs:Math.min(budget,600000),cancelled:()=>!!halted(),
          progress:(n,d)=>{if(d>0&&Number.isFinite(n/d))report('draw',Math.max(0,Math.min(1,n/d)));}});
      }catch(error){
        const reason=halted();if(reason)return finish(reason);
        active=false;checkpoint('paused');throw error;
      }
      const after=halted();if(after)return finish(after);
      check(Buffer.isBuffer(data)&&data.byteLength<=40*MB,'Expected a bounded PNG');
      const png=decodePng(data);
      check(png.width===job.width&&png.height===job.height,'Renderer dimensions changed');
      const r=cache.store(filename,data,'PNG checksum, decoded dimensions and readback SHA256');
      observations.push(observe(job,Math.max(.1,performance.now()-t),hw));
      if(observations.length>96)observations.shift();
      frames.push({index:i,file:filename,sha256:r.sha256,bytes:r.size,cache:false});
      active=false;checkpoint('running');report('saved');
      await Bun.sleep(0);
    }
    return finish('complete');
  }finally{cache.close();}
}
