/** One job per worker. All file access belongs to the trusted scheduler, not jobs. */
import {taskOf,execute,digest} from "./kernel";
import {check,record,only} from "./profiles";

async function run(input:unknown,send:(msg:object)=>void) {
  record(input);only(input,["v","key","task"]);check(input.v===1,"Unknown protocol");
  const task=taskOf(input.task),key=digest("v1:"+JSON.stringify(task));
  check(key===input.key,"Input checksum mismatch");
  const result=await execute(task,new AbortController().signal,p=>send({v:1,key,p}));
  send({v:1,key,result,checksum:digest(JSON.stringify(result))});
}
// Internal thread only. There is no unsigned legacy stdin endpoint.
if (Bun.isMainThread) {
  if (import.meta.main) process.exitCode=2;
} else {
  const context=globalThis as unknown as {onmessage:(ev:{data:unknown})=>void;postMessage:(a:object)=>void};
  context.onmessage=e=>{run(e.data,m=>context.postMessage(m)).catch(()=>context.postMessage({v:1,error:"INVALID_JOB"}));};
}
