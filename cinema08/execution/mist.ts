import {deflateRawSync,inflateRawSync} from 'node:zlib'
import {digest,integer,requireThat as ok,sha,ticks} from '../../cinema07/editorial/clock'
import {random01} from './noise'
import {type V3,fxTime} from './contract'
import type {Particle} from './particles'

export type Emitter={count:number;origin:V3;wind:V3;seed:number;lift:number;span:number}
const hz=60, stride=7,history=3
/** Bounded fixed-step current + 2 predecessors. Staggered birth times are
 * deterministic. Gust acceleration and a second-order history filter affect
 * every step. Tail checkpoints therefore need more than the current pose. */
export class MistTrack{
 private h:Float64Array[]
 private tick=0
 private readonly cfg:Emitter
 readonly signature:string
 constructor(opts:Emitter){
  integer(opts.count,'particle count',1,4096);integer(opts.seed,'seed',-2147483648,4294967295)
  ok([...opts.origin,...opts.wind,opts.span,opts.lift].every(Number.isFinite)&&opts.span>0,'emitter controls')
  this.cfg=structuredClone(opts)
  this.signature=digest({schema:'veltris.mist/1',hz,history,opts})
  this.h=Array.from({length:history},()=>new Float64Array(opts.count*stride))
  this.reset()
 }
 private reset(){
  this.tick=0
  for(let i=0;i<this.cfg.count;i++)this.birth(this.h[0],i,0)
  for(let j=1;j<history;j++)this.h[j].set(this.h[0])
 }
 private birth(a:Float64Array,i:number,tick:number){
  const {seed,origin,span,lift}=this.cfg,k=i*stride
  const f=(lane:number)=>random01(seed,i,lane+tick*8)
  a[k]=origin[0]+span*(f(0)-.5);a[k+1]=origin[1]+.04*f(1);a[k+2]=origin[2]+span*(f(2)-.5)
  a[k+3]=.5*(f(3)-.5);a[k+4]=lift*(.62+f(4)*.68);a[k+5]=.3*(f(5)-.5)
  a[k+6]=tick+Math.ceil(tick===0?1+120*f(6):70+70*f(6))
 }
 private step(){
  const current=this.h[0],previous=this.h[1],next=this.h[2],w=this.cfg.wind,t=++this.tick
  const vx=w[0]+.48*Math.sin(t*.055),vz=w[2]+.31*Math.cos(t*.043)
  for(let k=0;k<current.length;k+=stride){
   if(current[k+6]<=t){this.birth(next,k/stride,t);continue}
   const unchanged=previous[k+6]===current[k+6]
   for(let j=0;j<3;j++){
     const v=current[k+j+3],prior=unchanged?previous[k+j+3]:v
     const target=j===0?vx:j===2?vz:w[1]+this.cfg.lift*.6
     const accel=(target-v)*.74+.12*Math.sin(.032*t+.21*k+j)
     const vn=v+accel/hz+.12*(v-prior)
     next[k+j+3]=vn
     next[k+j]=current[k+j]+(v+vn)*(.5/hz)
   }
   next[k+6]=current[k+6]
  }
  this.h=[next,current,previous]
 }
 /** Sample at the exact rational frame boundary. Between solver ticks use
  * local velocity prediction; never advance by cumulatively adding frame dt. */
 at(frame:number,fps:number,check?:()=>void):Particle[]{
  fxTime(frame,fps)
  const to=ticks(frame,hz,fps),offset=(Number((BigInt(frame)*BigInt(hz))%BigInt(fps))/fps)/hz
  if(to<this.tick)this.reset()
  ok((to-this.tick)*this.cfg.count<=30000000,'restore a closer checkpoint before long seeks')
  while(this.tick<to){if(this.tick%120===0)check?.();this.step()}
  const out:Particle[]=[],p=this.h[0],seed=this.cfg.seed
  for(let k=0;k<p.length;k+=stride){
    const id=k/stride
    const velocity:V3=[p[k+3],p[k+4],p[k+5]]
    out.push({id,position:[p[k]+velocity[0]*offset,p[k+1]+velocity[1]*offset,p[k+2]+velocity[2]*offset],velocity,
     color:[203,222,232],opacity:Math.min(1,(p[k+6]-to)/15)*.72,radius:.025+.09*random01(seed,id,5)})
  }
  return out
 }
 private bytes(){
  const head=Buffer.alloc(40)
  Buffer.from(this.signature,'hex').copy(head)
  head.writeDoubleLE(this.tick,32)
  return Buffer.concat([head,...this.h.map(a=>Buffer.from(a.buffer,a.byteOffset,a.byteLength))])
 }
 get stateHash(){return sha(this.bytes())}
 get stateBytes(){return 40+history*this.cfg.count*stride*8}
 get stepIndex(){return this.tick}
 checkpoint(){
  const data=this.bytes()
  return Buffer.concat([Buffer.from(sha(data),'hex'),deflateRawSync(data)])
 }
 restore(b:Uint8Array){
  ok(b.byteLength<=this.stateBytes*2,'excessive checkpoint')
  const raw=inflateRawSync(b.subarray(32),{maxOutputLength:this.stateBytes})
  ok(raw.length===this.stateBytes&&sha(raw)===Buffer.from(b.subarray(0,32)).toString('hex')&&
    raw.toString('hex',0,32)===this.signature,'invalid mist history or emitter')
  const t=integer(raw.readDoubleLE(32),'solver tick'),step=(this.stateBytes-40)/history
  const h=this.h.map((_,i)=>new Float64Array(Uint8Array.from(raw.subarray(40+i*step,40+(i+1)*step)).buffer))
  ok(h.every(a=>a.every(Number.isFinite)),'invalid particle value')
  this.h=h;this.tick=t
 }
}
