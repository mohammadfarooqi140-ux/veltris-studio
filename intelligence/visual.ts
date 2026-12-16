import {Vector3} from 'three';
import {renderCPU} from '../viewport/cpu';
import {Stage} from '../viewport/stage';
import {png} from '../app/render';
import {ensure} from '../app/guard';
import type {Entity,Scene,Vector} from '../app/contracts';
import type {costPlan} from './validation';
import type {diff} from './context';
import type {Recipe} from './recipes';

type Packet=Parameters<typeof renderCPU>[0];
function pose(before:Scene,after:Scene,focus:string){
  const stage=new Stage();
  try{
    stage.set(after as Packet);
    const bounds=stage.bounds(focus);
    if(bounds.isEmpty())return;
    const c=bounds.getCenter(new Vector3()),s=bounds.getSize(new Vector3());
    const d=Math.max(.12,s.y*1.52,s.x*1.02)+s.z*.68;
    let id='creation.review';
    const used=new Set([...before.objects,...after.objects].map(o=>o.id));
    while(used.has(id))id+='_';
    const position:Vector=[c.x+d*.26,c.y+d*.28,c.z+d];
    return {id,name:'Temporary review camera',kind:'camera',visible:true,locked:false,
      parent_id:null,mesh_id:null,material_id:null,metadata:{fov:44,near:.02,far:5000,target:c.toArray()},
      transform:{position,rotation:[0,0,0],scale:[1,1,1]}} satisfies Entity;
  }finally{stage.clear();}
}
export async function feedback(before:Scene,after:Scene,changes:ReturnType<typeof diff>,
  recipe:Recipe,cost:ReturnType<typeof costPlan>,camera?:string){
  const {width,height,maxTriangles}=cost;
  const animated=changes.metadata.includes('animation')||changes.affected.includes('weather.harbour');
  const sampleTime=animated?1.25:null;
  if(sampleTime!==null){
    const {playbackScene}=await import('../app/playback');
    before=playbackScene(before,sampleTime,undefined,cost.mode);
    after=playbackScene(after,sampleTime,undefined,cost.mode);
  }
  const commonCam=camera??(recipe.view==='camera'?'camera.1.harbour':undefined);
  if(commonCam)for(const s of [before,after])ensure(s.objects.some(o=>o.id===commonCam&&o.kind==='camera'),
    'Choose a review camera in both snapshots.','ai_camera');
  const changedCamera=!commonCam&&!recipe.focus
    ?[...changes.added,...changes.changed].find(id=>after.objects.some(o=>o.id===id&&o.kind==='camera'))
    :undefined;
  const focus=recipe.focus??(changes.affected.includes('weather.harbour')?'ship.main.course.sail':null)??changes.affected.find(id=>after.objects.some(o=>o.id===id&&o.mesh_id));
  const preview=focus&&!commonCam&&!changedCamera?pose(before,after,focus):undefined;
  const capture=(s:Scene,sourceCam?:string)=>renderCPU((preview?{...s,objects:[...s.objects,preview]}:s) as Packet,
    {width,height,cameraId:preview?.id??commonCam??sourceCam,maxTriangles});
  const oldCamera=changedCamera&&before.objects.some(o=>o.id===changedCamera)?changedCamera:undefined;
  const a=capture(before,oldCamera),b=capture(after,changedCamera);
  let changedPixels=0;
  for(let i=0;i<a.pixels.length;i+=4){
    if(Math.abs(a.pixels[i]-b.pixels[i])>=3||Math.abs(a.pixels[i+1]-b.pixels[i+1])>=3||Math.abs(a.pixels[i+2]-b.pixels[i+2])>=3)changedPixels++;
  }
  const encode=(v:typeof a)=>({width,height,mime:'image/png',triangles:v.triangles,drawCalls:v.drawCalls,
    base64:png(width,height,v.pixels).toString('base64')});
  const warnings:string[]=[];
  if(!changedPixels)warnings.push('No visible pixel difference in this still. Inspect the numeric changes and check timeline playback for animated drivers.');
  if(!a.triangles&&!b.triangles)warnings.push('No rendered triangles in either frame. Check the camera and scene.');
  return {before:encode(a),after:encode(b),feedback:{focus:focus??null,camera:commonCam??changedCamera??(preview?'fitted':'active'),
    changedPixels,sampleTime,warnings,corrections:recipe.corrections??[],
    method:'CPU previews of the two native snapshots. RGB change threshold 3; not a semantic or photoreal quality score.'}};
}
