/** Reusable P06 verification harness. Only trusted commands in a fresh workspace,
 * never a prior release, never an opening for executing external proposals. */
import {Engine,location} from '../headless/engine';
import {hash,writeEvidence} from '../world05/native';
import {readFileSync,existsSync,mkdirSync,mkdtempSync,copyFileSync,realpathSync,lstatSync,constants} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import type {Args,Scene} from '../app/contracts';
import assert from 'node:assert/strict';
export {location,Engine,hash};
export const digest=(v:unknown)=>hash(JSON.stringify(v));
export const geometry=(scene:Scene)=>digest({...scene,revision:0});
export const ms=(start:number)=>+(performance.now()-start).toFixed(3);
function local(dir:string){
  if(!existsSync(dir))mkdirSync(dir);
  const s=lstatSync(dir);
  assert(s.isDirectory()&&!s.isSymbolicLink()&&realpathSync(dir)===dir);
  return dir;
}
export const evidence=(name:string,data:Uint8Array|string)=>writeEvidence(local(join(local(import.meta.dir),'evidence')),name,data);
export const record=(name:string,data:unknown)=>evidence(name,JSON.stringify(data,null,2)+'\n');
export function scratch(){
  const base=realpathSync(location),file=process.platform==='win32'?'veltris-core.exe':'veltris-core';
  const binary=['.build/p3-native/release','core/target/release','target/release','core/target/debug','target/debug','bin'].map(folder=>join(base,folder,file)).find(existsSync);
  assert(binary,'Build the native engine before running this verification.');
  const root=mkdtempSync(join(local(join(base,'.build')),'core06-'));
  mkdirSync(join(root,'bin'));mkdirSync(join(root,'projects'));
  copyFileSync(binary,join(root,'bin',file),constants.COPYFILE_EXCL);
  return root;
}
let serial=0;
export async function call<T extends object=Args>(engine:Engine,op:string,args:Args={},expected_revision?:number):Promise<T>{
  const r=await engine.run({id:++serial,op,args,expected_revision});
  if(!r.ok)throw Error(op+': '+r.error?.code+' '+r.error?.message);
  const v=r.result as Args;
  if(!v.paged)return v as T;
  const buffers:Buffer[]=[];
  let offset:number|null=0;
  do{
    const page:{data:string;next_offset:number|null}=await call(engine,'result_page',{token:v.token,offset,limit:32768});
    buffers.push(Buffer.from(page.data,'base64'));
    assert(page.next_offset===null||page.next_offset>offset);
    offset=page.next_offset;
  }while(offset!==null);
  const packet=Buffer.concat(buffers);
  assert.equal(hash(packet),v.sha256);
  return JSON.parse(packet.toString('utf8')) as T;
}
export async function reject(engine:Engine,op:string,args:Args,code:string,expected_revision?:number){
  const r=await engine.run({id:++serial,op,args,expected_revision});
  assert(!r.ok,op+' unexpectedly succeeded');
  assert.equal(r.error?.code,code,op+' '+JSON.stringify(r.error));return code;
}
export async function reopen(root:string,name:string){
  const engine=new Engine(root);
  try{
    await call(engine,'open_project',{name});
    await call(engine,'validate_scene');
    return await call<Scene>(engine,'query_scene');
  }finally{engine.close()}
}
export async function validate(bytes:Uint8Array,validator?:string){
  if(!validator)return {status:'not run: optional local glTF validator module omitted'};
  const v=await import(pathToFileURL(resolve(validator)).href);
  const report=await (v.default??v).validateBytes(new Uint8Array(bytes),{maxIssues:2000});
  const {numErrors,numWarnings,numInfos,numHints,truncated}=report.issues;
  assert(!truncated);assert.equal(numErrors+numWarnings,0,JSON.stringify(report.issues.messages.slice(0,6)));
  return {validator:report.validatorVersion,numErrors,numWarnings,numInfos,numHints};
}
type Artifact={file:string;sha256:string};
export async function save(root:string,engine:Engine,name:string,revision:number,glb=true){
  const out=async(op:string,args:Args)=>{
    const saved=await call<Artifact>(engine,op,args,revision);
    const bytes=readFileSync(join(root,saved.file));
    assert.equal(hash(bytes),saved.sha256);
    return bytes;
  };
  const source=await out('save_project',{name});
  const model=glb?await out('export_living_glb',{name,profile:'game'}):undefined;
  return {source,model};
}
