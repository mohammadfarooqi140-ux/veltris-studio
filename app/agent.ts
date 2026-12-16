/**
 * Provider-neutral headless entry point. Input and output: one JSON document per line.
 * Uses the same broker and project path policy as the desktop, with no HTTP listener.
 * No user code, remote model or external key is needed.
 */
import {Broker,failure} from './broker';
import {resolve} from 'node:path';

async function main() {
  const broker=new Broker(resolve(import.meta.dir,'..'));
  const decoder=new TextDecoder();
  let line='',overflow=false;
  async function consume() {
    if(overflow)console.log(JSON.stringify(failure(new Error('Input exceeds 8 MiB'))));
    else if(line.trim()){
      try{
        if(Buffer.byteLength(line)>8388608)throw new Error('Input exceeds 8 MiB');
        const command=JSON.parse(line.replace(/^\uFEFF/,''));
        console.log(JSON.stringify(await broker.run(command)));
      }catch(e){console.log(JSON.stringify(failure(e)));}
    }
    line='';overflow=false;
  }
  try{
    for await(const chunk of Bun.stdin.stream()){
      const parts=decoder.decode(chunk,{stream:true}).split('\n');
      for(let i=0;i<parts.length;i++){
        if(i>0)await consume();
        if(!overflow)line+=parts[i];
        if(line.length>8388608){overflow=true;line='';}
      }
    }
    line+=decoder.decode();
    await consume();
  }finally{broker.close();}
}
if(import.meta.main)main().catch(e=>{console.error(e.message);process.exitCode=1;});
