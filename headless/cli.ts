/**
 * Local JSONL. No network listener, browser, shell, model, dotenv or desktop required.
 * Use bun --no-env-file headless/cli.ts --help
 */
import {createReadStream,lstatSync,realpathSync} from 'node:fs';
import {relative,resolve,isAbsolute,sep} from 'node:path';
import {records,type RecordLine} from './jsonl';
import {failure} from '../app/broker';
import {ensure,Fault} from '../app/guard';
import {Engine,encodeReply,location} from './engine';

const max=8*1024*1024;
const usage='bun --no-env-file headless/cli.ts [--progress] [--fail-fast] [version|capabilities|describe OP|--request JSON|--file relative.jsonl]';
function source(path:string){
  ensure(typeof path==='string'&&/\.jsonl?$/i.test(path)&&!isAbsolute(path)&&!path.includes(':'),'Use a relative .jsonl or .json input file under this repository.','invalid_path');
  const target=resolve(location,path);
  const rel=relative(location,target);
  ensure(rel&&!isAbsolute(rel)&&!rel.split(sep).includes('..'),'Input outside workspace','invalid_path');
  const stat=lstatSync(target);
  ensure(stat.isFile()&&!stat.isSymbolicLink()&&stat.nlink===1&&realpathSync(target)===target&&stat.size<=64*1024*1024,'Expected a regular local JSONL file up to 64 MiB.','invalid_path');
  return createReadStream(target);
}
async function main(){
  const argv=process.argv.slice(2);
  let progress=false,failFast=false;
  while(argv[0]==='--progress'||argv[0]==='--fail-fast'){
    if(argv.shift()==='--progress')progress=true;else failFast=true;
  }
  if(argv[0]==='--help'){console.log(usage);return;}
  const control=new AbortController();
  const abort=()=>{control.abort();process.exitCode=130;};
  process.once('SIGINT',abort);process.once('SIGTERM',abort);
  const event=(info:unknown)=>{if(progress)console.error(JSON.stringify(info));};
  const engine=new Engine(location,{signal:control.signal,progress:data=>event({event:'progress',data})});
  let n=0,errors=0;
  async function line(raw:string,problem?:RecordLine['problem']){
    if(!problem&&!raw.trim())return true;
    n++;
    const start=performance.now();
    let reply;
    try{
      ensure(problem!=='invalid_json','Expected UTF8 JSON on line '+n,'invalid_json');
      ensure(problem!=='request_too_large'&&Buffer.byteLength(raw)<=max,'JSON command exceeds 8 MiB','request_too_large');
      let input;
      try{input=JSON.parse(raw.replace(/^\uFEFF/,''));}catch{throw new Fault('invalid_json','Expected one UTF8 JSON object on line '+n);}
      event({event:'start',line:n,op:typeof input?.op==='string'?input.op.slice(0,64):null});
      reply=await engine.run(input);
    }catch(e){reply=failure(e);}
    console.log(encodeReply(reply));
    event({event:'finish',line:n,id:reply.id,ok:reply.ok,ms:Math.round((performance.now()-start)*100)/100});
    if(!reply.ok)errors++;
    return !control.signal.aborted&&(!failFast||reply.ok);
  }
  try{
    const [flag,arg]=argv;
    if(flag==='--request'&&argv.length===2)await line(arg);
    else if((flag==='version'||flag==='capabilities')&&argv.length===1||flag==='describe'&&argv.length===2)
      await line(JSON.stringify({id:1,op:flag,args:flag==='describe'?{op:arg}:{}}));
    else{
      ensure(!argv.length||flag==='--file'&&argv.length===2,usage);
      if(flag==='--file')failFast=true;
      const chunks=flag==='--file'?source(arg):Bun.stdin.stream();
      for await(const {raw,problem} of records(chunks,max)){
        if(!await line(raw,problem))return;
      }
    }
    if(!n)throw new Fault('empty_input',usage);
  }finally{
    engine.close();
    process.removeListener('SIGINT',abort);process.removeListener('SIGTERM',abort);
    if(errors&&!control.signal.aborted)process.exitCode=1;
  }
}
if(import.meta.main)main().catch(e=>{console.log(encodeReply(failure(e)));process.exitCode=1;});
