/** Delivery snapshots derived exclusively from the evaluated authoritative scene.
 * No access to disk, network, provider credentials or mutable scene internals.
 */
import type {Scene,Entity} from '../app/contracts';
import {hierarchy} from '../viewport/mesh';
import {Writer,valid,type Profile,type Json} from './binary';
import {Textures} from './textures';
import {isCraft} from '../craft/surface';
import {isSurface} from '../materials04/index';
import {attributes} from './attributes';
import {animations,skeletons,sampleMorphs,look,type Animation,type Extra} from './motion';
export type {Profile,Extra};

function camera(o:Entity) {
  const m=o.metadata, near=Number(m.near??.03),far=Number(m.far??5000),fov=Number(m.fov??50);
  valid(near>0&&far>near&&fov>0&&fov<180,'Invalid camera on '+o.id);
  return {name:o.name,type:'perspective',perspective:{yfov:fov*Math.PI/180,znear:near,zfar:far}};
}
function light(o:Entity){
  const m=o.metadata,type=m.type??'directional',color=m.color??[1,1,1],intensity=Number(m.intensity??1);
  valid((type==='point'||type==='directional')&&intensity>=0&&Array.isArray(color)&&color.length===3&&color.every(c=>Number.isFinite(c)&&c>=0&&c<=1),'Invalid supported light '+o.id);
  return {name:o.name,type,color,intensity};
}
export function exportGlb(scene:Scene,profile:Profile='game',extra:Extra={}){
  valid(scene?.objects?.length>0&&scene.objects.length<=50000,'Scene object limit');
  const start=performance.now(),binary=new Writer(profile),textures=new Textures(binary);
  const {root,nodes:tree}=hierarchy(scene.objects);
  const visible=new Set<string>();root.traverseVisible(n=>{if(n!==root)visible.add(n.userData.id);});
  const objects=scene.objects.filter(o=>visible.has(o.id));
  if(objects.length<scene.objects.length)binary.warnings.push(
    (scene.objects.length-objects.length)+' hidden object(s) and their subtrees were not exported.');
  const ids=new Map(objects.map((o,i)=>[o.id,i]));
  const data=new Map(scene.meshes.map(d=>[d.id,d])),mats=new Map(scene.materials.map(m=>[m.id,m]));
  const morphs=sampleMorphs(binary,extra);
  const {bindings,skins}=skeletons(binary,scene.metadata.animation as Animation|undefined,ids,tree);
  const meshCache=new Map<string,number>(),geometryCache=new Map<string,ReturnType<typeof attributes>>();
  const meshes:Json[]=[],cameras:Json[]=[],lights:Json[]=[],roots:number[]=[];
  const nodeChildren=new Map<string,number[]>();
  const nodes:Json[]=[];
  const placed={meshes:0,triangles:0,vertices:0};
  for(const o of objects){
    const source=tree.get(o.id)!;
    const rec:Json={name:o.name,extras:{veltrisId:o.id}};
    const index=nodes.push(rec)-1;
    const bound=bindings.get(o.id);
    if(o.parent_id&&!bound){
      const children=nodeChildren.get(o.parent_id)??[];
      children.push(index);nodeChildren.set(o.parent_id,children);
    }else roots.push(index);
    if(bound){
      rec.skin=bound.id;
      rec.extras={veltrisId:o.id,bindParent:o.parent_id};
    }else{
      const t=o.transform;
      rec.translation=t.position;
      rec.rotation=(o.kind==='camera'||o.kind==='light')&&Array.isArray(o.metadata.target)
        ?look(t.position,o.metadata.target,source.parent):source.quaternion.toArray();
      rec.scale=t.scale;
    }
    if(o.kind==='camera')rec.camera=cameras.push(camera(o))-1;
    if(o.kind==='light'){
      if(['directional','point'].includes(String(o.metadata.type??'directional')))rec.extensions={KHR_lights_punctual:{light:lights.push(light(o))-1}};
      else binary.warnings.push(o.id+': light type omitted; retained as a named node.');
    }
    if(!o.mesh_id)continue;
    const mesh=data.get(o.mesh_id);
    valid(mesh,'Missing mesh: '+o.mesh_id);
    const morph=morphs.get(o.id),material=o.material_id?mats.get(o.material_id):undefined;
    valid(!o.material_id||!!material,'Material unavailable: '+o.material_id);
    const scale=(material as {texture_scale?:number[]}|undefined)?.texture_scale??[1,1];
    const key=JSON.stringify([mesh.id,scale,!!material?.embedded_base||!!material?.preset,bound||morph?o.id:'',isCraft(material)||isSurface(material)]);
    let stream=geometryCache.get(key);
    if(!stream){
      stream=attributes(binary,mesh,material,bound,morph);
      geometryCache.set(key,stream);
    }
    const part=JSON.stringify([key,o.material_id]);
    let m=meshCache.get(part);
    if(m===undefined){
      const primitive={...stream,...(material?{material:textures.use(material)}:{})};
      m=meshes.push({name:mesh.id,primitives:[primitive],...(morph?{weights:morph.times.map((_,i)=>+(i===0))}:{})})-1;
      meshCache.set(part,m);
    }
    rec.mesh=m;
    placed.meshes++;placed.triangles+=mesh.indices.length/3;placed.vertices+=mesh.positions.length/3;
  }
  for(const [id,children] of nodeChildren)nodes[ids.get(id)!].children=children;
  valid(meshes.length>0,'No visible geometry');
  const clips=animations(binary,scene,ids,tree,extra,morphs);
  const doc:Json={asset:{version:'2.0',generator:'Veltris Studio • Project 02',extras:{profile,revision:scene.revision}},
    scenes:[{name:scene.name,nodes:roots}],scene:0,nodes,meshes};
  if(cameras.length)doc.cameras=cameras;
  if(lights.length){doc.extensionsUsed=['KHR_lights_punctual'];doc.extensions={KHR_lights_punctual:{lights}};}
  if(clips.length)doc.animations=clips;
  if(skins.length)doc.skins=skins;
  textures.attach(doc);
  const bytes=binary.finish(doc);
  const stats={profile,sourceRevision:scene.revision,objects:nodes.length,draws:placed.meshes,triangles:placed.triangles,vertices:placed.vertices,
    meshDefinitions:meshes.length,geometryStreams:geometryCache.size,materials:textures.materials.length,embeddedImages:textures.images.length,
    cameras:cameras.length,lights:lights.length,clips:clips.length,skins:skins.length,
    morphNodes:[...morphs.keys()].filter(k=>ids.has(k)).length,bytes:bytes.length,elapsedMs:Math.round(performance.now()-start)};
  return {bytes,stats,warnings:binary.warnings};
}
