import {rayRoot,rayStopped} from './control'
export {newRayControl,rayStarted,requestRayStop,disposeRayControl} from './control'
import * as T from 'three'
import {join} from 'node:path'
import {existsSync,readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {Stage} from '../viewport/stage'
import type {ScenePacket, Surface} from '../viewport/contracts'
import {png} from '../app/render'
import {settings, collect, lens, type Issue} from '../inspection/setup'
import {craftChannels} from '../inspection/craft'
import {masterBytes, decodeBaseColor, bakeMaterial, type Tile, type MasterBase} from '../materials/index.mjs'

import {isSurface,channels} from '../materials04/index'
import type {ProOptions, ProHooks, V3, RectLight} from './types'
export type {ProOptions, ProHooks, V3, RectLight} from './types'
export const backend='veltris-ray/1'
const exe=join(import.meta.dir,'target','release',process.platform==='win32'?'veltris-ray.exe':'veltris-ray')
export function rayAvailable(){return existsSync(exe)}
export function rayFingerprint():string {
 requireThat(rayAvailable(),'build the offline worker with cargo build --locked --release --manifest-path render04/Cargo.toml')
 return createHash('sha256').update(readFileSync(exe)).digest('hex')
}
function requireThat(x:unknown,msg:string):asserts x { if(!x)throw Error('Ray: '+msg) }
function valid(x:number,l:number,h:number,msg:string){ requireThat(Number.isFinite(x)&&x>=l&&x<=h,msg);return x }
function integer(x:number,l:number,h:number,msg:string){ requireThat(Number.isInteger(x),msg);return valid(x,l,h,msg) }
function vec(x:number[],l=0,h=65504,msg='invalid RGB'):V3 {
 requireThat(Array.isArray(x)&&x.length===3&&x.every(f=>Number.isFinite(f)&&f>=l&&f<=h),msg);return x as V3
}
const xyz=(x:T.Vector3)=>x.toArray() as V3
export const defaults={draft:{spp:2,bounces:2},balanced:{spp:4,bounces:3},studio:{spp:12,bounces:4}}
const clamp=(x:number)=>Math.min(1,Math.max(0,x))
function screen(buffer:Float32Array, opts:ProOptions, count:number){
 const gains=vec(opts.whiteBalance??[1,1,1],0,16),exposure=2**valid(opts.exposure??0,-12,12,'exposure')/count
 const pixels=new Uint8ClampedArray(buffer.length)
 for(let i=0;i<buffer.length;i+=4){
   const a=buffer[i+3]/count
   if(a===0)continue
   for(let k=0;k<3;k++){
     let y=buffer[i+k]*gains[k]*exposure/a
     if(opts.tone==='neutral'){if(y>0.8)y=1-0.04/(y-0.6)}
     else y=(y*(2.51*y+.03))/(y*(2.43*y+.59)+.14)
     pixels[i+k]=255*(y<=0.0031308?12.92*y:1.055*clamp(y)**(1/2.4)-.055)
   }
   pixels[i+3]=255*clamp(a)
 }
 return pixels
}
class Writer{
 data=Buffer.alloc(4096)
 p=0
 ensure(n:number){
   const next=this.p+n
   if(next>this.data.length){
      requireThat(next<=192*1024*1024,'max 192 MiB packet')
      const prev=this.data
      this.data=Buffer.allocUnsafe(Math.min(192*1024*1024,Math.max(next,prev.length*2)))
      prev.copy(this.data,0,0,this.p)
   }
 }
 u(x:number){this.ensure(4);this.p=this.data.writeUInt32LE(x,this.p)}
 f(x:number){valid(x,-1e12,1e12,'non-finite or excessive scene value');this.ensure(4);this.p=this.data.writeFloatLE(x,this.p)}
 v(x:number[]){requireThat(x.length>=3,'missing vector');this.f(x[0]);this.f(x[1]);this.f(x[2])}
 tex(tile?:Tile|null){
   if(!tile){this.u(0);return}
   const {width,height,data}=tile
   this.u(integer(width,1,4096,'texture width'));this.u(integer(height,1,4096,'texture height'))
   requireThat(data.length===width*height*4,'texture payload')
   this.ensure(data.length);this.data.set(data,this.p);this.p+=data.length
 }
}
function packMaterial(out:Writer,surface:Surface|undefined,radius:number,budget:{pixels:number}){
 const surfaceData=surface as (Surface&{ior?:number;recipe?:any;master_base?:MasterBase})|undefined
 const op=surfaceData?.recipe?.optics??{}
 const {base_color:base=[.44,.49,.55,1],metallic=0,roughness=.69,emissive=[0,0,0],texture_scale:repeat=[1,1]}=surface??{}
 const tint=out.p;out.v(vec(base.slice(0,3),0,1));out.v(vec(emissive.slice(0,3)))
 out.f(clamp(metallic));out.f(clamp(roughness))
 out.f(clamp(op.transmission??(1-(base[3]??1))))
 out.f(valid(surfaceData?.ior??1.5,1,5,'ior'))
 out.f(clamp(op.clearcoat??0));out.f(clamp(op.clearcoatRoughness??.15))
 out.f(valid(op.anisotropy??0,-1,1,'anisotropy'));out.f(op.anisotropyRotation??0)
 out.v([repeat[0],repeat[1],0]);out.f(valid(surfaceData?.normal_strength??1,0,32,'normal strength'))
 const distance=valid(op.attenuationDistance??1,1e-10,1e12,'attenuation distance')
 out.v(vec(op.attenuationColor??[1,1,1],0,1).map(v=>-Math.log(Math.max(1e-6,v))*radius/distance))
 let albedo:Tile|null|undefined,normal:Tile|undefined,orm:Tile|undefined
 if(surfaceData){
    if(isSurface(surfaceData)){
       const ch=channels(surfaceData,surfaceData.master_base?masterBytes(surfaceData.master_base):undefined)
       const tile=(data:Uint8Array):Tile=>({width:ch.size,height:ch.size,data})
       albedo=tile(ch.maps.base_color);normal=tile(ch.maps.normal);orm=tile(ch.maps.orm)
    }else{
       const prepared=craftChannels(surfaceData,{pixels:budget.pixels})
       albedo=prepared?.albedo??decodeBaseColor(surfaceData.embedded_base)
       normal=prepared?.normal;orm=prepared?.orm
       if(!albedo&&surfaceData.preset){
          const recipe=bakeMaterial(surfaceData.preset,128)
          if(recipe)albedo={data:recipe.base_color,width:128,height:128}
       }
    }
 }
 if(orm)for(let i=0;i<3;i++)out.data.writeFloatLE(1,tint+i*4)
 if(albedo)budget.pixels-=albedo.width*albedo.height
 requireThat(budget.pixels>=0,'over 4M texture budget; isolate materials or choose smaller masters')
 out.tex(albedo);out.tex(orm);out.tex(normal)
}

// Cache only six fitted RGB values, not the input pixels. The SHA is paid on
// every lookup to detect in-place edits, including caller-owned subarray views.
const hemispheres=new Map<string,{sky:V3;horizon:V3}>()
function fitEnvironment(ew:number,eh:number,rgb:Float32Array){
 const data=new Uint8Array(rgb.buffer,rgb.byteOffset,rgb.byteLength)
 const key=ew+':'+eh+':'+createHash('sha256').update(data).digest('hex')
 const hit=hemispheres.get(key)
 if(hit){hemispheres.delete(key);hemispheres.set(key,hit);return {...hit,lightingCache:'hit' as const}}
 const sums=[[0,0,0,0],[0,0,0,0]]
 for(let y=0;y<eh;y++){
    const weight=Math.sin((y+.5)*Math.PI/eh),avg=sums[y<eh/2?0:1]
    for(let x=0;x<ew;x++)for(let k=0;k<3;k++)avg[k]+=weight*valid(rgb[(y*ew+x)*3+k],0,65504,'HDR range')
    avg[3]+=weight*ew
 }
 const fit={sky:vec(sums[0].slice(0,3).map(k=>k/sums[0][3])),horizon:vec(sums[1].slice(0,3).map(k=>k/sums[1][3]))}
 if(hemispheres.size>=8)hemispheres.delete(hemispheres.keys().next().value!)
 hemispheres.set(key,fit)
 return {...fit,lightingCache:'miss' as const}
}

export function renderProFrame(scene:ScenePacket,options:ProOptions={},hooks:ProHooks={}){
 const now=performance.now(),deadline=now+integer(options.timeLimitMs??600000,1,600000,'timeLimitMs 1..600000')
 function check(){
   if(hooks.cancelled?.()||(hooks.stopToken!==undefined&&rayStopped(hooks.stopToken)))throw Error('Ray: cancelled')
   requireThat(performance.now()<deadline,'time budget reached')
 }
 check();requireThat(rayAvailable(),'build the offline worker with cargo build --locked --release --manifest-path render04/Cargo.toml')
 const {preset='draft',spp,bounces,exposure,whiteBalance,lights,floor=true,denoise=true,floorColor=[.18,.19,.22],top=[.30,.36,.47],bottom=[.08,.075,.07],background,aperture=0,focusDistance,tone='filmic',env,envIntensity=1,fog,aoSamples=1,timeLimitMs,seed=42,indirect=false,adaptive=0,batch,...view}=options
 requireThat(preset==='draft'||preset==='balanced'||preset==='studio','unknown preset')
 requireThat(tone==='filmic'||tone==='neutral','unknown tone')
 requireThat(typeof denoise==='boolean'&&typeof floor==='boolean'&&typeof indirect==='boolean','expected boolean')
 valid(exposure??0,-12,12,'exposure');vec(whiteBalance??[1,1,1],0,16)
 const count=integer(spp??defaults[preset].spp,1,256,'spp 1..256')
 const depth=integer(bounces??defaults[preset].bounces,0,6,'bounces 0..6')
 const cfg=settings({...view,width:view.width??384})
 requireThat(cfg.jobs.length===1&&cfg.modes.length===1&&cfg.modes[0]==='beauty','one beauty image per job')
 const {width,height}=cfg,pixels=width*height
 requireThat(pixels<=4194304,'4M pixel limit')
 const step=integer(batch??(hooks.preview||hooks.cancelled||hooks.progress?Math.min(count,4):count),1,256,'batch 1..256')
 requireThat(!(adaptive&&step<count),'adaptive requires a single batch')
 const stage=new Stage(),issues:Issue[]=[]
 try{
   stage.set(scene)
   const sel=collect(stage,scene,cfg,issues)
   requireThat(sel.triangles<=800000,'max 800000 selected triangles')
   const {camera,target}=lens(stage,sel,cfg,cfg.jobs[0])
   const box=sel.all.getBoundingSphere(new T.Sphere()),r=box.radius,c=box.center
   requireThat(Number.isFinite(r)&&r>1e-12,'degenerate scene bounds')
   const pos=(x:number[])=>xyz(new T.Vector3().fromArray(vec(x,-1e12,1e12,'vector')).sub(c).divideScalar(r))
   const axis=(x:number[])=>vec(x,-1e12,1e12,'axis').map(y=>y/r)
   const out=new Writer()
   out.u(0x332e3452); // little-endian R4.3: keep in sync with src/main.rs
   out.u(width);out.u(height);out.u(0);out.u(0);out.u(depth);out.u(integer(seed,0,4294967295,'seed'))
   out.u(0);out.f(valid(adaptive,0,.5,'adaptive'))
   const right=new T.Vector3(),up=new T.Vector3(),back=new T.Vector3()
   camera.matrixWorld.extractBasis(right,up,back)
   const ortho=camera instanceof T.OrthographicCamera
   requireThat(!(ortho&&aperture),'aperture requires perspective')
   const scale=ortho?(camera.top-camera.bottom)/(2*r*camera.zoom):Math.tan(camera.fov*Math.PI/360)/camera.zoom
   out.v(pos(xyz(camera.position)));out.v(xyz(right.multiplyScalar(scale*width/height)));out.v(xyz(up.multiplyScalar(scale)));out.v(xyz(back.negate()))
   out.u(+ortho);out.f(valid(aperture,0,r,'aperture')/r);out.f(valid(focusDistance??target.distanceTo(camera.position),1e-12,1e12,'focus distance')/r)
   let sky=vec(top),horizon=vec(bottom)
   let lightingCache:'miss'|'hit'|'none'='none'
   const beginLighting=performance.now()
   if(env){
     const ew=integer(env.width,1,4096,'env width'),eh=integer(env.height,2,2048,'env height')
     requireThat(ew*eh<=2097152&&env.rgb instanceof Float32Array&&env.rgb.length===ew*eh*3,'invalid HDR')
     const fit=fitEnvironment(ew,eh,env.rgb)
     sky=fit.sky;horizon=fit.horizon;lightingCache=fit.lightingCache
   }
   const lightingMs=performance.now()-beginLighting
   valid(envIntensity,0,16,'envIntensity')
   const fogDensity=valid(fog?.density??0,0,4,'fog density')
   const fogColor=vec(fog?.color??[.62,.68,.76])
   const fogFalloff=valid(fog?.heightFalloff??0,0,8,'fog heightFalloff')
   integer(aoSamples,1,16,'aoSamples 1..16')
   out.u(+denoise)
   out.f(fogDensity);out.v(fogColor);out.f(fogFalloff);out.u(aoSamples);out.f(envIntensity)
   out.v(sky);out.v(horizon)
   out.u(background?1:0);if(background)out.v(vec(background))
   out.u(+floor);if(floor){out.f((sel.all.min.y-c.y)/r-1e-5);out.v(vec(floorColor))}
   out.u(+indirect);out.u(+cfg.transparent)
   out.u(env?.width??0);out.u(env?.height??0);if(env){out.ensure(env.rgb.byteLength);out.data.set(new Uint8Array(env.rgb.buffer,env.rgb.byteOffset,env.rgb.byteLength),out.p);out.p+=env.rgb.byteLength}
   const defaultLights:RectLight[]=[
    {center:[-1.25,1.6,1.6],u:[.76,0,.58],v:[.26,.56,-.29],color:[13,12.3,11.7]},
    {center:[1.75,.65,.86],u:[.20,0,-.53],v:[-.25,.87,-.13],color:[4.4,5.2,6.4]},
    {center:[.65,1.4,-1.4],u:[.85,0,.34],v:[-.08,.3,.26],color:[9,9.3,10]}
   ]
   const rig=lights??defaultLights
   requireThat(Array.isArray(rig)&&rig.length<=12,'max 12 area lights')
   out.u(rig.length)
   for(const l of rig){
      const u=lights?axis(l.u):l.u, v=lights?axis(l.v):l.v
      requireThat(new T.Vector3().fromArray(u).cross(new T.Vector3().fromArray(v)).length()>1e-11,'degenerate area light')
      out.v(lights?pos(l.center):l.center);out.v(u);out.v(v);out.v(vec(l.color))
   }
   const mids=Array.from(new Set(sel.items.map(i=>i.material)))
   const byId=new Map(mids.map((id,i)=>[id,i]))
   const budget={pixels:4194304}
   out.u(mids.length)
   for(const id of mids){check();packMaterial(out,id?stage.surfaces.get(id):undefined,r,budget)}
   out.u(sel.triangles);out.ensure(sel.triangles*100)
   const normalMatrix=new T.Matrix3(),p=new T.Vector3(),n=new T.Vector3()
   for(const item of sel.items){
      check()
      const {position,normal,uv}=item.g.attributes,ix=item.g.index!.array
      const world=item.node.matrixWorld
      normalMatrix.getNormalMatrix(world)
      const reversed=world.determinant()<0
      const mat=byId.get(item.material)!
      for(let f=0;f<ix.length;f+=3){
        out.u(mat)
        for(let v=0;v<3;v++){
          const i=ix[f+(reversed&&v?3-v:v)]
          p.fromBufferAttribute(position,i).applyMatrix4(world).sub(c).divideScalar(r)
          if(normal)n.fromBufferAttribute(normal,i).applyNormalMatrix(normalMatrix);else n.set(0,0,0)
          out.f(p.x);out.f(p.y);out.f(p.z);out.f(n.x);out.f(n.y);out.f(n.z)
          out.f(uv?uv.getX(i):0);out.f(uv?uv.getY(i):0)
        }
      }
   }
   const input=out.data.subarray(0,out.p),sum=new Float32Array(pixels*4)
   const setupMs=performance.now()-now
   let buildMs=0,nativeMs=0,nodes=0,bvhBytes=0,samples=0,passes=0
   let traceMs=0,denoiseMs=0,transferMs=0,visits=0,boxTests=0,triangleTests=0,instrumented=true
   for(let begin=0;begin<count;begin+=step){
      check()
      const size=Math.min(step,count-begin)
      const ms=Math.max(1,Math.floor(deadline-performance.now()))
      input.writeUInt32LE(begin,12);input.writeUInt32LE(size,16);input.writeUInt32LE(ms,28)
      const job=spawnSync(exe,[],{input,cwd:rayRoot,env:{...process.env,VELTRIS_RAY_STOP_ID:hooks.stopToken??""},timeout:ms,maxBuffer:Math.max(1024*1024,pixels*16+4096),windowsHide:true})
      if(job.error)throw job.error
      if(job.status===2)throw Error('Ray: time budget reached')
      if(job.status===5)throw Error('Ray: '+job.stderr.toString().trim())
      if(job.status===4)throw Error('Ray: no nondegenerate triangles')
      requireThat(job.status===0&&job.stdout.length===pixels*16,'worker rejected packet or returned incomplete data. Check scene and rebuild with cargo build --locked --release --manifest-path render04/Cargo.toml (expected protocol R4.3)')
      const [prep,duration,tree,mem,rays,trace,after,transfer,all,boxes,prims]=job.stderr.toString().trim().split(/\s+/).map(Number)
      requireThat([prep,duration,tree,mem,rays].every(x=>Number.isSafeInteger(x)&&x>=0)&&rays>0&&rays<=pixels*size,'invalid worker telemetry')
      buildMs+=prep/1000;nativeMs+=duration/1000;nodes=tree;bvhBytes=mem;samples+=rays;passes++
      if([trace,after,transfer,all,boxes,prims].every(x=>Number.isSafeInteger(x)&&x>=0)){
        traceMs+=trace/1000;denoiseMs+=after/1000;transferMs+=transfer/1000;visits+=all;boxTests+=boxes;triangleTests+=prims
      }else instrumented=false // Older R4.2 builds supply only the first five fields.
      const values=job.stdout
      for(let i=0;i<sum.length;i++){
         const value=values.readFloatLE(i*4)
         requireThat(Number.isFinite(value)&&value>=0,'invalid pixel')
         sum[i]+=value*size
      }
      hooks.progress?.(begin+size,count)
      if(hooks.preview)hooks.preview(png(width,height,screen(sum,options,begin+size)),begin+size,count)
   }
   check()
   const displayStart=performance.now()
   const rgba = new Uint8Array(screen(sum,options,count).buffer)
   const linearRGB = new Float32Array(3*pixels)
   // Unpremultiply at partial coverage; do not apply display exposure, WB,
   // gamut clipping or tone mapping to the radiometric float result.
   for(let i=0,j=0;i<sum.length;i+=4,j+=3){
      const coverage=sum[i+3]
      if(coverage>0)for(let k=0;k<3;k++)linearRGB[j+k]=sum[i+k]/coverage
   }
   check()
   const displayMs=performance.now()-displayStart
   const measured=instrumented?{traceMs,denoiseMs,transferMs,visits,boxTests,triangleTests}:
      {traceMs:null,denoiseMs:null,transferMs:null,visits:null,boxTests:null,triangleTests:null}
   return {rgba,linearRGB,width,height,stats:{...measured,displayMs,lightingMs,lightingCache,backend,protocol:'R4.3',triangles:sel.triangles,vertices:sel.vertices,objects:sel.items.length,materials:mids.length,preset,spp:count,bounces:depth,lights:rig.length,samples,passes,indirect,denoise,adaptive,fogDensity,aoSamples,envIntensity,packetBytes:input.length,texturePixels:4194304-budget.pixels,nodes,bvhBytes,setupMs,buildMs,nativeMs,elapsedMs:performance.now()-now,rssBytes:process.memoryUsage().rss,issues:issues.length,camera:camera.matrixWorld.toArray(),projection:camera.projectionMatrix.toArray()}}
 }finally{stage.clear()}
}

/** Legacy PNG contract. New image delivery uses renderProFrame to avoid an intermediate encode. */
export function renderPro(scene:ScenePacket, options:ProOptions={}, hooks:ProHooks={}){
 const start=performance.now()
 const {rgba,width,height,stats}=renderProFrame(scene,options,hooks)
 const encode=performance.now()
 const bytes=png(width,height,rgba)
 const pngMs=performance.now()-encode
 return {bytes,width,height,stats:{...stats,pngMs,elapsedMs:performance.now()-start}}
}
