import type {Clip, Key, Track, V} from './runtime';
import {round,sides} from './marin';
const TAU=2*Math.PI;
const clamp=(v:number)=>Math.max(0,Math.min(1,v));
const ease=(v:number)=>clamp(v)**2*(3-2*clamp(v));
const turn=(z:number):V=>[0,0,z];
type Pose=Record<string,V>;
function sequence(id:string,name:string,duration:number,loop:boolean,samples:number,sampler:(t:number)=>Pose):Clip {
  const byId=new Map<string,Track>();
  for(let frame=0;frame<=samples;frame++){
    const time=round(duration*frame/samples), pose=sampler(duration*frame/samples);
    for(const [key,val] of Object.entries(pose)){
      const [node,channel='rotation']=key.split(':');
      if(!byId.has(key))byId.set(key,{target:'marin.'+node,channel:channel as Track['channel'],interpolation:'linear',keys:[]});
      byId.get(key)!.keys.push({time,value:val.map(round) as V});
    }
  }
  for(const track of byId.values()){
    // Discard only linearly redundant interior keys; retain time endpoints.
    const keep:Key[]=[];
    for(const c of track.keys) {
      while(keep.length>1){
        const a=keep[keep.length-2],b=keep.at(-1)!;
        const t=(b.time-a.time)/(c.time-a.time);
        if(c.value.some((_,i)=>Math.abs(b.value[i]-(a.value[i]+t*(c.value[i]-a.value[i])))>1.1e-6))break;
        keep.pop();
      }
      keep.push(c);
    }
    track.keys=keep;
  }
  return {id,name,duration,loop,tracks:[...byId.values()]};
}
// Planar two-link IK; knee bends toward +X, elbow uses the opposite branch.
export function solveTwoLink(dx:number,dy:number,a=.438,b=.416,branch=1){
  const d=Math.hypot(dx,dy);
  if(!Number.isFinite(d)||a<=0||b<=0||d<1e-7||!Number.isFinite(a+b)||Math.abs(branch)!==1)
    throw RangeError('Invalid two-bone target');
  const r=Math.min(a+b,Math.max(Math.abs(a-b)+1e-9,d));
  const upper=Math.atan2(dx,-dy)+branch*Math.acos(Math.max(-1,Math.min(1,(a*a+r*r-b*b)/(2*a*r))));
  const lower=-branch*Math.acos(Math.max(-1,Math.min(1,(r*r-a*a-b*b)/(2*a*b))));
  return {upper,lower,clamped:Math.abs(d-r)>1e-6};
}
function leg(p:Pose,s:string,dx:number,dy:number,pitch=0){
  const {upper,lower,clamped}=solveTwoLink(dx,dy);
  if(clamped)throw Error('Unreachable gait target '+s+' '+JSON.stringify([dx,dy]));
  p['thigh'+s]=turn(upper);
  p['shin'+s]=turn(lower);
  p['foot'+s]=turn(-upper-lower+pitch);
}
export function travel(run=false){
  const period=run?.64:1, speed=run?1.8:.8, stance=run?.375:.5;
  const stride=speed*period,duration=run?period*4:8;
  return sequence(run?'run':'walk',run?'Run along quay':'Cross the quay',duration,false,run?128:256,t=>{
    const c=t/period,angle=c*TAU;
    const hips=(run?.874:.889)+(run?.023:.014)*-Math.cos(2*angle);
    const p:Pose={'path:position':[speed*t,0,0],'hips:position':[0,hips,0],
      chest:[.022*Math.sin(angle),-.113*Math.cos(angle),run?-.185:-.041],
      head:[0,.065*Math.cos(angle),run?.13:.033]};
    for(const s of sides){
      const phase=(c+(s==='L'?0:.5))%1, u=clamp((phase-stance)/(1-stance));
      const swing=Math.sin(Math.PI*u)**2;
      const dx=stride*(stance/2-phase+ease(u)),lift=(run?.195:.108)*swing;
      leg(p,s,dx,.082+lift-hips,-.18*swing*Math.sin(TAU*u));
      const a=TAU*phase;
      p['arm'+s]=[0,0,-.24-(run?.54:.34)*Math.cos(a)];
      p['elbow'+s]=turn((run?1.08:.43)-.13*Math.cos(a-.38));
    }
    return p;
  });
}
function breathe(t:number):Pose {
  const breath=Math.sin(t*TAU/4);
  return {'chest:scale':[1+.04*breath,1+.014*breath,1+.019*breath],chest:[0,.033*breath,-.017],
      armL:[.047,0,-.115],armR:[-.047,0,-.13],elbowL:turn(.29),elbowR:turn(.34),
      head:[0,.085*breath,.019*breath],jaw:turn(-.025*(1+breath))};
}
export function harbourClips():Clip[]{
  return [travel(),sequence('idle','Idle - breathing',4,true,32,breathe),travel(true),
    sequence('turn','Turn on the quay',3,false,72,t=>{
      const p=breathe(t),yaw=1.48*ease((t-.25)/2.25);
      p.path=[0,-yaw,0];p.head=[0,-.34*Math.sin(Math.PI*t/3),.025];
      p['hips:position']=[0,.916,0];
      for(const s of sides){
        const cycle=t/1.5+(s==='L'?0:.5), swing=clamp(((cycle%1)-.5)*2);
        leg(p,s,0,.082-.916+.075*Math.sin(Math.PI*swing)**2);
      }
      return p;
    }),
    sequence('reach','Reach towards cargo',3,false,48,t=>{
      const w=ease(t/.95)*ease((3-t)/.9);
      return {...breathe(t),armR:turn(-.12+1.44*w),elbowR:turn(.33+.172*w),handR:turn(.14*w),
        head:[0,-.34*w,-.086*w],chest:[0,.06*w,-.093*w]};
    }),
    sequence('look','Follow the ship',4,true,56,t=>{
      const w=ease((t-.5)/1.1)*ease((3.75-t)/1.2);
      return {...breathe(t),head:[.025*w,-.956*w,.18*w],chest:[0,-.34*w,-.017],
        'brow:position':[.094,.138+.006*w,0]};
    })];
}
export function stairClip(){
  // Four rises and a closing step. Lift before crossing the riser, then plant.
  return sequence('stairs','Climb stone steps',4,false,160,t=>{
    const step=t/.8;
    const feet=sides.map(s=>{
      let x=0,y=0;
      for(let i=s==='L'?0:1;i<5;i+=2){
        const progress=clamp(step-i), number=Math.min(i+1,4);
        x+=ease((progress-.16)/.7)*(.4*number-x);
        y+=ease(progress/.68)*(.15*number-y)+.102*Math.sin(Math.PI*progress)**2;
      }
      return [x,y];
    });
    const x=(feet[0][0]+feet[1][0])/2, y=Math.min(feet[0][1],feet[1][1]);
    const p:Pose={'path:position':[x,y,0],'hips:position':[0,.886,0],chest:[0,.06*Math.sin(Math.PI*step),-.13],head:turn(-.075)};
    for(const [i,s] of sides.entries()){
      const dx=feet[i][0]-x;
      leg(p,s,dx,feet[i][1]+.082-y-.886);
      p['arm'+s]=turn(-.28-1.3*dx);p['elbow'+s]=turn(.55);
    }
    return p;
  });
}
export function pickupClip(){
  return sequence('pickup','Lift the sealed parcel',3,false,90,t=>{
    const phase=ease(t/.95);
    const lift=ease((t-1.12)/1.3);
    // Lift the fingers clear of the case, then close over the handle.
    const dx=.421*phase-.122*lift,dy=-.529+.31*ease(t/.55)+.08*Math.sin(phase*Math.PI)+.182*lift;
    const {upper,lower,clamped}=solveTwoLink(dx,dy,.292,.237,-1);
    // Target is a right wrist contact, with the object carried just below it.
    if(clamped)throw Error('Parcel unreachable');
    return {armR:turn(upper),elbowR:turn(lower),handR:turn(-upper-lower),
      head:[0,-.216*phase,-.29*phase+.27*lift],
      'parcel:position':[.421-.122*lift,1.017+.182*lift,.202]};
  });
}
