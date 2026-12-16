/** Small lossless pixel cache. Keys name dependencies; byte hashes identify
 * evaluated values. A hit returns newly allocated pixels, never a shared alias. */
import {deflateRawSync,inflateRawSync} from 'node:zlib'
import {readFileSync,openSync,writeFileSync,closeSync,fsyncSync,lstatSync} from 'node:fs'
import {digest,sha,integer,requireThat as assert} from '../../cinema07/editorial/clock'
import {local} from '../../cinema07/render/contract'
import {checkFX,FX_VERSION,fxTime,type FXContext,type FXLayer} from './contract'
const SCALE=1024*1024, MAX=84*SCALE
const validKey=(x:string)=>/^[a-f0-9]{64}$/.test(x)
const plain=(x:unknown):void=>{
 if(Array.isArray(x)){x.forEach(plain);return}
 if(x!==null&&typeof x==='object'){
  assert(Object.getPrototypeOf(x)===Object.prototype,'hash byte inputs before keying')
  Object.values(x).forEach(plain)
 }
}
/** Global revision is intentionally *not* a dependency: key only the actual
 * changed layer and all of its children. Caller binds exact source/asset hashes,
 * camera matrices and lighting. For transitions, also supply preceding keys. */
export function fxKey(stage:string,c:FXContext,inputs:unknown,parents:readonly string[]=[]){
 checkFX(c);plain(inputs)
 assert(stage.length>0&&parents.every(validKey),'bad stage or dependency hash')
 return digest({schema:FX_VERSION,stage,time:fxTime(c.frame,c.fps),frame:c.frame,fps:c.fps,extent:[c.width,c.height],
   quality:c.quality,camera:c.camera,seed:c.seed,inputs,parents})
}
const raw=(b:Uint8Array|Float32Array)=>Buffer.from(b.buffer,b.byteOffset,b.byteLength)
function encodeLayer(l:FXLayer){
 const n=l.rgba?.byteLength??0
 assert(!l.additions&&l.id.length>0&&l.id.length<512&&n>0&&n%4===0&&n<=8388608*4,'pixel layers only; rasterize additions separately')
 assert((!l.matte||l.matte.length===n/4)&&(!l.depth||l.depth.byteLength===n),'plane dimensions')
 const meta=Buffer.from(JSON.stringify([l.id,n,!!l.depth,!!l.matte]))
 const header=Buffer.alloc(4);header.writeUInt32LE(meta.length)
 return Buffer.concat([header,meta,raw(l.rgba!),...(l.depth?[raw(l.depth)]:[]),...(l.matte?[raw(l.matte)]:[])])
}
function decodeLayer(data:Buffer):FXLayer{
 const end=4+data.readUInt32LE(),[id,n,hasD,hasM]=JSON.parse(data.toString('utf8',4,end))
 assert(typeof id==='string'&&n%4===0&&n>0&&end+n+(hasD?n:0)+(hasM?n/4:0)===data.length,'invalid pixel layout')
 const l:FXLayer={id,rgba:Uint8Array.from(data.subarray(end,end+n))}
 if(hasD)l.depth=new Float32Array(Uint8Array.from(data.subarray(end+n,end+2*n)).buffer)
 if(hasM)l.matte=Uint8Array.from(data.subarray(data.length-n/4))
 return l
}
type Record08={key:string;hash:string;size:number;payload:Buffer}
export type FXResult={layer:FXLayer;key:string;hit:boolean;hash:string;bytes:number}
function unpack(e:Record08){
 const b=inflateRawSync(e.payload,{maxOutputLength:e.size})
 assert(b.byteLength===e.size&&sha(b)===e.hash,'FX buffer corrupt')
 return decodeLayer(b)
}
export class FXCache{
 private max:number
 private rows=new Map<string,Record08>()
 private bytes=0
 private hits=0
 private misses=0
 private evictions=0
 private compressedMs=0
 private restoredMs=0
 private producerMs=0
 constructor({maxBytes=64*SCALE}:{maxBytes?:number}={}){
  this.max=integer(maxBytes,'FX cache cap',256,256*SCALE)
 }
 private insert(e:Record08){
  const n=e.payload.byteLength+128
  if(n>this.max)return
  while(this.bytes+n>this.max||this.rows.size>=16384){
   const first=this.rows.values().next().value!
   this.bytes-=first.payload.byteLength+128;this.rows.delete(first.key);this.evictions++
  }
  this.rows.set(e.key,e);this.bytes+=n
 }
 obtain(key:string,compute:()=>FXLayer):FXResult{
  assert(validKey(key),'FX cache key must be SHA-256')
  const start=performance.now(),old=this.rows.get(key)
  if(old){
   const layer=unpack(old)
   this.rows.delete(key);this.rows.set(key,old);this.hits++
   this.restoredMs+=performance.now()-start
   return {layer,key,hit:true,hash:old.hash,bytes:old.payload.byteLength}
  }
  const layer=compute(),end=performance.now()
  const b=encodeLayer(layer),hash=sha(b),payload=deflateRawSync(b,{level:1})
  this.misses++;this.producerMs+=end-start;this.compressedMs+=performance.now()-end
  this.insert({key,hash,size:b.length,payload})
  return {layer,key,hit:false,hash,bytes:payload.byteLength}
 }
 stats(){
  let rawBytes=0,compressedBytes=0
  for(const v of this.rows.values()){rawBytes+=v.size;compressedBytes+=v.payload.byteLength}
  return {rows:this.rows.size,hits:this.hits,misses:this.misses,evictions:this.evictions,
   bytes:this.bytes,maxBytes:this.max,rawBytes,compressedBytes,producerMs:this.producerMs,compressedMs:this.compressedMs,restoredMs:this.restoredMs}
 }
 clear(){this.rows.clear();this.bytes=0}
 /** Immutable local checkpoint. A truncated snapshot fails checksum and never
  * enters the live map. Write to a new version each time, not over a master. */
 save(path:string){
  const chunks:Buffer[]=[Buffer.from('FXC08V1\n')]
  for(const e of this.rows.values()){
   const head=Buffer.alloc(72)
   head.writeUInt32LE(e.size,0);head.writeUInt32LE(e.payload.length,4)
   Buffer.from(e.key,'hex').copy(head,8);Buffer.from(e.hash,'hex').copy(head,40)
   chunks.push(head,e.payload)
  }
  const body=Buffer.concat(chunks),hash=sha(body)
  const fd=openSync(local(path),'wx',0o600)
  try{writeFileSync(fd,body);writeFileSync(fd,Buffer.from(hash,'hex'));fsyncSync(fd)}finally{closeSync(fd)}
  return {sha256:hash,size:body.length+32}
 }
 restore(path:string){
  const p=local(path),stat=lstatSync(p)
  assert(stat.isFile()&&stat.size>=40&&stat.size<=this.max+40,'bad FX snapshot size or type')
  const data=readFileSync(p),body=data.subarray(0,-32)
  assert(data.toString('ascii',0,8)==='FXC08V1\n'&&sha(body)===data.toString('hex',body.length),'corrupt FX snapshot')
  const next=new FXCache({maxBytes:this.max})
  let at=8
  while(at<body.length){
   const size=data.readUInt32LE(at),n=data.readUInt32LE(at+4),key=data.toString('hex',at+8,at+40),hash=data.toString('hex',at+40,at+72)
   at+=72
   assert(size>0&&size<MAX&&n>0&&n<=this.max-128&&at+n<=body.length&&!next.rows.has(key),'bad record in FX snapshot')
   const row={key,hash,size,payload:Buffer.from(data.subarray(at,at+n))}
   unpack(row);next.insert(row);at+=n
  }
  assert(!next.evictions,'snapshot exceeds FX resident cap')
  this.rows=next.rows;this.bytes=next.bytes;return this.stats()
 }
}
