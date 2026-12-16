/** The packet is a derived view. This module never writes to the native document. */
import type {ScenePacket,Vec3,MeshData,ViewObject} from '../viewport/contracts'
import {bakeNow,input,dynamicObjects,LENGTH,type Bake,type Profile} from './bake'
import {surface} from './waves'
import {TOP,HOOK} from './harbour'
import {finite} from './mechanics'
export {simulationCommands,WIND_ID} from './harbour'
export {bakeSimulation,clearSimulationCache,dynamicObjects,LENGTH,type Profile} from './bake'
export {body,stepBoxes,Cable,Membrane} from './mechanics'

export type SimTrack={target:string;channel:'position'|'rotation'|'scale';interpolation:'linear';keys:{time:number;value:Vec3}[]}
export type SimMorph={target:string;times:number[];deltas:number[][]}
type Sampler=(array:Float32Array,n:number,index:number)=>number

const clampTime=(seconds:number)=>Math.max(0,Math.min(LENGTH,finite(seconds,-1e9,1e9,'Simulation time')))
function sampler(b:Bake,t:number):Sampler{
  const f=t*b.inputs.fps,lo=Math.floor(f),hi=Math.min(lo+1,b.inputs.rate-1),a=f-lo
  return (A,n,i)=>A[n*lo+i]*(1-a)+A[n*hi+i]*a
}
function posed(o:ViewObject,b:Bake,sample:Sampler,t:number):ViewObject{
  const tr=o.transform
  switch(o.id){
    case 'weather.case':{
      const [x,y,z]=tr.position
      return {...o,transform:{...tr,position:[x,y+sample(b.caseY,1,0),z]}}
    }
    case 'weather.cable':{
      const length=TOP-HOOK-b.inputs.origin[1]-sample(b.caseY,1,0)
      return length<.01?o:{...o,transform:{...tr,scale:[tr.scale[0],length,tr.scale[2]]}}
    }
    case 'weather.buoy':{
      const [x,y,z]=tr.position
      return {...o,transform:{...tr,position:[x,y+sample(b.floatPose,3,0),z],
        rotation:[tr.rotation[0]+sample(b.floatPose,3,1),tr.rotation[1],tr.rotation[2]+sample(b.floatPose,3,2)]}}
    }
    case 'sun':{
      // Wind-driven breaks in the cloud cover; leave the authored light at frame zero.
      const phase=t*Math.PI/4,a=Math.sin(phase)*.047,w=1-Math.cos(phase)
      const [x,y,z]=tr.position
      return {...o,transform:{...tr,position:[Math.cos(a)*x+Math.sin(a)*z,y-.77*w,Math.cos(a)*z-Math.sin(a)*x]},
        metadata:{...o.metadata,intensity:(o.metadata?.intensity??2.48)*(1-.064*w)}}
    }
    default:return o
  }
}

function points(b:Bake,sample:Sampler,t:number,source:MeshData,binding:Bake['inputs']['bindings'][number]) {
  if(binding.kind==='water'&&b.water)return b.water.frame(source,t)
  const p=source.positions.slice()
  const panel=dynamicObjects.indexOf(binding.id as typeof dynamicObjects[number])
  const count=p.length/6
  for(let j=0;j<p.length/3;j++){
    const i=3*j,v=j%count
    if(binding.kind==='flag'){
      const k=Math.floor(v/5)*13+v%5+binding.panel*4
      const d=sample(b.flag,39,k)
      p[i+2]+=d;p[i+1]+=.084*d
    }else if(binding.kind==='cable'){
      const ring=Math.floor(j/6)*3
      for(let k=0;k<3;k++)p[i+k]+=sample(b.rope,78,ring+k)
    }else if(binding.kind==='canvas'||binding.kind==='jib'){
      const d=sample(b.canvas[panel],count,v)
      if(binding.kind==='jib')p[i+2]+=.84*d
      else {p[i]+=.778*d;p[i+2]+=.628*d}
    }
  }
  return p
}

/** Pass raw or character-animated packet, not a preceding simulation result. Time is seconds, clamped [0,8]. */
export function simulateScene<T extends ScenePacket>(scene:T,seconds:number,profile:Profile='Eco'):T{
  const spec=input(scene,profile)
  if(!spec)return scene
  const t=clampTime(seconds),b=bakeNow(spec),sample=sampler(b,t)
  const bound=new Map(spec.bindings.map(binding=>[binding.mesh.id,binding]))
  const meshes=scene.meshes.map(m=>{
    const binding=bound.get(m.id)
    return binding?surface(m,points(b,sample,t,m,binding)):m
  })
  return {...scene,objects:scene.objects.map(o=>posed(o,b,sample,t)),meshes}
}

/** Draw/contact data is deliberately separate from the normal render path. */
export function contactPreview(scene:ScenePacket,seconds:number,profile:Profile='Eco'){
  const spec=input(scene,profile)
  if(!spec)return
  const b=bakeNow(spec),sample=sampler(b,clampTime(seconds))
  const [x,y,z]=spec.origin,dy=sample(b.caseY,1,0)
  return {floor:y,id:'weather.case',min:[x-.625,y+dy,z-.67] as Vec3,max:[x+.625,y+dy+1.13,z+.67] as Vec3,
    inContact:dy<.001,peakImpulse:b.peakImpulse,impacts:b.hits}
}

export function simulationTracks(scene:ScenePacket,profile:Profile='Eco'):SimTrack[]{
  const spec=input(scene,profile)
  if(!spec)return []
  const b=bakeNow(spec)
  const out:SimTrack[]=[]
  for(const [id,channel] of [['weather.case','position'],['weather.cable','scale'],['weather.buoy','position'],
    ['weather.buoy','rotation'],['sun','position']] as const){
    const o=scene.objects.find(o=>o.id===id)
    if(!o)continue
    const keys=Array.from({length:spec.rate},(_,j)=>{
      const time=j/spec.fps
      const node=posed(o,b,sampler(b,time),time)
      return {time,value:node.transform[channel].slice() as Vec3}
    })
    out.push({target:id,channel,interpolation:'linear',keys})
  }
  return out
}
export function simulationMorphs(scene:ScenePacket,samples=12,profile:Profile='Eco'):SimMorph[]{
  const spec=input(scene,profile)
  if(!spec)return []
  if(!Number.isInteger(samples)||samples<2||samples>64)throw RangeError('Morph sample count must be 2..64')
  const b=bakeNow(spec)
  const times=Array.from({length:samples},(_,i)=>LENGTH*i/(samples-1))
  return spec.bindings.filter(binding=>binding.kind!=='water').map(binding=>{
    const m=binding.mesh
    const deltas=times.map(t=>points(b,sampler(b,t),t,m,binding).map((v,i)=>v-m.positions[i]))
    return {target:binding.id,times:times.slice(),deltas}
  })
}
