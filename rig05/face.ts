import type {V,Clip,Track} from '../animation/runtime';
import type {CorrectiveShape} from '../animation/authoring';
import type {Morph} from '../world/motion';
import {check,round,sub,add,sides,unit,validV,type Actor,type Skeleton} from './model';
import {constrain,joint,localTransforms,zero,type Pose} from './pose';
import {Vector3} from 'three';
export type Face={gaze?:V;blink?:number;smile?:number;brow?:number;open?:number;asymmetry?:number};
export const expressions={
  neutral:{}, alert:{open:.38,brow:.95,asymmetry:.16},
  smile:{smile:1,brow:.18,open:.06,asymmetry:.24},
  strain:{smile:-.48,brow:-.86,open:.16,blink:.23,asymmetry:-.3}
} satisfies Record<string,Face>;
/** gaze is a point in actor space under the supplied parent pose. Set no gaze
 * for a neutral, parallel gaze. Blink and mouth opening use [0,1], others ±1. */
export function face(s:Skeleton,f:Face,pose:Pose={}):Pose {
  const {gaze,blink=0,smile=0,brow=0,open=0,asymmetry=0}=f;
  check([smile,brow,asymmetry].every(x=>Number.isFinite(x)&&Math.abs(x)<=1)&&[blink,open].every(x=>x>=0&&x<=1),'expression range');
  if(gaze)check(validV(gaze),'eye target');
  const inverse=localTransforms(s,pose).get('head')!.clone().invert(),out:Pose={};
  const point=gaze?new Vector3(...gaze).applyMatrix4(inverse).toArray() as V:undefined;
  const scale=s.anchors.eyeL[0]/.033;
  const move=(name:string,offset:V,rotation?:V)=>{
    const position=add(joint(s,name).local,offset.map(v=>round(v*scale)) as V);
    out[name]={position,...(rotation?{rotation:constrain(s,name,rotation)}:{})};
  };
  for(const side of sides){
    const sign=side==='L'?1:-1;
    const [x,y,z]=point?sub(point,joint(s,'eye'+side).local):[0,0,1];
    check(z>1e-4,'gaze behind eye plane: rotate the head first');
    const look=constrain(s,'eye'+side,[-Math.atan2(y,z),Math.atan2(x,Math.hypot(y,z)),0]);
    out['eye'+side]={rotation:look};
    const lid=blink*.77+look[0]*.28*(1-blink);
    out['lid'+side]={rotation:constrain(s,'lid'+side,[lid,0,0])};
    move('brow'+side,[0,.007*brow+.002*asymmetry*sign,0],[0,0,-sign*.14*brow]);
    move('lip'+side,[.004*sign*smile,.008*smile-.005*open+.001*asymmetry*sign,.0005*smile]);
  }
  out.jaw={rotation:[.18*open,0,0]};
  move('upperLip',[0,.0008*open+.0006*smile,0]);
  move('lowerLip',[0,.0003*smile,.001*open]);
  return out;
}
/** Sparse pre-skin cheek lift and labial compression. These are supplementary
 * vertex targets. Main expression channels are native bones and persist. */
export function facialShapes(s:Actor,{smile=0,brow=0}:Face):CorrectiveShape[] {
  check([smile,brow].every(x=>Number.isFinite(x)&&Math.abs(x)<=1),'shape range');
  const k=s.anchors.eyeL[0]/.033;
  const out:CorrectiveShape[]=[];
  for(const p of s.parts){
    if(p.region!=='head')continue;
    const deltas:CorrectiveShape['deltas']=[];
    for(let i=0;i<p.positions.length;i+=3){
      const x=p.positions[i],y=p.positions[i+1],z=p.positions[i+2];
      const [ex,ey,ez]=s.anchors.eyeL;
      const cheek=unit(1-Math.hypot((Math.abs(x)-ex*1.38)/(.037*k),(y-ey+.03*k)/(.03*k),(z-ez)/(.03*k)));
      const temple=unit(1-Math.hypot((Math.abs(x)-ex)/(.034*k),(y-ey-.026*k)/(.022*k),(z-ez)/(.029*k)));
      const amount=(cheek*smile+temple*brow)*k;
      if(Math.abs(amount)>.0001)deltas.push({vertex:i/3,offset:[Math.sign(x)*.001*amount,.0034*amount,.0012*cheek*smile*k]});
    }
    if(deltas.length)out.push({target:p.id,amount:1,deltas});
  }
  return out;
}
export function faceMorphs(a:Actor,keys:[number,Face][]):Morph[]{
  check(keys.length>=2&&keys.length<=48,'require 2 to 48 shape keys');
  const maps=keys.map(([t,f],i)=>{
    check(Number.isFinite(t)&&t>=0&&(!i||Math.fround(t)>Math.fround(keys[i-1][0])),'unordered shape keys');
    return new Map(facialShapes(a,f).map(sh=>[sh.target,sh.deltas]));
  });
  const ids=new Set(maps.flatMap(m=>[...m.keys()]));
  return a.parts.filter(p=>ids.has(p.id)).map(p=>({target:p.id,times:keys.map(k=>k[0]),
    deltas:maps.map(m=>{
      const arr=new Array<number>(p.positions.length).fill(0);
      for(const {vertex,offset} of m.get(p.id)??[])for(let j=0;j<3;j++)arr[3*vertex+j]=offset[j];
      return arr;
    })}));
}
/** Collapse redundant holds without changing interpolation endpoints. */
export function tracks(s:Skeleton,keys:[number,Pose][],interpolation:Track['interpolation']='smooth'):Track[]{
  const channels=new Map<string,Track>();
  keys.forEach(([time,pose],i)=>{
    check(Number.isFinite(time)&&time>=0&&(!i||Math.fround(time)>Math.fround(keys[i-1][0])),'unordered pose keys');
    for(const [name,c] of Object.entries(pose)){
      for(const channel of ['rotation','position'] as const){
        const v=c[channel];if(!v)continue;
        check(validV(v),'invalid pose track');
        const rest=channel==='rotation'?zero:joint(s,name).local;
        const value=channel==='rotation'?constrain(s,name,v):v;
        const k=name+':'+channel;
        let tr=channels.get(k);
        if(!tr){
          tr={target:s.id+'.'+name,channel,interpolation,keys:[]};
          if(i>0)tr.keys.push({time:keys[i-1][0],value:rest});
          channels.set(k,tr);
        }
        tr.keys.push({time,value:value.map(round) as V});
      }
    }
  });
  return [...channels.values()].filter(t=>{
    const name=t.target.slice(s.id.length+1),rest=t.channel==='rotation'?zero:joint(s,name).local;
    const same=(a:V,b:V)=>a.every((v,i)=>v===b[i]);
    t.keys=t.keys.filter(({value},i,all)=>i===0||i===all.length-1||!same(value,all[i-1].value)||!same(value,all[i+1].value));
    return t.keys.some(k=>!same(k.value,rest));
  });
}
export const expressionsStudy:[number,Face][]=[
  [0,{}],[.28,{blink:1}],[.42,{}],[.88,{...expressions.alert,gaze:[.85,1.76,2]}],
  [1.24,{...expressions.alert,gaze:[.85,1.76,2]}],[1.82,expressions.smile],
  [2.25,expressions.smile],[2.62,expressions.strain],[2.95,expressions.strain],[3.4,{}]
];
export function expressionClip(s:Skeleton):Clip{
  return {id:'p05_face',name:'Look, surprise, smile and strain',duration:3.4,loop:false,
    tracks:tracks(s,expressionsStudy.map(([t,f])=>[t,face(s,f)]))};
}
