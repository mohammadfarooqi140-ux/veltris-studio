import {lstatSync,realpathSync} from 'node:fs';
import {isAbsolute,relative,resolve,sep} from 'node:path';
import {ensure} from './guard';

export function sessionPath(root:string,file:string,saving:boolean){
  ensure(typeof file==='string'&&isAbsolute(file)&&resolve(file)===file,'Expected canonical private session path','invalid_path');
  const base=realpathSync(root);
  const parts=relative(base,file).split(sep);
  ensure(parts.length===4&&parts[0]==='.veltris'&&parts[1]==='sessions'&&/^[a-z0-9][a-z0-9_-]{0,47}$/.test(parts[2])&&/^[a-f0-9]{32,64}\.veltris\.json$/.test(parts[3]),'Expected reserved session checkpoint path','invalid_path');
  for(let i=1;i<=3;i++){
    const current=resolve(base,...parts.slice(0,i));
    const s=lstatSync(current,{throwIfNoEntry:false});
    ensure(s?.isDirectory()&&!s.isSymbolicLink()&&realpathSync(current).toLowerCase()===current.toLowerCase(),'Session folders cannot redirect','invalid_path');
  }
  for(const p of [file,file+'.bak']){
    const st=lstatSync(p,{throwIfNoEntry:false});
    if(st)ensure(st.isFile()&&!st.isSymbolicLink()&&st.nlink===1&&realpathSync(p).toLowerCase()===p.toLowerCase(),'Expected regular private snapshot','invalid_path');
  }
  const exists=lstatSync(file,{throwIfNoEntry:false});
  ensure(saving?!exists:!!exists,saving?'Snapshot already exists':'Snapshot not found',saving?'exists':'not_found');
  return file;
}

