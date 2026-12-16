import {Vector3} from 'three'
import {Stage} from '../viewport/stage'
import type {ScenePacket} from '../viewport/contracts'
import type {RectLight,ProOptions,V3} from '../render04/types'
export {decodeHDR,type Environment} from './hdr'

export type StudioPreset='porcelain'|'nocturne'|'gallery'|'north'
export type Anchor={center:V3;radius:number}
export type StudioControls={
  rig?:StudioPreset; yaw?:number; softness?:number; stops?:[number,number,number]
  whiteBalance?:V3; exposure?:number; tone?:'filmic'|'neutral'
  anchor?:Anchor; floor?:boolean; transparent?:boolean
}
export type Optics={ focalLengthMm:number; sensorHeightMm?:number; fNumber?:number; focusDistance?:number }
const scalar=(x:number,min:number,max:number)=>{
  if(!Number.isFinite(x)||x<min||x>max)throw Error('lighting04: expected number in '+min+'..'+max)
  return x
}
const triple=(v:number[],lo:number,hi:number):V3=>{
  if(!Array.isArray(v)||v.length!==3)throw Error('lighting04: expected three channels')
  return [scalar(v[0],lo,hi),scalar(v[1],lo,hi),scalar(v[2],lo,hi)]
}
export function lensFor(o:Optics):Pick<ProOptions,'fov'|'aperture'|'focusDistance'>{
  const f=scalar(o.focalLengthMm,1,1200), h=scalar(o.sensorHeightMm??24,1,120)
  const fov=scalar(360/Math.PI*Math.atan(h/(2*f)),5,130)
  if(o.fNumber===undefined){
    if(o.focusDistance!==undefined)throw Error('lighting04: focusDistance needs fNumber')
    return {fov,aperture:0}
  }
  const focusDistance=scalar(o.focusDistance!,f/1000+1e-6,1e7)
  return {fov,aperture:f/(2000*scalar(o.fNumber,.5,128)),focusDistance}
}
export function rigAnchor(scene:ScenePacket):Anchor {
  const stage=new Stage()
  try{
    stage.set(scene)
    const box=stage.extents
    if(box.isEmpty())throw Error('lighting04: scene has no visible geometry')
    return {center:box.getCenter(new Vector3()).toArray(),radius:scalar(box.getSize(new Vector3()).length()/2,1e-7,1e10)}
  }finally{stage.clear()}
}
// Positions and half widths in subject radii. Half axes are aimed at the subject;
// radiance and angular size are invariant under global similarity transforms.
type Panel=[V3,number,number,V3]
type Rig={panels:[Panel,Panel,Panel],floor:V3,top:V3,bottom:V3,ev:number}
const rigs:Record<StudioPreset,Rig>={
  porcelain:{panels:[
    [[-1.5,2,1.8],1.18,.77,[11.7,10.9,10.2]],
    [[1.85,.67,1.33],.58,.95,[3.15,3.65,4.32]],
    [[.7,1.45,-1.88],1.26,.29,[10.1,11.2,13.2]]
  ],floor:[.125,.155,.18],top:[.29,.33,.39],bottom:[.061,.055,.049],ev:-.45},
  nocturne:{panels:[
    [[-1.5,1.45,1.8],.5,1.02,[11.8,9.3,7]],
    [[1.98,.39,.9],.39,.85,[2,3.4,5.5]],
    [[.17,1.6,-1.45],1.28,.16,[14,18,25]]
  ],floor:[.028,.04,.061],top:[.107,.148,.214],bottom:[.012,.014,.025],ev:-.15},
  gallery:{panels:[
    [[-.94,1.75,2.12],1.17,.7,[10.3,10.3,10.3]],
    [[1.4,.37,1.45],.56,.97,[3.2,3.2,3.2]],
    [[.15,1.9,-1.9],1.15,.3,[9,9,9]]
  ],floor:[.22,.22,.22],top:[.31,.31,.31],bottom:[.075,.075,.075],ev:-.4},
  north:{panels:[
    [[-1.97,1.18,1.63],.96,1.31,[5.5,6.4,7.5]],
    [[1.85,.32,1.64],.94,1,[1.83,1.59,1.23]],
    [[.44,1.9,-1.5],1.15,.48,[4.6,5.5,6.7]]
  ],floor:[.16,.14,.11],top:[.42,.48,.58],bottom:[.13,.09,.064],ev:-.38}
}
export function studioRig(anchor:Anchor,c:StudioControls={}):ProOptions {
  const center=new Vector3(...triple(anchor.center,-1e12,1e12))
  const radius=scalar(anchor.radius,1e-7,1e10)
  const name=c.rig??'porcelain'
  if(!Object.hasOwn(rigs,name))throw Error('lighting04: unknown studio rig')
  if(c.tone!==undefined&&c.tone!=='filmic'&&c.tone!=='neutral')throw Error('lighting04: invalid tone curve')
  for(const opt of [c.transparent,c.floor])if(opt!==undefined&&typeof opt!=='boolean')throw Error('lighting04: expected boolean')
  const rig=rigs[name],yaw=scalar(c.yaw??0,-3600,3600)*Math.PI/180,soft=scalar(c.softness??1,.4,1.7)
  const stops=triple(c.stops??[0,0,0],-6,4),up=new Vector3(0,1,0)
  const lights=rig.panels.map(([offset,w,h,rgb],i):RectLight=>{
    const delta=new Vector3(...offset).applyAxisAngle(up,yaw)
    const u=new Vector3().crossVectors(up,delta).normalize()
    const v=new Vector3().crossVectors(delta,u).normalize()
    const color=rgb.map(x=>x*2**stops[i]/(soft*soft)) as V3
    return { center:delta.multiplyScalar(radius).add(center).toArray(),u:u.multiplyScalar(radius*w*soft).toArray(),v:v.multiplyScalar(radius*h*soft).toArray(),color }
  })
  const transparent=c.transparent??false
  return {lights,floor:c.floor??!transparent,floorColor:[...rig.floor],top:[...rig.top],bottom:[...rig.bottom],
    tone:c.tone??'filmic',exposure:scalar(c.exposure??rig.ev,-8,8),transparent,
    whiteBalance:triple(c.whiteBalance??[1,1,1],.125,8)}
}
export function lightsFor(scene:ScenePacket,controls:StudioControls={}):ProOptions {
  return studioRig(controls.anchor??rigAnchor(scene),controls)
}
