/** Deterministic plan-space constraints. All units are metres, seconds and radians.
 * Program evaluation is pure: compile any DAG to native, editable keys. */
import {solveTwoLink} from '../animation/actions';
import {sampleTrack,type Animation,type Clip,type Track,type V} from '../animation/runtime';
import {valid,fields,integer,identifier,label,vec,num,round,checkBudget} from './common';
type Axis='x'|'y'|'z';
type Driver={target:string;driveBy?:string;ratio?:number;phase?:number};
type Oscillator=Driver&{axis?:Axis;base?:V};
export type Part=
  | (Oscillator&{kind:'spin'})
  | (Oscillator&{kind:'rock';amplitude:number})
  | (Oscillator&{kind:'slide';base:V;amplitude:number})
  | (Driver&{kind:'sliderCrank';slider:string;origin:V;radius:number;length:number;line?:number;side?:1|-1})
  | {kind:'follow';target:string;goal:string;offset?:V}
  | {kind:'ik';target:string;elbow:string;origin:V;goal:string;offset?:V;lengths:[number,number];branch?:1|-1};
export type Mechanism={id:string;name?:string;duration:number;fps?:number;turns?:number;phase?:number;loop?:boolean;parts:Part[];tracks?:Track[]};
const TAU=2*Math.PI;
const axes={x:0,y:1,z:2};
const turn=(a:number,prior:number)=>a+TAU*Math.round((prior-a)/TAU);
const zero=():V=>[0,0,0];
const validTurns=(v:number)=>Math.abs(v-Math.round(v))<1e-8;
const plus=(a:V,b:V):V=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]];
const code=(id:string,channel:string)=>id+'#'+channel;
type Compute=(time:number,motor:number)=>void;
type Station={part:Part;after?:string;run:Compute};
export function mechanism(input:Mechanism){
  fields(input,'id name duration fps turns phase loop parts tracks');
  const id=identifier(input.id),name=label(input.name??id);
  const duration=num(input.duration,.01,600,'duration'),fps=integer(input.fps??30,1,120,'fps');
  const steps=Math.ceil(duration*fps),loops=input.loop??true;
  const turns=num(input.turns??1,-100,100,'turns'),phase=num(input.phase??0,-64,64,'phase');
  valid(typeof loops==='boolean'&&steps<=12000,'expected Boolean loop and at most 12000 samples');
  valid(Array.isArray(input.parts)&&input.parts.length<=160,'expected 0..160 parts');
  const tracks:Track[]=[],byKey=new Map<string,Track>(),stations:Station[]=[];
  const owner=new Map<string,Station>(),spin=new Map<string,{a:number;cycles:number}>();
  const fixed=input.tracks??[];
  valid(Array.isArray(fixed)&&fixed.length<=256,'expected at most 256 authored tracks');
  let budget=0;
  function stock(target:string,channel:Track['channel'],mode:Track['interpolation']='linear'){
    const key=code(identifier(target),channel);
    valid(!byKey.has(key),'duplicate output '+key);
    const tr:Track={target,channel,interpolation:mode,keys:[]};tracks.push(tr);byKey.set(key,tr);
    return tr;
  }
  function put(track:Track,t:number,v:V){
    const value=vec(v,'key',track.channel==='rotation'?64:1e6).map(round) as V;
    if(track.channel==='scale')valid(value.every(q=>q>=.01&&q<=100),'invalid scale');
    const prior=track.keys.at(-1);
    valid(t>=0&&t<=duration&&(!prior||Math.fround(t)>Math.fround(prior.time)),'invalid or unordered key time');
    valid(++budget<=24000,'animation key budget exceeded');
    track.keys.push({time:t,value});
  }
  for(const tr of fixed){
    fields(tr,'target channel interpolation keys');
    valid(['position','rotation','scale','target'].includes(tr.channel)&&
      ['linear','step','smooth'].includes(tr.interpolation)&&Array.isArray(tr.keys)&&tr.keys.length>0,'invalid track');
    const out=stock(tr.target,tr.channel,tr.interpolation);
    for(const k of tr.keys){
      fields(k,'time value');put(out,num(k.time,0,duration,'key time'),k.value);
    }
  }
  let maxPinError=0,maxReachError=0;
  const driverFields='kind target phase ratio driveBy';
  for(const p of input.parts){
    const station:Station={part:p,run:()=>{}};
    stations.push(station);
    function output(target:string,ch:'rotation'|'position'){
      const track=stock(target,ch);
      owner.set(code(target,ch),station);return track;
    }
    if(p.kind==='follow'||p.kind==='ik'){
      fields(p,p.kind==='ik'?'kind target elbow origin goal offset lengths branch':'kind target goal offset');
      const goal=code(identifier(p.goal),'position'),offset=vec(p.offset??zero(),'offset');
      station.after=goal;
      const point=(t:number)=>plus(sampleTrack(byKey.get(goal)!,t),offset);
      if(p.kind==='follow'){
        const track=output(p.target,'position');
        station.run=t=>put(track,t,point(t));
      }else{
        const origin=vec(p.origin,'IK origin'),branch=p.branch??1;
        valid((branch===1||branch===-1)&&Array.isArray(p.lengths)&&p.lengths.length===2,'invalid IK configuration');
        const a=num(p.lengths[0],.0001,1e4,'upper length'),b=num(p.lengths[1],.0001,1e4,'lower length');
        const root=output(p.target,'rotation'),joint=output(p.elbow,'rotation');
        let previous=0;
        station.run=t=>{
          const q=point(t),dx=q[0]-origin[0],dy=q[1]-origin[1];
          valid(Math.abs(q[2]-origin[2])<1e-6,'IK target is outside XY plane');
          const ik=solveTwoLink(dx,dy,a,b,branch);
          valid(!ik.clamped,'unreachable IK contact at '+t+' seconds');
          const r=turn(ik.upper,previous),e=ik.lower;previous=r;
          put(root,t,[0,0,r]);put(joint,t,[0,0,e]);
          maxReachError=Math.max(maxReachError,Math.hypot(dx-a*Math.sin(r)-b*Math.sin(r+e),dy+a*Math.cos(r)+b*Math.cos(r+e)));
        };
      }
      continue;
    }
    const ratio=num(p.ratio??1,-100,100,'drive ratio'),offset=num(p.phase??0,-64,64,'phase');
    const driver=p.driveBy;
    if(driver!==undefined)station.after=code(identifier(driver),'rotation');
    const angle=(m:number)=>(driver?spin.get(driver)!.a:m)*ratio+offset;
    if(p.kind==='sliderCrank'){
      fields(p,driverFields+' slider origin radius length line side');
      const [x,y,z]=vec(p.origin,'crank origin'),r=num(p.radius,.0001,1e4,'radius');
      const length=num(p.length,.0001,1e4,'rod length'),line=num(p.line??0,-1e4,1e4,'line'),side=p.side??1;
      valid((side===1||side===-1)&&length>r+Math.abs(line),'rod cannot complete full cycle, or invalid side');
      const pos=output(p.target,'position'),rot=output(p.target,'rotation'),slide=output(p.slider,'position');
      station.run=(t,m)=>{
        const a=angle(m),px=x+r*Math.cos(a),py=y+r*Math.sin(a),dy=y+line-py;
        const dx=side*Math.sqrt(length*length-dy*dy);
        const theta=turn(Math.atan2(dy,dx),side===1?0:Math.PI);
        put(pos,t,[px+dx/2,py+dy/2,z]);put(rot,t,[0,0,theta]);put(slide,t,[px+dx,y+line,z]);
        maxPinError=Math.max(maxPinError,Math.hypot(dx-length*Math.cos(theta),dy-length*Math.sin(theta)));
      };
    }else{
      valid(['spin','rock','slide'].includes(p.kind),'unknown part kind');
      fields(p,driverFields+' axis base'+(p.kind==='spin'?'':' amplitude'));
      const axis=p.axis??(p.kind==='slide'?'x':'z');
      valid(Object.hasOwn(axes,axis),'unknown axis');
      const i=axes[axis],channel=p.kind==='slide'?'position':'rotation';
      valid(p.kind!=='slide'||p.base!==undefined,'supply resting slide position');
      const base=vec(p.base??zero(),'rest transform'),out=output(p.target,channel);
      const magnitude=p.kind==='spin'?0:num(p.amplitude,-1e4,1e4,'amplitude');
      station.run=(t,m)=>{
        const a=angle(m),v:V=[...base];
        if(p.kind==='spin'){
          spin.get(p.target)!.a=a;v[i]+=a;
          // Deliberately keep intermediate keys for predictable quaternion interpolation.
        }else v[i]+=magnitude*Math.sin(a);
        put(out,t,v);
      };
    }
  }
  const queue:Station[]=[],visited=new Set<Station>(),visiting=new Set<Station>();
  function visit(st:Station){
    if(visited.has(st))return;
    valid(!visiting.has(st),'cyclic driver/contact graph');
    visiting.add(st);
    if(st.after){
      const before=owner.get(st.after);
      if(before)visit(before);
      valid(byKey.has(st.after),'missing constraint input '+st.after);
    }
    const p=st.part;
    if(p.kind!=='follow'&&p.kind!=='ik'){
      if(p.driveBy)valid(spin.has(p.driveBy),'driver must be a spin');
      const cycles=(p.driveBy?spin.get(p.driveBy)!.cycles:turns)*(p.ratio??1);
      valid(!loops||validTurns(cycles),'looped mechanism requires integer turns for each driven part');
      valid(Math.abs(cycles)*4<=steps,'undersampled rotation, raise fps or duration');
      if(p.kind==='spin')spin.set(p.target,{a:0,cycles});
    }
    visiting.delete(st);visited.add(st);queue.push(st);
  }
  for(const st of stations)visit(st);
  valid(budget+owner.size*(steps+1)<=24000,'reduce sample count or number of channels');
  for(let i=0;i<=steps;i++){
    const time=i===steps?duration:round(duration*i/steps),a=phase+TAU*turns*(i/steps);
    for(const st of queue)st.run(time,a);
  }
  if(loops)for(const track of tracks){
    const a=track.keys[0].value,b=track.keys.at(-1)!.value;
    valid(a.every((x,i)=>Math.abs(x-b[i])<1e-6||track.channel==='rotation'&&validTurns((x-b[i])/TAU)),
      'loop seam discontinuity '+track.target);
  }
  const clip:Clip={id,name,duration,loop:loops,tracks};
  const animation:Animation={version:1,active:id,rigs:[],clips:[clip]};checkBudget(animation);
  return {clip,animation,report:{id,samples:steps+1,fps:steps/duration,keys:budget,tracks:tracks.length,
    evaluationOrder:queue.map(st=>st.part.target),maxAnalyticPinError:maxPinError,maxAnalyticReachError:maxReachError,
    limits:'Planar constraints at sampled times, not a force solver. Interpolated contacts can drift between samples.'}};
}
