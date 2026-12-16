/** Native armature authoring: metres, +X actor left, +Z forward, +Y up.
 * All pivots come from rest landmarks and recompute for each body variant.
 * Track values are local XYZ radians or parent-space metres; never deltas.
 */
import type { Bone, Rig, V } from '../animation/runtime';
import type { Command } from '../animation/marin';
export type Side='L'|'R';
export type Zone={region:string;side?:Side};
export type Part=Zone&{id:string;positions:number[];regions?:(Zone&{start:number;count:number})[]};
export type Anatomy={id:string;commands:Command[];parts:Part[];anchors:Record<string,V>};
export type Joint={name:string;parent:string;local:V;min:V;max:V};
export type Skeleton={id:string;anchors:Record<string,V>;joints:Joint[];index:Map<string,number>};
export type Actor=Skeleton&{rig:Rig;parts:Part[];commands:Command[]};
export const sides=['L','R'] as const;
export const digits=['thumb','index','middle','ring','pinky'] as const;
export const round=(x:number)=>(Math.round(x*1e6)||0)/1e6;
export function sub(a:V,b:V):V{return [a[0]-b[0],a[1]-b[1],a[2]-b[2]]}
export function add(a:V,b:V):V{return [a[0]+b[0],a[1]+b[1],a[2]+b[2]]}
export function lerp(a:V,b:V,t:number):V{return a.map((x,i)=>x+t*(b[i]-x)) as V}
export function check(ok:unknown,msg:string):asserts ok{if(!ok)throw Error('Rig: '+msg)}
export const unit=(n:number)=>Math.max(0,Math.min(1,n));
export function validV(v:V){return Array.isArray(v)&&v.length===3&&v.every(x=>Number.isFinite(x)&&Math.abs(x)<10000)}
export function skeleton({id,anchors}:Pick<Anatomy,'id'|'anchors'>):Skeleton {
  check(/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,68}$/.test(id),'invalid actor id');
  const a:Record<string,V>=Object.assign(Object.create(null),anchors);
  const index=new Map<string,number>(), joints:Joint[]=[];
  const joint=(name:string,parent:string,min:V,max:V,point?:V)=>{
    if(point)a[name]=point;
    check(!index.has(name)&&validV(a[name]),'missing or invalid landmark '+name);
    check(!parent||index.has(parent),'parent order: '+name);
    const local=sub(a[name],parent?a[parent]:[0,0,0]).map(round) as V;
    index.set(name,joints.length);joints.push({name,parent,min,max,local});
  };
  joint('hips','',[-1.6,-6.4,-1.35],[1.6,6.4,1.35]);
  joint('spine','hips',[-.96,-1,-.86],[1.3,1,.86]);
  joint('chest','spine',[-1,-1.3,-1],[1.4,1.3,1]);
  joint('neck','chest',[-.7,-.88,-.65],[.85,.88,.65]);
  joint('head','neck',[-.97,-1.55,-.96],[1.1,1.55,.96]);
  joint('jaw','head',[-.04,-.09,-.04],[.48,.09,.04]);
  for(const n of ['upperLip','lowerLip'])
    joint(n,n==='upperLip'?'head':'jaw',[-.22,-.2,-.2],[.22,.2,.2]);
  for(const s of sides){
    const j=(n:string,p:string,min:V,max:V,v?:V)=>joint(n+s,p,min,max,v);
    const child=(n:string,p:string,min:V,max:V,v?:V)=>j(n,p+s,min,max,v);
    j('lip','head',[-.1,-.1,-.19],[.1,.1,.19]);
    j('eye','head',[-.52,-.7,-.05],[.52,.7,.05]);
    j('lid','head',[-.14,-.09,-.09],[1,.09,.09]);
    j('brow','head',[-.25,-.18,-.35],[.25,.18,.35]);
    j('clavicle','chest',[-.6,-.7,-.6],[.6,.7,.6]);
    child('arm','clavicle',[-2.4,-2.2,-3.13],[1.4,2.2,3.13]);
    child('elbow','arm',[-2.5,-1.55,-1.25],[.35,1.55,1.25]);
    child('hand','elbow',[-1.6,-1.8,-1.6],[1.6,1.8,1.6]);
    child('grip','hand',[0,0,0],[0,0,0]);
    child('armFold','elbow',[-.2,-1.6,-1.6],[1.26,1.6,1.6],a['elbow'+s]);
    child('twist','elbow',[-1,-1.7,-1],[1,1.7,1],a['hand'+s]);
    j('thigh','hips',[-2.2,-1.75,-1.9],[1.3,1.75,1.9]);
    child('shin','thigh',[-.35,-1.3,-1.2],[2.6,1.3,1.2]);
    child('kneeFold','shin',[-1.31,-1.6,-1.6],[.2,1.6,1.6],a['shin'+s]);
    child('foot','shin',[-1.5,-1.2,-1.2],[1.5,1.2,1.2]);
    child('toe','foot',[-1,-.25,-.2],[.65,.25,.2]);
    for(const d of digits){
      const b=a[d+s],t=a[d+'Tip'+s];
      check(validV(b)&&validV(t)&&Math.hypot(...sub(t,b))>.006,'finger landmarks '+d+s);
      child(d,'hand',[-1,-1,-1.6],[1,1,1.6]);
      child(d+'Mid',d,[-.8,-.8,-1.92],[.8,.8,1.92],lerp(b,t,d==='thumb'?.54:.43));
      if(d!=='thumb')child(d+'End',d+'Mid',[-.5,-.5,-1.35],[.5,.5,1.35],lerp(b,t,.75));
    }
    for(const names of [['arm','elbow','hand'],['thigh','shin','foot']]) {
      const [u,m,e]=names.map(n=>a[n+s]);
      check(u[1]>m[1]&&m[1]>e[1]&&Math.min(Math.hypot(...sub(u,m)),Math.hypot(...sub(m,e)))>.07,'degenerate rest chain '+names[0]+s);
    }
  }
  // A loose sash is suspended from the knot; don't rotate the belt with a leg.
  joint('drape','hips',[-2.26,-.45,-.59],[.2,.45,.59],[
    .121*a.thighL[0]/.094,a.hips[1]+.093*(a.neck[1]-a.hips[1])/.519,.111*a.handL[2]/.04
  ]);
  return {id,anchors:a,joints,index};
}
export function nativeBones(s:Skeleton){
  const prefix=s.id+'.';
  const bones:Bone[]=[],commands:Command[]=[];
  for(const {name,parent,local,min,max} of s.joints){
    const id=prefix+name;
    bones.push({id,min,max});
    commands.push({op:'create_object',args:{id,name,kind:'group',parent_id:parent?prefix+parent:s.id,
      position:local,metadata:{role:'joint',landmark:name}}});
  }
  return {bones,commands};
}
