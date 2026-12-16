import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {capabilities,describe,need,reconstruct,select,SignedSession,validateCaps} from "./worker-protocol";
import {ComputeManager} from "./manager";
import {runTask} from "./runner";
import {type Mesh,digest} from "./kernel";
import {sessionRun} from "./process";

const mesh:Mesh={kind:"mesh_stats",positions:[0,0,0,3,0,0,0,4,0],indices:[0,1,2]};
const sid="cd".repeat(32),secret="ef".repeat(32);
test("v2 directions, sequence, authentication, phase and session are binding",()=>{
  expect(()=>new SignedSession("",sid,"host")).toThrow();
  const worker=new SignedSession(secret,sid,"worker"),host=new SignedSession(secret,sid,"host");
  const hello=worker.wrap("hello",capabilities);
  for(const replacement of [{id:"ab".repeat(32)},{seq:2},{from:"host"},{v:1},
    {type:"result"},{body:{...capabilities,network:true}},{auth:"aa".repeat(32)},{extra:true}]){
    expect(()=>host.unwrap({...hello,...replacement},["hello"])).toThrow();
  }
  expect(()=>host.unwrap(hello,["result"])).toThrow();
  expect(()=>new SignedSession("ab".repeat(32),sid,"host").unwrap(hello,["hello"])).toThrow();
  validateCaps(host.unwrap(hello,["hello"]).body);
  expect(()=>validateCaps({...capabilities,remote:true})).toThrow();
  expect(()=>host.unwrap(hello,["hello"])).toThrow();
  expect(worker.unwrap(host.wrap("discover",{}),["discover"]).body).toEqual({});
});
test("manifest restricts CPU budget, exact content and only named dependencies",()=>{
  const {manifest,store}=describe(mesh);
  const wanted=need(manifest),objects=select(store,wanted);
  expect(wanted).toHaveLength(2);
  expect(reconstruct(manifest,objects.toReversed())).toEqual(mesh);
  expect(()=>select(store,[wanted[0],"aa".repeat(32)])).toThrow();
  expect(()=>select(store,[wanted[0],wanted[0]])).toThrow();
  expect(()=>need({...manifest,path:"anything"})).toThrow();
  expect(()=>need({...manifest,parameters:{kind:"shell"}})).toThrow();
  for (const invalid of [{threads:2},{workBytes:1e9},{inputBytes:5},{deadlineMs:0}])
    expect(()=>need({...manifest,resources:{...manifest.resources,...invalid}})).toThrow();
  expect(()=>need({...manifest,assets:manifest.assets.slice(1)})).toThrow();
  expect(()=>need({...manifest,assets:manifest.assets.toReversed()})).toThrow();
  expect(()=>reconstruct(manifest,objects.slice(1))).toThrow();
  expect(()=>reconstruct(manifest,[objects[0],objects[0]])).toThrow();
  expect(()=>reconstruct({...manifest,key:sid},objects)).toThrow();
  expect(()=>reconstruct({...manifest,resources:{...manifest.resources,workBytes:1}},objects)).toThrow();
  expect(()=>reconstruct(manifest,[{...objects[0],data:[0]},objects[1]])).toThrow();
  const without=describe({kind:"bake_checker",quality:"high",size:32}).manifest;
  expect(need(without)).toHaveLength(0);
  expect(()=>reconstruct(without,objects)).toThrow();
});
test("manager discovery requires permission, one live process, zero subscription or scene side effects",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"veltris-worker-"));
  const m=new ComputeManager({dir});
  try{
    await expect(m.command("worker_discover",{})).rejects.toThrow();
    await expect(m.command("worker_discover",{mode:"Distributed",url:"elsewhere"})).rejects.toThrow();
    const strategy=await m.command("compute_strategy",{...mesh,mode:"Distributed"});
    expect(strategy).toMatchObject({mode:"Distributed",globalMode:"Eco",remote:false,paid:false,backend:"local-stdio"});
    expect(await m.command("compute_strategy",mesh)).toMatchObject({backend:"cooperative",mode:"Eco"});
    const running=m.command("worker_discover",{mode:"Custom",settings:{allowWorker:true}});
    await expect(m.command("worker_discover",{mode:"Distributed"})).rejects.toThrow();
    expect(await running).toMatchObject({worker:capabilities});
    expect(m.status().mode).toBe("Eco");
    expect(m.status().jobs).toHaveLength(0);
    m.close();await expect(m.command("worker_discover",{mode:"Distributed"})).rejects.toThrow();
  }finally{m.close();rmSync(dir,{recursive:true,force:true})}
},60000);
test("real signed process transfers over one pipe buffer; progress and output match local kernel", async()=>{
  const task={...mesh,indices:Array.from({length:120000},(_,i)=>i%3)};
  const key=digest("v1:"+JSON.stringify(task)),progress:number[]=[];
  const signal=new AbortController().signal;
  const result=await runTask("local-stdio",key,task,signal,p=>progress.push(p));
  expect(result).toMatchObject({kind:"mesh_stats",triangles:40000,area:240000,degenerate:0});
  expect(progress.length).toBeGreaterThan(1);
  expect(result).toEqual(await runTask("cooperative",key,task,signal,()=>{}));
  await expect(sessionRun(signal,{key:sid,task,accept:()=>false})).rejects.toThrow();
  await expect(sessionRun(AbortSignal.abort())).rejects.toThrow();
},60000);
