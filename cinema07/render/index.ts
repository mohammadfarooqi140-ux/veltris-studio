import {resolve,join} from 'node:path'
import {readFileSync,existsSync,renameSync,mkdirSync,lstatSync,openSync,closeSync,unlinkSync,writeFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {Worker} from 'node:worker_threads'
import {pressure,MB} from '../../compute/profiles'
import {sample} from '../editorial'
import {hash,codeStamp,atom,getJson,local,check,snapshotFile,type Packet,type FrameReceipt,type RenderJob,type Budget} from './contract'
import {options,admit,estimate} from './policy'
export type {FrameReceipt,RenderJob,Budget}
export {admit,estimate}

type Ledger={schema:'veltris.ledger/7.1';budget:Budget;stamp:string;spentMs:number;chargedFrames:number;
 diskBytes:number;bindings?:Record<string,string>;receipts?:Budget[];records:{id:string;ms:number;frames:number;state:string;hash?:string}[]}
function folder(root:string,id:string){
 const target=join(local(root),'veltris-render-07',id)
 for(const path of [local(root),join(local(root),'veltris-render-07'),target]){
   mkdirSync(path,{recursive:true})
   check(!lstatSync(path).isSymbolicLink()&&lstatSync(path).isDirectory(),'unsafe cache root')
 }
 return target
}
function openLedger(root:string,budget:Budget){
 const dir=folder(root,budget.id),path=join(dir,'ledger.json'),lock=join(dir,'active.lock')
 const fd=openSync(lock,'wx')
 try{
   writeFileSync(fd,JSON.stringify({pid:process.pid,startedAt:Date.now()}))
   const stamp=hash(JSON.stringify(budget))
   const state:Ledger=existsSync(path)?getJson(path):{schema:'veltris.ledger/7.1',budget,stamp,
     spentMs:budget.priorMs??0,chargedFrames:0,diskBytes:0,records:[]}
   check(state.schema==='veltris.ledger/7.1'&&state.stamp===stamp&&hash(JSON.stringify(state.budget))===stamp,
     'budget changed; retain prior receipts and re-approve outstanding work')
   check(Number.isFinite(state.spentMs)&&state.spentMs>=0&&state.spentMs<=budget.capMs,'invalid or exhausted ledger')
   return {dir,state,path,close:()=>{closeSync(fd);unlinkSync(lock)}}
 }catch(e){closeSync(fd);unlinkSync(lock);throw e}
}
/** Approval pin: stable across stop / resume or worker backoff. Source includes the generated
 * study packet; per-scene digests cover external evaluated snapshots. */
function pin(job:RenderJob,code:string,spec:Packet['spec'],start:number,end:number){
 const native=job.source==='native'?[...new Set(job.sequence.shots.filter(s=>s.start<end&&s.end>start).map(s=>s.scene))].sort()
   .map(id=>[id,snapshotFile(job.scenes?.[id]??'').hash]):undefined
 return hash(JSON.stringify({schema:'veltris.scope/1',code,native,spec,start,end,sequence:job.sequence}))
}
export function scopeHash(job:RenderJob){
 const {spec,start,end}=options(job)
 return pin(job,codeStamp(job.source),spec,start,end)
}
/** Trusted operator only: never infer a second approval from a previous one.
 * A raised cap does not reset charges, erase the old authorization or authorize new content. */
export function extendBudget(root:string,previous:Budget,next:Budget){
 check(next.id===previous.id&&!!next.approvalId&&next.approvalId!==previous.approvalId,'distinct owner decision for this job required')
 check(next.capMs>previous.capMs&&next.frames>=previous.frames&&next.priorMs===previous.priorMs,'cannot reset paid time or prior scope')
 check(JSON.stringify(next.scope)===JSON.stringify(previous.scope),'new content needs a separately scoped job')
 admit(next,1,true)
 const ledger=openLedger(root,previous)
 try{
   check(existsSync(ledger.path)&&ledger.state.records.length>0,'nothing to extend')
   const s=ledger.state
   ;(s.receipts??=[]).push(previous)
   s.budget=next;s.stamp=hash(JSON.stringify(next))
   atom(ledger.path,s)
   return {id:s.budget.id,spentMs:s.spentMs,frames:s.chargedFrames,remainingMs:next.capMs-s.spentMs}
 } finally {ledger.close()}
}
/** Use this for FFmpeg assembly and other metered steps which share the same whole-job ceiling. */
export async function withBudget<T>(root:string,budget:Budget,id:string,run:(remainingMs:number)=>Promise<T>|T){
 admit(budget,1)
 check((budget.assemblyReserveMs??0)>0,'assembly not budgeted')
 const ledger=openLedger(root,budget)
 const begin=performance.now()
 let ok=false
 try{
   const remaining=Math.floor(budget.capMs-ledger.state.spentMs-350)
   check(remaining>0,'cap exhausted before assembly')
   const result=await run(remaining)
   check(performance.now()-begin<=remaining,'assembly exceeded remaining cap')
   ok=true;return result
 } finally{
   const ms=Math.ceil(performance.now()-begin)
   ledger.state.spentMs+=ms;ledger.state.records.push({id,ms,frames:0,state:ok?'assembled':'failed'})
   try{atom(ledger.path,ledger.state)}finally{ledger.close()}
 }
}
function cached(p:Packet):FrameReceipt|undefined{
 const file=p.stem+'.'+p.spec.format,rec=p.stem+'.json'
 if(!existsSync(file)&&!existsSync(rec))return
 try{
   check(lstatSync(file).isFile()&&lstatSync(rec).isFile(),'cache file only')
   const x=getJson(rec) as FrameReceipt
   const {frame,shot,audioKey,sampleStart,sampleEnd}=p.sample
   if(x.key===p.key&&x.frame===frame&&x.shot===shot.id&&x.path===file&&x.bytes===lstatSync(file).size&&
      x.bytes>0&&x.bytes<=(p.spec.width*p.spec.height*8+4096)&&x.hash===hash(readFileSync(file)))
     return {...x,cached:true,attempts:0,audioKey,sampleStart,sampleEnd}
 }catch{}
 // Never replace a bad result silently; quarantine the exact managed pair for diagnosis.
 for(const old of [file,rec])if(existsSync(old)){
   check(lstatSync(old).isFile(),'cache entry is not a file')
   renameSync(old,old+'.invalid-'+randomUUID())
 }
 return
}
function lane(deadline:number){
 const w=new Worker(resolve(import.meta.dir,'worker.ts'))
 function receive<T>(packet?:Packet):Promise<T>{
   return new Promise((done,fail)=>{
     const finish=()=>{clearTimeout(timer);w.off('message',message);w.off('error',error);w.off('exit',exit)}
     const message=(m:any)=>{finish();if(m.error)fail(Error(m.error));else done(m.frame??m.ready)}
     const error=(e:Error)=>{finish();fail(e)}
     const exit=(n:number)=>error(Error('worker exited '+n))
     const timer=setTimeout(()=>error(Error('worker stalled or budget exhausted')),Math.min(60000,Math.max(1,deadline-Date.now())))
     w.once('message',message);w.once('error',error);w.once('exit',exit)
     if(packet)w.postMessage(packet)
   })
 }
 return {ready:receive<boolean>(),frame:(p:Packet)=>receive<FrameReceipt>(p),end:()=>w.terminate()}
}

export async function runJob(job:RenderJob,allowance?:Budget){
 const begin=performance.now()
 const {start,end,workers,spec,monitor,machine,policy,profile}=options(job)
 const seq=job.sequence
 const b=allowance??(()=>{const q=estimate(job,job.source==='fixture'?0:120000,0)
   check(q.decision==='automatic','whole job requires estimate and approval: '+q.decision)
   return {id:job.id,expectedMs:q.expectedMs,upperMs:q.upperMs,capMs:q.upperMs,frames:q.frames} as Budget})()
 const admission=admit(b,end-start,spec.purpose==='master')
 if(end-start>=12)check((b.assemblyReserveMs??0)>0,'assembly not budgeted')
 const ledger=openLedger(job.root,b),{state:balance}=ledger
 const frames:FrameReceipt[]=[],fresh:Packet[]=[]
 const reserve=b.assemblyReserveMs??0
 let status:'complete'|'checkpoint'|'failed'='failed'
 const startSpent=balance.spentMs
 const elapsed=()=>Math.ceil(performance.now()-begin)
 const remaining=()=>Math.floor(b.capMs-startSpent-elapsed())
 const deadline=Date.now()+remaining()-reserve-350
 let reason='',retries=0,peakRSS=machine.rssMB,warmupMs=0,peakCpu=0,diskBytes=0,charged=0
 const latencies:number[][]=Array.from({length:workers},()=>[])
 try{
   const dir=join(ledger.dir,'frames-'+(job.cacheNamespace??'shared'))
   mkdirSync(dir,{recursive:true})
   check(!lstatSync(dir).isSymbolicLink(),'unsafe cache directory')
   const code=codeStamp(job.source)
   const scope=pin(job,code,spec,start,end)
   if(b.scope)check(b.scope.includes(scope),'render scope does not match approved plan')
   const bindings=balance.bindings??={}
   const binding=hash(JSON.stringify([job.id,start,end,job.cacheNamespace??'shared']))
   if(bindings[binding]&&bindings[binding]!==scope&&!b.scope&&job.source!=='fixture')throw Error('Source or settings changed; obtain a reviewed revision scope')
   bindings[binding]=scope
   const assets=new Map<string,Packet['native']>()
   const manifest=join(ledger.dir,job.id+'-'+randomUUID()+'.json')
   const sequenceSHA=hash(JSON.stringify(seq))
   for(let frame=start;frame<end;frame++){
     const s=sample(seq,frame)
     if(job.source==='native'&&!assets.has(s.shot.scene)){
       const path=job.scenes?.[s.shot.scene]
       check(typeof path==='string','native scene file missing for '+s.shot.scene)
       assets.set(s.shot.scene,snapshotFile(path))
     }
     const native=assets.get(s.shot.scene)
     const key=hash(JSON.stringify(['veltris.frame/7.1',code,native?.hash,s.shot.scene,s.visualKey,spec,'absolute-time:history-free']))
     const p:Packet={sample:s,worker:0,deadline,key,stem:join(dir,key),attempts:1,fps:seq.fps,spec,native}
     const hit=cached(p)
     if(hit)frames.push(hit);else fresh.push(p)
   }
   const submitted=Math.min(fresh.length,job.stopAfter??Infinity)
   check(submitted+balance.chargedFrames<=b.frames,'package frame allocation exhausted; re-estimate including retakes')
   const estimatedMiB=(spec.source==='fixture'?64:192)+spec.width*spec.height*(spec.antialias?128:84)/MB
   const diskPerFrame=spec.width*spec.height*6+16384
   function guard(){
     const m=monitor.read()
     peakRSS=Math.max(peakRSS,m.rssMB);peakCpu=Math.max(peakCpu,m.cpuPercent??0)
     if(pressure(m)==='critical'||m.rssMB>policy.memoryMB||m.availableMB<512)return 'memory pressure'
     if((m.diskFreeMB??0)<1024+diskPerFrame*workers/MB||balance.diskBytes+diskBytes+workers*diskPerFrame>policy.diskMB*MB)return 'disk pressure'
     if(Date.now()>=deadline)return 'checkpoint before deadline'
     return ''
   }
   if(estimatedMiB*workers>policy.memoryMB)reason='memory budget'
   reason=reason||guard()
   const queue=fresh.slice(0,submitted)
   const started=performance.now()
   let dispatched=0,complete=0
   const run=async(worker:number)=>{
     if(!queue.length||reason)return
     let w=lane(deadline)
     try{
       await w.ready
       warmupMs=Math.max(warmupMs,performance.now()-started)
       while(queue.length&&!reason){
         reason=guard()
         if(reason)break
         if(worker>0&&pressure(monitor.read())!=='normal')break
         if(worker>0&&peakCpu>98&&complete>=4)break
         const high=latencies[worker].slice(-6).reduce((a,n)=>Math.max(a,n),0)
         if(Date.now()+Math.max(80,high*1.35)>=deadline){reason='insufficient time for next frame';break}
         const p=queue.shift()!
         p.worker=worker;dispatched++
         const before=performance.now()
         for(let trial=1;trial<=2;trial++){
           p.attempts=trial
           try{
             const result=await w.frame(p)
             check(result.frame===p.sample.frame&&result.key===p.key&&result.path===p.stem+'.'+spec.format&&
               hash(readFileSync(result.path))===result.hash,'frame verification failed')
             frames.push(result);diskBytes+=result.bytes;complete++;charged++
             latencies[worker].push(performance.now()-before)
             break
           }catch(error){
             if(trial===2||Date.now()+Math.max(1000,high)>=deadline){reason='worker checkpoint: '+String(error);break}
             retries++
             await w.end()
             const recovered=cached(p)
             if(recovered){frames.push(recovered);diskBytes+=recovered.bytes;charged++;complete++;w=lane(deadline);await w.ready;break}
             w=lane(deadline);await w.ready
           }
         }
       }
     }finally{await w.end()}
   }
   if(!reason)await Promise.all(Array.from({length:Math.min(workers,queue.length)},(_,i)=>run(i).catch(e=>{reason='worker failure: '+String(e)})))
   frames.sort((a,b)=>a.frame-b.frame)
   if(!reason&&frames.length!==end-start)reason=job.stopAfter?'requested stop':'incomplete'
   status=reason?'checkpoint':'complete'
   const usedMs=elapsed(),latency=latencies.map((v,i)=>({worker:i,frames:v.length,firstMs:v[0]??0,
     meanMs:v.reduce((a,b)=>a+b,0)/Math.max(1,v.length),warmMeanMs:v.slice(1).reduce((a,b)=>a+b,0)/Math.max(1,v.length-1)}))
   const report={schema:'veltris.batch/7.1',manifest,id:job.id,state:status,reason,admission,budget:b,profile,
      backend:'Bun CPU + Three.js geometry; no browser, WebGL, Vulkan or GPU worker',machine:monitor.hardware,workers,
      start,end,fps:seq.fps,sequenceSHA,code,scope,spec,frames,latency,warmupMs,peakRSS,peakCpu,retries,diskBytes,
      acceptedFresh:complete,dispatched,cacheHits:frames.filter(f=>f.cached).length,
      recoveredRenderMs:frames.filter(f=>f.cached).reduce((n,f)=>n+f.renderMs,0),
      elapsedMs:usedMs,remainingMs:remaining(),msPerFresh:complete?usedMs/complete:null}
   atom(manifest,report)
   return {...report,elapsedMs:elapsed(),remainingMs:remaining()}
 }finally{
   const ms=elapsed()
   balance.spentMs+=ms;balance.chargedFrames+=charged;balance.diskBytes+=diskBytes
   balance.records.push({id:job.id,ms,frames:charged,state:status,hash:hash(JSON.stringify(frames.map(f=>f.hash)))})
   try{atom(ledger.path,balance)}finally{ledger.close()}
 }
}
