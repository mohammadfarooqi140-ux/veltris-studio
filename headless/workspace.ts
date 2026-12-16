import {constants,copyFileSync,existsSync,lstatSync,mkdirSync,readFileSync,realpathSync,unlinkSync,writeFileSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {join,relative} from 'node:path';
import type {Broker} from '../app/broker';
import type {Command,Reply} from '../app/contracts';
import {ensure,only,record,stem} from '../app/guard';

export const sha=(data:Uint8Array|string)=>createHash('sha256').update(data).digest('hex');
export function localPreview(root:string,data:Buffer) {
  let dir=realpathSync(root);
  for (const part of ['.veltris','headless','previews']) {
    dir=join(dir,part);
    try{mkdirSync(dir);}catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;}
    const s=lstatSync(dir);
    ensure(s.isDirectory()&&!s.isSymbolicLink()&&realpathSync(dir)===dir,'Preview directory cannot redirect','invalid_path');
  }
  const out=join(dir,randomUUID()+'.png');
  writeFileSync(out,data,{flag:'wx'});
  return {file:relative(root,out).replaceAll('\\','/'),bytes:data.length,sha256:sha(data)};
}
/** Publish new copies only. Never give a user-named target to an overwrite-capable path. */
export async function publishCopy(root:string,broker:Broker,cmd:Command):Promise<Reply>{
  const {op,args,id}=cmd;
  const project=op==='save_project',fmt=project?'project':'glb';
  only(args,project?['name']:op==='export_asset'?['name','format']:['name','profile','region']);
  const name=stem(args.name,project?'.veltris.json':'.glb');
  ensure(!project||!/^marseille(?:-edited| - living harbour)?$/i.test(name),'Use a unique name; release projects are protected.','protected_project');
  const target=broker.files.file(name,fmt);
  ensure(![target,target+'.bak',target+'.tmp'].some(existsSync),'Choose a new filename. This output already exists.','exists');
  const stageName='Integration-P3-'+randomUUID();
  const stage=broker.files.file(stageName,fmt);
  ensure(!existsSync(stage)&&!existsSync(stage+'.bak'),'Staging collision; retry with a fresh request.','exists');
  const res=await broker.run({...cmd,args:{...args,name:stageName}});
  if(!res.ok)return res;
  try{
    ensure(broker.files.file(name,fmt)===target&&broker.files.file(stageName,fmt)===stage,'Path resolution changed','invalid_path');
    // COPYFILE_EXCL preserves an output created by another exporter after our first check.
    try{copyFileSync(stage,target,constants.COPYFILE_EXCL);}
    catch(e){ensure((e as NodeJS.ErrnoException).code!=='EEXIST','Choose a new filename; a concurrent export succeeded.','exists');throw e;}
    const data=readFileSync(target);
    const legacy=record(res.result)?res.result:{};
    const {path:_path,backup:_backup,asset:_asset,name:_name,...info}=legacy;
    return {id,ok:true,result:{...info,name,file:relative(root,target).replaceAll('\\','/'),bytes:data.byteLength,sha256:sha(data),revision:cmd.expected_revision}};
  }finally{
    // Only this successful, randomly named, private staging file may be removed.
    if(broker.files.file(stageName,fmt)===stage){
      for(const temp of (project?[stage,stage+'.bak']:[stage])){
        const stat=lstatSync(temp,{throwIfNoEntry:false});
        if(stat?.isFile()&&!stat.isSymbolicLink()&&stat.nlink===1)unlinkSync(temp);
      }
    }
  }
}
