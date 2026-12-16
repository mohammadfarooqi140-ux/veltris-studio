/** Camera and reusable clean-plate render for Project 08. CPU Three geometry
 * only. The bind packet is a verified native reopen of the locally generated sample. */
import { Matrix4, Vector3 } from 'three'
import type { MeshData, ScenePacket, Surface, Vec3, ViewObject } from '../viewport/contracts'
import { RasterWorker } from '../cinema07/render/raster'
import { study, sample } from '../cinema07/editorial'
import { sceneAt } from '../cinema07/study'
import { sha256 } from '../cinema07/study'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { location } from '../headless/engine'

export const eventSeconds = 4.3
export const frames = 240
export const sourceTime = Object.freeze({fps:30,start:0,end:frames,sampleRate:48000})
export const production = study(30)
export type SceneAddition={objects:ViewObject[];meshes:MeshData[];materials:Surface[]}
type Raster=ReturnType<RasterWorker['draw']>
const plateWorker=new RasterWorker()
const layerWorker=new RasterWorker()
let checked: {native:string;packet:string} | undefined

/** Build locally via bun cinema07/study.ts build. Refuse stale or mixed local outputs. */
export function verifyBind(){
  if(checked)return checked
  const folder=join(location,'cinema07','evidence')
  const receipt=JSON.parse(readFileSync(join(folder,'Native Receipt.json'),'utf8'))
  const native=sha256(readFileSync(join(folder,'The Answering Light.veltris.json')))
  const packet=sha256(readFileSync(join(location,'.build','cinema07-study-packet.json')))
  if(receipt.schema!=='veltris.cinema07.study-receipt/v1'||receipt.nativeReopened!==true||
     native!==receipt.nativeSha256||packet!==receipt.packetSha256)
    throw Error('Local study mismatch. Verify the study build and reopen the matching native control.')
  return checked={native,packet}
}
export function cameraTake(frame:number,width:number,height:number){
  if(!Number.isSafeInteger(frame)||frame<0||frame>=frames||!Number.isFinite(width*height)||width<32||height<32)
    throw RangeError('Expected supported absolute frame and dimensions')
  const record=sample(production,frame),{seconds,shot}=record
  // Let the wake enter from the left; versions share precisely the same shot track.
  const zoom=shot.zoom*(shot.camera==='grip'?.63:1)
  const offset=[...shot.offset] as Vec3
  if(shot.camera==='grip'){offset[0]-=width<height?.84:.68;offset[1]-=.29}
  return {record,seconds,camera:shot.camera,zoom,offset}
}
export function projection(raw:Pick<Raster,'cameraMatrix'|'projection'>,w:number,h:number){
  const world=new Matrix4().fromArray(raw.cameraMatrix)
  const view=world.clone().invert(),projection=new Matrix4().fromArray(raw.projection),inverseProj=projection.clone().invert()
  const eye=new Vector3().setFromMatrixPosition(world)
  const cameraPosition=eye.toArray() as Vec3
  return {
    cameraPosition,
    project(p:Vec3):Vec3|null{
      const camera=new Vector3(...p).applyMatrix4(view)
      const z=-camera.z
      if(z<=0)return null
      const ndc=camera.applyMatrix4(projection)
      return [(ndc.x*.5+.5)*w,(.5-.5*ndc.y)*h,z]
    },
    ray(x:number,y:number):Vec3{
      return new Vector3(2*x/w-1,1-2*y/h,1).applyMatrix4(inverseProj)
        .applyMatrix4(world).sub(eye).normalize().toArray() as Vec3
    }
  }
}

export function stableScene(frame:number,width:number,height:number,replaceWater=false){
  verifyBind()
  const take=cameraTake(frame,width,height)
  const source=sceneAt(take.seconds,width/height,take.camera,take.offset,take.zoom)
  if(!replaceWater)return source
  const hidden=new Set(['watch07_water','watch07_wake','watch07_foam','watch07_ridge0','watch07_ridge1'])
  return {...source,objects:source.objects.map(o=>hidden.has(o.id)?{...o,visible:false}:o)}
}

export function basePlate(frame:number,width:number,height:number,detail:'preview'|'premium',options?:{cancelled?:()=>boolean;replaceWater?:boolean}){
  const scene=stableScene(frame,width,height,options?.replaceWater)
  const take=cameraTake(frame,width,height)
  const rendered=plateWorker.draw(scene,width,height,{quality:detail==='premium'?'final':'draft',cameraId:take.camera,cancelled:options?.cancelled})
  return {...rendered,scene,take,quality:detail}
}
export function makeLayerScene(source:ScenePacket,additions:SceneAddition[]):ScenePacket{
  const obj=source.objects.filter(o=>o.kind==='camera'||o.kind==='light')
  const ids=new Set(obj.map(o=>o.id)),m=new Map<string,MeshData>(),paints=new Map<string,Surface>()
  for(const a of additions){
    for(const o of a.objects){
      if(ids.has(o.id)||o.kind==='camera'||o.kind==='light')throw Error('Effect cannot replace another object or approved camera/light: '+o.id)
      ids.add(o.id);obj.push(o)
    }
    for(const g of a.meshes){if(m.has(g.id))throw Error('Duplicate effect geometry '+g.id);m.set(g.id,g)}
    for(const s of a.materials){if(paints.has(s.id))throw Error('Duplicate effect material '+s.id);paints.set(s.id,s)}
  }
  for(const o of obj){
    if(o.parent_id&&!ids.has(o.parent_id))throw Error('Effect parent missing: '+o.parent_id)
    if(o.mesh_id&&!m.has(o.mesh_id))throw Error('Effect mesh missing: '+o.mesh_id)
    if(o.material_id&&!paints.has(o.material_id))throw Error('Effect material missing: '+o.material_id)
  }
  return {...source,id:source.id+'-fx08',objects:obj,meshes:[...m.values()],materials:[...paints.values()]}
}
export function rasterAdditions(source:ScenePacket,additions:SceneAddition[],width:number,height:number,premium=false,cancelled?:()=>boolean){
  if(!additions.some(a=>a.objects.some(o=>!!o.mesh_id&&o.visible!==false)))return undefined
  return layerWorker.draw(makeLayerScene(source,additions),width,height,{quality:premium?'final':'draft',transparent:true,cancelled})
}
export function laneRelease(){plateWorker.clear();layerWorker.clear()}
