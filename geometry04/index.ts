import type {Args,Scene} from '../app/contracts';
import {allowed,ensure,type Packed} from '../modeling/basis';
import {turn,nurbs,priorNurbs,type Patch,type Turning} from './surfaces';
import {field,type Field} from './field';
import {cage,type Cage} from './cage';
export * from './cage';
import {type Shaded} from './shade';
export * from './surfaces';
export * from './shade';
export * from './field';
export type GeometryRecipe=Turning|Patch|Field|Cage;
export type Edit={op:string,args:Args};
export function compileGeometry(r:GeometryRecipe):Shaded{
  ensure(r&&['turn','field','nurbs','cage'].includes(r.shape),'Expected turn, nurbs, cage or field recipe');
  ensure(Buffer.byteLength(JSON.stringify(r))<=128*1024,'Recipe exceeds 128 KiB');
  const m=r.shape==='turn'?turn(r):r.shape==='nurbs'?nurbs(r):r.shape==='cage'?cage(r):field(r);
  ensure(m.positions.length<=32000*3,'Shading seam budget exceeded; use a simpler patch or field');
  return m;
}
export function attributes(m:Packed){return {positions:m.positions,indices:m.indices,normals:m.normals,uvs:m.uvs}}
export function geometryCommands(scene:Scene,args:Args):Edit[]{
  allowed(args,'id name recipe placement rebuild');
  const {id,name=id,placement={},recipe,rebuild=false}=args;
  ensure(typeof id==='string'&&/^[A-Za-z0-9_.-]{1,90}$/.test(id)&&typeof name==='string'&&name.length>0&&name.length<=128,'Expected valid id and name');
  ensure(typeof rebuild==='boolean','rebuild must be boolean');allowed(placement,'material_id parent_id transform');
  const obj=scene.objects.find(x=>x.id===id),r=recipe as GeometryRecipe,newMesh=attributes(compileGeometry(r));
  const recipeMetadata={geometry04:structuredClone(r),...(r.shape==='nurbs'&&r.chordError!==undefined?{geometry04Sampling:2}:{})};
  if(!rebuild){
    ensure(!obj,'Object ID already exists');
    return [{op:'create_mesh',args:{id,name,...newMesh,...(placement as Args),metadata:recipeMetadata}}];
  }
  ensure(args.name===undefined&&args.placement===undefined,'Rebuild preserves name and placement');
  ensure(obj&&!obj.locked&&obj.mesh_id&&obj.metadata.geometry04,'Expected an unlocked geometry04 mesh');
  const m=scene.meshes.find(x=>x.id===obj.mesh_id);
  ensure(m&&!m.modifiers?.length&&!scene.objects.some(a=>a!==obj&&a.mesh_id===obj.mesh_id),'Modifiers or shared mesh must be resolved before rebuilding');
  const anim=scene.metadata.animation as {rigs?:{skins?:{target:string}[]}[]}|undefined;
  ensure(!anim?.rigs?.some(r=>r.skins?.some(s=>s.target===id)),'Do not rebuild a bound skin');
  const previous=obj.metadata.geometry04 as GeometryRecipe;
  const legacy=previous.shape==='nurbs'&&previous.chordError!==undefined&&obj.metadata.geometry04Sampling===undefined;
  // Verify using the sampler this asset was authored with. A changed vertex
  // must not let the new recipe overwrite an independent mesh edit.
  const old=attributes(legacy?priorNurbs(previous):compileGeometry(previous));
  const {geometry04Sampling:_oldVersion,...preserved}=obj.metadata;
  for(const k of ['indices','positions','normals','uvs'] as const)ensure(m[k].length===old[k].length&&m[k].every((x,i)=>Math.abs(x-old[k][i])<1e-12*Math.max(1,Math.abs(x))),'Mesh changed outside recipe: '+k);
  return [{op:'upsert_mesh',args:{id:m.id,...newMesh}},{op:'update_object',args:{id,metadata:{...preserved,...recipeMetadata}}}];
}
