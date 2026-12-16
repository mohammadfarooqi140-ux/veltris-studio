/** Local-only single job transport: host creates a disposable process for one signed request.
 * Input includes only the manifest and explicitly requested geometry dependencies.
 */
import {execute,digest} from "./kernel";
import {check,only,MB} from "./profiles";
import {capabilities,need,reconstruct,SignedSession} from "./worker-protocol";

async function main(){
 const session=new SignedSession(process.env.VELTRIS_WORKER_KEY??"",process.env.VELTRIS_WORKER_ID??"","worker");
 delete process.env.VELTRIS_WORKER_KEY;delete process.env.VELTRIS_WORKER_ID;
 const send=(msg:object)=>process.stdout.write(JSON.stringify(msg)+"\n");
 send(session.wrap("hello",capabilities));
 const decoder=new TextDecoder();
 let bytes=0,buffer="",manifest:Record<string,unknown>|undefined;
 let task:ReturnType<typeof reconstruct>|undefined,discovery=false;
 for await(const chunk of Bun.stdin.stream()){
   bytes+=chunk.length;check(bytes<=capabilities.maxInputBytes+MB,"Worker input too large");
   buffer+=decoder.decode(chunk,{stream:true});
   let n=-1;
   while((n=buffer.indexOf("\n"))>=0){
    check(!task&&!discovery,"Unexpected extra job");
    const packet=session.unwrap(JSON.parse(buffer.slice(0,n)),manifest?["assets"]:["discover","manifest"]);
    buffer=buffer.slice(n+1);
    if(packet.type==="discover"){
     only(packet.body,[]);discovery=true;
    }else if(packet.type==="manifest"){
     manifest=packet.body;
     send(session.wrap("need",{key:manifest.key,hashes:need(manifest)}));
    }else{
     only(packet.body,["key","assets"]);
     check(manifest&&packet.body.key===manifest.key,"Wrong task binding");
     task=reconstruct(manifest,packet.body.assets);
    }
   }
 }
 check(!buffer,"Truncated packet");
 if(discovery){send(session.wrap("confirmed",{protocol:2}));return}
 check(task&&manifest,"Missing task");
 const key=manifest.key;
 const result=await execute(task,new AbortController().signal,p=>send(session.wrap("progress",{key,p})));
 send(session.wrap("result",{key,result,checksum:digest(JSON.stringify(result))}));
}
if(import.meta.main)main().catch(()=>{process.exitCode=2;});
