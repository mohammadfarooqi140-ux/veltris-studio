import {finite,vector,type Body} from '../simulation/mechanics'
import type {V} from './fields'
export {body,stepBoxes,type Body,type Joint} from '../simulation/mechanics'
export type Impact05={a:string;b:string;seconds:number;normal:V;impulse:number;frictionImpulse:number;separationM:number}
type Hit={axis:number;sign:number;time:number;penetration:number}
/** Ray cast in a relative frame against the Minkowski sum of translating boxes. */
function slab(a:Body,b:Body,dt:number):Hit|undefined{
  let entry=-Infinity,exit=Infinity,axis=0,sign=0
  let penetration=Infinity,minAxis=0,minSign=0
  for(let k=0;k<3;k++){
    const d=b.center[k]-a.center[k],v=b.velocity[k]-a.velocity[k],r=a.half[k]+b.half[k]
    const depth=r-Math.abs(d)
    if(depth<penetration){minAxis=k;minSign=d<0?-1:1;penetration=depth}
    if(Math.abs(v)<1e-10){if(depth<0)return;continue}
    const first=(-r-d)/v,last=(r-d)/v,near=Math.min(first,last)
    if(near>entry){axis=k;entry=near;sign=-Math.sign(v)}
    exit=Math.min(exit,Math.max(first,last))
    if(exit<entry||exit<0)return
  }
  if(penetration>1e-8)return {axis:minAxis,sign:minSign,penetration,time:0}
  if(penetration>=-1e-9){
    const approaching=(b.velocity[minAxis]-a.velocity[minAxis])*minSign
    if(approaching< -1e-8)return {axis:minAxis,sign:minSign,time:0,penetration:0}
    return
  }
  if(entry>=0&&entry<=dt)return {axis,sign,time:entry,penetration:0}
}
function impulse(a:Body,b:Body,h:Hit,seconds:number):Impact05{
  const {axis,sign,penetration}=h,wa=a.inverseMass,wb=b.inverseMass,w=wa+wb
  const rel=(b.velocity[axis]-a.velocity[axis])*sign
  const e=rel<-.35?Math.min(a.restitution,b.restitution):0
  const j=Math.max(0,-rel*(1+e)/w)
  const m=(axis+1)%3,n=(axis+2)%3
  const tangent=Math.hypot(b.velocity[m]-a.velocity[m],b.velocity[n]-a.velocity[n])
  const jt=Math.min(tangent/w,j*Math.sqrt(a.friction*b.friction))
  for(const k of [m,n]){
    const d=tangent>0?(b.velocity[k]-a.velocity[k])/tangent:0
    a.velocity[k]+=wa*d*jt;b.velocity[k]-=wb*d*jt
  }
  a.velocity[axis]-=wa*sign*j;b.velocity[axis]+=wb*sign*j
  a.center[axis]-=wa*sign*penetration/w;b.center[axis]+=wb*sign*penetration/w
  const normal:V=[0,0,0];normal[axis]=sign
  return {a:a.id,b:b.id,seconds,normal,impulse:j,frictionImpulse:jt,separationM:penetration}
}
/** Transactional step: pass bodies unchanged; use returned state if complete.
 * Time is only advanced up to impact, never past an unresolved contact. */
export function sweep05(input:Body[],dt:number,gravity=9.81,maxContacts=64){
  finite(dt,1/1000,1/30);finite(gravity,0,40);finite(maxContacts,1,128)
  if(!Number.isInteger(maxContacts)||!Array.isArray(input)||input.length>48)throw RangeError('CCD budget')
  const ids=new Set<string>()
  const bodies=input.map(b=>{
    if(typeof b.id!=='string'||!b.id||b.id.length>128||ids.has(b.id))throw Error('body ID')
    ids.add(b.id)
    const center=vector(b.center),velocity=vector(b.velocity,1000),half=vector(b.half)
    if(half.some(v=>v<.0001))throw RangeError('box extents')
    finite(b.inverseMass,0,1e3);finite(b.friction,0,4);finite(b.restitution,0,1)
    if(b.inverseMass)velocity[1]-=dt*gravity
    else if(velocity.some(v=>v!==0))throw Error('fixed collider requires zero velocity')
    return {...b,center,velocity,half}
  })
  const contacts:Impact05[]=[]
  let remaining=dt
  while(remaining>1e-10){
    let first:{a:Body;b:Body;hit:Hit}|undefined
    for(let i=0;i<bodies.length;i++)for(let j=i+1;j<bodies.length;j++){
      const a=bodies[i],b=bodies[j]
      if(!a.inverseMass&&!b.inverseMass)continue
      const hit=slab(a,b,remaining)
      if(hit&&(!first||hit.time<first.hit.time))first={a,b,hit}
    }
    if(first&&contacts.length>=maxContacts)throw RangeError('Contact cap: reduce dt or split island')
    const t=first?.hit.time??remaining
    for(const b of bodies)for(let k=0;k<3;k++)b.center[k]+=t*b.velocity[k]
    remaining-=t
    if(first)contacts.push(impulse(first.a,first.b,first.hit,dt-remaining))
  }
  return {bodies,contacts}
}
