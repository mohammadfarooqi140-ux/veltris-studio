/** Sole CPU worker. It never receives a source module path, approval or delivery destination from scene data. */
import {readFileSync} from 'node:fs'
import {encodeImage,saveExclusive} from '../../output06'
import {atom,check,hash,type Packet,type FrameReceipt} from './contract'
import {RasterWorker} from './raster'
import type {Scene} from '../../app/contracts'
import {animateScene,animationOf} from '../../animation/runtime'
import {normalPose} from '../../motion06/delivery'
import {paintOverlays} from '../editorial/overlays'

const renderer=new RasterWorker()
let loaded: Scene|undefined, lastHash=''
function nativeFrame(native:NonNullable<Packet['native']>,seconds:number){
 if(!loaded||lastHash!==native.hash){
   const bytes=readFileSync(native.path)
   check(hash(bytes)===native.hash,'source changed during render')
   const scene=JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''))
   check(Array.isArray(scene?.meshes)&&Array.isArray(scene?.materials)&&Array.isArray(scene?.objects),
     'Use a trusted evaluated Scene packet, not an unvalidated command file')
   loaded=scene as Scene;lastHash=native.hash
 }
 return animationOf(loaded)?.clips?.length ? normalPose(animateScene(loaded,seconds)):loaded
}
const toLinear = Float64Array.from({length:256},(_,x)=>x<=10?x/3294.6:((x/255+.055)/1.055)**2.4)
function average(a:Uint8Array,b:Uint8Array){
 for(let i=0;i<a.length;i+=4){
   const alpha=a[i+3]+b[i+3]
   for(let j=i;j<i+3;j++){
     const c=(toLinear[a[j]]*a[i+3]+toLinear[b[j]]*b[i+3])/(alpha||1)
     a[j]=Math.round(255*(c<=.0031308?12.92*c:1.055*c**(1/2.4)-.055))
   }
   a[i+3]=Math.round(alpha/2)
 }
}
async function render(packet:Packet):Promise<FrameReceipt>{
 const {spec,sample,stem,key,fps,worker,attempts}=packet
 const {frame,shot,overlays,sampleStart,sampleEnd,audioKey}=sample
 const {width,height,source,format='jpg',temporalSamples=1,transparent,layoutTriangles}=spec
 const cancelled=()=>Date.now()>=packet.deadline
 const t0=performance.now()
 let triangles=0,objects=0,geometryHits=0,bakeHit=false,proxies=0
 let rgba:Uint8Array
 if(source==='fixture'){
   const {fixture}=await import('../editorial/fixture')
   rgba=fixture(frame,fps,width,height,shot)
 }else{
   const study=source==='study'?await import('../study'):null
   const cameras=study?await import('../camera'):null
   const draw=(t:number)=>{
     const scene=study?study.sceneAt(t,width/height,shot.camera,shot.offset,shot.zoom):{...nativeFrame(packet.native!,t)}
     if(!study&&(shot.zoom!==1||shot.offset.some(x=>x!==0))){
       const i=scene.objects.findIndex(o=>o.id===shot.camera&&o.kind==='camera')
       check(i>=0,'unavailable camera')
       const prev=scene.objects[i],m=prev.metadata??{}
       const position=prev.transform.position.map((x,i)=>x+shot.offset[i]) as [number,number,number]
       const fov=360/Math.PI*Math.atan(Math.tan(Number(m.fov??50)*Math.PI/360)/shot.zoom)
       scene.objects=scene.objects.map((o,k)=>k!==i?o:{...o,transform:{...o.transform,position},metadata:{...m,fov}})
     }
     const result=renderer.draw(scene,width,height,{cameraId:study?undefined:shot.camera,quality:spec.antialias?'final':'draft',transparent,layoutTriangles,filaments:spec.filaments,cancelled},!study)
     ;({triangles,objects,geometryHits,bakeHit,proxies}=result)
     return cameras&&!transparent?cameras.finishFrame(result.rgba,width,height,t,shot.camera,result.depth,
       {camera:shot.camera,offset:shot.offset,zoom:shot.zoom}):result.rgba
   }
   // Exposure is forward only, with the shutter closing before the next global frame boundary.
   rgba=draw(sample.seconds)
   if(temporalSamples===2)average(rgba,draw((frame+.5)/fps))
 }
 if(overlays.length)paintOverlays(rgba,width,height,overlays)
 const renderMs=performance.now()-t0
 check(!cancelled(),'deadline before encoding')
 const enc=encodeImage({width,height,rgba},{format,purpose:spec.purpose==='master'?'master':'preview',...(format==='jpg'?{quality:spec.quality??93}:{})})
 check(!cancelled(),'deadline before writing')
 const path=stem+'.'+format
 const writeMs=saveExclusive(path,enc.data)
 const result={frame,key,hash:enc.sha256,path,cached:false,renderMs,encodeMs:enc.encodeMs,writeMs,bytes:enc.bytes,
   triangles,objects,geometryHits,bakeHit,proxies,worker,attempts,sourceSha256:enc.sourceSha256,shot:shot.id,sampleStart,sampleEnd,audioKey}
 atom(stem+'.json',result)
 return result
}
import {parentPort} from 'node:worker_threads'
parentPort!.on('message',async packet=>{
 try { parentPort!.postMessage({frame:await render(packet as Packet)}) }
 catch(e) { parentPort!.postMessage({error:e instanceof Error?e.message:String(e)}) }
})
parentPort!.postMessage({ready:true})
