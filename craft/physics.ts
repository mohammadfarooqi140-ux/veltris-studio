/** Position-based linked particles with compliance, anchored animation, analytic
 * surface height and sphere contacts. Not a mission-grade multibody engine. */
import {createHash} from 'node:crypto';
import {sampleTrack,type Clip,type Track,type V,type Key} from '../animation/runtime';
import type {Scene} from '../app/contracts';
import {fields,num,identifier,label,integer,vec,valid,round,bounded,checkBudget} from './common';
export type Particle={target:string;position?:V;velocity?:V;radius:number;mass?:number;bounce?:number;
  drag?:number;buoyancy?:number;trajectory?:Key[]};
export type Link={a:string;b:string;length:number;compliance?:number};
export type Physics={id:string;name?:string;duration:number;fps?:number;gravity?:number;floor?:number;
  wind?:V;iterations?:number;substeps?:number;bodies:Particle[];links?:Link[];
  water?:{level:number;amplitude?:number;frequency?:number}};
type Ball={pos:V;old:V;v:V;radius:number;inverse:number;bounce:number;drag:number;float:number;track:Track;drive?:Track};
type Result={clip:Clip;report:{id:string;samples:number;steps:number;particles:number;constraints:number;maxLinkError:number;
  maxPenetration:number;contacts:number;submergedSteps:number;cached:boolean;key:string;limits:string}};
