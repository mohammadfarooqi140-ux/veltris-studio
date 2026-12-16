import {blendShapes,type CorrectiveShape} from './authoring';
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import type { ScenePacket, Transform, Vec3, ViewObject } from '../viewport/contracts';

export type V = Vec3;
export type Bone = { id:string; min?:V; max?:V };
export type Skin = {target:string; joints:number[]; weights:number[]};
export type Rig = {id:string; root:string; bones:Bone[]; skins:Skin[]};
export type Key = {time:number; value:V};
export type Channel = 'rotation'|'position'|'scale'|'target';
export type Track = {target:string;channel:Channel;interpolation:'linear'|'smooth'|'step';keys:Key[]};
export type Clip = {id:string;name:string;duration:number;loop:boolean;tracks:Track[]};
export type Animation = {version:1;active:string;rigs:Rig[];clips:Clip[]};
export type PreviewOptions = { next?:string; mix?:number; fps?:number; shapes?:CorrectiveShape[] };

export function animationOf(scene:unknown):Animation|undefined {
  const a=(scene as {metadata?:{animation?:Animation}}|undefined)?.metadata?.animation;
  return a?.version===1 && Array.isArray(a.clips) && a.clips.length ? a:undefined;
}
const clamp01=(x:number)=>Math.max(0,Math.min(1,x));
function mix(a:V,b:V,t:number):V {
  return [a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t];
}
// Between clips the two Euler triples may describe nearly identical poses
// on opposite sides of a wrap. Crossfade orientations, not their coordinates.
// Preserve authored endpoints verbatim, including deliberate full turns.
function mixOrientation(a:V,b:V,t:number):V {
  if(t===0 || (a[0]===b[0] && a[1]===b[1] && a[2]===b[2]))return [...a];
  if(t===1)return [...b];
  const qa=new Quaternion().setFromEuler(new Euler(...a,'XYZ'));
  const qb=new Quaternion().setFromEuler(new Euler(...b,'XYZ'));
  const e=new Euler().setFromQuaternion(qa.slerp(qb,t),'XYZ');
  return [e.x,e.y,e.z];
}
// Euler keys are unwrapped in authoring space, allowing deliberate full turns.
// Rotation keys are exported as normalized quaternions by the interchange layer.
export function sampleTrack(track:Track,time:number):V {
  const keys=track.keys;
  let first=0,end=keys.length;
  while(first<end) {
    const mid=(first+end)>>>1;
    if(keys[mid].time<=time) first=mid+1; else end=mid;
  }
  if(!first)return keys[0].value;
  const a=keys[first-1],b=keys[first];
  if(!b||track.interpolation==='step')return a.value;
  const t=clamp01((time-a.time)/(b.time-a.time));
  return mix(a.value,b.value,track.interpolation==='smooth'?t*t*(3-2*t):t);
}
function sampleTime(c:Clip,time:number,fps?:number){
  let t=c.loop?((time%c.duration)+c.duration)%c.duration:Math.min(c.duration,Math.max(0,time));
  // A hold past a fractional last frame must reach the intended end pose.
  if(!c.loop && time>=c.duration)return c.duration;
  if(fps && Number.isFinite(fps) && fps>0) {
    const rate=Math.min(120,fps);
    t=Math.min(c.duration,Math.round(t*rate)/rate);
  }
  return t;
}
type Pose=Map<string,Partial<Record<Channel,V>>>;
function pose(c:Clip,t:number):Pose {
  const out:Pose=new Map();
  for(const track of c.tracks){
    const channels=out.get(track.target)??{};
    channels[track.channel]=sampleTrack(track,t);
    out.set(track.target,channels);
  }
  return out;
}
function applyPose(o:ViewObject, a:Pose,b:Pose|undefined,w:number):ViewObject {
  const A=a.get(o.id), B=b?.get(o.id);
  if(!A&&!B)return o;
  const transform={...o.transform};
  let metadata=o.metadata;
  for(const channel of ['position','rotation','scale','target'] as const){
    if(!A?.[channel]&&!B?.[channel])continue;
    const rest:V=channel==='target'?(o.metadata?.target??[0,0,0]):o.transform[channel];
    const from=A?.[channel]??rest,to=B?.[channel]??rest;
    const value=channel==='rotation' && b!==undefined ? mixOrientation(from,to,w) : mix(from,to,w);
    if(channel==='target')metadata={...metadata,target:value};else transform[channel]=value;
  }
  return {...o,metadata,transform};
}
function local(t:Transform) {
  return new Matrix4().compose(new Vector3(...t.position),
    new Quaternion().setFromEuler(new Euler(...t.rotation,'XYZ')),new Vector3(...t.scale));
}
function rigMatrices(rig:Rig,nodes:Map<string,ViewObject>) {
  const ms=new Map<string,Matrix4>();
  return rig.bones.map(({id})=>{
    const o=nodes.get(id);
    if(!o)throw Error('Animation joint missing: '+id);
    const matrix=local(o.transform);
    if(o.parent_id!==rig.root) {
      const parent=ms.get(o.parent_id??'');
      if(!parent)throw Error('Parent must precede joint '+id);
      matrix.premultiply(parent);
    }
    ms.set(id,matrix);return matrix;
  });
}
// Cached by immutable source packet. Drop all samples when a scene is replaced.
const memo=new WeakMap<ScenePacket,{revision:number; inverse:Matrix4[][];last?:{key:string;scene:ScenePacket}}>();
export function deform(rest:number[],skin:Skin,palette:Matrix4[]):number[] {
  const output=new Array<number>(rest.length);
  for(let i=0,v=0;i<rest.length;i+=3,v+=4){
    const x=rest[i],y=rest[i+1],z=rest[i+2];
    let X=0,Y=0,Z=0;
    for(let j=v;j<v+4;j++){
      const w=skin.weights[j];
      if(!w)continue;
      const m=palette[skin.joints[j]].elements;
      X+=w*(m[0]*x+m[4]*y+m[8]*z+m[12]);
      Y+=w*(m[1]*x+m[5]*y+m[9]*z+m[13]);
      Z+=w*(m[2]*x+m[6]*y+m[10]*z+m[14]);
    }
    output[i]=X;output[i+1]=Y;output[i+2]=Z;
  }
  return output;
}
/** Pure display-only pose. Always pass the unposed packet, never the previous result. */
export function animateScene<T extends ScenePacket>(scene:T, time:number,clipId?:string,options:PreviewOptions={}):T {
  const data=animationOf(scene);
  if(!data)return scene;
  if(!Number.isFinite(time))throw RangeError('Expected finite timeline position');
  const c=data.clips.find(c=>c.id===(clipId||data.active));
  if(!c)throw Error('Unknown animation clip '+(clipId||data.active));
  const blend=options.next?data.clips.find(c=>c.id===options.next):undefined;
  if(options.next&&!blend)throw Error('Unknown transition target');
  const w=blend?clamp01(options.mix??0):0;
  if(!Number.isFinite(w))throw Error('Invalid animation blend');
  const t=sampleTime(c,time,options.fps),t2=blend?sampleTime(blend,time,options.fps):0;
  const key=[c.id,t,options.next,t2,w].join('|');
  let cache=memo.get(scene);
  if(!cache||cache.revision!==scene.revision) {
    const bind=new Map(scene.objects.map(o=>[o.id,o]));
    cache={revision:scene.revision,inverse:data.rigs.map(r=>rigMatrices(r,bind).map(m=>m.invert()))};
    memo.set(scene,cache);
  }
  const shapes=options.shapes??[];
  if(shapes.length){
    if(shapes.length>64||shapes.some(shape=>!data.rigs.some(r=>r.skins.some(skin=>skin.target===shape.target))))
      throw Error('Invalid corrective shape target');
  } else if(cache.last?.key===key)return cache.last.scene as T;
  const a=pose(c,t),b=blend?pose(blend,t2):undefined;
  const objects=scene.objects.map(o=>applyPose(o,a,b,w));
  const byID=new Map(objects.map(o=>[o.id,o]));
  const meshes=[...scene.meshes];
  const meshIndices=new Map(meshes.map((m,i)=>[m.id,i]));
  for(const [i,rig] of data.rigs.entries()){
    const palette=rigMatrices(rig,byID).map((matrix,j)=>matrix.multiply(cache.inverse[i][j]));
    for(const skin of rig.skins){
      const id=byID.get(skin.target)?.mesh_id;
      const n=id?meshIndices.get(id):undefined;
      if(n===undefined)throw Error('Missing skin mesh '+skin.target);
      const mesh=meshes[n];
      meshes[n]={...mesh,positions:deform(shapes.length?blendShapes(mesh.positions,shapes.filter(s=>s.target===skin.target)):mesh.positions,skin,palette),metadata:{...mesh.metadata,dynamic_surface:true},normals:[]};
    }
  }
  const derived={...scene,objects,meshes};
  if(!shapes.length)cache.last={key,scene:derived};return derived;
}
