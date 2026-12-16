/** Host-only timing hint store. No arbitrary filename, permit or scene content. */
import {lstatSync,mkdirSync,openSync,closeSync,fstatSync,readFileSync,writeFileSync,
  realpathSync,renameSync,constants,unlinkSync} from 'node:fs';
import {isAbsolute,join,resolve,relative} from 'node:path';
import {randomUUID} from 'node:crypto';
import type {ScenePacket} from '../viewport/contracts';
import {check,inRange} from '../compute/profiles';
import {probeHardware,observe,sceneJob,type Observation,type SceneJob} from './policy';

const schema='veltris-cpu-04-r2';
const MAX_ROWS=96,MAX_BYTES=32768;
function safeRoot(trustedRoot:string,create:boolean){
  check(isAbsolute(trustedRoot),'Use an absolute trusted application root');
  const root=resolve(trustedRoot);
  check(relative(root,realpathSync(root))==='','Use the canonical application root');
  const dir=join(root,'.veltris');
  if(create)mkdirSync(dir,{recursive:true});
  const stat=lstatSync(dir,{throwIfNoEntry:false});
  if(!stat)return;
  check(!stat.isSymbolicLink()&&stat.isDirectory()&&relative(dir,realpathSync(dir))==='','Unsafe history directory');
  return join(dir,'compute04-timings.json');
}
function load(file:string,device:string):Observation[]{
  const stat=lstatSync(file,{throwIfNoEntry:false});
  if(!stat)return [];
  check(!stat.isSymbolicLink()&&stat.isFile()&&stat.nlink===1&&stat.size<=MAX_BYTES,'Unsafe history file');
  const fd=openSync(file,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
  try{
    const current=fstatSync(fd);
    check(current.isFile()&&current.size<=MAX_BYTES&&current.nlink===1&&current.ino===stat.ino,'History changed');
    const doc=JSON.parse(readFileSync(fd,'utf8'));
    check(doc?.schema===schema&&Array.isArray(doc.rows)&&doc.rows.length<=MAX_ROWS,'Incompatible local history');
    const rows:Observation[]=[];
    for(const x of doc.rows){
      if(!x||x.device!==device||!['ray','raster'].includes(x.backend))continue;
      if(!inRange(x.cost,1,1e14,false)||!inRange(x.elapsedMs,.1,86400000,false)||
         !inRange(x.triangles,0,1e8)||!inRange(x.pixels,1024,8388608))continue;
      rows.push({device,backend:x.backend,cost:x.cost,elapsedMs:x.elapsedMs,triangles:x.triangles,pixels:x.pixels});
    }
    return rows;
  }finally{closeSync(fd);}
}
/** Time hints only. Missing, foreign or unreadable history falls back to the uncalibrated prior. */
export function readLocalTimings(trustedRoot:string):Observation[]{
  try{
    const file=safeRoot(trustedRoot,false);
    return file?load(file,probeHardware(trustedRoot).device):[];
  }catch{return [];}
}
/**
 * Call only with an observed wall time for ONE successful fresh (not cached)
 * local frame. Never expose elapsedMs, receipts or a write path as JSON input.
 * Atomic replacement may drop a concurrent writer's row; this is not a ledger.
 */
export function recordLocalTiming(trustedRoot:string,scene:ScenePacket,request:SceneJob,elapsedMs:number):boolean{
  let temp:string|undefined,created=false;
  try{
    if((request.frames??1)!==1)return false;
    const h=probeHardware(trustedRoot),row=observe(sceneJob(scene,request),elapsedMs,h);
    const file=safeRoot(trustedRoot,true);if(!file)return false;
    const rows=load(file,h.device).slice(1-MAX_ROWS);
    const bytes=JSON.stringify({schema,rows:[...rows,row]});
    check(Buffer.byteLength(bytes)<=MAX_BYTES,'Timing rows exceed limit');
    temp=file+'.'+randomUUID()+'.tmp';
    writeFileSync(temp,bytes,{flag:'wx',mode:0o600});created=true;
    renameSync(temp,file);created=false;
    return true;
  }catch{return false;}
  finally{
    if(created&&temp)try{unlinkSync(temp);}catch{/* A locked best-effort hint never aborts a render. */}
  }
}
