import {Vector3 as Vec,Quaternion as Q,Euler,Matrix4} from 'three';
import type {Clip,V} from '../animation/runtime';
import {check,add,sub,validV,round,type Side,type Skeleton} from './model';

export type Channels={rotation?:V;position?:V};
export type Pose=Record<string,Channels>;
export const zero:V=[0,0,0];
export const quat=(v:V)=>new Q().setFromEuler(new Euler(...v,'XYZ'));
export const xyz=(q:Q)=>new Euler().setFromQuaternion(q,'XYZ').toArray().slice(0,3) as V;
export function joint(s:Skeleton,key:string){
  const i=s.index.get(key);check(i!==undefined,'unknown joint '+key);return s.joints[i];
}
export function constrain(s:Skeleton,key:string,v:V):V{
  check(validV(v),'nonfinite rotation '+key);
  const j=joint(s,key);return v.map((x,i)=>Math.max(j.min[i],Math.min(j.max[i],x))) as V;
}
export function localTransforms(s:Skeleton,p:Pose={},strict=true){
  const out=new Map<string,Matrix4>();
  for(const k of Object.keys(p))check(s.index.has(k),'unknown FK joint '+k);
  for(const {name,parent,local} of s.joints){
    const {rotation=zero,position=local}=p[name]??{};
    check(validV(position),'invalid joint position');
    const value=constrain(s,name,rotation);
    if(strict)check(value.every((v,i)=>v===rotation[i]),'outside rotation limits '+name);
    const m=new Matrix4().makeRotationFromQuaternion(quat(value)).setPosition(...position);
    if(parent)m.premultiply(out.get(parent)!);
    out.set(name,m);
  }
  return out;
}
export function forward(s:Skeleton,p:Pose={},strict=true):Record<string,V>{
  return Object.fromEntries([...localTransforms(s,p,strict)].map(([name,m])=>[name,new Vec().setFromMatrixPosition(m).toArray() as V]));
}
const basis=(ab:Vec,bc:Vec)=>{
  const u=ab.clone().normalize(),n=new Vec().crossVectors(u,bc).normalize();
  check(n.lengthSq()>.9,'singular limb bend');
  return new Matrix4().makeBasis(u,new Vec().crossVectors(n,u),n);
};
/** Two-link IK for a planted ankle or wrist, in actor space (not scene space).
 * Solve the actual rest chain, including built-in elbow flexion and limb splay.
 * Middle joint is a true local X hinge. The pole selects the upper roll.
 * Returns actual error when the target or pole would violate joint constraints.
 */
