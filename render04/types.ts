import type { InspectOptions } from '../inspection/setup'
export type V3 = [number, number, number]
export type RectLight = { center: V3; u: V3; v: V3; color: V3 }
export type ProOptions = InspectOptions & {
  preset?: 'draft' | 'balanced' | 'studio'
  spp?: number
  bounces?: number
  /** F-stop correction in powers of two, before the shoulder and sRGB encoding. */
  exposure?: number
  whiteBalance?: V3
  lights?: RectLight[]
  floor?: boolean
  denoise?: boolean
  floorColor?: V3
  top?: V3
  bottom?: V3
  background?: V3
  aperture?: number
  focusDistance?: number
  tone?: 'filmic' | 'neutral'
  env?: { width:number; height:number; rgb:Float32Array }
  timeLimitMs?: number
  seed?: number
  /** One diffuse path continuation (not a full path tracer). */
  indirect?: boolean
  /** Relative sample error, zero for fixed sampling. */
  adaptive?: number
  /** Number of samples to compute between progress callbacks. */
  batch?: number
}
export type ProHooks = {
  /** Opaque lease from newRayControl. Never supplied in scene JSON. */
  stopToken?:string
  cancelled?:()=>boolean
  progress?:(done:number,total:number)=>void
  preview?:(bytes:Buffer,done:number,total:number)=>void
}