import type {Scene} from '../app/contracts';
import {valid,timeline,identifier,type Row} from './common';
import {mechanism,type Mechanism} from './motion';
import {character,type Character} from './character';
import {bakeSurface,isCraft,type Surface} from './surface';
import {physics,type Physics} from './physics';
export {character,mechanism,physics,bakeSurface};
export {material,channels,asPNG,isCraft,clearSurfaceCache,surfaceCacheStats} from './surface';
export {clearPhysicsCache} from './physics';
export type {Character,Physics,Mechanism,Surface};
export type {Part} from './motion';
export type {Layer} from './surface';
export type {Particle,Link} from './physics';
export const craftOps=['craft_material','craft_mechanism','craft_physics','craft_character'];
type Compilation={commands:{op:string;args:Row}[];report:object};
/** Read-only compiler. Caller previews/applies returned edits through the same
 * native transaction, bound to the same revision; this routine never commits. */
export function craftCommands(op:string,args:unknown,scene:Scene):Compilation{
  valid(craftOps.includes(op),'unknown command');
  valid(!!args&&typeof args==='object'&&!Array.isArray(args)&&Object.getPrototypeOf(args)===Object.prototype,'expected arguments');
  if(op==='craft_character')return character(args as Character,scene);
  const {replace=false,...rest}=args as Row;
  valid(typeof replace==='boolean','replace must be boolean');
  if(op==='craft_material'){
    const id=identifier(rest.id as string);
    const old=scene.materials.find(m=>m.id===id);
    valid(!old||replace,'material already exists; set replace:true for a deliberate update');
    valid(!old||isCraft(old),'source is not a craft material; preserve its master by using a new id');
    const prior=(old as {recipe?:{source?:Surface}}|undefined)?.recipe?.source;
    const {material,report}=bakeSurface({...prior,...rest} as Surface);
    return {commands:[{op:old?'modify_material':'create_material',args:material}],report};
  }
  const {clip,report}=op==='craft_physics'?physics(rest as Physics,scene):mechanism(rest as Mechanism);
  const targets=new Map(scene.objects.map(o=>[o.id,o]));
  for(const t of clip.tracks)valid(targets.has(t.target),'unknown animation target '+t.target);
  if(op==='craft_mechanism'){
    for(const p of (rest as Mechanism).parts){
      const target=targets.get(p.target)!;
      if(p.kind==='sliderCrank')valid(target.parent_id===targets.get(p.slider)?.parent_id,'rod and slider must share a frame');
      if(p.kind==='ik'||p.kind==='follow'){
        valid(target.parent_id===targets.get(p.goal)?.parent_id,'goal and target must share a frame');
        if(p.kind==='ik'){
          const child=targets.get(p.elbow)!;
          valid(child.parent_id===target.id&&child.transform.position.every((x,i)=>Math.abs(x-(i===1?-p.lengths[0]:0))<1e-6)&&
            target.transform.position.every((x,i)=>Math.abs(x-p.origin[i])<1e-6)&&
            target.transform.scale.every(x=>x===1)&&child.transform.scale.every(x=>x===1),
            'IK expects unscaled XY joints, shoulder at origin and elbow at [0,-length,0]');
        }
      }
    }
  }
  const animation=timeline(scene,clip,replace);
  return {commands:[{op:'set_animation',args:{animation}}],report};
}
