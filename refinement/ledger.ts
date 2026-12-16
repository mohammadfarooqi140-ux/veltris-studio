/** Immutable generation journal. A proposal request or native snapshot, never
 * an approval or script, may accompany an event. Only committed directories
 * count: a crash before atomic publish cannot create a half-written record. */
import {createHash,randomBytes} from 'node:crypto';
import {join} from 'node:path';
import {gzipSync,gunzipSync} from 'node:zlib';
import {lstatSync,realpathSync,mkdirSync,readdirSync,renameSync,readFileSync,writeFileSync,unlinkSync,openSync,closeSync,fsyncSync} from 'node:fs';
import {ensure,Fault,record,stem} from '../app/guard';
import type {Args} from '../app/contracts';
import type {Broker} from '../app/broker';

export const MiB=1048576;
export const limits={steps:1024,versions:256,scene:64*MiB,plan:1*MiB,event:96*1024,stored:256*MiB};
const hex=/^[a-f0-9]{64}$/;
export const sha=(data:Buffer|string)=>createHash('sha256').update(data).digest('hex');
const fresh=()=>randomBytes(16).toString('hex');
export const safeName=(raw:unknown)=>{
  ensure(typeof raw==='string'&&/^[a-z0-9][a-z0-9_-]{0,47}$/.test(raw)&&stem(raw)===raw,'Use 1–48 lower-case letters, digits, underscores or dashes, starting with a letter or digit.','invalid_path');
  return raw;
};
const stat=(p:string)=>lstatSync(p,{throwIfNoEntry:false});
function directory(dir:string,create=false){
  if(!stat(dir)&&create){try{mkdirSync(dir)}catch(e){if(!stat(dir))throw e}}
  const s=stat(dir);
  ensure(s?.isDirectory()&&!s.isSymbolicLink()&&realpathSync(dir)===dir,'Missing or redirected directory.','session_path');
  return dir;
}
export function safeRead(path:string,cap=limits.scene){
  const s=stat(path);
  ensure(s?.isFile()&&s.nlink===1&&!s.isSymbolicLink()&&s.size<=cap&&realpathSync(path)===path,'Missing, oversized or redirected file.','session_integrity');
  const b=readFileSync(path);
  ensure(b.byteLength<=cap,'File exceeds limit.','session_integrity');
  return b;
}
function exclusive(path:string,data:Buffer){
  const fd=openSync(path,'wx',0o600);
  try{writeFileSync(fd,data);fsyncSync(fd)}finally{closeSync(fd)}
}
export function sessionsRoot(root:string){
  return directory(join(directory(join(realpathSync(root),'.veltris'),true),'sessions'),true);
}
type Ref={step:number;sha256:string;bytes:number;stored:number};
export type Snapshot=Ref&{version:number;revision:number;nextId:number};
export type Entry={step:number;prev:string;at:string;op:string;ok:boolean;detail:Args;snapshot?:Snapshot;proposal?:Ref};
type Commit={data:Entry;sha256:string};
/** JSON corruption is a damaged journal, not an operator argument error.
 * Refinement drops the active writer on this code. Do not skip generations. */
