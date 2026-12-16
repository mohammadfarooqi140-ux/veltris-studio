/**
 * Optional software film for a selected simulation frame. No DOM, WebGL, network or workers.
 * This module is opt-in and never imported by the default interactive rasterizer.
 */
import * as T from 'three'
import {Stage,makeCamera} from './stage'
import type {ScenePacket} from './contracts'
import {Raster,type Capture} from './cpu'
import {simulateScene,contactPreview,type Profile} from '../simulation/index'

type Contact=NonNullable<ReturnType<typeof contactPreview>>
type Progress={sample:number;samples:number;width:number;height:number;pixels:Uint8ClampedArray}
export interface StudyOptions {
  width?:number;height?:number;cameraId:string
  quality?:'draft'|'standard'|'high';profile?:Profile
  samples?:number;shadows?:boolean;reflection?:boolean;occlusion?:boolean;fog?:number
  contacts?:boolean;spray?:boolean
  signal?:AbortSignal;onSample?:(frame:Progress)=>void
}
const clamp=(v:number)=>Math.min(1,Math.max(0,v))
const viewProjection=(cam:T.Camera)=>new T.Matrix4().multiplyMatrices(cam.projectionMatrix,cam.matrixWorldInverse)
function jitter(n:number,base:number) {
  let t=0,step=1
  for(;n;n=Math.floor(n/base)){step/=base;t+=step*(n%base)}
  return t-.5
}
function size(v:number,min:number,max:number){
  if(!Number.isInteger(v)||v<min||v>max)throw RangeError('Expected integer in '+min+'..'+max)
  return v
}
function restricted(stage:Stage,keep:(id:string)=>boolean,fn:()=>Capture){
  const saved=stage.drawn
  try{stage.drawn=saved.filter(n=>keep(n.userData.id));return fn()}
  finally{stage.drawn=saved}
}
/** A small PCF kernel on a local directional shadow map. No cascades. */
function shadowMap(stage:Stage,resolution:number) {
  const radius=20,focus=new T.Vector3(0,5,-5)
  const light=new T.OrthographicCamera(-radius,radius,radius,-radius,.1,145)
  light.position.copy(focus).addScaledVector(stage.sun().direction,65)
  light.lookAt(focus);light.updateMatrixWorld(true)
  const raster=new Raster()
  restricted(stage,id=>id!=='basin',()=>raster.render(stage,light,resolution,resolution))
  const depth=raster.depthView(),vp=viewProjection(light)
  const pt=new T.Vector3()
  return (world:T.Vector3)=>{
    pt.copy(world).applyMatrix4(vp)
    const x=Math.floor((pt.x+1)*.5*resolution),y=Math.floor((1-pt.y)*.5*resolution)
    if(x<1||x>=resolution-1||y<1||y>=resolution-1)return 0
    let total=0
    for(let v=-1;v<=1;v++)for(let u=-1;u<=1;u++){
      const bias=(1+Math.abs(u)+Math.abs(v))*.39/resolution
      if(pt.z>depth[(y+v)*resolution+x+u]+bias)total++
    }
    return total/9*clamp((1-Math.max(Math.abs(pt.x),Math.abs(pt.y)))*12)
  }
}
/** Planar water reflection, not a ray tracer. Discard reflected geometry below sea level. */
function reflectionField(stage:Stage,camera:T.Camera,w:number,h:number) {
  const c=camera.clone()
  c.matrixWorld.copy(camera.matrixWorld).premultiply(new T.Matrix4().makeScale(1,-1,1))
  c.matrixWorldInverse.copy(c.matrixWorld).invert()
  const r=new Raster()
  const img=restricted(stage,id=>id!=='basin',()=>r.render(stage,c,w,h))
  const vp=viewProjection(c).invert(),depth=r.depthView(),p=new T.Vector3()
  return {pixels:img.pixels,index:(x:number,y:number)=>{
    const i=y*w+x
    if(depth[i]<1&&p.set((x+.5)*2/w-1,1-(y+.5)*2/h,depth[i]).applyMatrix4(vp).y<0)return -1
    return i*4
  }}
}
/** Screen-space ambient contact approximation from opposed depth pairs at 2 radii. */
function ambient(depth:Float32Array,i:number,w:number,x:number,y:number,h:number) {
  if(x<5||x>=w-5||y<5||y>=h-5)return 0
  const z=depth[i]
  let darken=0
  for(const d of [2,2*w,w+1,w-1,5,5*w,3*w+3,3*w-3]){
    const a=depth[i-d],b=depth[i+d]
    if(Math.abs(a-z)>1.3||Math.abs(b-z)>1.3)continue
    const amount=clamp((2*z-a-b-.024)*6)
    darken+=amount*clamp(1.1-Math.abs(a-b)*.75)
  }
  return darken/8
}
function drawContact(image:Capture,camera:T.Camera,c:Contact) {
  const {pixels,width:w,height:h}=image
  const points=Array.from({length:8},(_,i)=>{
    const p=new T.Vector3((i&1?c.max:c.min)[0],(i&2?c.max:c.min)[1],(i&4?c.max:c.min)[2]).project(camera)
    p.x=(p.x+1)*.5*w;p.y=(1-p.y)*.5*h;return p
  })
  for(let i=0;i<8;i++)for(const k of [1,2,4]){
    if(i&k)continue
    const a=points[i],b=points[i|k]
    if(Math.abs(a.z)>1||Math.abs(b.z)>1)continue
    const steps=Math.min(4096,Math.max(1,Math.ceil(Math.hypot(a.x-b.x,a.y-b.y))))
    for(let j=0;j<=steps;j++){
      const f=j/steps,x=Math.floor(a.x+(b.x-a.x)*f),y=Math.floor(a.y+(b.y-a.y)*f)
      if(x<0||x>=w||y<0||y>=h)continue
      const p=4*(x+y*w)
      pixels.set(c.inContact?[255,189,57,255]:[44,239,226,255],p)
    }
  }
}
/** Ballistic salt spray near the marker; seeded position, occluded against real z buffer. */
function spray(image:Capture,depth:Readonly<Float32Array>,camera:T.Camera,time:number,wind:number,marker:T.Object3D) {
  if(wind<2)return
  const {pixels,width:w,height:h}=image
  const pos=marker.getWorldPosition(new T.Vector3()),pt=new T.Vector3(),vp=viewProjection(camera)
  const n=Math.min(96,Math.floor(8*wind))
  for(let j=0;j<n;j++){
    const angle=j*2.39996,ttl=.28+.15*Math.sin(angle)**2
    const age=(time*(3+j%5)/8+(j*.618033989)%1)%1
    const t=age*ttl,r=.38+.4*t
    pt.set(pos.x+Math.cos(angle)*r+.14*wind*t,
      pos.y+.04+4.905*t*(ttl-t),pos.z+Math.sin(angle)*r+.055*wind*t).applyMatrix4(vp)
    const x=Math.floor((pt.x+1)*.5*w),y=Math.floor((1-pt.y)*.5*h)
    if(x<0||x>=w||y<0||y>=h||pt.z<-1||pt.z>=depth[y*w+x])continue
    const strength=.53*Math.sin(Math.PI*age)
    for(let k=0;k<3;k++){const i=4*(y*w+x)+k;pixels[i]+=strength*(249-pixels[i])}
  }
}