let last:Result|undefined;
export function clearPhysicsCache(){last=undefined}
const unit=(a:V,b:V)=>{
  const x=b[0]-a[0],y=b[1]-a[1],z=b[2]-a[2],d=Math.hypot(x,y,z);
  return d<1e-9?{d,n:[1,0,0] as V}:{d,n:[x/d,y/d,z/d] as V};
};
export function physics(input:Physics,scene:Scene,signal?:AbortSignal):Result{
  signal?.throwIfAborted();
  fields(input,'id name duration fps gravity floor wind iterations substeps bodies links water');
  const id=identifier(input.id),name=label(input.name??id),duration=num(input.duration,.01,120,'duration');
  const fps=integer(input.fps??30,5,120,'fps'),frames=Math.ceil(fps*duration);
  const n=integer(input.substeps??4,1,12,'substeps'),steps=n*frames,dt=duration/steps;
  const cycles=integer(input.iterations??6,1,20,'iterations');
  const floor=num(input.floor??0,-1e4,1e4,'floor'),g=num(input.gravity??9.81,0,100,'gravity'),wind=vec(input.wind??[0,0,0],'wind',100);
  const water=input.water;
  let amplitude=0,frequency=0;
  if(water!==undefined){
    fields(water,'level amplitude frequency');num(water.level,-1e4,1e4,'water height');
    amplitude=num(water.amplitude??0,0,20,'wave amplitude');
    frequency=num(water.frequency??.5,0,6,'wave frequency');
  }
  const count=input.bodies?.length;
  valid(Array.isArray(input.bodies)&&count>0&&count<=96&&count*(frames+1)<=20000,'too many particles or samples');
  valid(Array.isArray(input.links??[])&&(input.links??[]).length<=288,'link limit');
  valid(steps*cycles*(count*(count+1)/2+(input.links?.length??0))<=12000000,'contact budget exceeded');
  const index=new Map(scene.objects.map(o=>[o.id,o]));
  const dict=new Map<string,number>(),parents=new Set<string|null>();
  const bodies:Ball[]=input.bodies.map((p,i)=>{
    fields(p,'target position velocity radius mass bounce drag buoyancy trajectory');
    const target=identifier(p.target),object=index.get(target);
    valid(!!object&&!dict.has(target),'unknown or duplicate particle '+target);
    dict.set(target,i);parents.add(object.parent_id);
    const mass=num(p.mass??1,0,1e5,'mass'),inverse=mass===0?0:1/num(mass,.0001,1e5,'dynamic mass');
    const radius=num(p.radius,.0001,100,'radius'),bounce=num(p.bounce??.2,0,1,'bounce');
    const drag=num(p.drag??.22,0,50,'drag'),float=num(p.buoyancy??1.6,0,20,'buoyancy ratio');
    const pos=vec(p.position??object.transform.position,'position'),v=vec(p.velocity??[0,0,0],'velocity',250);
    const track:Track={target,channel:'position',interpolation:'linear',keys:[]};
    let drive:Track|undefined;
    if(p.trajectory!==undefined){
      valid(!mass&&Array.isArray(p.trajectory)&&p.trajectory.length>0&&p.trajectory.length<=256,'trajectory needs an anchored body and 1..256 keys');
      let prev=-1;
      for(const k of p.trajectory){
        fields(k,'time value');valid(num(k.time,0,duration,'trajectory time')>prev,'unordered anchor keys');
        vec(k.value,'trajectory point');prev=k.time;
      }
      drive={...track,keys:p.trajectory};pos.splice(0,3,...sampleTrack(drive,0));
    }
    if(!mass)valid(v.every(v=>v===0),'use trajectory for animated anchors');
    valid(pos[1]>=floor+radius-1e-8,'initial particle below floor '+target);
    return {pos,old:[...pos],v,radius,inverse,bounce,drag,float,track,drive};
  });
  valid(parents.size===1&&bodies.some(b=>b.inverse>0),'particles need a common local frame and at least one movable body');
  const edges=new Set<string>();
  const links=(input.links??[]).map(l=>{
    fields(l,'a b length compliance');
    const a=dict.get(identifier(l.a)),b=dict.get(identifier(l.b));
    valid(a!==undefined&&b!==undefined&&a!==b,'invalid link endpoints');
    const tag=Math.min(a,b)+':'+Math.max(a,b);
    valid(!edges.has(tag),'duplicate constraint');edges.add(tag);
    valid(bodies[a].inverse+bodies[b].inverse>0,'cannot constrain two anchors');
    const length=num(l.length,.0001,1000,'length');
    valid(length>=bodies[a].radius+bodies[b].radius,'rest length overlaps collision spheres');
    return {a,b,length,alpha:num(l.compliance??0,0,100,'compliance')/(dt*dt),lambda:0};
  });
  const key=createHash('sha256').update(JSON.stringify([scene.id,scene.revision,[...parents],input,bodies.map(b=>b.pos)])).digest('hex');
  if(last?.report.key===key){
    const copy=structuredClone(last);copy.report.cached=true;return copy;
  }
  function record(t:number){
    for(const b of bodies)b.track.keys.push({time:t,value:vec(b.pos,'baked position',1e5).map(round) as V});
  }
  record(0);
  let contacts=0,maxLinkError=0,maxPenetration=0,submergedSteps=0;
  for(let step=1;step<=steps;step++){
    signal?.throwIfAborted();
    const time=step*dt;
    for(const b of bodies){
      const p=b.pos;b.old=[...p];
      if(!b.inverse){
        if(b.drive)b.pos=[...sampleTrack(b.drive,time)];
        valid(b.pos[1]>=floor+b.radius-1e-8,'anchor crosses floor');
        for(let k=0;k<3;k++)b.v[k]=(b.pos[k]-b.old[k])/dt;
        continue;
      }
      const H=water?water.level+amplitude*Math.sin(2*Math.PI*frequency*time-1.4*p[0]+.7*p[2]):0;
      const q=water?bounded((H-p[1]+b.radius)/(2*b.radius)):0;
      const displaced=q*q*(3-2*q); // submerged spherical cap fraction
      if(displaced>0)submergedSteps++;
      b.v[1]+=g*(b.float*displaced-1)*dt;
      const damping=Math.exp(-(b.drag+3*displaced)*dt);
      for(let j=0;j<3;j++){
        b.v[j]=b.v[j]*damping+wind[j]*(1-damping)*(1-displaced);
        p[j]+=b.v[j]*dt;
      }
    }
    for(const l of links)l.lambda=0;
    const hits=new Map<number,{a:Ball;b:Ball;n:V;speed:number}>();
    const floorHits=new Set<Ball>();
    for(let it=0;it<cycles;it++){
      for(const l of links){
        const a=bodies[l.a],b=bodies[l.b],{n:normal,d}=unit(a.pos,b.pos);
        const lambda=(l.length-d-l.alpha*l.lambda)/(a.inverse+b.inverse+l.alpha);
        l.lambda+=lambda;
        for(let k=0;k<3;k++){
          a.pos[k]-=normal[k]*lambda*a.inverse;b.pos[k]+=normal[k]*lambda*b.inverse;
        }
      }
      for(let i=0;i<count;i++)for(let j=i+1;j<count;j++){
        const a=bodies[i],b=bodies[j],weights=a.inverse+b.inverse;
        if(!weights)continue;
        const {d,n:normal}=unit(a.pos,b.pos),gap=a.radius+b.radius-d;
        if(gap<=0)continue;
        const tag=i*count+j;
        if(!hits.has(tag))hits.set(tag,{a,b,n:normal,speed:normal.reduce((s,x,k)=>s+x*(b.v[k]-a.v[k]),0)});
        for(let k=0;k<3;k++){
          a.pos[k]-=normal[k]*gap*a.inverse/weights;b.pos[k]+=normal[k]*gap*b.inverse/weights;
        }
      }
      for(const b of bodies)if(b.inverse&&b.pos[1]<floor+b.radius){
        b.pos[1]=floor+b.radius;floorHits.add(b);
      }
    }
    contacts+=hits.size+floorHits.size;
    for(const b of bodies)if(b.inverse){
      const approach=b.v[1];
      for(let k=0;k<3;k++)b.v[k]=(b.pos[k]-b.old[k])/dt;
      if(floorHits.has(b)){
        b.v[1]=Math.max(0,approach<-.15?-b.bounce*approach:0,b.v[1]);
        b.v[0]*=.94;b.v[2]*=.94;
      }
    }
    for(const {a,b,n:normal,speed} of hits.values())if(speed<0){
      const current=normal.reduce((s,x,k)=>s+x*(b.v[k]-a.v[k]),0);
      const impulse=Math.max(0,-Math.min(a.bounce,b.bounce)*speed-current)/(a.inverse+b.inverse);
      for(let k=0;k<3;k++){
        a.v[k]-=normal[k]*impulse*a.inverse;b.v[k]+=normal[k]*impulse*b.inverse;
      }
    }
    if(step%n===0){
      for(const l of links)maxLinkError=Math.max(maxLinkError,Math.abs(unit(bodies[l.a].pos,bodies[l.b].pos).d-l.length));
      for(let i=0;i<count;i++)for(let j=i+1;j<count;j++){
        const a=bodies[i],b=bodies[j];
        maxPenetration=Math.max(maxPenetration,a.radius+b.radius-unit(a.pos,b.pos).d);
      }
      record(step===steps?duration:round(time));
    }
  }
  const clip:Clip={id,name,duration,loop:false,tracks:bodies.map(b=>b.track)};
  checkBudget({version:1,active:id,rigs:[],clips:[clip]});
  const result={clip,report:{id,samples:frames+1,steps,particles:count,constraints:links.length,maxLinkError,
    maxPenetration,contacts,submergedSteps,cached:false,key,
    limits:'Local space sphere particles; links are XPBD distance constraints. Discrete impacts can tunnel at high speed. No angular inertia, mesh collider, self-shadowing or fluid solve.'}};
  last=structuredClone(result);return result;
}
