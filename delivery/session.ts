/** Local, single-writer resumable delivery journal. Only predetermined flat filenames reach disk. */
import {createHash,randomUUID} from 'node:crypto';
import {closeSync,existsSync,fsyncSync,lstatSync,mkdirSync,openSync,readFileSync,readdirSync,
  realpathSync,renameSync,statfsSync,unlinkSync,writeFileSync} from 'node:fs';
import {join,resolve,isAbsolute} from 'node:path';
import {ensure} from '../app/guard';

export const digest=(bytes:Uint8Array|string)=>createHash('sha256').update(bytes).digest('hex');
export const mib=1048576;
const samePath=(a:string,b:string)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
function fileSize(path:string){
  const f=lstatSync(path,{throwIfNoEntry:false});
  if(!f)return 0;
  ensure(f.isFile()&&!f.isSymbolicLink()&&f.nlink===1&&samePath(path,realpathSync(path)),
    'Delivery files must be regular local files without links','invalid_path');
  return f.size;
}
function directory(path:string){
  if(!existsSync(path))mkdirSync(path);
  const info=lstatSync(path);
  ensure(info.isDirectory()&&!info.isSymbolicLink()&&samePath(path,realpathSync(path)),
    'Delivery path must be a local directory without links','invalid_path');
}
function durable(path:string,bytes:Uint8Array|string){
  const fd=openSync(path,'wx');
  try{writeFileSync(fd,bytes);fsyncSync(fd);}finally{closeSync(fd);}
}
function cleanup(path:string){
  if(existsSync(path)){fileSize(path);unlinkSync(path);}
}
export type Receipt={key:string;sha256:string;size:number;validation:string;limitations:string[]};
export class Journal{
  readonly dir:string;
  readonly cache:string;
  private owner=randomUUID();
  private ownerPath:string;
  private usage=0;
  private locked=false;
  constructor(path:string,readonly key:string,readonly cap:number){
    ensure(typeof path==='string'&&isAbsolute(path)&&!/^[/\\]{2}/.test(path),'Supply an absolute local delivery folder','invalid_path');
    this.dir=resolve(path);
    directory(this.dir);
    this.cache=join(this.dir,'.frames');
    this.ownerPath=join(this.dir,'.writer');
    const marker=join(this.dir,'.delivery');
    const contents=readdirSync(this.dir);
    const markerSize=fileSize(marker);
    if(!markerSize){
      ensure(!contents.length,'Choose an empty delivery folder','delivery_conflict');
      durable(marker,key);
    }else ensure(markerSize===64&&readFileSync(marker,'utf8')===key,
      'Delivery belongs to a different scene or settings. Use a new folder.','delivery_conflict');
    // A process exit leaves a lease; only recover if that local pid is known to be gone.
    if(existsSync(this.ownerPath)){
      ensure(fileSize(this.ownerPath)<=96,'Unexpected writer lease','delivery_busy');
      const active=readFileSync(this.ownerPath,'utf8');
      const m=/^([1-9]\d{0,9})\|[0-9a-f-]{36}$/.exec(active);
      ensure(m,'Unknown writer lease','delivery_busy');
      let gone=false;
      try{process.kill(Number(m[1]),0);}catch(e){gone=(e as NodeJS.ErrnoException).code==='ESRCH';}
      ensure(gone&&readFileSync(this.ownerPath,'utf8')===active,'Another process owns this delivery folder','delivery_busy');
      cleanup(this.ownerPath);
    }
    durable(this.ownerPath,process.pid+'|'+this.owner);
    this.locked=true;
    try{
      directory(this.cache);
      for(const d of [this.dir,this.cache]){
        for(const name of readdirSync(d)){
          if(d===this.dir&&name==='.frames')continue;
          const f=join(d,name);
          if(/^\.tmp-[a-f0-9-]{36}(?:\.mp4)?$/.test(name)){cleanup(f);continue;}
          this.usage+=fileSize(f);
        }
      }
      this.reserve(0);
    }catch(e){this.close();throw e;}
  }
  close(){
    if(this.locked&&fileSize(this.ownerPath)<=96&&readFileSync(this.ownerPath,'utf8')===process.pid+'|'+this.owner)
      cleanup(this.ownerPath);
    this.locked=false;
  }
  reserve(extra:number){
    ensure(this.usage+extra<=this.cap,'Delivery disk budget exceeded; increase diskMiB to resume','resource_limit');
    const s=statfsSync(this.dir);
    ensure(s.bavail*s.bsize>=extra+128*mib,'Keep at least 128 MiB free on the output volume','resource_limit');
  }
  path(name:string,cache=false){
    ensure(/^[a-z0-9][a-z0-9._-]{0,95}$/i.test(name)&&!name.includes('..'),'Bad delivery filename','invalid_path');
    const dir=cache?this.cache:this.dir;
    directory(dir);
    const path=join(dir,name);
    fileSize(path);return path;
  }
  atomic(name:string,data:Uint8Array|string,cache=false){
    const target=this.path(name,cache),tmp=join(cache?this.cache:this.dir,'.tmp-'+randomUUID());
    const size=typeof data==='string'?Buffer.byteLength(data):data.length;
    this.reserve(size);
    const prev=fileSize(target);
    try{
      durable(tmp,data);
      this.path(name,cache);
      renameSync(tmp,target);
      this.usage+=size-prev;
    }finally{cleanup(tmp);}
  }
  // A crash between data and receipt never publishes a false cache hit.
  lookup(name:string,cache=false):Receipt|null{
    const file=this.path(name,cache),proof=this.path(name+'.receipt',true);
    if(!fileSize(file)||!fileSize(proof)||fileSize(proof)>65536)return null;
    try{
      const r:Receipt=JSON.parse(readFileSync(proof,'utf8'));
      if(r.key!==digest(this.key+'/'+name)||r.size!==fileSize(file)||r.size>this.cap||
        typeof r.validation!=='string'||!Array.isArray(r.limitations)||r.sha256!==digest(readFileSync(file)))return null;
      return r;
    }catch{return null;}
  }
  store(name:string,data:Uint8Array,validation:string,limitations:string[]=[],cache=false){
    this.atomic(name,data,cache);
    const r:Receipt={key:digest(this.key+'/'+name),sha256:digest(data),size:data.length,validation,limitations};
    ensure(fileSize(this.path(name,cache))===data.length&&digest(readFileSync(this.path(name,cache)))===r.sha256,
      'Readback does not match '+name,'validation_failed');
    this.atomic(name+'.receipt',JSON.stringify(r),true);
    return r;
  }
  movieLimit(){
    const fs=statfsSync(this.dir);
    const free=Math.min(this.cap-this.usage,fs.bavail*fs.bsize-128*mib);
    // Staging + atomic publish may briefly need two copies. Allow muxer trailer overhead.
    const max=Math.min(256*mib,Math.floor((free-128*1024)/2));
    ensure(max>=8192,'Insufficient space to stage the MP4; increase diskMiB to resume','resource_limit');
    return max;
  }
  tempVideo(){return join(this.dir,'.tmp-'+randomUUID()+'.mp4');}
  readVideo(path:string){
    const size=fileSize(path);
    ensure(size>0&&size<=256*mib,'Invalid or excessively large video','resource_limit');
    this.reserve(size);
    return readFileSync(path);
  }
  discardVideo(path:string){
    ensure(path.startsWith(join(this.dir,'.tmp-'))&&/\.tmp-[a-f0-9-]{36}\.mp4$/.test(path),'Invalid staging path');
    cleanup(path);
  }
}
