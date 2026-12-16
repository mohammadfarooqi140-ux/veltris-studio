/** Veltris 07 | Cooked shots remain editable through the native camera keys.
 * Metres, Y up, full-frame vertical aperture 24 mm. Track evaluated at the
 * caller's exact sample time. No advancing RNG or implicit frame counter. */
import type {Vec3 as V, ScenePacket, ViewObject} from '../../viewport/contracts'

export type ShotId='wide'|'portrait'|'grip'|'reaction'|'widen'
export interface Overrides {
  camera?:string; offset?:V; zoom?:number; focus?:number; fStop?:number
  exposure?:number; handheld?:number; shutter?:number
}
export interface Lens {
  id:string; position:V; target:V; fov:number; near:number; far:number
  focus:number; focalMM:number; fStop:number; exposure:number; shutter:number
}
export const cutList=[
  {id:'wide',start:0,end:1.2}, {id:'portrait',start:1.2,end:3},
  {id:'grip',start:3,end:5.5},{id:'reaction',start:5.5,end:7},
  {id:'widen',start:7,end:8},
] as const
const lerp=(a:number,b:number,t:number)=>a+t*(b-a)
const blend=(a:V,b:V,t:number):V=>[lerp(a[0],b[0],t),lerp(a[1],b[1],t),lerp(a[2],b[2],t)]
const limit=(v:number,lo=0,hi=1)=>Math.max(lo,Math.min(hi,v))
const ease=(t:number)=>limit(t)**2*(3-2*limit(t))
const valid=(a:number,lo:number,hi:number)=>Number.isFinite(a)&&a>=lo&&a<=hi
export function shotAt(t:number){
  if(!valid(t,0,8))throw Error('Study sample outside 0..8')
  return cutList.find(x=>x.start<=t&&t<x.end)??cutList[4]
}
export function answer(t:number){
  return ease((t-6.24)/.13)*(1-ease((t-6.53)/.44))
}
export function keyAt(t:number) {
  const a=answer(t)
  return {type:'directional',position:[-5.4,6.4,5.9] as V,target:[0,0,0] as V,
    color:[.98+.02*a,.84-.04*a,.70-.16*a] as V,intensity:2.84+.63*a}
}
/** Physical perspective and optional bounded, time-continuous camera sway. */
export function lens(id:string,t:number,eye:V,aim:V,focalMM:number,opt:Overrides={}):Lens {
  const {zoom=1,handheld=0,fStop=4,exposure=0,offset=[0,0,0],shutter=144}=opt
  const focus=opt.focus??Math.hypot(...eye.map((v,i)=>v-aim[i]))
  const mm=focalMM*zoom
  if(!Number.isFinite(t)||![eye,aim,offset].every(v=>v.length===3&&v.every(Number.isFinite))
    ||!valid(focus,.1,500)||!valid(mm,4,260)||!valid(fStop,1,64)||!valid(handheld,0,1)
    ||!valid(exposure,-4,4)||!valid(shutter,0,360))throw RangeError('Invalid lens')
  const bob=handheld*.003,tilt=handheld*.001
  const position:V=[eye[0]+bob*Math.sin(3*t),eye[1]+bob*(Math.sin(4.7*t)+.36*Math.sin(7.3*t)),eye[2]]
  const target:V=[aim[0]+offset[0]+tilt*Math.sin(4.1*t),aim[1]+offset[1]+tilt*Math.cos(4*t),aim[2]+offset[2]]
  if(Math.hypot(target[0]-position[0],target[2]-position[2])<.001)throw Error('Vertical optical axis')
  return {id,position,target,fov:Math.atan(12/mm)*360/Math.PI,near:.035,far:150,focus,focalMM:mm,fStop,exposure,shutter}
}
export function orbit(aim:V,yaw:number,range:number,height:number):V{
 return [aim[0]+range*Math.sin(yaw),height,aim[2]+range*Math.cos(yaw)]
}
/** constant 35 mm film-back height, crop-safe composition without anisotropic scaling.
 * Track the handle at the lift. Hold actor and lamp in frame through the answer.
 * Camera remains on the same side of the face-to-signal line. */