function event(raw:Buffer):Commit {
  try{
    const value:unknown=JSON.parse(raw.toString('utf8'));
    if(record(value)&&record(value.data)&&typeof value.sha256==='string')return value as Commit;
  }catch{}
  throw new Fault('session_integrity','Malformed committed event. Restore a verified session copy.');
}
export type NewEntry=Pick<Entry,'op'|'ok'|'detail'>;
function header(raw:Buffer){
  const text=raw.subarray(0,8192).toString('utf8');
  const match=/^\{"schema_version":\d+,"id":"(?:[^"\\]|\\.)*","name":"(?:[^"\\]|\\.)*","revision":(\d+),"next_id":(\d+),/.exec(text);
  ensure(match&&Number.isSafeInteger(+match[1])&&Number.isSafeInteger(+match[2]),'Unsupported native checkpoint header.','session_integrity');
  return {revision:+match[1],nextId:+match[2],prefix:match[0]};
}
function verified(value:Ref,step:number,max:number){
  ensure(value.step===step&&hex.test(value.sha256)&&Number.isInteger(value.bytes)&&value.bytes>0&&value.bytes<=max&&Number.isInteger(value.stored)&&value.stored>0&&value.stored<=max+MiB,'Invalid attachment metadata.','session_integrity');
  return value.stored;
}
export class Ledger {
  /** Reject an existing name before a pending fork can replace the native
   * inspection scene. Constructor repeats the check to protect publication. */
  static assertAvailable(root:string,name:string){
    ensure(!stat(join(sessionsRoot(root),safeName(name))),'This session already exists. Resume it, or use a new name.','session_exists');
  }
  private readonly dir:string;
  private readonly root:string;
  readonly entries:Entry[]=[];
  readonly versions:Snapshot[]=[];
  private anchor='0'.repeat(64);
  private bytes=0;
  get head(){return this.versions.at(-1)!}
  get size(){return this.bytes}
  private assertDir(){
    const expected=join(sessionsRoot(this.root),this.name);
    ensure(this.dir===expected,'Unexpected session location.','session_path');directory(expected);
  }
  private pathname(step:number){return join(this.dir,'r'+String(step).padStart(5,'0'))}
  constructor(root:string,readonly name:string,create=false){
    this.root=realpathSync(root);
    this.dir=join(sessionsRoot(root),safeName(name));
    if(create){
      ensure(!stat(this.dir),'This session already exists. Resume it, or use a new name.','session_exists');
      mkdirSync(this.dir);
    }
    this.assertDir();
    if(create)return;
    const names=readdirSync(this.dir).filter(v=>/^r\d{5}$/.test(v)).sort();
    ensure(names.length>0&&names.length<=limits.steps,'No committed checkpoints or journal limit exceeded.','session_integrity');
    for(const n of names){
      const step=this.entries.length;
      ensure(this.pathname(step)===join(this.dir,n),'Missing journal generation.','session_integrity');
      const bytes=safeRead(join(directory(this.pathname(step)),'event.json'),limits.event);
      const c=event(bytes);
      const e=c.data;
      ensure(record(e)&&e.step===step&&e.prev===this.anchor&&typeof e.op==='string'&&typeof e.ok==='boolean'&&record(e.detail)&&sha(JSON.stringify(e))===c.sha256,'Invalid journal chain.','session_integrity');
      if(step===0)ensure(e.op==='session_create'&&e.snapshot&&e.ok,'Invalid session root.','session_integrity');
      if(e.snapshot){
        const s=e.snapshot;
        this.bytes+=verified(s,step,limits.scene);
        ensure(s.version===this.versions.length&&Number.isSafeInteger(s.revision)&&s.revision>(this.head?.revision??0)&&Number.isSafeInteger(s.nextId)&&s.nextId>=0,'Invalid checkpoint revision.','session_integrity');
        this.versions.push(s);
      }
      if(e.proposal)this.bytes+=verified(e.proposal,step,limits.plan);
      this.bytes+=bytes.byteLength;
      this.entries.push(e);this.anchor=c.sha256;
    }
    ensure(this.bytes<=limits.stored&&this.versions.length<=limits.versions,'Oversized session.','session_integrity');
  }
  assertCurrent(){
    this.assertDir();
    ensure(!stat(this.pathname(this.entries.length)),'Another writer committed first. Resume this session before continuing.','session_conflict');
    if(this.entries.length){
      const b=safeRead(join(directory(this.pathname(this.entries.length-1)),'event.json'),limits.event);
      const c=event(b);
      ensure(c.sha256===this.anchor&&sha(JSON.stringify(c.data))===this.anchor,'Head record changed.','session_integrity');
    }
  }
  checkSpace(edit:boolean){
    ensure(this.entries.length<limits.steps&&this.bytes<limits.stored-limits.event&&(!edit||this.versions.length<limits.versions),
      'Journal limit. Save the editable project with a fresh name, then fork that source in a new session.','session_full');
  }
  private async scratch<T>(use:(p:string)=>Promise<T>){
    this.assertDir();
    const p=join(this.dir,fresh()+'.veltris.json');
    ensure(!stat(p)&&!stat(p+'.bak'),'Scratch collision.','session_conflict');
    try{return await use(p)}
    finally{
      this.assertDir();
      for(const path of [p,p+'.bak']){
        const st=stat(path);
        if(st?.isFile()&&st.nlink===1&&!st.isSymbolicLink()&&realpathSync(path)===path)unlinkSync(path);
      }
    }
  }
  capture(broker:Broker,revision:number){
    return this.scratch(async p=>{
      await broker.sessionSave(p,revision);
      const data=safeRead(p);
      ensure(header(data).revision===revision,'Unexpected saved scene revision.','session_integrity');
      return data;
    });
  }
  private read(ref:Ref,kind:'scene'|'proposal'){
    this.assertDir();
    const z=safeRead(join(directory(this.pathname(ref.step)),kind+'.gz'),ref.stored);
    let b:Buffer;
    try{b=gunzipSync(z,{maxOutputLength:ref.bytes})}
    catch{throw new Fault('session_integrity','Damaged compressed checkpoint. Recover an earlier version explicitly.')}
    ensure(z.byteLength===ref.stored&&b.byteLength===ref.bytes&&sha(b)===ref.sha256,'Damaged checkpoint or plan.','session_integrity');
    return b;
  }
  readPlan(ref:Ref){return JSON.parse(this.read(ref,'proposal').toString('utf8')) as Args}
  readScene(v:number){
    const r=this.versions[v];
    ensure(Number.isSafeInteger(v)&&v>=0&&r,'Unknown session version.');
    const b=this.read(r,'scene'),h=header(b);
    ensure(h.revision===r.revision&&h.nextId===r.nextId,'Header differs from journal.','session_integrity');
    return b;
  }
  async restore(broker:Broker,version:number,advance:boolean){
    const b=this.readScene(version),h=header(b);
    const current=this.head;
    const nextId=Math.max(current.nextId,h.nextId);
    const revision=advance?current.revision+1:h.revision;
    ensure(Number.isSafeInteger(revision),'Revision limit.');
    // Preserve every byte outside the native revision / generated-ID counters.
    const patch=h.prefix.replace(/"revision":\d+,"next_id":\d+,/,'"revision":'+revision+',"next_id":'+nextId+',');
    const data=advance?Buffer.concat([Buffer.from(patch),b.subarray(Buffer.byteLength(h.prefix))]):b;
    await this.scratch(async p=>{
      exclusive(p,data);
      await broker.sessionLoad(p);
    });
  }
  commit(entry:NewEntry,raw?:Buffer,plan?:Buffer){
    this.checkSpace(!!raw);this.assertCurrent();
    const step=this.entries.length;
    const e:Entry={step,prev:this.anchor,at:new Date().toISOString(),...entry};
    const gz=raw&&gzipSync(raw,{level:1}),pg=plan&&gzipSync(plan,{level:1});
    if(raw&&gz){
      const {revision,nextId}=header(raw);
      ensure(revision>(this.head?.revision??0)&&nextId>=(this.head?.nextId??0),'Nonmonotonic scene revision or ID counter.','session_integrity');
      e.snapshot={step,revision,nextId,version:this.versions.length,sha256:sha(raw),bytes:raw.length,stored:gz.length};
    }
    if(plan&&pg){
      ensure(plan.length<=limits.plan,'Proposal too large for durable replay.','session_full');
      e.proposal={step,sha256:sha(plan),bytes:plan.length,stored:pg.length};
    }
    const digest=sha(JSON.stringify(e));
    const b=Buffer.from(JSON.stringify({data:e,sha256:digest}));
    const total=b.length+(gz?.length??0)+(pg?.length??0);
    ensure(b.length<=limits.event&&this.bytes+total<=limits.stored,'Session or entry storage limit reached. Resume last checkpoint and save under a new name.','session_full');
    const temp=join(this.dir,'pending-'+fresh());
    mkdirSync(temp);
    if(gz)exclusive(join(temp,'scene.gz'),gz);
    if(pg)exclusive(join(temp,'proposal.gz'),pg);
    exclusive(join(temp,'event.json'),b);
    // Renaming to an existing, nonempty generation is refused on Windows and POSIX.
    try{renameSync(temp,this.pathname(step))}
    catch(err){
      if(stat(this.pathname(step)))throw new Fault('session_conflict','A concurrent writer committed. Resume and inspect before retrying.');
      throw err;
    }
    this.entries.push(e);if(e.snapshot)this.versions.push(e.snapshot);
    this.anchor=digest;this.bytes+=total;
    return e;
  }
}