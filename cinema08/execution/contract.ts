/** Veltris cinematic FX contract. CPU, Y-up metres, row-major pixels from upper left.
 * Camera depth is linear positive view distance, +Infinity at sky. A ray is a
 * normalized world vector through the supplied continuous pixel coordinate.
 * RGBA is straight, sRGB; matte is linear coverage. Compositors work in linear.
 */
import type {ViewObject, MeshData, Surface} from '../../viewport/contracts'
import {fraction, integer, requireThat} from '../../cinema07/editorial/clock'
export const FX_VERSION='veltris.fx08/1' as const
export type V3=[number,number,number]
export type FXContext={
 frame:number; fps:number; seconds:number; width:number; height:number; seed:number
 quality:'preview'|'premium'; variant:'before'|'after'; revision:number
 camera:string; wind:V3; event:number
 project?:(world:V3)=>V3|null; ray?:(x:number,y:number)=>V3; depth?:Float32Array
 lantern?:V3; cameraPosition?:V3
}
export type FXLayer={
 id:string; rgba?:Uint8Array; depth?:Float32Array; matte?:Uint8Array
 additions?:{objects:ViewObject[];meshes:MeshData[];materials:Surface[]}
}
export function fxTime(frame:number,fps:number) {
 return fraction(integer(frame,'global frame'),integer(fps,'fps',1,240))
}
export function checkFX(c:FXContext){
 const {n,d}=fxTime(c.frame,c.fps)
 requireThat(c.seconds===n/d,'use exact global frame/fps seconds')
 integer(c.width,'width',1,4096);integer(c.height,'height',1,4096)
 requireThat(c.width*c.height<=8388608 && (!c.depth||c.depth.length===c.width*c.height),'invalid depth or extent')
 integer(c.seed,'seed',-2147483648,4294967295);integer(c.revision,'revision')
 requireThat(c.wind.length===3&&c.wind.every(Number.isFinite)&&Number.isFinite(c.event),'invalid wind or event')
 requireThat(['preview','premium'].includes(c.quality)&&['before','after'].includes(c.variant)&&!!c.camera,'invalid profile')
 return c
}
export type {ViewObject,MeshData,Surface}
