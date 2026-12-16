/** Physically scaled soft exterior rig. Presets are view intent, not retouching. */
import {strict as assert} from 'node:assert'
import {type Anchor, studioRig} from '../lighting04'
import type {ProOptions, V3, RectLight} from '../render04'
import type {Turning} from '../geometry04'
import {Vector3} from 'three'

export type SunOptions={
  /** degrees around +Y from +Z, positive toward +X */
  azimuth?:number
  elevation?:number
  /** light half-angle in degrees. Small emitters cost more samples. */
  width?:number
  /** multiplicative fill under occluded sky */
  fill?:number
  /** false for scenes that already include ground */
  floor?:boolean
}
export function softExterior(anchor:Anchor,c:SunOptions={}):ProOptions{
  const {azimuth=-34,elevation=41,width=9,fill=1,floor=false}=c
  assert(Number.isFinite(azimuth)&&Math.abs(azimuth)<=3600)
  assert(elevation>=5&&elevation<=85&&width>=2&&width<=24&&fill>=.1&&fill<=3)
  const rig=studioRig(anchor,{rig:'north',floor})
  const radians=Math.PI/180,a=radians*azimuth,e=radians*elevation
  const dir=new Vector3(Math.sin(a)*Math.cos(e),Math.sin(e),Math.cos(a)*Math.cos(e))
  const dist=anchor.radius*7,h=dist*Math.tan(width*radians)
  const point=new Vector3(...anchor.center).addScaledVector(dir,dist)
  const u=new Vector3().crossVectors(new Vector3(0,1,0),dir).normalize()
  const v=new Vector3().crossVectors(dir,u).normalize()
  // Integrated on-axis irradiance for the square panel is held constant
  // under angular-size changes in the worker's centre quadrature.
  const flux=dist*dist/(4*h*h)
  const rgb=(c:V3,t:number):V3=>[c[0]*t,c[1]*t,c[2]*t]
  const sun:RectLight={center:point.toArray(),u:u.multiplyScalar(h).toArray(),v:v.multiplyScalar(h).toArray(),
    color:rgb([2.75,2.42,2.03],flux)}
  const sky=rig.lights![1],edge=rig.lights![2]
  return {...rig,lights:[sun,{...sky,color:rgb(sky.color,.55*fill)},{...edge,color:rgb(edge.color,.57)}],
    top:rgb([.44,.62,.96],fill),bottom:rgb([.24,.235,.212],fill),exposure:-.48,tone:'filmic',denoise:true}
}

/** View-aware, tighter-only angular tessellation of an editable turned part.
 * The source and its minimum side count are untouched; pass the resulting
 * recipe through geometry04.turn to validate topology and vertex budgets.
 */
export function atResolution(source:Turning,projectedDiameter:number,maxDeviation=.35):Turning{
  assert(projectedDiameter>0&&projectedDiameter<=16384&&maxDeviation>=.05&&maxDeviation<=2)
  const radius=Math.max(...source.profile.map(([r])=>r))
  assert(radius>0&&Number.isFinite(radius))
  return {...structuredClone(source),chordError:Math.min(source.chordError??1e4,2*radius*maxDeviation/projectedDiameter)}
}
