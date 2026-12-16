import {createHash} from 'node:crypto'
import type {ScenePacket} from '../viewport/contracts'
import {Stage} from '../viewport/stage'
import {png} from '../app/render'
import {Visibility,coverage} from './buffer'
import {settings,collect,bounds,lens,check,rgb,decode,type Config,type InspectOptions,type InspectionImage,type Issue,type Hooks} from './setup'
import {lighting,shade,resolve2x} from './shade'
import {decodePng} from './png'

export {compareImages,compareInspections,type CompareOptions} from './compare'
export {decodePng}
export {MODE_NAMES,VIEW_NAMES,type InspectOptions,type InspectionImage,type Issue,type Hooks} from './setup'
export type InspectionOptions=InspectOptions

function prepare(scene:ScenePacket,cfg:Config,hooks:Hooks){
  check(hooks)
  const stage=new Stage(),issues:Issue[]=[]
  try {
    // Report the Stage conversion and geometry collection separately, without a second scene walk.
    const buildStart=performance.now()
    stage.set(scene)
    const s=collect(stage,scene,cfg,issues),geometryMs=performance.now()-buildStart
    const light=lighting(stage,s,cfg,hooks)
    const {width,height,modes}=cfg
    // IDs must always resolve to a single face. Do not average diagnostic
    // colours, or combine disagreeing subpixel samples with an ID map.
    const factor=cfg.quality==='final'&&modes.length===1&&modes[0]==='beauty'&&width*height<=1048576?2:1
    const b=new Visibility(width*factor,height*factor,{
      normals:modes.some(x=>['normals','beauty','contact','shadow'].includes(x)),wire:modes.includes('wireframe'),
      uv:modes.includes('uv')||(modes.includes('beauty')&&light.mats.some(m=>!!m.tile))
    })
    function rawFrame(job:Config['jobs'][number],measure=true){
      const {camera,target}=lens(stage,s,cfg,job)
      b.draw(s.items,camera,light.opacity,hooks)
      const seen=measure?coverage(b,s.items,factor):[]
      for(const c of seen){
        if(!c.pixels)issues.push({id:c.id,code:'not-visible',view:job.name})
        else if(c.touchesBorder)issues.push({id:c.id,code:'edge-clipped',view:job.name})
      }
      const images:(Omit<InspectionImage,'bytes'>&{rgba:Uint8Array|Uint8ClampedArray})[]=[]
      let depthRange:number[]|undefined
      for(const mode of modes){
        check(hooks)
        const rendered=shade(b,s,camera,light,cfg,mode,hooks)
        depthRange=rendered.depthRange??depthRange
        const pixels=factor===2?resolve2x(rendered.pixels,width,height):rendered.pixels
        images.push({name:job.name+'-'+mode+'.png',view:job.name,mode,width,height,rgba:pixels})
      }
      const info={
        view:job.name,camera:{
          projection:camera.type,position:camera.position.toArray(),target:target.toArray(),up:camera.up.toArray(),
          near:camera.near,far:camera.far,fov:'fov'in camera?camera.fov:undefined,
          matrixWorld:camera.matrixWorld.toArray(),projectionMatrix:camera.projectionMatrix.toArray(),
          viewProjection:b.vp.toArray(),
        },
        coverage:seen,depthRange,
      }
      return {images,info}
    }
    function frame(job:Config['jobs'][number],measure=true){
      const {images,info}=rawFrame(job,measure)
      return {images:images.map(({rgba,...spec})=>({...spec,bytes:png(spec.width,spec.height,rgba)})),info}
    }
    const objects=s.items.map((item,i)=>({
      id:item.id,name:item.node.name,parentId:stage.objects.get(item.id)?.parent_id??null,meshId:item.node.userData.mesh_id as string,
      materialId:item.material,rgb:rgb(item.code),materialRgb:rgb(item.matCode),firstFace:item.firstFace,faces:item.triangles,
      bounds:bounds(item.box),hasUV:!!item.g.attributes.uv,
      appearance:!modes.includes('beauty')?'diagnostic':light.mats[i].craft?'layered-albedo-orm-normal':light.mats[i].tile?'base-tile':'scalar'
    }))
    return {s,light,frame,rawFrame,stage,issues,objects,factor,geometryMs}
  }catch(e){stage.clear();throw e}
}

/** Single opaque or alpha beauty frame, without doing an image encode or file write.
 * Rendering receipt intentionally distinguishes scene/shadow setup from pixel work. */
export function inspectRasterFrame(scene:ScenePacket,options:InspectOptions={},hooks:Hooks={}){
  const started=performance.now()
  const cfg=settings({...options,modes:['beauty'],turntable:0})
  if(cfg.jobs.length!==1)throw Error('Raster frame requires exactly one view')
  const ctx=prepare(scene,cfg,hooks)
  try{
    const beforePixels=performance.now()
    const {images,info}=ctx.rawFrame(cfg.jobs[0])
    const afterPixels=performance.now(),frame=images[0]
    check(hooks)
    hooks.progress?.(1,1,frame.view)
    return {width:frame.width,height:frame.height,rgba:frame.rgba,camera:info.camera,
      stats:{backend:'cpu-raster',sceneId:scene.id,revision:scene.revision,triangles:ctx.s.triangles,
        instances:ctx.s.items.length,samplesPerPixel:ctx.factor**2,issueCount:ctx.issues.length,
        geometryMs:ctx.geometryMs,scenePrepMs:beforePixels-started-ctx.geometryMs,
        setupMs:beforePixels-started,pixelMs:afterPixels-beforePixels,renderMs:afterPixels-started}}
  }finally{ctx.stage.clear()}
}

