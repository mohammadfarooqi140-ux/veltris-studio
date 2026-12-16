import {SphereGeometry,BoxGeometry,type BufferGeometry} from 'three';
import type {Scene,Entity,Vector} from '../app/contracts';
import {kinds,material} from './index';
export const camera={position:[0,0,.72] as Vector,target:[0,0,0] as Vector,fov:25,near:.005,far:3};
function mesh(id:string,g:BufferGeometry):Scene['meshes'][number]{
  const m={id,positions:Array.from(g.attributes.position.array),indices:Array.from(g.index!.array),
    normals:Array.from(g.attributes.normal.array),uvs:Array.from(g.attributes.uv.array)};
  g.dispose();return m;
}
function entity(id:string,m:string|null,mesh_id:string|null,position:Vector):Entity{
  return {id,name:id,kind:mesh_id?'mesh':'camera',material_id:m,mesh_id,parent_id:null,
    visible:true,locked:false,transform:{position,rotation:[0,0,0],scale:[1,1,1]},metadata:{}};
}
/** 4:3 swatch layout, identical UV balls and true scale (metres).
 * The continuous inlaid line behind glass makes distortion observable.
 * Returns an evaluated Scene for renderers. Use exhibitCommands for authoring. */
export function exhibit():Scene{
  const scene:Scene={schema_version:1,id:'p04.swatches',name:'Studio material exhibit',revision:0,
    meshes:[mesh('bead',new SphereGeometry(.041,48,32)),mesh('background',new BoxGeometry(.61,.49,.008)),
      mesh('line',new BoxGeometry(.57,.0015,.0004))],objects:[],materials:[],metadata:{grid:[4,3],order:[...kinds]}};
  for(const [i,kind] of kinds.entries()){
    const id='surface.'+kind;
    scene.materials.push(material({id,kind,repeat:kind==='leather'||kind==='linen'?[3,1.5]:[2,1]}));
    const o=entity('sample.'+kind,id,'bead',[(i%4-1.5)*.1,(1-Math.floor(i/4))*.1,0]);
    o.transform.rotation[1]=-Math.PI*.21;scene.objects.push(o);
  }
  scene.materials.push({id:'ground',name:'Soft grey',base_color:[.19,.21,.25,1],roughness:.84,metallic:0},
    {id:'stripe',name:'Dove stripe',base_color:[.40,.43,.45,1],roughness:.79,metallic:0});
  scene.objects.push(entity('field','ground','background',[0,0,-.046]));
  for(const i of [0,1,2])scene.objects.push(entity('line.'+i,'stripe','line',[0,(1-i)*.1-.014,-.0417]));
  const cam=entity('compare',null,null,[...camera.position]);
  cam.metadata={target:[...camera.target],fov:camera.fov,near:camera.near,far:camera.far};
  scene.objects.push(cam);return scene;
}
export function exhibitCommands(s=exhibit()){
  return [
    ...s.materials.map(args=>({op:'create_material',args})),
    ...s.meshes.map(({id,positions,indices,normals,uvs})=>({op:'upsert_mesh',args:{id,positions,indices,normals,uvs}})),
    ...s.objects.map(o=>o.kind==='camera'
      ?{op:'create_camera',args:{id:o.id,position:o.transform.position,...o.metadata}}
      :{op:'create_object',args:{id:o.id,kind:o.kind,mesh_id:o.mesh_id,material_id:o.material_id,...o.transform}})
  ];
}
