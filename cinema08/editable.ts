/** Native editable effect snapshot plus portable artist-controlled redo.
 * The movie still derives independently evaluated exact-time layers. */
import {readFileSync,writeFileSync,copyFileSync,mkdirSync,mkdtempSync,existsSync,constants,realpathSync} from 'node:fs'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {location,Engine} from '../headless/engine'
import type {Scene,Args} from '../app/contracts'
import {sha256} from '../cinema07/study'
import {impactSceneAt,isolatedImpactAt,planImpact} from './impact'
import type {ScenePacket} from '../viewport/contracts'
import {exportGlb} from '../world/glb'
import {caseSeed,componentKey,variantRange} from './flood-watch'
const t=136/30, display='Flood Watch - Editable Impact'
type Edit={op:string;args:Args}
let n=0
async function run<T extends Args=Args>(engine:Engine,op:string,args:Args={},rev?:number):Promise<T>{
 const r=await engine.run({id:++n,op,args,expected_revision:rev})
 if(!r.ok)throw Error(op+': '+r.error?.message)
 const d=r.result as Args
 if(!d.paged)return d as T
 let offset:number|null=0;const chunks:Buffer[]=[]
 while(offset!==null){
   const p:{data:string;next_offset:number|null}=await run(engine,'result_page',{token:d.token,offset,limit:32768})
   chunks.push(Buffer.from(p.data,'base64'));offset=p.next_offset
 }
 const raw=Buffer.concat(chunks);assert.equal(sha256(raw),d.sha256)
 return JSON.parse(raw.toString('utf8')) as T
}
function toNative(s:ScenePacket){
 const edits:Edit[]=[]
 const nativeId=(id:string)=>/^[a-zA-Z0-9_.:-]+$/.test(id)?id:'fx08.binding.'+sha256(id).slice(0,16)
 for(const m of s.materials)edits.push({op:'create_material',args:{id:nativeId(m.id),name:m.name,base_color:m.base_color,roughness:m.roughness??.74,metallic:m.metallic??0}})
 const meshes=new Map(s.meshes.map(m=>[m.id,m]))
 for(const o of s.objects){
   const transform={position:o.transform.position,rotation:o.transform.rotation,scale:o.transform.scale}
   if(o.kind==='camera'){
     const prop=o.metadata??{}
     edits.push({op:'create_camera',args:{id:o.id,name:o.name,position:transform.position,fov:prop.fov,target:prop.target,
         metadata:{...prop}}})
   }else if(o.mesh_id) {
     const m=meshes.get(o.mesh_id);assert(m)
     const vertices=[];for(let i=0;i<m.positions.length;i+=3)vertices.push(m.positions.slice(i,i+3))
     const faces=[];for(let i=0;i<m.indices.length;i+=3)faces.push(m.indices.slice(i,i+3))
     edits.push({op:'create_mesh',args:{id:o.id,name:o.name,mesh_id:m.id,material_id:o.material_id?nativeId(o.material_id):undefined,
       vertices,faces,...(m.uvs?{uvs:m.uvs}:{}),...transform,metadata:o.metadata}})
   }else edits.push({op:'create_object',args:{id:o.id,name:o.name,kind:'group',...transform,metadata:o.metadata}})
 }
 return edits
}
async function build(){
 const out=join(location,'cinema08','evidence','Editable')
 mkdirSync(out,{recursive:true});assert.equal(realpathSync(out),out)
 for(const suffix of ['.veltris.json','.glb',' - Controls.json',' - Receipt.json'])assert(!existsSync(join(out,display+suffix)),'Do not overwrite the editable proof')
 const stash=join(location,'.build');mkdirSync(stash,{recursive:true})
 const w=mkdtempSync(join(stash,'p08-native-'));mkdirSync(join(w,'bin'))
 const bin=process.platform==='win32'?'veltris-core.exe':'veltris-core'
 copyFileSync(join(location,'core','target','release',bin),join(w,'bin',bin),constants.COPYFILE_EXCL)
 const opt={event:4.3,seed:caseSeed,variant:'after' as const}
 const commands=toNative(isolatedImpactAt(t,opt))
 const e=new Engine(w)
 let saved!:{file:string;sha256:string}
 try{
  const init=await run<{revision:number}>(e,'session_create',{name:'p08-impact',brief:{request:'Editable fictional timber impact and clean contact study',components:['Deck','timber fragments','locked camera'],acceptance:['Reopen without source mutations','Retain original stage geometry and artistic timing']}})
  const edit=await run<{revision:number}>(e,'transaction',{name:'Original P08 effect snapshot',commands},init.revision)
  await run(e,'validate_scene')
  saved=await run<{file:string;sha256:string}>(e,'save_project',{name:display},edit.revision)
 }finally{e.close()}
 const r=new Engine(w)
 let scene:Scene
 try{
   await run(r,'open_project',{name:display});await run(r,'validate_scene');scene=await run<Scene&Args>(r,'query_scene')
 }finally{r.close()}
 const glb=exportGlb(scene,'archive')
 const binary=readFileSync(join(w,saved.file))
 assert.equal(sha256(binary),saved.sha256)
 writeFileSync(join(out,display+'.veltris.json'),binary,{flag:'wx'})
 writeFileSync(join(out,display+'.glb'),glb.bytes,{flag:'wx'})
 const comparison={frame:136,time:t,fps:30,variantRange,opt,source:componentKey(),fixture:'original procedural barrier and stage',
    plan:planImpact(opt),cleanNeutral:impactSceneAt(3.9,{...opt,variant:'before'}).objects.map(o=>o.id),
    limitations:'Native stores this snapshot, not volumetric shader or editable physics. The controls and replay source preserve evaluation, stable fragment lifecycles, and variant shooting state.'}
 writeFileSync(join(out,display+' - Controls.json'),JSON.stringify(comparison,null,2),{flag:'wx'})
 const log={native:sha256(binary),glb:sha256(glb.bytes),objects:scene.objects.length,meshes:scene.meshes.length,interchange:glb.stats}
 writeFileSync(join(out,display+' - Receipt.json'),JSON.stringify(log,null,2),{flag:'wx'})
 console.log(JSON.stringify({out,...log}))
}
if(import.meta.main)await build()
