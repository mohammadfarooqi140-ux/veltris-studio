import type {Args,Command,Reply} from '../app/contracts';
import {ensure,only,record} from '../app/guard';
import {integer,responseLimit} from './queries';
import {sha,localPreview} from './workspace';
import {randomUUID} from 'node:crypto';

type Candidate={sceneRevision:number;epoch:number;op:string};
type Item={bytes:Buffer;candidate?:Candidate};
const poolSize=96*1024*1024;
const candidateTypes=new Set(['project05_character','project05_actor','project04_import_static_glb','project04_material','project04_geometry','project04_sculpt','model_compile','model_rebuild','model_pattern','craft_material','craft_mechanism','craft_physics','craft_character']);
export const isCompiler=(op:string)=>candidateTypes.has(op);
function summary(value:unknown){
  if(!record(value))return {};
  const base=Object.fromEntries(Object.entries(value).filter(([k,v])=>
    ['revision','version','sha256','file','folder','manifest','name','proposal_id','digest','snapshot','id','profile','bytes','applied','source'].includes(k)&&
    (typeof v==='number'||typeof v==='boolean'||typeof v==='string'&&v.length<=256)));
  for(const k of ['session','before','after'])if(record(value[k])&&Buffer.byteLength(JSON.stringify(value[k]))<1024)base[k]=value[k];
  return base;
}
/** Bounded, ephemeral FIFO; tokens never survive a process exit. */
export class Results{
  private items=new Map<string,Item>();
  private bytes=0;
  constructor(private root:string){}
  private keep(data:Buffer,candidate?:Candidate){
    ensure(data.byteLength<=poolSize,'Result exceeds the response pool. Use smaller component queries.','result_limit');
    while(this.items.size&&(this.items.size>=8||this.bytes+data.length>poolSize)){
      const key=this.items.keys().next().value!;
      this.bytes-=this.items.get(key)!.bytes.length;
      this.items.delete(key);
    }
    const token=randomUUID();
    this.items.set(token,{bytes:data,candidate});
    this.bytes+=data.length;
    return {token,bytes:data.length,sha256:sha(data),read:'result_page'};
  }
  private lookup(token:unknown){
    const item=typeof token==='string'?this.items.get(token):undefined;
    ensure(item,'Unknown or evicted result token. Re-run the read or compiler in this process.','token_missing');
    return item;
  }
  page(a:Args){
    only(a,['token','offset','limit']);
    const {bytes}=this.lookup(a.token);
    const offset=integer(a.offset??0,bytes.length,'offset'),limit=integer(a.limit??16384,32768,'limit',1);
    const end=Math.min(offset+limit,bytes.length);
    return {offset,next_offset:end===bytes.length?null:end,bytes:bytes.length,encoding:'base64 of UTF8 JSON',data:bytes.subarray(offset,end).toString('base64')};
  }
  expand(cmd:Command,epoch:number){
    const preview=cmd.op==='candidate_preview';
    only(cmd.args,preview?['token']:['token','name']);
    const {candidate,bytes}=this.lookup(cmd.args.token);
    ensure(candidate&&candidate.epoch===epoch&&candidate.sceneRevision===cmd.expected_revision,
      'Only an unchanged model or craft candidate at this revision can be used. Recompile.','candidate_stale');
    const {commands}=JSON.parse(bytes.toString('utf8'));
    return {...cmd,op:preview?'preview_transaction':'transaction',args:preview?{commands}:{commands,name:cmd.args.name??candidate.op}};
  }
  bound(cmd:Command,r:Reply,epoch:number,revision?:number):Reply{
    if(!r.ok){
      const error=r.error??{code:'failed',message:'No error returned'};
      return {id:r.id,ok:false,error:{code:String(error.code).slice(0,100),message:String(error.message).slice(0,2000)}};
    }
    let v=r.result;
    if(record(v)){
      if(['ai_propose','ai_review','session_revalidate'].includes(cmd.op)){
        const proposal={...v};
        for(const side of ['before','after']){
          const image=proposal[side];
          if(!record(image)||image.mime!=='image/png'||typeof image.base64!=='string')continue;
          const {base64,...meta}=image;
          proposal[side]={...meta,...localPreview(this.root,Buffer.from(base64,'base64'))};
        }
        v=proposal;
      }else if(cmd.op==='preview_transaction'||cmd.op==='candidate_preview'){
        if(Array.isArray(v.objects)&&Array.isArray(v.meshes)&&Array.isArray(v.materials)){
          v={...summary(v),objects:v.objects.length,meshes:v.meshes.length,materials:v.materials.length,
            unique_triangles:v.meshes.reduce((n,m)=>n+(m.indices?.length??0)/3,0),preview_only:true};
        }
      }else if((cmd.op==='render_view'||cmd.op==='render_region'||cmd.op==='job_result')&&v.mime==='image/png'&&typeof v.base64==='string'){
        const {base64,...rest}=v;
        v={...rest,...localPreview(this.root,Buffer.from(base64,'base64'))};
      }
    }
    const out={id:r.id,ok:true,result:v};
    const data=Buffer.from(JSON.stringify(v??null));
    if(isCompiler(cmd.op)&&record(v)&&Array.isArray(v.commands)&&revision!==undefined){
      const refs=this.keep(data,{op:cmd.op,sceneRevision:revision,epoch});
      const metadata={diagnostics:v.diagnostics,report:v.report};
      return {id:r.id,ok:true,result:{...refs,revision,command_count:v.commands.length,
        ...(Buffer.byteLength(JSON.stringify(metadata))<12000?metadata:{}),preview:'candidate_preview',commit:'candidate_apply'}};
    }
    if(data.length<=responseLimit-2048)return out;
    return {id:r.id,ok:true,result:{...summary(v),...this.keep(data),paged:true}};
  }
}
