import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {NativeLines} from './native-lines';
import {Fault} from './guard';
import type {Args,Reply} from './contracts';

function findExecutable(root:string) {
  const file=process.platform==='win32'?'veltris-core.exe':'veltris-core';
  const candidates=['.build/p3-native/release','core/target/release','target/release','core/target/debug','target/debug','bin'].map(rel=>join(root,rel,file));
  const path=candidates.find(existsSync);
  if(!path)throw new Fault('core_not_built','In a trusted checkout run bun --no-env-file run setup or see docs/setup.md.');
  return path;
}
function launch(root:string) {
  return Bun.spawn([findExecutable(root)],{cwd:root,env:{...process.env,VELTRIS_PROJECT_ROOT:root},stdin:'pipe',stdout:'pipe',stderr:'inherit',windowsHide:true});
}
/** One authoritative engine per session. No shell, eval, per-request child or automatic retries of edits. */
export class CorePipe {
  private proc:ReturnType<typeof launch>;
  private pending?:{resolve:(r:Reply)=>void;reject:(e:unknown)=>void;id:number};
  private seq=0;
  private dead=false;
  constructor(root:string) {
    this.proc=launch(root);
    this.consume().catch(e=>this.abort(String(e)));
  }
  get pid() {return this.proc.pid;}
  private abort(message:string) {
    if(this.dead)return;
    this.dead=true;
    this.pending?.reject(new Fault('native_stopped',message+'; reopen the last saved project before continuing.'));
    this.pending=undefined;
    try{this.proc.kill();}catch{}
  }
  close(){this.abort('Native engine closed');}
  /** Close and wait until the native process has actually exited.
   *  On Windows a running veltris-core.exe image (and its cwd) cannot be
   *  deleted, so callers removing the worker's directory must await this
   *  instead of the fire-and-forget close() above. */
  async closeAndWait(timeoutMs=5000):Promise<void>{
    const exited=this.proc.exited.catch(()=>undefined);
    try{this.proc.stdin.end();}catch{}
    this.abort('Native engine closed');
    let timer:ReturnType<typeof setTimeout>|undefined;
    const timedOut=new Promise<'timeout'>(resolve=>{timer=setTimeout(()=>resolve('timeout'),timeoutMs);});
    const outcome=await Promise.race([exited.then(()=>'exited' as const),timedOut]);
    clearTimeout(timer);
    if(outcome==='timeout'){
      try{this.proc.kill('SIGKILL');}catch{}
      await Promise.race([exited,new Promise(resolve=>setTimeout(resolve,1000))]);
    }
  }
  private async consume() {
    const reader=this.proc.stdout.getReader(), replies=new NativeLines();
    for(;;) {
      const {done,value}=await reader.read();
      if(done)break;
      for(const line of replies.feed(value)) {
        const text=line.trim();
        if(!text)continue;
        const reply=JSON.parse(text) as Reply;
        if(!this.pending||reply.id!==this.pending.id||typeof reply.ok!=='boolean')
          throw new Error('Native protocol out of sequence');
        this.pending.resolve(reply);
        this.pending=undefined;
      }
    }
    this.abort('Native engine exited');
  }
  async call(op:string,args:Args,expected_revision?:number):Promise<Reply> {
    if(this.dead)throw new Fault('native_stopped','Restart the application and reopen the last saved project.');
    if(this.pending)throw new Fault('busy','Internal serialization conflict');
    const id=++this.seq;
    const encoded=JSON.stringify({id,op,args,expected_revision})+'\n';
    if(Buffer.byteLength(encoded)>16*1024*1024)
      throw new Fault('request_too_large','Encoded native request exceeds 16 MiB. Split the edit into smaller batches.');
    const response=new Promise<Reply>((resolve,reject)=>{this.pending={resolve,reject,id};});
    const timer=setTimeout(()=>this.abort('Native response timed out after 60s'),60000);
    try {
      this.proc.stdin.write(encoded);
      await this.proc.stdin.flush();
      return await response;
    }catch(e){
      this.abort('Native communication failed');response.catch(()=>{});throw e;
    }finally{clearTimeout(timer);}
  }
}
