/** Veltris worker protocol v2. Only the isolated stdio transport is authorized.
 * Secrets are fresh for each launched child, NEVER supplied in a job payload.
 * The packet grammar is deliberately smaller than the editor API.
 */
import {createHmac,timingSafeEqual} from "node:crypto";
import {digest,estimatedBytes,taskOf,type Task} from "./kernel";
import {check,record,only,MB} from "./profiles";

export const capabilities={
  protocol:2,transport:"local-stdio",target:"cpu",
  operations:["mesh_stats","bake_checker"],maxThreads:1,
  maxWorkBytes:72*MB,maxInputBytes:16*MB,maxResponseBytes:4*MB,
  deadlineMs:30000,network:false,remote:false
} as const;
type PacketType="hello"|"manifest"|"need"|"assets"|"progress"|"result"|"discover"|"confirmed";
type Direction="worker"|"host";
const peer=(d:Direction)=>d==="host"?"worker":"host";
const isSha=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{64}$/.test(v);
export class SignedSession{
 private sent=0;
 private received=0;
 constructor(private secret:string,private id:string,private sender:Direction){
  check(isSha(secret)&&isSha(id),"Missing session credentials","WORKER_AUTH");
 }
 private mac(from:Direction,seq:number,type:string,body:unknown){
  return createHmac("sha256",Buffer.from(this.secret,"hex")).update(JSON.stringify([2,this.id,from,seq,type,body])).digest("hex");
 }
 wrap(type:PacketType,body:object){
  const seq=++this.sent;
  const auth=this.mac(this.sender,seq,type,body);
  return {v:2,id:this.id,from:this.sender,seq,type,body,auth};
 }
 unwrap(data:unknown,expected:PacketType[]){
  record(data);only(data,["v","id","from","seq","type","body","auth"]);
  const from=peer(this.sender);
  check(data.v===2&&data.id===this.id&&data.from===from&&data.seq===this.received+1&&
   this.received<256&&isSha(data.auth)&&typeof data.type==="string"&&expected.includes(data.type as PacketType),
   "Unexpected packet version, session, role, phase or sequence","WORKER_AUTH");
  const wanted=this.mac(from,this.received+1,data.type,data.body);
  check(timingSafeEqual(Buffer.from(data.auth,"hex"),Buffer.from(wanted,"hex")),"Invalid message signature","WORKER_AUTH");
  record(data.body);
  this.received++;
  return {type:data.type,body:data.body};
 }
}
export function validateCaps(value:unknown){
 record(value);check(JSON.stringify(value)===JSON.stringify(capabilities),"Incompatible local worker","WORKER_PROTOCOL");
}
type Asset={role:"positions"|"indices";sha256:string;bytes:number};
export function describe(task:Task){
 const checked=taskOf(task);
 const taskJson=JSON.stringify(checked);
 const key=digest("v1:"+taskJson); // existing kernel cache, not transport version
 const assets:Asset[]=[];
 const store=new Map<string,number[]>();
 if(checked.kind==="mesh_stats"){
  for(const role of ["positions","indices"] as const) {
   const nums=checked[role],json=JSON.stringify(nums);
   const sha256=digest(json); assets.push({role,sha256,bytes:Buffer.byteLength(json)});
   store.set(sha256,nums);
  }
 }
 const workBytes=estimatedBytes(checked),inputBytes=Buffer.byteLength(taskJson);
 check(workBytes<=capabilities.maxWorkBytes&&inputBytes<=capabilities.maxInputBytes,"Worker budget exceeded","RESOURCE_LIMIT");
 const resources={workBytes,inputBytes,threads:1,deadlineMs:capabilities.deadlineMs};
 return {manifest:{key,parameters:checked.kind==="mesh_stats"?{kind:checked.kind}:checked,assets,resources},store};
}
export function need(value:unknown){
 record(value);only(value,["key","parameters","assets","resources"]);
 const {assets,parameters:p,resources:r,key}=value;
 record(p);record(r);
 only(r,["workBytes","inputBytes","threads","deadlineMs"]);
 check(isSha(key)&&r.threads===1&&r.deadlineMs===capabilities.deadlineMs&&
   typeof r.workBytes==="number"&&Number.isSafeInteger(r.workBytes)&&r.workBytes>=0&&r.workBytes<=capabilities.maxWorkBytes&&
   typeof r.inputBytes==="number"&&Number.isSafeInteger(r.inputBytes)&&r.inputBytes>0&&r.inputBytes<=capabilities.maxInputBytes,"Bad resource declaration","RESOURCE_LIMIT");
 check(Array.isArray(assets),"Missing dependencies");
 if(p.kind==="mesh_stats"){
  only(p,["kind"]); check(assets.length===2,"Incomplete geometry");
 }else{
  taskOf(p);check(assets.length===0,"Unexpected assets");
 }
 let bytes=0;
 const hashes=new Set<string>();
 for(const [i,a] of assets.entries()){
  record(a);only(a,["role","sha256","bytes"]);
  check(a.role===["positions","indices"][i]&&isSha(a.sha256)&&typeof a.bytes==="number"&&Number.isSafeInteger(a.bytes)&&a.bytes>0,
    "Invalid dependency declaration");
  bytes+=a.bytes;hashes.add(a.sha256);
 }
 check(bytes<=r.inputBytes,"Declared resource mismatch","RESOURCE_LIMIT");
 return [...hashes];
}
export function select(store:Map<string,number[]>,hashes:unknown){
 check(Array.isArray(hashes)&&hashes.length===store.size&&new Set(hashes).size===hashes.length,"Bad asset request");
 return hashes.map(sha256=>{
   check(isSha(sha256)&&store.has(sha256),"Not an authorized asset","WORKER_AUTH");
   return {sha256,data:store.get(sha256)!};
 });
}
export function reconstruct(manifest:unknown,objects:unknown):Task{
 const expected=need(manifest);record(manifest);record(manifest.parameters);
 check(Array.isArray(objects)&&objects.length===expected.length,"Unexpected asset count");
 const byHash=new Map<string,unknown>();
 for(const a of objects){
  record(a);only(a,["sha256","data"]);
  check(isSha(a.sha256)&&expected.includes(a.sha256)&&!byHash.has(a.sha256)&&Array.isArray(a.data)&&
   a.data.length<=600000&&digest(JSON.stringify(a.data))===a.sha256,"Invalid asset content","WORKER_AUTH");
  byHash.set(a.sha256,a.data);
 }
 const input={...manifest.parameters};
 for(const a of manifest.assets as Asset[])input[a.role]=byHash.get(a.sha256);
 const task=taskOf(input);
 check(JSON.stringify(describe(task).manifest)===JSON.stringify(manifest),"Job hash or resource declaration mismatch","WORKER_AUTH");
 return task;
}