export async function renderStudy(scene:ScenePacket,seconds:number,options:StudyOptions) {
  const {quality='standard',profile='Eco',cameraId,signal,onSample}=options
  if(!['standard','high','draft'].includes(quality))throw RangeError('Study quality')
  const high=quality==='high',draft=quality==='draft'
  const samples=size(options.samples??(high?8:draft?1:3),1,16)
  const w=size(options.width??640,64,1920),h=size(options.height??360,64,1080)
  if(w*h*samples>12_000_000)throw RangeError('Study exceeds local sample budget')
  if(!Number.isFinite(seconds)||seconds<0||seconds>8)throw RangeError('Select time 0..8 seconds')
  if(!scene.objects.some(o=>o.kind==='camera'&&o.id===cameraId))throw RangeError('Unknown camera')
  const fog=options.fog??(draft?0:.008)
  if(!Number.isFinite(fog)||fog<0||fog>.08)throw RangeError('Fog density')
  signal?.throwIfAborted()
  const start=performance.now()
  const stage=new Stage(),raster=new Raster()
  try {
    const packet=simulateScene(scene,seconds,profile)
    stage.set(packet)
    const {camera}=makeCamera(stage,w,h,'camera',cameraId)
    if(!(camera instanceof T.PerspectiveCamera))throw Error('Choose a perspective camera')
    stage.updateLOD(camera.position,1_500_000)
    if(stage.sceneTriangles>1_500_000)throw RangeError('Scene exceeds offline triangle budget')
    const marker=stage.nodes.get('weather.buoy')
    const wind=Number(stage.objects.get('weather.harbour')?.metadata?.wind_mps??5)
    const contact=options.contacts?contactPreview(scene,seconds,profile):undefined
    const shade=(options.shadows??!draft)?shadowMap(stage,high?1024:512):undefined
    const useWater=(options.reflection??!draft)&&stage.nodes.has('basin')&&camera.position.y>0
    const ao=options.occlusion??!draft
    const accumulator=new Float32Array(w*h*3)
    const final=new Uint8ClampedArray(w*h*4)
    const depthM=new Float32Array(w*h),world=new T.Vector3()
    const shadowSetup=performance.now()-start
    let triangles=0
    for(let sample=1;sample<=samples;sample++){
      signal?.throwIfAborted()
      if(samples>1)camera.setViewOffset(w,h,jitter(sample,2),jitter(sample,3),w,h)
      camera.updateMatrixWorld(true)
      const inv=viewProjection(camera).invert()
      const img=raster.render(stage,camera,w,h)
      triangles=img.triangles
      const depth=raster.depthView()
      const sea=useWater?new Raster():undefined
      if(sea)restricted(stage,id=>id==='basin',()=>sea.render(stage,camera,w,h))
      const mask=sea?.depthView()
      const reflect=useWater?reflectionField(stage,camera,w,h):undefined
      const near=camera.near,far=camera.far
      for(let i=0;i<depth.length;i++)depthM[i]=2*near*far/(far+near-depth[i]*(far-near))
      for(let y=0;y<h;y++)for(let x=0;x<w;x++){
        const i=y*w+x
        if(depth[i]>=1)continue
        world.set((x+.5)*2/w-1,1-(y+.5)*2/h,depth[i]).applyMatrix4(inv)
        const water=mask&&mask[i]===depth[i]&&reflect
        const air=1-Math.exp(-fog*Math.max(0,depthM[i]-3))
        const contactAO=ao&&!water?ambient(depthM,i,w,x,y,h):0
        const tone=1-.34*(shade?.(world)??0)-.37*contactAO
        let offset=-1,amount=0
        if(water){
          const wave=Math.sin(world.x*2.6+world.z*1.4+Math.PI*.5*seconds)
          const row=Math.floor(y+.5+Math.max(-8,Math.min(8,(world.y*2+.15*wave)*h/Math.max(2,depthM[i]))))
          if(row>=0&&row<h)offset=reflect.index(x,row)
          const view=clamp((camera.position.y-world.y)/world.distanceTo(camera.position))
          amount=.12+.48*(1-view)**4
        }
        for(let k=0;k<3;k++){
          const p=4*i+k
          const lit=img.pixels[p]*tone
          const v=offset>=0&&reflect?lit*(1-amount)+reflect.pixels[offset+k]*amount:lit
          // Warm near-horizon tint with a cooler blue component in the distance.
          img.pixels[p]=v+(k===0?202-v:k===1?215-v:229-v)*air
        }
      }
      if((options.spray??!draft)&&marker)spray(img,depth,camera,seconds,wind,marker)
      if(contact)drawContact(img,camera,contact)
      for(let i=0;i<w*h;i++){
        for(let k=0;k<3;k++){
          const a=i*3+k,p=i*4+k
          accumulator[a]+=img.pixels[p]**2
          final[p]=Math.sqrt(accumulator[a]/sample)
        }
        final[i*4+3]=255
      }
      onSample?.({sample,samples,width:w,height:h,pixels:final.slice()})
      await new Promise<void>(resolve=>setTimeout(resolve,0))
      signal?.throwIfAborted()
    }
    return {width:w,height:h,pixels:final,triangles,samples,quality,profile,
      setup_ms:shadowSetup,total_ms:performance.now()-start,
      strategy:'CPU raster study with jittered accumulation',reason:'Explicit opt-in, bounded local samples, no GPU or external workers'}
  } finally {stage.clear()}
}