/** Render a bounded package. No disk effects. Caller persists named images and metadata. */
export function inspectScene(scene:ScenePacket,options:InspectOptions={},hooks:Hooks={}){
  const cfg=settings(options),ctx=prepare(scene,cfg,hooks)
  try{
    const {s,light,frame,factor}=ctx
    const images:InspectionImage[]=[],views:ReturnType<typeof frame>['info'][]=[]
    for(const job of cfg.jobs){
      const result=frame(job);images.push(...result.images);views.push(result.info)
      hooks.progress?.(views.length,cfg.jobs.length,job.name)
    }
    const used=new Set(s.items.map(x=>x.material))
    const metadata={
      schema:'veltris.inspection/1',sceneId:scene.id,revision:scene.revision,width:cfg.width,height:cfg.height,quality:cfg.quality,
      samplesPerPixel:factor*factor,transparent:cfg.transparent,backend:'cpu',bounds:bounds(s.all),focus:bounds(s.detail),
      stats:{sceneObjects:scene.objects.length,sceneMeshes:scene.meshes.length,selectedObjects:s.items.length,
        instances:s.items.length,vertices:s.vertices,triangles:s.triangles,meshes:new Set(ctx.objects.map(o=>o.meshId)).size},
      lighting:{type:cfg.lighting,direction:light.sun.direction.toArray(),intensity:light.sun.intensity,
        color:light.sun.color.toArray(),shadowResolution:light.shadow?.width??0,contactRadius:light.contactRadius},
      materials:scene.materials.filter(m=>used.has(m.id)).map(m=>({id:m.id,name:m.name,baseColor:m.base_color,
        preset:m.preset,metallic:m.metallic,roughness:m.roughness})),
      objects:ctx.objects,views,issues:ctx.issues,
      images:images.map(({bytes,...entry})=>({...entry,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')})),
      conventions:{
        bounds:'inclusive pixels, top left origin; pixels are sample-weighted visible area',matrices:'column-major; right handed Y up, +Z front',
        id:'RGB24, 0=background or unassigned material. Pair object-id and face-id. decode via identifyPixel.',
        normals:'world XYZ mapped from [-1,1] to [0,255]',depth:'camera-space distance in depthRange, near=255 far=30',
        uv:'fractional U,V mapped to red,green; blue=12x12 checks, yellow=tile boundary, magenta=missing UV',
        contact:'visible-surface proximity occlusion proxy; not a collision test',shadow:'directional depth visibility; dark=blocked',
      },
      limits:['Frontmost nonzero-opacity surface, no glass transmission or multilayer compositing.',
        'Studio or scene directional key plus analytic sky. No HDRI or indirect bounce. Final layered maps bounded to 2M texels, then base-tile fallback.',
        'Issues are observations (an edge can be an intended crop); visual judgement belongs to the caller.']
    }
    return {metadata,images}
  }finally{ctx.stage.clear()}
}
export type InspectionResult=ReturnType<typeof inspectScene>
export type InspectionMetadata=InspectionResult['metadata']

/** Hold one isolated derived scene across the full orbit, then call dispose(). */
export function prepareOrbit(scene:ScenePacket,options:InspectOptions={},hooks:Hooks={}) {
  const cfg=settings({...options,views:['perspective'],modes:['beauty'],orbit:true,turntable:0})
  let ctx:ReturnType<typeof prepare>|undefined=prepare(scene,cfg,hooks)
  const render=(azimuth:number)=>{
    if(!ctx)throw Error('Orbit disposed')
    if(!Number.isFinite(azimuth))throw Error('Finite orbit angle required')
    return ctx.frame({name:'perspective',azimuth:azimuth%360,orbit:true},false).images[0].bytes
  }
  return Object.assign(render,{dispose(){ctx?.stage.clear();ctx=undefined}})
}

/** A face ID alone identifies the stable object/mesh/material and LOCAL zero-based
 * triangle index. Verify the image hash so IDs cannot be paired to stale edits. */
export function identifyPixel(metadata:InspectionMetadata,bytes:Uint8Array,x:number,y:number){
  const digest=createHash('sha256').update(bytes).digest('hex')
  const encoded=['face-id','object-id','material-id'].map(mode=>metadata.images.find(i=>i.sha256===digest&&i.mode===mode)).find(Boolean)
  if(!encoded)throw Error('Use an unmodified ID pass from this exact inspection')
  const {width,height,pixels}=decodePng(bytes)
  if(!Number.isInteger(x)||!Number.isInteger(y)||x<0||y<0||x>=width||y>=height)throw Error('Pixel outside image')
  const i=4*(y*width+x),value=pixels[i]*65536+pixels[i+1]*256+pixels[i+2]
  if(!value)return null
  const face=decode(value),color=(c:number[])=>c[0]*65536+c[1]*256+c[2]===value
  const item=metadata.objects.find(o=>encoded.mode==='face-id'?face>=o.firstFace&&face<o.firstFace+o.faces:
    encoded.mode==='object-id'?color(o.rgb):color(o.materialRgb))
  if(!item)throw Error('Unknown ID')
  return {materialId:item.materialId,id:encoded.mode==='material-id'?undefined:item.id,
    meshId:encoded.mode==='material-id'?undefined:item.meshId,face:encoded.mode==='face-id'?face-item.firstFace:undefined}
}
