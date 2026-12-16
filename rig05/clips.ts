import {Quaternion,Vector3} from 'three';
import type {Clip,Track,V} from '../animation/runtime';
import {sides,sub,round,check,type Skeleton} from './model';
import {face,tracks,type Face} from './face';
import {constrain,quat,xyz,fingers,type Pose} from './pose';

function corrective(s:Skeleton,key:string,source:Track,axis?:Vector3):Track{
  const keys=source.keys.map(({time,value})=>{
    const q=quat(value);
    let v:V;
    if(key==='drape'){
      const lift=Math.max(0,-value[0]);
      const amount=Math.min(1,lift/.6);
      v=[-lift*(.80+.17*amount),value[1]*amount*.24,value[2]*amount*.52];
    }else if(axis){
      // Project wrist rotation onto the bind forearm, ignoring flexion/deviation.
      const along=q.x*axis.x+q.y*axis.y+q.z*axis.z;
      const twist=new Quaternion(axis.x*along,axis.y*along,axis.z*along,q.w);
      if(twist.lengthSq()<1e-12)twist.identity();
      v=xyz(new Quaternion().slerp(twist.normalize(),.71));
    }else{
      // The support is a child of the hinge. Counterrotate half the angle.
      v=xyz(new Quaternion().slerp(q.invert(),.5));
    }
    return {time,value:constrain(s,key,v).map(round) as V};
  });
  // Bounded linear key reduction. Preserve endpoints; never discard step changes.
  if(source.interpolation==='linear'&&keys.length>2){
    const keep=new Set([0,keys.length-1]),todo=[[0,keys.length-1]];
    while(todo.length){
      const [a,b]=todo.pop()!,u=keys[a],v=keys[b];let best=.0065,index=-1;
      for(let i=a+1;i<b;i++){
        const t=(keys[i].time-u.time)/(v.time-u.time);
        const e=Math.max(...keys[i].value.map((x,k)=>Math.abs(x-u.value[k]-(v.value[k]-u.value[k])*t)));
        if(e>best){best=e;index=i}
      }
      if(index>=0){keep.add(index);todo.push([a,index],[index,b])}
    }
    return {...source,target:s.id+'.'+key,keys:keys.filter((_,i)=>keep.has(i))};
  }
  return {...source,target:s.id+'.'+key,keys};
}
function delivery(s:Skeleton){
  const look:V=[0,1.27,1.55];
  const f:[number,Face][]=[
    [0,{}],[.51,{}],[.58,{blink:1}],[.72,{}],[1.62,{}],[2.03,{gaze:look}],
    [2.85,{gaze:look,brow:-.33}],[3.31,{gaze:look,brow:-.55}],
    [3.64,{gaze:look,brow:-.68,open:.32,blink:.13}],[4.11,{brow:-.31,open:.22}],
    [4.72,{brow:-.16}],[4.82,{blink:1}],[4.95,{brow:-.14}],
    [5.78,{gaze:look,brow:-.15}],[6.74,{gaze:look,brow:-.42,open:.25}],
    [7.09,{gaze:look,open:.15}],[7.31,{blink:1}],[7.45,{smile:.32}],
    [7.78,{smile:.83,brow:.2,gaze:[.4,1.7,2]}],[8,{smile:.65,brow:.16,gaze:[.4,1.7,2]}]
  ];
  // Start extension just before the sweep across the near corner. The grip
  // target and the entire loaded transfer remain unchanged.
  const grip=(t:number):Pose=>{
    const out:Pose={};
    for(const side of sides){
      const sign=side==='L'?1:-1;
      for(const d of ['index','middle','ring','pinky']){
        out[d+side]={rotation:[0,0,sign*.09*t]};
        out[d+'Mid'+side]={rotation:[0,0,sign*.055*t]};
      }
      out['thumb'+side]={rotation:[-.12*t,sign*.23*t,sign*.18*t]};
    }
    return out;
  };
  return [...tracks(s,f.map(([t,v])=>[t,face(s,v)])),
    ...tracks(s,[[0,grip(0)],[2.965,grip(0)],[3.14,grip(1)],[7.36,grip(1)],[7.5,grip(0)],[8,grip(0)]])];
}
/** Do not overwrite an animator's existing controls. Re-run from the original
 * unenhanced clip after editing limb motion, not a previously baked clip. */
export function enhanceClip(s:Skeleton,c:Clip):Clip{
  const extra:Track[]=[];
  for(const side of sides){
    for(const [base,name] of [['elbow','armFold'],['shin','kneeFold'],['hand','twist']]){
      const src=c.tracks.find(t=>t.channel==='rotation'&&t.target===s.id+'.'+base+side);
      if(!src)continue;
      const axis=base==='hand'?new Vector3(...sub(s.anchors['hand'+side],s.anchors['elbow'+side])).normalize():undefined;
      const t=corrective(s,name+side,src,axis);
      if(t.keys.some(k=>k.value.some(v=>v!==0)))extra.push(t);
    }
  }
  const thigh=c.tracks.find(t=>t.channel==='rotation'&&t.target===s.id+'.thighL');
  if(thigh)extra.push(corrective(s,'drape',thigh));
  if(c.id==='p05_delivery'){
    check(Math.abs(c.duration-8)<1e-6,'delivery cues require the 8 second action');
    extra.push(...delivery(s));
  }
  return {...c,tracks:[...c.tracks,...extra.filter(t=>!c.tracks.some(o=>o.target===t.target&&o.channel===t.channel))]};
}
export function stressClip(s:Skeleton):Clip {
  const rest:Pose={...fingers(s,'L',0),...fingers(s,'R',0)},peak:Pose={...fingers(s,'L',.87),...fingers(s,'R',.83)};
  for(const side of sides){
    const left=side==='L',sign=left?1:-1;
    const put=(n:string,v:V)=>{
      rest[n+side]={rotation:[0,0,0]};peak[n+side]={rotation:v};
    };
    put('clavicle',[0,-sign*.14,sign*.14]);
    put('arm',[left?.52:-.38,0,sign*.47]);
    put('elbow',[left?-2.32:-1.36,0,0]);
    put('hand',[.09,sign*1.1,0]);
    if(left){put('thigh',[-1.65,0,.12]);put('shin',[2.38,0,0]);put('foot',[-.54,0,0])}
  }
  return enhanceClip(s,{id:'p05_bend',name:'Elbow, knee and wrist limits',duration:2.1,loop:false,
    tracks:tracks(s,[[0,rest],[.85,peak],[1.25,peak],[2.1,rest]])});
}
