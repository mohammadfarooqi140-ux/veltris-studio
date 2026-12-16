import {makeActor07} from '../identity'
import {bindSailor,localTransforms, type Pose,type Actor} from '../../rig05'
import {deform} from '../../animation/runtime'

export const remy=()=>bindSailor(makeActor07())
export const digits=['hand','index','middle','ring','pinky','thumb']
export function skinProbe(s:Actor,p:Pose,parts=s.parts.filter(p=> p.side==='R'&&digits.includes(p.region))){
  const rest=localTransforms(s),T=localTransforms(s,p);
  const palette=s.joints.map(j=>T.get(j.name)!.clone().multiply(rest.get(j.name)!.clone().invert()))
  return parts.map(o=>({id:o.id,region:o.region,xyz:deform(o.positions,s.rig.skins.find(k=>k.target===o.id)!,palette)}));
}
