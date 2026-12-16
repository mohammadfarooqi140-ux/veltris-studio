import {prepareFilaments,compositeFilaments,type Filaments} from './filaments'
/** CPU-only native stage: Three geometry, transforms and camera; no WebGL or device creation. */
import {Stage, makeCamera} from '../../viewport/stage'
import {Visibility} from '../../inspection/buffer'
import {settings, type Selection, type Hooks} from '../../inspection/setup'
import {lighting, shade, resolve2x} from '../../inspection/shade'
import {Box3} from 'three'
import type {ScenePacket} from '../../viewport/contracts'
import {createHash} from 'node:crypto'
export type RasterOptions = {quality?:'draft'|'final', cameraId?:string, transparent?:boolean, layoutTriangles?:number, cancelled?:()=>boolean, filaments?:Filaments}
export function bakeKey(scene:ScenePacket, options:RasterOptions={}) {
  return createHash('sha256').update(JSON.stringify(['lighting07/v1',scene.meshes,scene.materials,
    scene.objects.filter(o=>o.kind!=='camera'),options.quality,options.layoutTriangles])).digest('hex')
}
// Caches only between identical fixed lighting setups. Never persist evaluated geometry into masters.
export class RasterWorker {
 private stage = new Stage()
 private light?:ReturnType<typeof lighting>
 private lightKey=''
 private buffer?:Visibility
 clear(){this.stage.clear();this.light=undefined;this.buffer=undefined}
 draw(scene:ScenePacket,width:number,height:number,options:RasterOptions={},staticBake=false){
   const cfg=settings({width,height,lighting:'environment',modes:['beauty'],views:['camera'],quality:options.quality??'draft',transparent:!!options.transparent})
   const hooks:Hooks={cancelled:options.cancelled}
   const stage=this.stage
   if(!stage.pose(scene))stage.set(scene)
   if(!stage.camera&&!options.cameraId)throw Error('Native frame needs a camera')
   const {camera}=makeCamera(stage,width,height,'camera',options.cameraId)
   if(options.layoutTriangles)stage.updateLOD(camera.position, options.layoutTriangles)
   const s:Selection={items:[],triangles:0,vertices:0,all:new Box3(),detail:new Box3(),frame:new Box3()}
   for(const node of stage.drawn){
     const {id,material_id}=node.userData
     const g=stage.geometry(node)
     const box=g.boundingBox!.clone().applyMatrix4(node.matrixWorld)
     const triangles=g.index!.count/3
     if(!Number.isFinite(box.min.x+box.min.y+box.min.z+box.max.x+box.max.y+box.max.z))throw Error('Nonfinite bounds '+id)
     s.items.push({id,node,g,box,triangles,firstFace:s.triangles+1,material:material_id??null,code:0,matCode:0})
     s.all.union(box);s.triangles+=triangles;s.vertices+=g.attributes.position.count
     if(s.items.length>8192||s.triangles>3e6)throw Error('Inspection cap exceeded')
   }
   if(!s.items.length)throw Error('Empty shot')
   s.frame.copy(s.all);s.detail.copy(s.all)
   const key=staticBake&&!options.layoutTriangles ? bakeKey(scene,options)+':'+width+':'+height : ''
   const reusedBake=!!(key&&this.lightKey===key&&this.light)
   const light=reusedBake?this.light!:lighting(stage,s,cfg,hooks)
   this.lightKey=key;this.light=key?light:undefined
   const factor=cfg.quality==='final'&&width*height<=1048576 ? 2 : 1
   const uv=light.mats.some(m=>!!m.tile)
   if(!this.buffer||this.buffer.width!==width*factor||this.buffer.height!==height*factor||this.buffer.flags.uv!==uv)
     this.buffer=new Visibility(width*factor,height*factor,{normals:true,wire:false,uv})
   const b=this.buffer
   const fil=options.filaments?prepareFilaments(stage,s.items,camera,width,height,options.filaments):null
   b.draw(s.items,camera,fil?light.opacity.map((alpha,i)=>fil.mask.has(i)?0:alpha):light.opacity,hooks)
   const {pixels}=shade(b,s,camera,light,cfg,'beauty',hooks)
   const resolved=factor===2?resolve2x(pixels,width,height):pixels
   const rgba=new Uint8Array(resolved.buffer,resolved.byteOffset,resolved.byteLength)
   const depth=new Float32Array(width*height)
   const {far,near}=camera
   for(let y=0,k=0;y<height;y++)for(let x=0;x<width;x++,k++){
     const j=factor*(x+y*b.width)
     const z=factor===1?b.depth[j]:Math.min(b.depth[j],b.depth[j+1],b.depth[j+b.width],b.depth[j+b.width+1])
     depth[k]=Number.isFinite(z)?(2*near*far)/(far+near-z*(far-near)):Infinity
   }
   const strands=fil?{...compositeFilaments(rgba,depth,width,height,fil.tubes,fil.floor),meshes:fil.mask.size,segments:fil.tubes.length}:undefined
   return {rgba,depth,strands,triangles:s.triangles,objects:s.items.length,geometryHits:stage.store.hits,bakeHit:reusedBake,
     samples:factor*factor,proxies:stage.proxies.size,projection:camera.projectionMatrix.toArray(),cameraMatrix:camera.matrixWorld.toArray()}
 }
}
export function raster(scene:ScenePacket,width:number,height:number,options:RasterOptions={}){
 const worker=new RasterWorker()
 try{return worker.draw(scene,width,height,options)}finally{worker.clear()}
}
