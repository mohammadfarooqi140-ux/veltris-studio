import type {Animation, Clip, V, Rig, Skin} from './runtime';
import type {ViewObject} from '../viewport/contracts';

/** Rebind a clip to a correspondingly oriented hierarchy by explicit ID.
 * Uses rest-relative local deltas. Axes must agree; this does not infer
 * anatomical semantics or compensate for incompatible bind orientations. */
export function retargetClip(
    clip:Clip, source:ViewObject[], destination:ViewObject[],
    mapping:Map<string,string>, id:string, lengthRatio=1
):Clip {
  if(!Number.isFinite(lengthRatio)||lengthRatio<=0||lengthRatio>1000)throw RangeError('Invalid retarget ratio');
  const src=new Map(source.map(o=>[o.id,o])),dst=new Map(destination.map(o=>[o.id,o]));
  if(!mapping.size||new Set(mapping.values()).size!==mapping.size)throw Error('Provide one-to-one joint map');
  for(const [a,b] of mapping){
    const m=src.get(a),n=dst.get(b);
    if(!m||!n)throw Error('Missing retarget joint');
    const p=m.parent_id&&mapping.get(m.parent_id);
    if(p&&p!==n.parent_id) throw Error('Retarget hierarchy mismatch');
    if(m.transform.rotation.some((v,i)=>Math.abs(v-n.transform.rotation[i])>1e-5))
      throw Error('Retarget requires aligned bind axes');
  }
  return {...clip,id,tracks:clip.tracks.map(track=>{
    const target=mapping.get(track.target);
    if(!target||track.channel==='target') throw Error('Map every posed joint; remove non-skeletal tracks first');
    const a=src.get(track.target)!.transform,b=dst.get(target)!.transform;
    return {...track,target,keys:track.keys.map(({value,time})=>({
      time, value:value.map((v,i)=>{
        if(track.channel==='position')return b.position[i]+(v-a.position[i])*lengthRatio;
        if(track.channel==='scale')return b.scale[i]*v/a.scale[i];
        return v;
      }) as V
    }))};
  })};
}

/** Immutable override suitable for the native set_animation operation. */
export function reweightVertex(a:Animation,rigId:string,target:string,index:number,
    weights:{bone:string;weight:number}[]):Animation {
  const rig=a.rigs.find(r=>r.id===rigId),skin=rig?.skins.find(s=>s.target===target);
  if(!rig||!skin)throw Error('Unknown bind target');
  if(!Number.isInteger(index)||index<0||index>=skin.weights.length/4)throw RangeError('Unknown vertex');
  if(!weights.length||weights.length>4||new Set(weights.map(w=>w.bone)).size!==weights.length)throw Error('Supply 1 to 4 unique influences');
  const total=weights.reduce((sum,w)=>sum+w.weight,0);
  if(!Number.isFinite(total)||total<=0)throw Error('Invalid influence total');
  const changed:Skin={...skin,joints:[...skin.joints],weights:[...skin.weights]};
  for(let i=0;i<4;i++){
    const row=weights[i];
    const j=row?rig.bones.findIndex(b=>b.id===row.bone):0;
    if(j<0||row&&row.weight<0)throw Error('Invalid influence');
    changed.joints[index*4+i]=j;
    changed.weights[index*4+i]=row?row.weight/total:0;
  }
  const bound:Rig={...rig,skins:rig.skins.map(s=>s===skin?changed:s)};
  return {...a,rigs:a.rigs.map(r=>r===rig?bound:r)};
}

/** A sparse corrective shape in bind coordinates. Supply to animateScene for
 * a pre-skin deformation preview or sample it into the GLB morph extension.
 * These factors are independent of the native timeline and not auto-saved.
 */
export type CorrectiveShape={target:string;amount:number;deltas:{vertex:number;offset:V}[]};
export function blendShapes(positions:number[],shapes:CorrectiveShape[]):number[]{
  if(!shapes.length)return positions;
  const out=positions.slice();
  if(shapes.length>64)throw Error('Too many corrective shapes');
  for(const {amount,deltas} of shapes){
    if(!Number.isFinite(amount)||amount<0||amount>1||deltas.length>positions.length/3)throw Error('Invalid corrective shape');
    const seen=new Set<number>();
    for(const {vertex,offset} of deltas){
      if(!Number.isInteger(vertex)||vertex<0||vertex*3>=out.length||seen.has(vertex))throw RangeError('Invalid shape index');
      seen.add(vertex);
      if(offset.length!==3||!offset.every(v=>Number.isFinite(v)&&Math.abs(v)<=1000))throw Error('Invalid shape delta');
      for(let axis=0;axis<3;axis++)out[vertex*3+axis]+=amount*offset[axis];
    }
  }
  return out;
}
