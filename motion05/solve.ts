import {harbour05 as site} from '../world05/contract';
import type {V} from '../animation/runtime';
import {blocking,sides,sign,type Action05,type PoseOptions,type Side} from './actions';
import {angles,bend,clamp,dif,mix,relative,rotate,sum,v,vec,xyz} from './curves';
export type Actor05={id:string;anchors:Record<string,V>};
export type Channels=Record<string,V>;
/** Palm marker lies inside the hand. Account for the measured flesh depth. */
export const gripPadding=0.0041;
export const bodyKeys=['hips','spine','chest','head',...sides.flatMap(s=>
  ['arm','elbow','hand','grip','thigh','shin','foot'].map(k=>k+s))];
type Measures=Record<string,ReturnType<typeof v>>;
export function measurements(actor:Actor05):Measures{
  if(!actor||!/^[a-zA-Z][a-zA-Z0-9_.-]{0,28}$/.test(actor.id))throw Error('Invalid actor id');
  const a:Measures={};
  for(const key of bodyKeys){
    const p=actor.anchors[key];
    if(p?.length!==3||!p.every(x=>Number.isFinite(x)&&Math.abs(x)<4))throw Error('Missing or invalid anchor '+key);
    a[key]=vec(p);
  }
  return a;
}
/** Analytic two-bone retargeting recomputes the entire pose on the destination
 * landmarks. Do not copy rotations from a differently proportioned actor. */
export function motionSolver(actor:Actor05,action:Action05,options:PoseOptions={}){
  const a=measurements(actor),id=actor.id;
  const delta=(one:string,two:string)=>dif(a[one],a[two]);
  function limb(s:Side){
    return {thigh:delta('thigh'+s,'hips'),shin:delta('shin'+s,'thigh'+s),foot:delta('foot'+s,'shin'+s),
      shoulder:delta('arm'+s,'chest'),arm:delta('elbow'+s,'arm'+s),forearm:delta('hand'+s,'elbow'+s),
      palm:delta('grip'+s,'hand'+s),ankle:a['foot'+s].y}
  }
  const leg={L:limb('L'),R:limb('R')};
  const span=Math.abs(a.footL.x-a.footR.x)/2;
  const chest=delta('chest','hips');
  if(!(span>.035&&span<.3))throw RangeError('Invalid boot spacing');
  return (t:number)=>{
    const b=blocking(action,t,span,options);
    const root=b.orientation,unroot=root.clone().invert();
    const channels:Channels={};
    const joint=(key:string,q:ReturnType<typeof xyz>)=>{channels[id+'.'+key+':rotation']=angles(q)};
    channels[id+':position']=b.origin.toArray() as V;
    channels[id+':rotation']=angles(root);
    const hipsRotation=xyz(.74*b.lean,0,.66*b.roll);
    const ribRotation=xyz(.26*b.lean,b.twist,.34*b.roll);
    joint('hips',hipsRotation);joint('chest',ribRotation);
    joint('head',xyz(b.headPitch,b.headYaw,-.025*b.swing-.38*b.roll));
    const upper=hipsRotation.clone().multiply(ribRotation);
    const hips=v(b.sway,0,b.hipZ);
    const foot=(s:Side)=>{
      const lower=leg[s];
      const point=rotate(dif(b[s].point,b.origin),unroot);
      point.y+=lower.ankle;
      const off=rotate(lower.thigh,hipsRotation);
      const dx=point.x-off.x-hips.x,dz=point.z-off.z-hips.z;
      const maxReach=lower.shin.length()+lower.foot.length()-.002;
      if(dx*dx+dz*dz>=maxReach*maxReach)throw RangeError('Step exceeds leg span');
      return {point,off,limit:point.y-off.y+Math.sqrt(maxReach*maxReach-dx*dx-dz*dz)};
    };
    const feet={L:foot('L'),R:foot('R')};
    const descent=Math.min(feet.L.point.y-leg.L.ankle,feet.R.point.y-leg.R.ankle);
    const floor=action==='stairs'?0:action==='deck'?0:descent;
    const usual=a.hips.y-.020+b.bob-b.crouch+.0028*b.breath+floor;
    const desired=mix(usual,site.bench.seat+.092,b.sit);
    const ceiling=Math.min(feet.L.limit,feet.R.limit);
    const margin=.020;
    // C1 soft minimum: protect leg reach before the knee locks.
    hips.y=Math.min(desired,ceiling)-margin*.25*clamp(1-Math.abs(desired-ceiling)/margin)**2;
    channels[id+'.hips:position']=hips.toArray() as V;
    const shoulderBase=sum(hips,rotate(chest,hipsRotation));
    let handMiss=0,legMiss=0;
    for(const s of sides){
      const dir=sign(s),limb=leg[s],ankle=feet[s];
      const ahead=action==='turn'?xyz(0,b[s].yaw-b.yaw,0):xyz();
      const kneeDirection=rotate(v(.06*dir,0,1),ahead);
      const k=bend(limb.shin,limb.foot,sum(hips,ankle.off),ankle.point,kneeDirection);
      legMiss=Math.max(legMiss,k.miss);
      joint('thigh'+s,relative(hipsRotation,k.q1));joint('shin'+s,relative(k.q1,k.q2));
      joint('foot'+s,relative(k.q2,ahead));
      // Arms trail the step. Wide approach keeps fingers outside the timber
      // until the wrists turn, then contact constraints take over completely.
      const swing=-dir*b.swing;
      const spread=.045+.15*b.sit+.14*Math.sin(Math.PI*b.reach);
      const arm=xyz(.065+(.36+.19*b.run)*swing-.72*b.sit+.18*b.run,0,spread*dir);
      const elbow=xyz(-.15-.87*b.run+.10*swing-.35*b.sit,0,0);
      const wrist=xyz(-.06-.08*b.swing,0,-.03*dir);
      if(b.reach>0){
        const shoulder=sum(shoulderBase,rotate(limb.shoulder,upper));
        const target=sum(dif(b.cargo,b.origin),v(dir*(site.cargo.size[0]/2+gripPadding),.026));
        const q=xyz(-1.12);
        const wanted=dif(target,rotate(limb.palm,q));
        const reach=bend(limb.arm,limb.forearm,shoulder,wanted,v(.31*dir,-.18,-1));
        if(b.reach>.99999)handMiss=Math.max(handMiss,reach.miss);
        arm.slerp(relative(upper,reach.q1),b.reach);
        elbow.slerp(relative(reach.q1,reach.q2),b.reach);
        wrist.slerp(relative(reach.q2,q),b.reach);
      }
      joint('arm'+s,arm);joint('elbow'+s,elbow);joint('hand'+s,wrist);
    }
    if(action==='delivery'){
      channels[site.cargo.id+':position']=b.cargo.toArray() as V;
      const u=clamp(t/2.5),pan=.5-.5*Math.cos(u*Math.PI);
      // Rotate to profile, clearing the table and the boom. Track from walk to pickup
      // without crossing the axis. Native camera target is independent of root bob.
      channels[site.action.camera+':position']=[b.origin.x+2.74+.41*pan,1.52-.18*pan,b.origin.z+1.8-1.54*pan];
      channels[site.action.camera+':target']=[b.origin.x-.14,.94-.025*pan-.40*b.crouch,b.origin.z+.10];
    }
    for(const p of Object.values(channels))if(!p.every(Number.isFinite))throw Error('Nonfinite motion');
    return {channels,pose:b,legMiss,handMiss};
  }
}
