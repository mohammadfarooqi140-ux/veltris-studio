import {createHash} from 'node:crypto';
import {existsSync,readdirSync,readFileSync,lstatSync,realpathSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {ensure} from '../app/guard';

let loaded:string|undefined;
/**
 * Hash the exact renderer/scene/codec glue bytes, not an mtime, branch, or a
 * self-reported version. Deliberately conservative: shader adapters and alternate
 * P02 renderer implementations also invalidate; tests/docs/generated art do not.
 * Cache in the current process, just as Bun caches the loaded implementation.
 */
export function sourceFingerprint(){
  if(loaded)return loaded;
  const root=realpathSync(join(import.meta.dir,'..'));
  const files=['app/render.ts','app/playback.ts','app/guard.ts','app/contracts.ts','package.json','bun.lock'];
  for(const d of ['delivery','inspection','craft','viewport','materials','animation','simulation','world']){
    const folder=join(root,d);
    if(!existsSync(folder))continue;
    ensure(!lstatSync(folder).isSymbolicLink()&&realpathSync(folder)===folder,'Renderer source cannot redirect','invalid_path');
    for(const f of readdirSync(folder,{withFileTypes:true})){
      if(f.isFile()&&/\.(?:ts|js|mjs)$/.test(f.name)&&!/\.(?:test|spec)\./.test(f.name))files.push(d+'/'+f.name);
    }
  }
  const sum=createHash('sha256');
  for(const rel of files.sort()){
    const p=resolve(root,rel),st=lstatSync(p);
    ensure(st.isFile()&&st.size<=8*1048576&&realpathSync(p)===p,'Invalid local renderer module','invalid_path');
    const bytes=readFileSync(p);
    sum.update(rel+'\0'+bytes.length+'\0').update(bytes);
  }
  loaded=sum.digest('hex');
  return loaded;
}
