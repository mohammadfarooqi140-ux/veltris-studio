/** Contact-aware editorial curves, in seconds. All solvers evaluate arbitrary
 * time directly, including frame stepping backwards. They never depend on dt. */
import {Euler,Quaternion,Vector3} from 'three';
import type {V} from '../animation/runtime';
export const clamp=(v:number,lo=0,hi=1)=>Math.max(lo,Math.min(v,hi));
export const mix=(x:number,y:number,w:number)=>x+(y-x)*w;
export const unit=(x:number,a:number,b:number)=>clamp((x-a)/(b-a));
export function ramp(t:number,a=0,b=1){const v=unit(t,a,b);return v*v*(3-2*v)}
export function travel(t:number,length:number){
  // Integrated trapezoidal velocity, soften the first and final stride.
  const x=clamp(t,0,length);
  return (x<1?.5*x*x:x>length-1?length-1-.5*(length-x)**2:x-.5)/(length-1);
}
export const hump=(x:number)=>Math.sin(Math.PI*clamp(x))**2;
export const vec=(p:V)=>new Vector3(...p);
export const v=(x=0,y=0,z=0)=>new Vector3(x,y,z);
export const xyz=(x=0,y=0,z=0)=>new Quaternion().setFromEuler(new Euler(x,y,z,'XYZ'));
export const angles=(q:Quaternion):V=>{
  const e=new Euler().setFromQuaternion(q,'XYZ');return [e.x,e.y,e.z]
};
export const relative=(parent:Quaternion,world:Quaternion)=>parent.clone().invert().multiply(world);
export const sum=(a:Vector3,b:Vector3)=>a.clone().add(b);
export const dif=(a:Vector3,b:Vector3)=>a.clone().sub(b);
export const rotate=(p:Vector3,q:Quaternion)=>p.clone().applyQuaternion(q);
export function bend(a:Vector3,b:Vector3,source:Vector3,goal:Vector3,pole:Vector3) {
  // a,b are the actual *bind* vectors, not just lengths. The pole is a
  // direction (e.g. the kneecap faces +Z), projected off the reach axis.
  const upper=a.length(),lower=b.length(),axis=dif(goal,source);
  const d=axis.length();
  if(!(d>1e-6&&upper>1e-6&&lower>1e-6))throw RangeError('Degenerate limb');
  axis.divideScalar(d);
  const r=clamp(d,Math.abs(upper-lower)+1e-6,upper+lower-1e-6);
  const axial=(r*r+upper*upper-lower*lower)/(2*r);
  const perpendicular=pole.clone().addScaledVector(axis,-pole.dot(axis));
  if(perpendicular.lengthSq()<1e-9)throw RangeError('Pole parallel to limb');
  const u=axis.clone().multiplyScalar(axial)
      .addScaledVector(perpendicular.normalize(),Math.sqrt(Math.max(0,upper*upper-axial*axial)));
  const w=axis.multiplyScalar(r).sub(u);
  const q1=new Quaternion().setFromUnitVectors(a.clone().normalize(),u.normalize());
  const q2=new Quaternion().setFromUnitVectors(b.clone().normalize(),w.normalize());
  return {q1,q2,miss:Math.abs(r-d)};
}
/** Scalar Hermite interpolation, with slopes in world units / second. */
export function curve(keys:readonly (readonly [number,number,number?])[],t:number){
  if(!keys.length||keys.length>64||!Number.isFinite(t))throw RangeError('Invalid curve');
  for(let i=0;i<keys.length;i++){
    if(!keys[i].every(Number.isFinite)||i&&keys[i-1][0]>=keys[i][0])
      throw RangeError('Require ordered finite curve knots');
  }
  const i=keys.findIndex(k=>k[0]>=t);
  if(i<0)return keys[keys.length-1][1]; if(!i)return keys[0][1];
  const [a,p,v=0]=keys[i-1],[b,q,w=0]=keys[i],s=(t-a)/(b-a);
  return mix(p,q,ramp(s))+(b-a)*s*(s-1)*((s-1)*v+s*w);
}