export function solveLimb(s:Skeleton,limb:'arm'|'leg',side:Side,target:V,pole:V,pose:Pose={}){
  check(validV(target)&&validV(pole),'invalid IK goal or pole');
  const arm=limb==='arm',u=(arm?'arm':'thigh')+side,m=(arm?'elbow':'shin')+side,e=(arm?'hand':'foot')+side;
  const parent=joint(s,u).parent;
  const frame=localTransforms(s,pose).get(parent)!.clone().invert();
  const A=new Vec(...(pose[u]?.position??joint(s,u).local));
  const a=new Vec(...(pose[m]?.position??joint(s,m).local)), b=new Vec(...(pose[e]?.position??joint(s,e).local));
  const aim=new Vec(...target).applyMatrix4(frame).sub(A),h=aim.length();
  check(a.length()>.001&&b.length()>.001,'zero link length');
  if(h<1e-9)aim.copy(a);
  aim.normalize();
  const bend=new Vec(...pole).applyMatrix4(frame).sub(A);
  bend.addScaledVector(aim,-aim.dot(bend));
  const singularPole=bend.length()<1e-6;
  if(singularPole){
    bend.set(0,0,arm?-1:1);
    if(Math.abs(aim.dot(bend))>.98)bend.set(0,1,0);
    bend.addScaledVector(aim,-aim.dot(bend));
  }
  bend.normalize();
  const dot=(h*h-a.lengthSq()-b.lengthSq())/2;
  const C=a.y*b.y+a.z*b.z,S=a.z*b.y-a.y*b.z;
  const radius=Math.hypot(C,S);
  check(radius>1e-8,'chain parallel to hinge axis');
  const theta=Math.acos(Math.max(-1,Math.min(1,(dot-a.x*b.x)/radius)));
  const phase=Math.atan2(S,C),direction=arm?-1:1;
  const flex=phase+direction*Math.max(.0005,theta);
  const hinge=constrain(s,m,[flex,0,0]);
  const bc=b.clone().applyQuaternion(quat(hinge)),d=a.clone().add(bc).length();
  const l=(d*d+a.lengthSq()-b.lengthSq())/(2*d);
  const wantedAB=aim.clone().multiplyScalar(l).addScaledVector(bend,Math.sqrt(Math.max(0,a.lengthSq()-l*l)));
  const wantedBC=aim.clone().multiplyScalar(d).sub(wantedAB);
  const q=new Q().setFromRotationMatrix(basis(wantedAB,wantedBC).multiply(basis(a,bc).transpose()));
  const rot=xyz(q),bounded=constrain(s,u,rot);
  const next:Pose={...pose,[u]:{...pose[u],rotation:bounded},[m]:{...pose[m],rotation:hinge}};
  const fk=forward(s,next),error=Math.hypot(...sub(fk[e],target));
  return {pose:next,actual:fk[e],bend:fk[m],error,singularPole,limited:Math.abs(h-d)>1e-5||bounded.some((v,i)=>v!==rot[i])};
}
export function fingers(s:Skeleton,side:Side,amount:number,spread=0):Pose {
  check(Number.isFinite(amount)&&amount>=0&&amount<=1&&Number.isFinite(spread)&&Math.abs(spread)<=1,'finger control');
  const sign=side==='L'?-1:1,p:Pose={};
  const add=(n:string,v:V)=>{p[n+side]={rotation:constrain(s,n+side,v)}};
  add('thumb',[.34*amount,-.38*sign*amount,.41*sign*amount]);
  add('thumbMid',[.25*amount,0,sign*.60*amount]);
  for(const [i,d] of ['index','middle','ring','pinky'].entries()){
    const a=amount*(.88+.04*i);
    add(d,[(i-1.5)*spread*.12,0,sign*a*.84]);
    add(d+'Mid',[0,0,sign*a*1.33]);
    add(d+'End',[0,0,sign*a*.69]);
  }
  return p;
}
/** Like-for-like bodies only. Rebuild local position keys from the target bind;
 * do not scale the source joint lengths or copy props across identities. */
export function retarget(s:Skeleton,t:Skeleton,c:Clip,options:{carryObjects?:boolean;origin?:V;targetOrigin?:V}={}):Clip {
  for(const j of s.joints)check(joint(t,j.name).parent===j.parent,'incompatible hierarchy');
  const ratio=t.anchors.hips[1]/s.anchors.hips[1];
  const key=(name:string)=>name===s.id?'':name.startsWith(s.id+'.')?name.slice(s.id.length+1):undefined;
  return {...c,tracks:c.tracks.map(track=>{
    const k=key(track.target);
    if(k===undefined||k&&!s.index.has(k)){
      check(options.carryObjects,'unmapped external track '+track.target);
      return structuredClone(track);
    }
    const old=k?joint(s,k).local:options.origin??zero,next=k?joint(t,k).local:options.targetOrigin??zero;
    const scale=k&&k!=='hips'&&Math.hypot(...old)>.00001?Math.hypot(...next)/Math.hypot(...old):ratio;
    return {...track,target:k?t.id+'.'+k:t.id,keys:track.keys.map(({time,value})=>{
      check(validV(value),'invalid retarget key');
      const v=track.channel==='position'?add(next,sub(value,old).map(x=>round(x*scale)) as V):[...value] as V;
      if(k&&track.channel==='rotation')check(constrain(t,k,v).every((x,i)=>x===v[i]),'target range '+k);
      return {time,value:v};
    })};
  })};
}
