/** Authenticated one-shot local CPU worker. Never a network connection.
 * Discovery and execution both require an explicit mode at the scheduler.
 * Do not expose the raw signing key or an executable path on any input surface.
 */
import {fileURLToPath} from "node:url";
import {randomBytes} from "node:crypto";
import {check,only,MB,ComputeError} from "./profiles";
import {capabilities,describe,SignedSession,select,validateCaps} from "./worker-protocol";
import type {Task} from "./kernel";

type Work={key:string;task:Task;accept:(data:unknown)=>boolean};
export async function sessionRun(signal:AbortSignal,work?:Work) {
 if(signal.aborted)throw new ComputeError("CANCELLED","Worker cancelled");
 const data=work?describe(work.task):undefined;
 check(!work||work.key===data!.manifest.key,"Kernel key mismatch","WORKER_AUTH");
 const key=randomBytes(32).toString("hex"),id=randomBytes(32).toString("hex");
 const session=new SignedSession(key,id,"host");
 const proc=Bun.spawn([process.execPath,"--no-install","--no-env-file","--smol",fileURLToPath(new URL("./child.ts",import.meta.url))],{
  cwd:import.meta.dir,windowsHide:true,stdin:"pipe",stdout:"pipe",stderr:"ignore",
  env:{SystemRoot:process.env.SystemRoot,WINDIR:process.env.WINDIR,NO_COLOR:"1",
    VELTRIS_WORKER_KEY:key,VELTRIS_WORKER_ID:id}
 });
 const kill=()=>{if(proc.exitCode===null)proc.kill()};
 let timedOut=false;
 const timer=setTimeout(()=>{timedOut=true;kill()},capabilities.deadlineMs);
 signal.addEventListener("abort",kill,{once:true});
 const send=async (msg:object,final=false)=>{
  const bytes=Buffer.from(JSON.stringify(msg)+"\n");
  check(bytes.byteLength<=capabilities.maxInputBytes+MB,"Manifest exceeds budget","RESOURCE_LIMIT");
  proc.stdin.write(bytes);
  await proc.stdin.flush();
  if(final)await proc.stdin.end();
 };
 try {
  const input=proc.stdout.getReader(),decoder=new TextDecoder();
  let buf="",bytes=0,phase=0;
  for(;;){
   const {value,done}=await input.read();
   if(done)break;
   bytes+=value.byteLength;
   check(bytes<=capabilities.maxResponseBytes,"Worker output too large","INVALID_RESULT");
   buf+=decoder.decode(value,{stream:true});
   for(let i;(i=buf.indexOf("\n"))!==-1;){
    if(signal.aborted)throw new ComputeError("CANCELLED","Worker cancelled");
    const packet=session.unwrap(JSON.parse(buf.slice(0,i)),phase===0?["hello"]:phase===1?
      (data?["need"]:["confirmed"]):phase===2?["progress","result"]:[]);
    buf=buf.slice(i+1);
    if(phase===0){
      validateCaps(packet.body);
      if(data)await send(session.wrap("manifest",data.manifest));
      else await send(session.wrap("discover",{}),true);
      phase=1;
    }else if(phase===1&&data){
      only(packet.body,["key","hashes"]);
      check(packet.body.key===data.manifest.key,"Mismatched asset request","WORKER_AUTH");
      const assets=select(data.store,packet.body.hashes);
      await send(session.wrap("assets",{key:packet.body.key,assets}),true);
      phase=2;
    }else if(phase===1){
      only(packet.body,["protocol"]);
      check(packet.body.protocol===2,"Discovery failed","WORKER_AUTH");
      phase=3;
    }else if(phase===2){
      only(packet.body,packet.type==="progress"?["key","p"]:["key","result","checksum"]);
      const finished=work!.accept({v:1,...packet.body});
      check(finished===(packet.type==="result"),"Invalid response kind","INVALID_RESULT");
      if(finished)phase=3;
    }
   }
  }
  const code=await proc.exited;
  if(signal.aborted)throw new ComputeError("CANCELLED","Worker cancelled");
  check(code===0&&!buf&&phase===3&&!timedOut,"Incomplete authenticated response","WORKER_FAILED");
  return capabilities;
 } finally{
  clearTimeout(timer);signal.removeEventListener("abort",kill);
  kill();await proc.exited;
 }
}
