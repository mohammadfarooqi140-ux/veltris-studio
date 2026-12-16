import {join, dirname, resolve} from "node:path";
import {lstatSync,existsSync,readFileSync,mkdirSync,readdirSync,renameSync,unlinkSync,writeFileSync} from "node:fs";
import {randomUUID} from "node:crypto";
import {check,record,settingsOf,MB,type Settings} from "./profiles";
import {type Task,type Result,resultOf,digest} from "./kernel";

const pattern=/^[a-f0-9]{64}\.vsc$/;
function guardDirectory(path:string) {
  const full=resolve(path);
  for(let d=full;d!==dirname(d);d=dirname(d)){
    if(existsSync(d)) {
      const st=lstatSync(d); check(st.isDirectory()&&!st.isSymbolicLink(),"Unsafe compute directory","STORAGE_ERROR");
    }
  }
}
function safeRead(path:string,limit:number) {
  const s=lstatSync(path);
  check(!s.isSymbolicLink()&&s.isFile()&&s.size<=limit,"Unsafe compute file","STORAGE_ERROR");
  return JSON.parse(readFileSync(path,"utf8"));
}
function atomic(path:string,body:string) {
  guardDirectory(dirname(path));
  mkdirSync(dirname(path),{recursive:true});
  const tmp=path+"."+randomUUID()+".tmp";
  writeFileSync(tmp,body,{flag:"wx"});
  try { renameSync(tmp,path); }catch(e){try{unlinkSync(tmp);}catch{}throw e;}
}
export function profileName(v:unknown):string {
  check(typeof v==="string"&&/^[A-Za-z0-9][A-Za-z0-9 _-]{0,39}$/.test(v),"Profile name: use 1..40 letters, digits, spaces, _ or -");
  return v;
}
export class SavedProfiles {
  private file:string;
  private items=new Map<string,Settings>();
  readError=false;
  constructor(dir:string) {
    this.file=join(dir,"profiles.json");
    try{
      guardDirectory(dir);
      if(!existsSync(this.file))return;
      const raw=safeRead(this.file,65536);record(raw);check(raw.version===1,"Unexpected profile version");
      record(raw.profiles);check(Object.keys(raw.profiles).length<=48,"Too many profiles");
      for(const [k,v] of Object.entries(raw.profiles))this.items.set(profileName(k),settingsOf(v));
    }catch{this.readError=true;}
  }
  names(){return [...this.items.keys()].sort();}
  get(key:string){
    const p=this.items.get(profileName(key));check(p,"Unknown profile","NOT_FOUND");return {...p};
  }
  save(key:string,p:Settings){
    check(!this.readError,"Profile store is corrupt or inaccessible; original retained","STORAGE_ERROR");
    const next=new Map(this.items); next.set(profileName(key),settingsOf(p));
    check(next.size<=48,"Limit 48 saved profiles","RESOURCE_LIMIT");
    atomic(this.file,JSON.stringify({version:1,profiles:Object.fromEntries(next)},null,2));
    this.items=next;
  }
}
type Entry={bytes:number;result:Result};
export class DerivedCache {
  private mem=new Map<string,Entry>();
  private files=new Map<string,number>();
  private memoryBytes=0; private diskBytes=0;
  private ramLimit=0; private diskLimit=0;
  private hits=0; private misses=0; private evictions=0; private failures=0;
  private dir:string;
  private diskEnabled=true;
  constructor(root:string) {
    this.dir=join(root,"cache-v1");
    try {
      guardDirectory(this.dir);
      if(!existsSync(this.dir))return;
      const scan=[];
      for(const name of readdirSync(this.dir)) {
        if(!pattern.test(name))continue;
        const s=lstatSync(join(this.dir,name));
        if(s.isFile()&&!s.isSymbolicLink())scan.push({name,bytes:s.size,time:s.mtimeMs});
      }
      for(const {name,bytes} of scan.sort((a,b)=>a.time-b.time)) {
        this.files.set(name.slice(0,64),bytes);this.diskBytes+=bytes;
      }
    } catch { this.failures++;this.diskEnabled=false; }
  }
  configure(cacheMB:number,diskMB:number){
    this.ramLimit=cacheMB*MB; this.diskLimit=this.diskEnabled?diskMB*MB:0;
    this.trim();
  }
  private removeFile(key:string){
    const n=this.files.get(key);
    if(n===undefined)return true;
    try {
      guardDirectory(this.dir);
      const path=join(this.dir,key+".vsc");
      if(existsSync(path)){check(!lstatSync(path).isSymbolicLink(),"Unsafe cache target");unlinkSync(path);}
      this.diskBytes-=n;this.files.delete(key);return true;
    }catch {this.failures++;return false;}
  }
  private trim(extra=0){
    while(this.memoryBytes>this.ramLimit||this.mem.size>256) {
      const key=this.mem.keys().next().value;if(!key)break;
      this.memoryBytes-=this.mem.get(key)!.bytes;this.mem.delete(key);this.evictions++;
    }
    while(this.diskBytes+extra>this.diskLimit || this.files.size+(extra?1:0)>512){
      const key=this.files.keys().next().value;if(!key||!this.removeFile(key))break;
      this.evictions++;
    }
  }
  private keep(key:string,r:Result,serialized:number) {
    const prev=this.mem.get(key);if(prev){this.memoryBytes-=prev.bytes;this.mem.delete(key);}
    const bytes=serialized*2+256; // conservative string and bookkeeping charge, not heap telemetry
    if(bytes>this.ramLimit)return;
    this.mem.set(key,{bytes,result:r});this.memoryBytes+=bytes;this.trim();
  }
  get(key:string,task:Task):{result:Result;source:"ram"|"disk"}|undefined {
    const entry=this.mem.get(key);
    if(entry){
      this.mem.delete(key);this.mem.set(key,entry);this.hits++;
      return {source:"ram",result:entry.result};
    }
    const bytes=this.files.get(key);
    if(this.diskLimit&&bytes!==undefined){
      try {
        guardDirectory(this.dir);
        const item=safeRead(join(this.dir,key+".vsc"),4*MB);
        check(item.key===key&&item.checksum===digest(key+JSON.stringify(item.result)),"Invalid cache checksum");
        const result=resultOf(item.result,task);
        this.files.delete(key);this.files.set(key,bytes);this.keep(key,result,bytes);this.hits++;
        return {source:"disk",result};
      }catch{this.failures++;this.removeFile(key);}
    }
    this.misses++;return;
  }
  put(key:string,r:Result) {
    check(pattern.test(key+".vsc"),"Invalid cache key");
    const result=JSON.stringify(r);
    this.keep(key,r,Buffer.byteLength(result));
    if(!this.diskLimit||this.files.has(key))return;
    const body=JSON.stringify({key,checksum:digest(key+result),result:r}),bytes=Buffer.byteLength(body);
    if(bytes>this.diskLimit)return;
    this.trim(bytes);
    if(this.diskBytes+bytes>this.diskLimit||this.files.size>=512)return;
    try{
      atomic(join(this.dir,key+".vsc"),body);
      this.files.set(key,bytes);this.diskBytes+=bytes;
    }catch{this.failures++;}
  }
  stats(){return {memoryBytes:this.memoryBytes,diskBytes:this.diskBytes,entries:this.mem.size,
    diskEntries:this.files.size,memoryLimitBytes:this.ramLimit,diskLimitBytes:this.diskLimit,
    hits:this.hits,misses:this.misses,evictions:this.evictions,failures:this.failures};}
}
