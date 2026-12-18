import {Euler,Matrix4,Quaternion,Vector3,type Object3D} from 'three';
import type {Entity,Scene} from '../app/contracts';
import {type Json,Writer,valid} from './binary';

type Key={time:number;value:readonly number[]};
export type Track={target:string;channel:string;interpolation?:string;keys:readonly Key[]};
type Clip={id:string;name:string;duration:number;loop?:boolean;tracks:Track[]};
export type Morph={target:string;times:readonly number[];deltas:readonly (readonly number[])[]};
export type Extra={tracks?:readonly Track[];morphs?:readonly Morph[]};
type Skin={target:string;joints:number[];weights:number[]};
type Rig={id:string;root:string;bones:{id:string}[];skins:Skin[]};
export type Animation={version:number;active:string;rigs:Rig[];clips:Clip[]};
export type Binding={id:number;skin:Skin;jointCount:number};
export function skeletons(binary:Writer,animation:Animation|undefined,indices:Map<string,number>,hierarchy:Map<string,Object3D>){
  const bindings=new Map<string,Binding>(),skins:Json[]=[];
  if(!animation)return {bindings,skins};
  valid(animation.version===1&&Array.isArray(animation.rigs)&&animation.rigs.length<=48,'Unsupported rig schema');
  for(const rig of animation.rigs){
    valid(rig.bones.length>0&&rig.bones.length<=256,'Invalid joint cardinality');
    const joints=rig.bones.map(b=>indices.get(b.id));
    valid(joints.every(i=>i!==undefined)&&new Set(joints).size===joints.length,'Unresolved or duplicate joint');
    for(const skin of rig.skins){
      valid(!bindings.has(skin.target)&&indices.has(skin.target),'Unresolved or duplicate skin');
      const obj=hierarchy.get(skin.target)!;
      valid(obj.children.length===0,'Skinned nodes with children require baking first');
      // glTF skin nodes must not inherit a second parent transform. Keep authored
      // vertices in mesh space, and fold the bind node's world matrix into each IBM.
      const matrices=rig.bones.flatMap(b=>hierarchy.get(b.id)!.matrixWorld.clone().invert().multiply(obj.matrixWorld).toArray());
      const inverseBindMatrices=binary.accessor(Float32Array.from(matrices),16);
      const id=skins.push({name:rig.id+' / '+skin.target,joints,inverseBindMatrices})-1;
      bindings.set(skin.target,{id,skin,jointCount:joints.length});
    }
  }
  return {bindings,skins};
}
export function look(at:readonly number[],target:readonly number[],parent?:Object3D|null){
  const pos=new Vector3().fromArray(at),to=new Vector3().fromArray(target);
  if(parent)pos.applyMatrix4(parent.matrixWorld);
  valid(pos.distanceToSquared(to)>1e-15,'Target coincides with camera or light');
  const q=new Quaternion().setFromRotationMatrix(new Matrix4().lookAt(pos,to,new Vector3(0,1,0)));
  if(parent)q.premultiply(parent.getWorldQuaternion(new Quaternion()).invert());
  return q.normalize().toArray();
}
const quat=(v:readonly number[])=>new Quaternion().setFromEuler(new Euler(v[0],v[1],v[2],'XYZ')).normalize().toArray();
function interpolate(t:Track|undefined,time:number,rest:readonly number[]){
  if(!t)return rest;
  const k=t.keys;
  if(time<=k[0].time)return k[0].value;
  if(time>=k[k.length-1].time)return k[k.length-1].value;
  let lo=0,hi=k.length-1;
  while(hi-lo>1){const mid=(lo+hi)>>1;if(k[mid].time>time)hi=mid;else lo=mid;}
  const a=k[lo],b=k[hi];let u=(time-a.time)/(b.time-a.time);
  if(t.interpolation==='step')u=0;
  if(t.interpolation==='smooth')u=u*u*(3-2*u);
  return a.value.map((v,i)=>v+(b.value[i]-v)*u);
}
export function sampleMorphs(binary:Writer,extra:Extra){
  const mapped=new Map<string,Morph>();let count=0;
  for(const m of extra.morphs??[]){
    valid(!mapped.has(m.target)&&m.times.length>=2&&m.times.length===m.deltas.length&&m.times.length<=96,'Bad morph sample count');
    const limit=binary.profile==='archive'?48:12;
    const steps=Math.min(m.times.length-1,limit);
    if(steps<m.times.length-1)binary.warnings.push(
      m.target+': morph samples reduced from '+m.times.length+' to '+(steps+1)+' for the '+binary.profile+' profile.');
    const choices=Array.from({length:steps+1},(_,i)=>Math.round(i*(m.times.length-1)/steps));
    const times=choices.map(i=>m.times[i]),deltas=choices.map(i=>m.deltas[i]);
    count+=deltas.reduce((sum,d)=>sum+d.length,0);
    valid(count<=4_000_000,'Deformation budget exceeded');
    valid(times.every((x,i)=>Number.isFinite(x)&&x>=0&&(!i||Math.fround(x)>Math.fround(times[i-1]))),'Unordered morph keys');
    mapped.set(m.target,{target:m.target,times,deltas});
  }
  return mapped;
}
export function animations(binary:Writer,scene:Scene,indices:Map<string,number>,hierarchy:Map<string,Object3D>,extra:Extra,morphs:Map<string,Morph>){
  const source=scene.metadata.animation as Animation|undefined;
  const objects=new Map(scene.objects.map(o=>[o.id,o]));
  const out:Json[]=[];
  const clips=source?.clips?.slice()??[];
  const environment=!!(extra.tracks?.length||morphs.size);
  if(environment&&!clips.length)clips.push({name:'Harbour wind',id:'harbour',tracks:[],duration:8});
  valid(clips.length<=128,'Too many animation clips');
  const main=clips.find(c=>c.id===source?.active)||clips[0];
  let totalKeys=0;
  for(const c of clips){
    valid(c.duration>0&&c.duration<=600&&c.tracks.length<=4096,'Clip budget exceeded');
    const channels:Json[]=[],samplers:Json[]=[];
    const inputs=new Map<string,number>();
    const emit=(id:string,path:string,times:readonly number[],values:number[],dim:1|3|4,step=false)=>{
      const node=indices.get(id);
      valid(node!==undefined&&times.length>0,'Unresolved animation target: '+id);
      totalKeys+=times.length;
      valid(totalKeys<=1_000_000&&times.every((x,i)=>x>=0&&(!i||Math.fround(x)>Math.fround(times[i-1]))),'Unordered or excessive keyframes');
      const key=times.join(',');
      if(!inputs.has(key))inputs.set(key,binary.accessor(Float32Array.from(times),1,undefined,true));
      const sampler=samplers.push({input:inputs.get(key)!,output:binary.accessor(Float32Array.from(values),dim),interpolation:step?'STEP':'LINEAR'})-1;
      channels.push({sampler,target:{node,path}});
    };
    const grouped=new Map<string,Map<string,Track>>();
    let skipped=0,duplicates=0;
    for(const t of [...c.tracks,...(c===main?extra.tracks??[]:[])]){
      if(!indices.has(t.target)){skipped++;continue;}
      valid(['position','rotation','scale','target'].includes(t.channel),'Unsupported channel: '+t.channel);
      valid(t.keys.length>0&&t.keys.length<=30000&&t.keys.every((k,i)=>k.time>=0&&k.time<=600&&(!i||k.time>t.keys[i-1].time)&&k.value.length===3&&k.value.every(Number.isFinite)),'Invalid animation track');
      if(!grouped.has(t.target))grouped.set(t.target,new Map());
      const rec=grouped.get(t.target)!;
      if(!rec.has(t.channel))rec.set(t.channel,t);else duplicates++;
    }
    if(skipped)binary.warnings.push(c.name+': '+skipped+' track(s) target missing or hidden objects and were not exported.');
    if(duplicates)binary.warnings.push(c.name+': '+duplicates+' duplicate channel track(s) ignored; first track wins.');
    for(const [id,tracks] of grouped){
      const o=objects.get(id) as Entity;
      const target=tracks.get('target'),position=tracks.get('position');
      const aim=(o.kind==='camera'||o.kind==='light')&&(target||position)&&Array.isArray(o.metadata.target);
      const sampleTimes=(ts:Track[],sample:boolean)=>{
        const times=new Set(ts.flatMap(t=>t.keys.map(k=>Math.fround(k.time))));
        if(sample){
          const rate=binary.profile==='archive'?30:15;
          const length=ts.reduce((d,t)=>Math.max(d,t.keys.at(-1)!.time),0);
          for(let k=0;k/rate<length;k++)times.add(Math.fround(k/rate));
        }
        const sorted=[...times].sort((a,b)=>a-b);
        return sorted.filter((t,i)=>!i||t-sorted[i-1]>1e-6);
      };
      for(const [channel,t] of tracks){
        if(channel==='target'||channel==='rotation'&&aim)continue;
        const rotation=channel==='rotation';
        const times=sampleTimes([t],t.interpolation==='smooth'||rotation&&t.interpolation!=='step');
        const values:number[]=[];
        for(const time of times){
          const p=t.interpolation==='step'?t.keys[Math.floor(values.length/(rotation?4:3))].value:interpolate(t,time,[]);
          const v=rotation?quat(p):p;
          if(rotation&&values.length>=4&&v.reduce((s,x,i)=>s+x*values[values.length-4+i],0)<0)values.push(...v.map(x=>-x));
          else values.push(...v);
        }
        emit(id,channel==='position'?'translation':channel,times,values,rotation?4:3,t.interpolation==='step');
      }
      if(aim){
        const times=sampleTimes([target,position].filter((x):x is Track=>!!x),true);
        const rotations=times.flatMap(t=>look(interpolate(position,t,o.transform.position),interpolate(target,t,o.metadata.target as number[]),hierarchy.get(id)?.parent));
        emit(id,'rotation',times,rotations,4);
      }
    }
    if(c===main)for(const [id,m] of morphs){
      if(!indices.has(id))continue;
      const weights=m.times.flatMap((_,i)=>m.times.map((_,j)=>+(i===j)));
      emit(id,'weights',m.times,weights,1);
    }
    if(channels.length)out.push({name:c.name||c.id,channels,samplers,extras:{veltrisId:c.id,loop:!!c.loop}});
    else if(c.tracks.length)binary.warnings.push(c.name+': clip produced no exportable channels and was omitted.');
  }
  return out;
}
