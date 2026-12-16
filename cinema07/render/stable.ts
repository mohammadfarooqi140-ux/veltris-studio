import {prepareFilaments,compositeFilaments} from './filaments'
/** CPU-only native stage: Three geometry, transforms and camera; no WebGL or device creation. */
import {Stage, makeCamera} from '../../viewport/stage'
import {Visibility} from '../../inspection/buffer'
import {settings, type Selection, type Hooks} from '../../inspection/setup'
import {lighting} from '../../inspection/shade'
import {shadeStable} from './stable-shade'
import {MipSampler} from './mipmap'
import {check} from './contract'
import type {RasterOptions} from './raster'
/** Conservative local clipping: preserve all geometry, tighten z precision for small distant subjects.
 * In NDC a single Float32 ULP corresponds to ~ z²(1/near - 1/far) / 2^25 in view-space metres at worst. */
export function clipVolume(near:number,far:number,minZ:number,maxZ:number){
 const n=Math.max(near,minZ*.9),f=Math.min(far,maxZ*1.1)
 const tightened=n<f&&minZ>0
 const a=tightened?n:near,b=tightened?f:far,z=(Math.max(near,minZ)+Math.min(far,maxZ))*.5
 const quant=(n:number,f:number)=>z*z*(1/n-1/f)/2**25
 return {sourceNear:near,sourceFar:far,near:a,far:b,z,sourceStepM:quant(near,far),stepM:quant(a,b)}
}
import {Box3} from 'three'
import type {ScenePacket} from '../../viewport/contracts'

// Reuse geometry and mip pyramids across camera samples. Never persist evaluated geometry into masters.
export class StableRenderer {
 private sampler=new MipSampler()
 private stage = new Stage()
 private buffer?:Visibility
 clear(){this.stage.clear();this.buffer=undefined;this.sampler=new MipSampler()}
 draw(scene:ScenePacket,width:number,height:number,options:Omit<RasterOptions,'quality'|'layoutTriangles'>={}){
   check(width*height<=1048576,'4x stable CPU grid requires at most 1048576 output pixels')
   this.sampler.reset()
   const cfg=settings({width,height,lighting:'environment',modes:['beauty'],views:['camera'],quality:'draft',transparent:!!options.transparent})
   const hooks:Hooks={cancelled:options.cancelled}
   const stage=this.stage
   if(!stage.pose(scene))stage.set(scene)
   if(!stage.camera&&!options.cameraId)throw Error('Native frame needs a camera')
   const {camera}=makeCamera(stage,width,height,'camera',options.cameraId)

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
   // Resolve exact coincident-depth ties by stable ID, not scene submission order.
   s.items.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0)
   const bounds=s.all.clone().applyMatrix4(camera.matrixWorldInverse)
   const clip=clipVolume(camera.near,camera.far,-bounds.max.z,-bounds.min.z)
   camera.near=clip.near;camera.far=clip.far;camera.updateProjectionMatrix()
   const light=lighting(stage,s,cfg,hooks)
   const factor=2
   const uv=light.mats.some(m=>!!m.tile)
   if(!this.buffer||this.buffer.width!==width*factor||this.buffer.height!==height*factor||this.buffer.flags.uv!==uv)
     this.buffer=new Visibility(width*factor,height*factor,{normals:true,wire:false,uv})
   const b=this.buffer
   const fil=options.filaments?prepareFilaments(stage,s.items,camera,width,height,options.filaments):null
   b.draw(s.items,camera,fil?light.opacity.map((alpha,i)=>fil.mask.has(i)?0:alpha):light.opacity,hooks)
   const {pixels:rgba,stats}=shadeStable(b,camera,light,!cfg.transparent,this.sampler,hooks)
   const depth=new Float32Array(width*height)
   const {far,near}=camera
   for(let y=0,k=0;y<height;y++)for(let x=0;x<width;x++,k++){
     const j=factor*(x+y*b.width)
     const z=Math.min(b.depth[j],b.depth[j+1],b.depth[j+b.width],b.depth[j+b.width+1])
     depth[k]=Number.isFinite(z)?(2*near*far)/(far+near-z*(far-near)):Infinity
   }
   const strands=fil?{...compositeFilaments(rgba,depth,width,height,fil.tubes,fil.floor),meshes:fil.mask.size,segments:fil.tubes.length}:undefined
   return {rgba,depth,strands,triangles:s.triangles,objects:s.items.length,geometryHits:stage.store.hits,clip,stats,
     samples:factor*factor,proxies:stage.proxies.size,projection:camera.projectionMatrix.toArray(),cameraMatrix:camera.matrixWorld.toArray()}
 }
}
