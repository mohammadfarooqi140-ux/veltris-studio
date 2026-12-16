import {strict as assert} from 'node:assert'
import {mkdirSync,existsSync} from 'node:fs'
import {join,resolve,relative} from 'node:path'
import {CorePipe} from '../app/native'
import type {Scene,Args} from '../app/contracts'
import {inspectRasterFrame} from '../inspection'
import {animateScene} from '../animation/runtime'
import {surface} from '../simulation/waves'
import {nacre,pulse} from './nacre'
import {exchange} from './index'
import {saveImage} from '../output06'

const root=resolve(import.meta.dir,'..')
export async function author(dir:string){
 const rel=relative(root,dir)
 assert(rel&&!(rel.startsWith('..')||rel.includes(':')),'Use a destination inside the working directory')
 const dest=join(dir,'F.veltris.json')
 mkdirSync(dir,{recursive:true})
 assert(!existsSync(dest),'Choose an unused destination')
 const pipe=new CorePipe(root)
 async function send(op:string,args:Args={},rev?:number){
   const r=await pipe.call(op,args,rev)
   if(!r.ok)throw Error(op+' '+JSON.stringify(r.error))
   return r.result
 }
 try{
   await send('new_scene',{name:'Nacre'})
   await send('transaction',{name:'Nacre native rig',commands:nacre()},(await send('query_scene') as Scene).revision)
   const before=await send('query_scene') as Scene
   await send('save_project',{path:dest},before.revision)
   await send('open_project',{path:dest})
   const after=await send('query_scene') as Scene
   assert.equal(before.objects.length,after.objects.length)
   assert.equal(before.meshes.length,after.meshes.length)
   assert.equal(before.materials.length,after.materials.length)
   return after
 }finally{pipe.close()}
}
export function render(scene:Scene,width=720,height=480,time=0,quality:'draft'|'final'='final'){
 const pose=animateScene(scene,time,'hover')
 const sample={...pose,meshes:pose.meshes.map(m=>m.metadata?.dynamic_surface?{...m,normals:surface(m,m.positions).normals!}:m)}
 return inspectRasterFrame(sample,{width,height,quality,views:['camera'],cameraId:'portrait'})
}
if(import.meta.main){
 const dir=resolve(process.argv[2]??'.build/preview-f')
 const scene=await author(dir)
 console.log(exchange(scene,{target:'mobile'},pulse(scene)).receipt)
 const image=render(scene,640,432,.12)
 console.log(image.stats,saveImage(join(dir,'preview'),image))
}
