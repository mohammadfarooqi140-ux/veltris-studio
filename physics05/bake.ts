import {createHash} from 'node:crypto'
import {finite} from '../simulation/mechanics'
import {Hull05,cleat,world,bollard,local,mast,stern,loop,pivot,corners,settings,type V,type Pose,type Profile} from './fields'
import {sail05,strand05} from './net'
export type Options05={profile?:Profile;wind?:number;mass?:number;signal?:AbortSignal;onProgress?:(done:number,total:number)=>void}
type Input05={profile:Profile;wind:number;mass:number;key:string}
type Frame05={hull:Pose;sail:Float32Array;moor:Float32Array;stay:Float32Array;sash:Float32Array}
type Record05={input:Input05;fps:number;hz:number;iterations:number;samples:Frame05[];digest:string;maxStretchM:number;bytes:number}
const hash=(v:string)=>createHash('sha256').update(v).digest('hex')
function input05(o:Options05):Input05{
  o.signal?.throwIfAborted()
  const profile=o.profile??'Eco'
  if(!Object.hasOwn(settings,profile))throw Error('Unknown profile')
  const wind=finite(o.wind??5,0,14,'Wind'),mass=finite(o.mass??4080,2600,5600,'Vessel mass')
  const key=hash(JSON.stringify(['physics05.1',loop,profile,settings[profile],wind,mass,pivot,corners,mast,stern,cleat,bollard]))
  return {profile,wind,mass,key}
}
export type Physics05=ReturnType<typeof toBake>
function fuse(a:Frame05,b:Frame05,s:number):Frame05{
  const vector=(x:V,y:V)=>x.map((v,i)=>v+(y[i]-v)*s) as V
  const array=(x:Float32Array,y:Float32Array)=>x.map((v,i)=>v+(y[i]-v)*s)
  const hull={position:vector(a.hull.position,b.hull.position),rotation:vector(a.hull.rotation,b.hull.rotation)}
  const moor=array(a.moor,b.moor)
  // Linear interpolation of a rotating point misses the exact arc. Restore anchor.
  moor.set(world(cleat,hull),0)
  return {hull,moor,stay:array(a.stay,b.stay),sail:array(a.sail,b.sail),sash:array(a.sash,b.sash)}
}
function* simulate(input:Input05,o:Options05):Generator<number,Record05>{
  const {wind,mass,profile}=input,[fps,hz,iterations]=settings[profile]
  const hull=new Hull05(wind,mass),sail=sail05().fabric
  const stay=strand05(local(mast),local(stern),16,.092),moor=strand05(cleat,bollard,16,.23)
  const sash=strand05([0,0,0],[0,-.263,0],10,0,true)
  const samples:Frame05[]=[],lead:Frame05[]=[],steps=(loop+4)*hz
  let maxStretchM=0,bytes=0
  const f32=(p:Float64Array)=>Float32Array.from(p)
  for(let i=1;i<=steps;i++){
    const t=i/hz-4,h=1/hz
    o.signal?.throwIfAborted()
    hull.step(t,h)
    moor.pin(0,world(cleat,hull.pose))
    moor.step(h,t,iterations,wind,'cord')
    stay.step(h,t,iterations,wind,'cord')
    sail.step(h,t,iterations,wind,'sail')
    sash.step(h,t,iterations,wind,'sash')
    if(i%(hz/fps)===0&&i>=3*hz){
      let sample:Frame05={hull:hull.pose,sail:f32(sail.point),stay:f32(stay.point),moor:f32(moor.point),sash:f32(sash.point)}
      if(i<=4*hz)lead.push(sample)
      if(i>=4*hz){
        if(i>(loop+3)*hz){
          const j=(i-(loop+3)*hz)/(hz/fps),s=j/fps
          sample=j===fps?lead[j]:fuse(sample,lead[j],s*s*(3-2*s))
        }
        samples.push(sample)
        maxStretchM=Math.max(maxStretchM,moor.maxError(),stay.maxError(),sash.maxError(),sail.maxError())
        bytes+=sample.sail.byteLength+sample.stay.byteLength+sample.moor.byteLength+sample.sash.byteLength+6*8
      }
    }
    if(i%30===0||i===steps){o.onProgress?.(i,steps);yield i}
  }
  o.signal?.throwIfAborted()
  const sig=createHash('sha256')
  for(const f of samples){
    sig.update(JSON.stringify(f.hull))
    for(const v of [f.moor,f.stay,f.sail,f.sash]){
      if(!v.every(Number.isFinite))throw Error('Solver divergence')
      sig.update(v)
    }
  }
  return {input,fps,hz,iterations,samples,maxStretchM,bytes,digest:sig.digest('hex')}
}
function toBake(r:Record05,cached:boolean){
  const {samples,input,fps}=r
  return Object.freeze({...input,fps,hz:r.hz,iterations:r.iterations,frames:samples.length,bytes:r.bytes,
    digest:r.digest,maxStretchM:r.maxStretchM,cached,
    at(t:number):Frame05{
      const f=Math.min(loop,Math.max(0,finite(t,-3600,3600,'time')))*fps,j=Math.floor(f)
      return fuse(samples[j],samples[Math.min(j+1,samples.length-1)],f-j)
    }})
}
// One resident cache per process. No retained scene data or invalidated partial solves.
let current:Record05|undefined
export function clearPhysics05(){current=undefined}
export function bakePhysics05(o:Options05={}):Physics05{
  const input=input05(o)
  if(current?.input.key===input.key)return toBake(current,true)
  const task=simulate(input,o)
  let r=task.next()
  while(!r.done)r=task.next()
  current=r.value
  return toBake(r.value,false)
}
export async function bakePhysicsAsync05(o:Options05={}):Promise<Physics05>{
  const input=input05(o)
  if(current?.input.key===input.key)return toBake(current,true)
  const task=simulate(input,o)
  for(;;){
    const step=task.next()
    if(step.done){current=step.value;return toBake(step.value,false)}
    await new Promise(resolve=>setTimeout(resolve,0))
  }
}
export function deckPose05(t:number,cache=bakePhysics05()):Pose{return cache.at(t).hull}
