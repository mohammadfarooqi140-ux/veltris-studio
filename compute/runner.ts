import {sessionRun} from "./process";
import {execute,digest,resultOf,type Task,type Result,type Progress} from "./kernel";
import {ComputeError,check,inRange,record,only} from "./profiles";

const workerUrl=new URL("./worker.ts",import.meta.url);
export type Backend="cooperative"|"thread"|"local-stdio";
const failure=(why:string)=>new ComputeError("WORKER_FAILED",why);

export class Replies {
  private result?:Result;
  private last=0;
  private count=0;
  constructor(private key:string,private task:Task,private onProgress:Progress) {}
  accept(raw:unknown) {
    record(raw);
    check(!this.result && ++this.count<=256 && raw.v===1 && raw.key===this.key,"Unexpected worker envelope","INVALID_RESULT");
    if("p" in raw) {
      only(raw,["v","key","p"]);
      check(inRange(raw.p,this.last,1,false),"Non-monotone worker progress","INVALID_RESULT");
      this.last=raw.p;
      this.onProgress(raw.p);
      return false;
    }
    only(raw,["v","key","result","checksum"]);
    check(raw.result && raw.checksum===digest(JSON.stringify(raw.result)),"Wrong result checksum","INVALID_RESULT");
    this.result=resultOf(raw.result,this.task);
    return true;
  }
  finish():Result {
    if(!this.result)throw failure("Worker exited without result");
    return this.result;
  }
}
function localThread(request:object,signal:AbortSignal,replies:Replies):Promise<Result>{
  return new Promise((resolve,reject)=>{
    const worker=new Worker(workerUrl.href,{smol:true} as WorkerOptions);
    let finished=false;
    const end=(err?:unknown)=>{
      if(finished)return;
      finished=true;
      signal.removeEventListener("abort",abort);
      clearTimeout(timer);
      worker.terminate();
      if(err)reject(err); else resolve(replies.finish());
    };
    const abort=()=>end(new ComputeError("CANCELLED","Thread cancelled"));
    const timer=setTimeout(()=>end(failure("Thread deadline exceeded")),30000);
    signal.addEventListener("abort",abort,{once:true});
    worker.onmessage=e=>{try{if(replies.accept(e.data))end();}catch(err){end(err);}};
    worker.onerror=()=>end(failure("Thread failed"));
    worker.addEventListener("close",()=>end(failure("Thread closed")));
    try{worker.postMessage(request);}catch(err){end(err);}
  });
}
export async function runTask(backend:Backend,key:string,task:Task,signal:AbortSignal,notify:Progress):Promise<Result> {
  if(signal.aborted)throw new ComputeError("CANCELLED","Job cancelled");
  if(backend==="cooperative")return resultOf(await execute(task,signal,notify),task);
  const request={v:1,key,task},replies=new Replies(key,task,notify);
  try {
    if(backend==="thread")return await localThread(request,signal,replies);
    await sessionRun(signal,{key,task,accept:message=>replies.accept(message)});
    return replies.finish();
  } catch(err) {
    if(signal.aborted)throw new ComputeError("CANCELLED","Worker cancelled");
    if(err instanceof ComputeError)throw err;
    throw failure(err instanceof Error?err.message:"Transport error");
  }
}
