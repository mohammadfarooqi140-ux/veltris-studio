/** Read-only posed packet for Project 06 delivery studies. A 05 source is
 * not upgraded by this call: rebuild natively in a new directory instead. */
import type {Scene} from '../app/contracts'
import {sampleHarbour05} from '../world05'
import {surface} from '../simulation/waves'
/** Skinning intentionally clears rest normals. Recompute only for indexed
 * dynamic surfaces that need them. Weather meshes have their own normals. */
export function normalPose(pose:Scene):Scene{
  return {...pose,meshes:pose.meshes.map(m=>m.metadata?.dynamic_surface&&!m.normals?.length
    ?{...m,normals:surface(m,m.positions).normals!}:m)}
}
export function sampleDelivery(scene:Scene,time:number){
  return normalPose(sampleHarbour05(scene,time))
}
