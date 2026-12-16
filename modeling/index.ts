/** Project 03 headless procedural authoring. Outputs are ordinary Project 02 native commands. */
import type {Args,Scene} from '../app/contracts';
import {allowed,ensure,type Packed,type Vec} from './basis';
import {buildBase,type Base,type LoftOptions,type Radius,type Section} from './loft';
import {instanceEdits,type Pattern} from './surface';
import {apply,type Modifier} from './deform';
export {roundedRect,type LoftOptions,type Radius,type Section} from './loft';
export {type Axis,type Mesh,type Pair,type Packed,type Vec} from './basis';
export {type Modifier} from './deform';
export type Recipe=Base&{modifiers?:Modifier[]};
export type GeneratedMesh=Packed&{recipe:Recipe};
export function compile(recipe:Recipe):GeneratedMesh {
  ensure(recipe&&['loft','sweep'].includes(recipe.shape),'Expected shape loft or sweep');
  allowed(recipe,recipe.shape==='loft'?'shape options sections modifiers':'shape options path radius modifiers');
  const packed=apply(buildBase(recipe),recipe.modifiers===undefined?[]:recipe.modifiers);
  ensure(Buffer.byteLength(JSON.stringify(recipe))<=131072,'Construction recipe exceeds 128 KiB');
  return {...packed,recipe:structuredClone(recipe)};
}
export function loft(sections:Section[],options:LoftOptions={}):GeneratedMesh {
  return compile({shape:'loft',sections,options});
}
export function sweep(path:Vec[],radius:Radius,options:LoftOptions={}):GeneratedMesh {
  return compile({shape:'sweep',path,radius,options});
}
export function deform(src:GeneratedMesh,ops:Modifier[]):GeneratedMesh {
  ensure(Array.isArray(ops)&&ops.length<=20,'Expected a bounded modifier list');
  return compile({...src.recipe,modifiers:[...(src.recipe.modifiers??[]),...ops]});
}
function attrs({positions,indices,uvs,normals}:Packed){return {positions,indices,uvs,normals};}
export function meshArgs(id:string,name:string,mesh:GeneratedMesh) {
  return {id,name,...attrs(mesh),metadata:{construction:structuredClone(mesh.recipe)}};
}
/** Refuse silent loss of independent native edits or changes to instances. Caller sends as ONE revision-guarded transaction. */
export function rebuild(scene:Scene,id:string,recipe:Recipe):{op:string,args:Args}[] {
  const obj=scene.objects.find(o=>o.id===id);
  ensure(obj&&!obj.locked&&obj.mesh_id&&obj.metadata.construction,'Expected unlocked procedural mesh');
  const mesh=scene.meshes.find(m=>m.id===obj.mesh_id);
  ensure(mesh&&!mesh.modifiers?.length,'Missing mesh or native modifier conflict');
  ensure(scene.objects.filter(o=>o.mesh_id===obj.mesh_id).length===1,'Shared mesh: detach or rebuild the instance group instead');
  const animation=scene.metadata.animation as {rigs?:{skins?:{target:string}[]}[]}|undefined;
  ensure(!animation?.rigs?.some(r=>r.skins?.some(s=>s.target===id)),'Skinned target: preserve bindings and reweight explicitly');
  const old=compile(obj.metadata.construction as Recipe);
  for(const k of ['positions','indices','uvs','normals'] as const){
    ensure(mesh[k].length===old[k].length&&mesh[k].every((x,i)=>Math.abs(x-old[k][i])<=1e-8*Math.max(1,Math.abs(x))),
      'Native '+k+' changed independently; preserve edits before rebuilding');
  }
  const next=compile(recipe);
  return [{op:'upsert_mesh',args:{id:mesh.id,...attrs(next)}},{op:'update_object',args:{id,metadata:{construction:next.recipe}}}];
}
export {diagnose,repair} from './diagnose';
export {placements,instanceEdits,shrinkwrap,type Pattern,type Wrap} from './surface';
export {refine,type Refinement} from './refine';
/** Compile named linked instances. Source is never replaced; scatter is in the support's local frame. */
export function patternCommands(scene:Scene,args:Args):{op:string,args:Args}[]{
  allowed(args,'id prefix pattern target');
  ensure(typeof args.id==='string'&&typeof args.prefix==='string'&&/^[A-Za-z0-9_.-]{1,76}$/.test(args.prefix),'Expected instance source ID and short alphanumeric prefix');
  const ids=new Set(scene.objects.map(o=>o.id)),prototype=scene.objects.find(o=>o.id===args.id);
  ensure(prototype&&prototype.mesh_id&&!prototype.locked,'Expected unlocked mesh as source');
  const pattern=args.pattern as Pattern;
  ensure(pattern&&Number.isInteger(pattern.count)&&pattern.count>=1&&pattern.count<=256,'Expected 1..256 instances');
  const support=scene.objects.find(o=>o.id===args.target),target=scene.meshes.find(m=>m.id===support?.mesh_id);
  if(pattern.kind==='scatter')ensure(target&&support&&!support.locked,'Scatter needs an unlocked target mesh');
  else ensure(args.target===undefined,'Only scatter uses a target');
  const edits=instanceEdits(args.id,args.prefix,pattern,target);
  for(const {args:a} of edits){
    ensure(!ids.has(a.new_id as string),'Pattern ID collision: '+a.new_id);
    if(support)a.parent_id=support.id;
  }
  return edits;
}
