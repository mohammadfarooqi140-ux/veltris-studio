/** Project 04 headless integration. The engine works from an immutable native snapshot. */
import type {Args,Scene} from './contracts';
import {ensure,only,record} from './guard';
import type {ProOptions} from '../render04/types';
import type {SceneJob} from '../compute04/policy';

const operating=['width','height','samples','bounces','cameraId','preset','transparent','floor','exposure','tone','azimuth','elevation','indirect','adaptive','lightingPreset'];
const acceptedPreset=['draft','balanced','studio'];
const acceptedLights=['porcelain','nocturne','gallery','north'];
export function renderingOptions(a:Args, profile:string) {
 const n=(key:string,def:number,min:number,max:number,integer=false)=>{
   const v=a[key]??def;
   ensure(typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max&&(!integer||Number.isInteger(v)),key+' out of range');
   return v;
 };
 const boolean=(key:string,def:boolean)=>{
   const v=a[key]??def; ensure(typeof v==='boolean','Expected boolean: '+key); return v;
 };
 const preset=a.preset??'draft';
 ensure(typeof preset==='string'&&acceptedPreset.includes(preset),'Unknown rendering preset');
 const tag=preset as NonNullable<ProOptions['preset']>;
 const width=n('width',384,32,4096,true),height=n('height',384,32,4096,true);
 ensure(width*height<=4_194_304,'At most 4 megapixels per automatic render');
 const spp=n('samples',tag==='draft'?2:tag==='balanced'?4:12,1,128,true);
 const bounces=n('bounces',tag==='draft'?2:tag==='balanced'?3:4,0,6,true);
 const cameraId=a.cameraId;
 ensure(cameraId===undefined||typeof cameraId==='string'&&cameraId.length>0&&cameraId.length<=96,'Invalid cameraId');
 const lightingPreset=a.lightingPreset;
 ensure(lightingPreset===undefined||typeof lightingPreset==='string'&&acceptedLights.includes(lightingPreset),'Unknown lighting preset');
 const tone=a.tone??'filmic';ensure(tone==='filmic'||tone==='neutral','Invalid tone');
 const opts:ProOptions={width,height,spp,bounces,preset:tag,tone,
  exposure:n('exposure',0,-4,4),azimuth:n('azimuth',35,-360,360),elevation:n('elevation',22,-89,89),
  transparent:boolean('transparent',false),floor:boolean('floor',true),indirect:boolean('indirect',false),
  adaptive:n('adaptive',0,0,.3),views:[cameraId?'camera':'perspective'],
  ...(cameraId?{cameraId}:{})};
 const mode=['Eco','Balanced','Maximum','Custom','Distributed'].includes(profile)?profile as SceneJob['mode']:'Eco';
 return {opts,mode,lightingPreset:lightingPreset as string|undefined};
}
export function parseP04Render(name:string,a:Args,profile:string){
 only(a,[...operating,...(name==='project04_render'?['folder']:[])]);
 return renderingOptions(a,profile);
}
export function checkedMeshPlacement(value:unknown){
 const o=value??{};
 ensure(record(o),'Expected object placement');
 only(o,['material_id','parent_id','transform']);
 return o;
}
export function sourceMesh(scene:Scene,id:unknown){
 ensure(typeof id==='string'&&id.length>0,'Expected source object ID');
 const object=scene.objects.find(o=>o.id===id);
 const mesh=scene.meshes.find(m=>m.id===object?.mesh_id);
 ensure(object&&mesh,'Source object has no editable mesh','not_found');
 return {object,mesh};
}