export function studyCamera(seconds:number,aspect:number,opt:Overrides={}):Lens{
  if(!valid(aspect,.25,4))throw RangeError('Invalid aspect')
  const live=shotAt(seconds),s=cutList.find(x=>x.id===(opt.camera??live.id))
  if(!s)throw Error('Unknown study camera '+opt.camera)
  const u=limit((seconds-s.start)/(s.end-s.start)),p=ease(u)
  const lift=ease((seconds-4.75)/.95),focusDown=ease((seconds-2.26)/.65)
  // [target, yaw, horizontal distance in m, lens height, vertical extent, min horizontal extent, stop]
  const rows:Record<ShotId,[V,number,number,number,number,number,number]>={
    wide:[[-.075,.91,.04],.34-.16*p,3.30-.29*p,1.33-.13*p,2.35,1.24,5.6],
    portrait:[[-.055,1.574-.037*focusDown,.075],.12+.09*p,1.38-.13*p,1.63-.05*p,.615,.435,3.6],
    grip:[blend([-.168,1.228,.22],[-.171,1.412,.263],lift),.315+.10*p,1.75-.13*p,1.39+.15*lift,1.29,.91,4.6],
    reaction:[[-.165,1.53,.196],.095+.05*p,1.28+.08*p,1.46+.087*p,.76,.884,4.8],
    widen:[[-.075,.925,.045],.19+.14*p,3.07+.38*p,1.12+.28*p,2.33,1.29,5.6],
  }
  const [aim,yaw,r,h,vSpan,hSpan,stop]=rows[s.id]
  const target=aim,eye=orbit(target,yaw,r,h)
  const d=Math.hypot(r,h-target[1])
  return lens(s.id,seconds,eye,target,24*d/Math.max(vSpan,hSpan/aspect),
    {fStop:stop,handheld:s.id==='reaction'?.34:.15,exposure:-.06,
      focus:d-(s.id==='grip'?.16:s.id==='reaction'?.02:0),...opt})
}
export function cameraArgs(L:Lens){
  const {id,position,target,fov,near,far,focus,fStop,focalMM,shutter,exposure}=L
  return {id,position,target,fov,name:'Watch / '+id,
    metadata:{target,fov,near,far,focus,fStop,focalMM,shutter,exposure}}
}
export function posedSet(scene:ScenePacket,seconds:number,aspect:number,options:Overrides={}):ScenePacket{
  const L=studyCamera(seconds,aspect,options)
  const key=keyAt(seconds),cam=scene.objects.find(x=>x.id===L.id&&x.kind==='camera')
  if(!cam)throw Error('Missing study camera '+L.id)
  const live:ViewObject={...cam,transform:{...cam.transform,position:L.position},
    metadata:{...cam.metadata,...cameraArgs(L).metadata,active:true}}
  const objects:ViewObject[]=[live]
  for(const o of scene.objects){
    if(o===cam)continue
    if(o.kind==='camera')objects.push({...o,metadata:{...o.metadata,active:false}})
    else if(o.id==='sky07')objects.push({...o,metadata:{...o.metadata,...key}})
    else if(['watch07_water','watch07_wake','watch07_hulls','watch07_sails','watch07_gunwale','watch07_stays'].includes(o.id))objects.push({...o,transform:{...o.transform,
      position:[.032*Math.sin(1.7*seconds),.035*Math.sin(1.32*seconds),0]}})
    else objects.push(o)
  }
  return {...scene,objects,metadata:{...scene.metadata,active_camera_id:L.id}}
}
/** Never sample across a cut. Render every shutter sample explicitly and
 * account for these draws in the caller's aggregate budget. */
export function shutterTimes(t:number,fps:number,angle:number,n:number,lo:number,hi:number){
  if(!valid(t,lo,hi)||t>=hi||!valid(fps,1,240)||!valid(angle,0,360)||!Number.isInteger(n)||n<1||n>16)throw RangeError('Shutter')
  if(n===1||!angle)return [t]
  const r=angle/(720*fps),a=Math.max(lo,t-r),b=Math.min(hi,t+r)
  return Array.from({length:n},(_,i)=>a+(b-a)*(i+.5)/n)
}
