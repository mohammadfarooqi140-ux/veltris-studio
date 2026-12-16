import {test,expect,afterAll} from "bun:test";
import {join,resolve,dirname} from "node:path";
import {mkdirSync,mkdtempSync,readdirSync,readFileSync,writeFileSync,lstatSync,unlinkSync,rmdirSync} from "node:fs";
import {ComputeManager} from "./manager";
import {Adaptive,ComputeError,MB,modeOf,policyFor,pressure,settingsOf} from "./profiles";
import {DerivedCache} from "./cache";
import {taskOf,digest,execute,resultOf} from "./kernel";
import {Replies,runTask} from "./runner";
import {Scheduler} from "./scheduler";

const base=resolve(import.meta.dir,"../.veltris/test-compute");
mkdirSync(base,{recursive:true});
const owned:string[]=[];
function scratch(){const dir=mkdtempSync(join(base,"case-"));owned.push(dir);return dir;}
afterAll(()=>{
  // Delete only this run's exact cache/profile names, never recursively.
  for(const d of owned) {
    if(dirname(d)!==base||lstatSync(d).isSymbolicLink())continue;
    for(const f of readdirSync(d)) {
      const p=join(d,f);
      if(lstatSync(p).isSymbolicLink())continue;
      if (f==="cache-v1"){
        for(const k of readdirSync(p))if(/^[0-9a-f]{64}\.vsc$/.test(k))unlinkSync(join(p,k));
        rmdirSync(p);
      }
      if(f==="profiles.json")unlinkSync(p);
    }
    rmdirSync(d);
  }
});
const hardware={cores:4,availableMB:5200,totalMB:12000,diskFreeMB:48000,rssMB:80};
const policy=policyFor("Eco",{},hardware);
const mk=()=>new ComputeManager({dir:scratch()});
const input={kind:"bake_checker",size:128};
const task=taskOf(input,policy),key=digest("v1:"+JSON.stringify(task));
const mesh={kind:"mesh_stats",positions:[0,0,0,3,0,0,0,4,0],indices:[0,1,2]};
async function waitFor(s:ComputeManager,id:string){
  for(let j=0;j<600;j++){
    const job=s.status().jobs.find(a=>a.id===id);
    if(job&&!["running","queued"].includes(job.state))return job;
    await Bun.sleep(8);
  }
  s.close();throw Error("job timeout");
}
async function job(s:ComputeManager,args:object){
  const result=await s.command("submit_job",args);
  if(!("id" in result))throw Error("Missing job ID");
  return result.id;
}
test("Eco by default, plan override cannot mutate global mode",async()=>{
  const c=mk();
  expect(c.status().mode).toBe("Eco");expect(c.plan().workers).toBe(1);
  expect(c.plan("Maximum").maxTriangles).toBeGreaterThan(c.plan().maxTriangles);
  expect(c.status().mode).toBe("Eco");
  expect(c.handles("set_computation_mode")).toBeTrue();expect(c.handles("delete_file")).toBeFalse();
  expect(modeOf("balanced")).toBe("Balanced");
  await expect(c.command("set_computation_mode",{mode:"Turbo"})).rejects.toThrow();
  expect(c.status().mode).toBe("Eco");
});
test("no forbidden GPU, no remote URL, unsafe manual settings fail closed",async()=>{
  const c=mk();
  for(const params of [{gpu:"8500M"},{memoryMB:-1},{renderScale:Infinity},{workers:100},{allowWorker:"1"},
    {backgroundJobs:0},{url:"https://invalid.example"},{fps:NaN},{__proto__:[]}])
    expect(()=>settingsOf(params)).toThrow();
  await expect(c.command("set_computation_mode",{mode:"Eco",settings:{allowWorker:true}})).rejects.toThrow();
  await expect(c.command("submit_job",{...mesh,script:"invalid"})).rejects.toThrow();
  await expect(c.command("submit_job",{...input,path:"C:/"})).rejects.toThrow();
  await expect(c.command("submit_job",{...input,retries:3})).rejects.toThrow();
  await expect(c.command("submit_job",{...input,priority:"root"})).rejects.toThrow();
  expect(c.status().jobs).toHaveLength(0);
});
test("resource caps retain system reserve under pressure",()=>{
  expect(policyFor("Maximum",{},hardware).workers).toBe(3);
  const constrained={...hardware,availableMB:350,diskFreeMB:500};
  expect(pressure(constrained)).toBe("critical");
  const cap=policyFor("Maximum",{},constrained);
  expect(cap.workers).toBe(1);expect(cap.cacheMB).toBe(0);expect(cap.diskMB).toBe(0);
  expect(cap.maxTriangles).toBeLessThan(policyFor("Maximum",{},hardware).maxTriangles);
  expect(policyFor("Custom",{workers:12,cacheMB:2048,memoryMB:512},hardware).cacheMB).toBe(170);
  const q=new Scheduler(()=>({policy,pressure:"critical",availableMB:350,interacting:false}),new DerivedCache(scratch()));
  expect(()=>q.submit(task,"Eco",policy,"normal",1)).toThrow("reserve");
});
test("hysteresis requires three misses, cooldown and eight healthy samples",()=>{
  const a=new Adaptive();
  a.update(true,false,0);a.update(true,false,100);expect(a.level).toBe(0);
  a.update(true,false,200);expect(a.level).toBe(1);
  for(let i=0;i<8;i++)a.update(false,true,300+i*100);
  expect(a.level).toBe(1);
  a.update(false,true,2800);expect(a.level).toBe(0);
  for(let i=0;i<20;i++)a.update(i%2===0,i%2===1,6000+i*100);
  expect(a.level).toBe(0);
});
test("renderer samples change Balanced plan and cap texture budget",async()=>{
  const c=mk();await c.command("set_computation_mode",{mode:"Balanced"});
  for(let i=0;i<3;i++)await c.command("compute_sample",{frameMs:200,triangles:750000,interacting:true});
  expect(c.status().adaptiveLevel).toBe(1);expect(c.plan().renderScale).toBeLessThan(1);
  await c.command("compute_sample",{textureBytes:300*MB,gpuBudgetMB:320,maxTextureSize:256});
  expect(c.plan().textureSize).toBeLessThanOrEqual(256);
  await expect(c.command("compute_sample",{frameMs:-1})).rejects.toThrow();
});
test("reusable custom profiles roundtrip, corrupt profiles retained",async()=>{
  const dir=scratch(),m=new ComputeManager({dir});
  await m.command("save_profile",{name:"Dock review",settings:{fps:23,textureSize:320,gpu:"cpu",workers:1}});
  await expect(m.command("save_profile",{name:"../untrusted"})).rejects.toThrow();
  const reloaded=new ComputeManager({dir});await reloaded.command("load_profile",{name:"Dock review"});
  expect(reloaded.status().mode).toBe("Custom");expect(reloaded.plan().gpu).toBe("cpu");
  expect(reloaded.plan().fps).toBe(23);
  const path=join(dir,"profiles.json");writeFileSync(path,"{bad");
  const bad=new ComputeManager({dir});expect(bad.status().profileReadError).toBeTrue();
  await expect(bad.command("save_profile",{name:"One"})).rejects.toThrow();
  expect(readFileSync(path,"utf8")).toBe("{bad");
});
test("cooperative, smol thread and hidden stdio agree on texture and emit progress",async()=>{
  const outputs=[];
  for(const backend of ["cooperative","thread","local-stdio"] as const){
    const p:number[]=[];
    const r=await runTask(backend,key,task,new AbortController().signal,n=>p.push(n));
    if(r.kind!=="bake_checker")throw Error("Missing texture");
    expect(p.length).toBeGreaterThan(10);expect(p).toEqual([...p].sort((a,b)=>a-b));
    expect(r.size).toBe(128);expect(Buffer.from(r.base64,"base64").toString("ascii",1,4)).toBe("PNG");
    outputs.push(r.sha256);
  }
  expect(new Set(outputs).size).toBe(1);
},60000);
test("a running isolated worker really cancels, subsequent jobs still execute",async()=>{
  const abort=new AbortController();
  const result=runTask("local-stdio",key,task,abort.signal,()=>abort.abort());
  await expect(result).rejects.toThrow("cancelled");
  const c=mk(),id=await job(c,{...mesh,mode:"Distributed"});
  const j=await waitFor(c,id);
  expect(j.state).toBe("completed");expect(j.backend).toBe("local-stdio");expect(j.progress).toBe(1);
  expect(await c.command("job_result",{id})).toMatchObject({area:6,triangles:1,vertices:3,degenerate:0});
  expect(c.status().mode).toBe("Eco");
},60000);
test("bad packets, changed geometry and malformed output are rejected",async()=>{
  for(const x of [{...mesh,indices:[1,2,3]},{...mesh,indices:[1,2]},{...mesh,positions:[0,0,NaN]},
      {...input,size:50000},{kind:"eval"}])expect(()=>taskOf(x,policy)).toThrow();
  const r=await execute(task,new AbortController().signal,()=>{});
  expect(()=>resultOf({...r,sha256:"wrong"},task)).toThrow();
  const replies=new Replies(key,task,()=>{});
  expect(()=>replies.accept({v:1,key:"bad",p:.1})).toThrow();
  replies.accept({v:1,key,p:.5});
  expect(()=>replies.accept({v:1,key,p:.2})).toThrow();
  expect(()=>replies.accept({v:1,key,result:r,checksum:"wrong"})).toThrow();
  expect(()=>replies.finish()).toThrow();
});
test("derived data reuses memory/disk, corrupt cache regenerates, edited mesh invalidates",async()=>{
  const dir=scratch(),s=new ComputeManager({dir});
  expect((await waitFor(s,await job(s,mesh))).cached).toBeFalse();
  expect((await waitFor(s,await job(s,mesh))).cached).toBe("ram");
  const cold=new ComputeManager({dir});
  expect((await waitFor(cold,await job(cold,mesh))).cached).toBe("disk");
  const cache=join(dir,"cache-v1");writeFileSync(join(cache,readdirSync(cache)[0]!),"{}");
  const recovery=new ComputeManager({dir});
  expect((await waitFor(recovery,await job(recovery,mesh))).cached).toBeFalse();
  expect(recovery.status().cache.failures).toBe(1);
  const id=await job(recovery,{...mesh,positions:[0,0,0,4,0,0,0,4,0]});
  expect((await waitFor(recovery,id)).cached).toBeFalse();
  expect(await recovery.command("job_result",{id})).toMatchObject({area:8});
  await recovery.command("set_computation_mode",{mode:"Custom",settings:{cacheMB:0,diskMB:0}});
  expect(recovery.status().cache).toMatchObject({entries:0,diskEntries:0,memoryBytes:0,diskBytes:0});
});
test("queue bounded, cancellation frees reserved memory and scheduler closes",async()=>{
  const c=mk();const jobs=await Promise.all(Array.from({length:32},()=>job(c,input)));
  await expect(job(c,input)).rejects.toThrow("queue");
  for(const id of jobs)await c.command("cancel_job",{id});
  expect(c.status().scheduler.reservedBytes).toBe(0);
  expect(c.status().jobs.every(j=>j.state==="cancelled")).toBeTrue();
  await expect(c.command("job_result",{id:jobs[0]})).rejects.toThrow();
  c.close();
});
test("interactive work outranks background, one transient worker failure retries",async()=>{
  const order:number[]=[];
  const q=new Scheduler(()=>({policy,pressure:"normal",availableMB:5000,interacting:false}),new DerivedCache(scratch()),
    async (_b,_k,t,s,progress)=>{
      if(t.kind!=="bake_checker")throw Error("type");
      order.push(t.size);
      if(order.length===1)throw new ComputeError("WORKER_FAILED","controlled transport test");
      return execute(t,s,progress);
    });
  q.submit(taskOf({...input,size:64},policy),"Eco",policy,"background",1);
  const j=q.submit(task,"Eco",policy,"interactive",1);
  for(let i=0;i<400 && !q.list().every(k=>k.state==="completed");i++)await Bun.sleep(5);
  expect(order).toEqual([128,128,64]);expect(q.get(j.id).attempts).toBe(2);
  expect(q.metrics().reservedBytes).toBe(0);expect(q.metrics().peakConcurrency).toBe(1);
});
test("preview cache isolates copies, invalidates on mutation and excludes stale replies",async()=>{
  const c=mk();
  let executions=0;
  const load=async()=>({positions:[++executions,2,3]});
  const args={id:"mast",max_triangles:64};
  const first=await c.preview(args,load);
  first.positions[0]=999;
  const second=await c.preview({max_triangles:64,id:"mast"},load);
  expect(second.positions[0]).toBe(1);expect(executions).toBe(1);
  await c.preview({...args,max_triangles:18},load);expect(executions).toBe(2);
  expect(c.status().previewCache.hits).toBe(1);
  c.invalidatePreviews();await c.preview(args,load);expect(executions).toBe(3);
  const pending=c.preview({id:"rigging"},load);
  c.invalidatePreviews();await pending;
  expect(c.status().previewCache.entries).toBe(0);
  await expect(c.preview(args,async()=>{throw Error("native failure");})).rejects.toThrow("native failure");
  expect(c.status().previewCache.entries).toBe(0);
  await c.command("set_computation_mode",{mode:"Custom",settings:{cacheMB:0,diskMB:0}});
  await c.preview(args,load);expect(c.status().previewCache.entries).toBe(0);
});
test("bounded parallelism and active cancellation do not publish partial results",async()=>{
  const p=policyFor("Balanced",{},hardware);
  const q=new Scheduler(()=>({policy:p,pressure:"normal",availableMB:5000,interacting:false}),new DerivedCache(scratch()),
    async(_backend,_key,t,s,onProgress)=>{await Bun.sleep(25);return execute(t,s,onProgress);});
  const ids=[20,40,80].map(size=>q.submit(taskOf({...input,size},p),"Balanced",p,"normal",0).id);
  await new Promise<void>(resolve=>setImmediate(resolve));
  expect(q.metrics().peakConcurrency).toBe(2);
  q.cancel(ids[0]);expect(()=>q.result(ids[0])).toThrow();
  for(let i=0;i<200 && q.metrics().reservedBytes;i++)await Bun.sleep(5);
  expect(q.metrics().reservedBytes).toBe(0);
  expect(q.get(ids[0]).state).toBe("cancelled");
  expect(q.get(ids[1]).state).toBe("completed");
  expect(q.get(ids[2]).state).toBe("completed");
});
