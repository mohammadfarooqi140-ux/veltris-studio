/** Independent forward readback of native XYZ keys. No skin deformation,
 * mesh rendering or full-scene playback in these deliberately cheap checks. */
import {Vector3,Euler,Quaternion,Matrix4} from 'three';
import {type Clip,type V,sampleTrack} from '../animation/runtime';
import {harbour05 as site} from '../world05/contract';
import {skeleton} from '../rig05/model';
import {type Actor05,type Action05,type PoseOptions,motionSolver} from './index';
import {sides,sign} from './actions';
import {gripPadding} from './solve';
const transform=(pos:V,rot:V)=>new Matrix4().compose(new Vector3(...pos),
  new Quaternion().setFromEuler(new Euler(...rot,'XYZ')),new Vector3(1,1,1));
export function inspectMotion(actor:Actor05,action:Action05,clip:Clip,options:PoseOptions={}){
  const rig=skeleton(actor);
  const evaluate=motionSolver(actor,action,options);
  const bad=new Set<string>();
  const tracks=new Map(clip.tracks.map(t=>[t.target+':'+t.channel,t]));
  const count=Math.round(clip.duration*120),id=actor.id;
  let plant=0,palms=0,elevation=0,betweenSteps=0,ground=0,handContacts=0,footContacts=0;
  let peakDelta=0,weak='',minClear=1;
  let previous:Record<string,V>={};
  let first:Record<string,V>={};
  let seam=0;
  for(let i=0;i<=count;i++){
    const seconds=i*clip.duration/count;
    const stance=evaluate(seconds).pose;
    function read(target:string,channel:string,fallback:V=[0,0,0]):V{
      const t=tracks.get(target+':'+channel);
      return t?sampleTrack(t,seconds):fallback;
    }
    const world=new Map<string,Matrix4>();
    const root=transform(read(id,'position'),read(id,'rotation'));
    world.set('',root);
    const current:Record<string,V>={};
    for(const j of rig.joints){
      const target=id+'.'+j.name;
      const position=read(target,'position',j.local),rotation=read(target,'rotation');
      current[j.name]=rotation;
      for(let k=0;k<3;k++){
        const r=rotation[k];
        if(!Number.isFinite(r)||r<j.min[k]||r>j.max[k])bad.add(j.name+'['+k+']');
        if(!i)continue;
        const d=Math.abs(previous[j.name][k]-r);
        if(d>peakDelta){peakDelta=d;weak=j.name+'@'+seconds.toFixed(3)}
        if(i===count&&clip.loop)seam=Math.max(seam,Math.abs(first[j.name][k]-r));
      }
      world.set(j.name,world.get(j.parent)!.clone().multiply(transform(position,rotation)));
    }
    if(!i)first=current;previous=current;
    const cargo=read(site.cargo.id,'position');
    const probe=(j:string,x=0,y=0,z=0)=>new Vector3(x,y,z).applyMatrix4(world.get(j)!);
    const t=seconds;
    for(const s of sides){
      const ankle='foot'+s;
      const sole=probe(ankle,0,-actor.anchors[ankle][1]);
      const target=stance[s].point;
      if(stance[s].planted){
        footContacts++;
        plant=Math.max(plant,sole.distanceTo(target));
      }
      if(action==='stairs'){
        const a=site.stair;
        for(const dz of [-.08,.188]){
          const end=probe(ankle,0,-actor.anchors[ankle][1],dz);
          const level=Math.max(0,Math.min(a.count,1+Math.floor((end.z-a.z)/a.run)));
          betweenSteps=Math.max(betweenSteps,level*a.rise-end.y);
        }
      }else if(action!=='deck'&&!options.surface)ground=Math.max(ground,-sole.y);
      if(action==='delivery'){
        const knee=probe('shin'+s),wrist=probe('hand'+s);
        // Positive means clearance between the kneecap sphere and the table.
        if(knee.y>=.40&&knee.y<=.71)minClear=Math.min(minClear,.318-knee.z-.072);
        if(t>=3.27&&t<=7.22){
          const goal=new Vector3(cargo[0]+sign(s)*(.2+gripPadding),cargo[1]+.026,cargo[2]);
          palms=Math.max(palms,probe('grip'+s).distanceTo(goal));
          handContacts++;
        }
        elevation=Math.max(elevation,site.cargo.tableTop-(cargo[1]-site.cargo.size[1]/2));
        if(wrist.y<.65&&wrist.z>.318)bad.add('wrist-table');
      }
    }
  }
  const mm=(v:number)=>Math.round(v*1e5)/100;
  const keys=clip.tracks.reduce((n,x)=>n+x.keys.length,0);
  return {action,keys,bytes:JSON.stringify(clip).length,samples:count+1,footContacts,handContacts,
    footMaxMm:mm(plant),palmMaxMm:mm(palms),gripPaddingMm:action==='delivery'?mm(gripPadding):undefined,tableIntrusionMm:mm(elevation),floorIntrusionMm:mm(ground),
    stairIntrusionMm:mm(betweenSteps),kneeTableClearanceMm:action==='delivery'?mm(minClear):undefined,
    deltaRad120:+peakDelta.toFixed(4),weak,seamRad:+seam.toFixed(5),invalid:[...bad]};
}
