/** Flood Watch | Original P08 diagnostic shot, no narration or publishing. */
import { PerspectiveCamera,Vector3 } from 'three'
import { readFileSync,existsSync,lstatSync } from 'node:fs'
import { join,dirname,resolve,relative,isAbsolute } from 'node:path'
import type { Vec3 } from '../viewport/contracts'
import { studyCamera } from '../cinema07/camera/lens'
import { lampAt } from '../cinema07/acting/motion'
import { sha256 } from '../cinema07/study'
import { location } from '../headless/engine'
import { basePlate,cameraTake,eventSeconds,projection,rasterAdditions,stableScene,verifyBind } from './base'
import { checkFX,type FXContext,type FXLayer } from './execution/contract'
import { FXCache,fxKey,type FXResult } from './execution/cache'
import { impactAt } from './impact'
import { waterAt,sprayAt } from './water'
import { atmosphereAt } from './atmosphere'
import { planetFX,stormLight } from './planet/horizon'
import { composite } from './qa/composite'
const dependencyRoot=resolve(location)
export function componentKey() {
  const graph:Record<string,string>={}
  const visited=new Set<string>()
  function walk(file:string) {
    const key=relative(dependencyRoot,file).replaceAll('\\','/')
    if(key.startsWith('..')||isAbsolute(key)||visited.has(key))return
    visited.add(key)
    const bytes=readFileSync(file)
    graph[key]=sha256(bytes)
    if(!/\.(?:ts|js|mjs)$/.test(file))return
    const scan=new Bun.Transpiler({loader:file.endsWith('.ts')?'ts':'js'})
    for(const spec of scan.scanImports(bytes.toString('utf8'))) {
      if(!spec.path.startsWith('.'))continue
      const base=resolve(dirname(file),spec.path)
      const candidate=[base,base+'.ts',base+'.js',base+'.mjs',join(base,'index.ts'),join(base,'index.js')]
        .find(p=>existsSync(p)&&lstatSync(p).isFile())
      if(candidate)walk(candidate)
    }
  }
  for(const file of ['cinema08/flood-watch.ts','cinema08/editable.ts','cinema08/water/portable.ts','bun.lock'])walk(join(location,file))
  return sha256(JSON.stringify(Object.entries(graph).sort(([a],[b])=>a.localeCompare(b))))
}
export const variantRange=[129,240] as const
export const caseSeed=80114
export const affected=(frame:number)=>frame>=variantRange[0]&&frame<variantRange[1]
export type BeforeAfter='before'|'after'
export type Profile='preview'|'premium'
const keyActual=(mode:BeforeAfter,frame:number)=>mode==='after'&&affected(frame)?'after':'before'
const qCamera=(take:ReturnType<typeof cameraTake>,w:number,h:number)=>{
  const L=studyCamera(take.seconds,w/h,{camera:take.camera,offset:take.offset,zoom:take.zoom})
  const c=new PerspectiveCamera(L.fov,w/h,L.near,L.far)
  c.position.set(...L.position); c.lookAt(new Vector3(...L.target)); c.updateProjectionMatrix();c.updateMatrixWorld(true)
  return { lens:L, ...projection({cameraMatrix:c.matrixWorld.toArray(),projection:c.projectionMatrix.toArray()},w,h) }
}
function nearGroundMasks(ctx:FXContext,changed:boolean){
  const n=ctx.width*ctx.height,m=new Uint8Array(n),g=new Uint8Array(n)
  const p=ctx.project?.([-1.95,.024,.68])
  const age=ctx.seconds-ctx.event
  if(!p||age<-.1||age>1.45)return {shadow:m,spill:g}
  const a=Math.min(1,Math.max(0,(age+.1)/.19))*Math.max(0,1-age/1.45)*(changed?1:.48)
  const w=Math.max(8,ctx.width*(changed?.087:.065)),h=Math.max(3,ctx.height*.053)
  const d=ctx.depth
  for(let y=Math.max(0,Math.floor(p[1]-h));y<Math.min(ctx.height,Math.ceil(p[1]+h));y++){
    for(let x=Math.max(0,Math.floor(p[0]-w));x<Math.min(ctx.width,Math.ceil(p[0]+w));x++){
      const i=y*ctx.width+x
      if(!d||Math.abs(d[i]-p[2])>.43)continue
      const u=(x+.5-p[0])/w,v=(y+.5-p[1])/h,r=u*u+v*v
      if(r>=1)continue
      const s=(1-r)**2*a
      m[i]=Math.round(s*143);g[i]=Math.round(s*55)
    }
  }
  return {shadow:m,spill:g}
}
export function floodRenderer(maxBytes=80*1024*1024){
  const cache=new FXCache({maxBytes})
  const code=componentKey()
  const bind=verifyBind(),revisions={plate:bind.packet,look:bind.native,code}
  function draw(frame:number,width:number,height:number,mode:BeforeAfter='before',quality:Profile='preview',cancelled?:()=>boolean){
    if(cancelled?.())throw Error('Checkpoint before beginning frame')
    const from=performance.now()
    const take=cameraTake(frame,width,height), optics=qCamera(take,width,height)
    const {seconds,camera}=take,w=stormLight(seconds,eventSeconds)
    const state=keyActual(mode,frame),revised=state==='after'
    const lamp=lampAt(seconds)
    const ctx:FXContext=checkFX({frame,fps:30,seconds,width,height,seed:caseSeed,quality,variant:state,
      revision:revised?1:0,camera,wind:[.12+.38*w.windStrength,0,1.8+w.windStrength*2.45],event:eventSeconds,
      project:optics.project,ray:optics.ray,cameraPosition:optics.cameraPosition,lantern:[lamp[0]+.139,lamp[1]+.025,lamp[2]]})
    let baseDrawMs=0,effectDrawMs=0
    const track={zoom:take.zoom,offset:take.offset}
    const B=cache.obtain(fxKey('clean',ctx,{...revisions,track}),()=>{
      const t=performance.now(); const b=basePlate(frame,width,height,quality,{replaceWater:true,cancelled})
      baseDrawMs=performance.now()-t
      return {id:'base',rgba:b.rgba,depth:b.depth}
    })
    ctx.depth=B.layer.depth
    const stash=(id:string,input:object,parents:FXResult[],producer:()=>FXLayer)=>{
      if(cancelled?.())throw Error('Checkpoint before '+id)
      return cache.obtain(fxKey(id,ctx,{code,track,...input},parents.map(r=>r.key)),()=>{
        const t=performance.now();const l=producer();effectDrawMs+=performance.now()-t;return l
      })
    }
    const H=stash('horizon',{weather:'front08'},[B],()=>planetFX(ctx,optics.lens))
    const W=stash('water',{condition:state,wind:ctx.wind,event:ctx.event},[B,H],()=>waterAt(ctx))
    const I=stash('impact',{condition:state,wind:ctx.wind,event:ctx.event},[B,W],()=>{
      const geo=impactAt(ctx).additions
      const r=rasterAdditions(stableScene(frame,width,height,true),[geo],width,height,quality==='premium',cancelled)
      return r?{id:'impact',rgba:r.rgba,depth:r.depth}:{id:'impact',rgba:new Uint8Array(width*height*4)}
    })
    const S=stash('spray',{condition:state,wind:ctx.wind,event:ctx.event},[B,W,I],()=>sprayAt(ctx))
    const A=stash('atmosphere',{condition:state,wind:ctx.wind,lantern:ctx.lantern,event:ctx.event},[B,W,I],()=>atmosphereAt(ctx))
    const t=performance.now()
    const compositeResult=stash('assembly',{grade:'flood-watch-grade08',coupling:state},[B,H,W,I,S,A],()=>{
      const masks=nearGroundMasks(ctx,revised)
      const d=composite(ctx,B.layer.rgba!,[H.layer,W.layer,I.layer,S.layer,A.layer],{
        baseDepth:B.layer.depth,shadow:masks.shadow,shadowStrength:.58,spill:{matte:masks.spill,rgb:[.008,.042,.055]},
        controls:{atmosphere:{depthWrite:false},spray:{depthWrite:false}},
        grade:{exposure:-.09-.28*w.windStrength,contrast:1.025,saturation:.96-w.windStrength*.105,gain:[.97,.994,1.022]},
        ...(quality==='premium'?{bloom:{threshold:.72,radius:3,strength:.11}}:{})
      })
      return {id:'result',rgba:d.rgba,depth:d.depth,matte:d.matte}
    })
    const results=[B,H,W,I,S,A,compositeResult]
    return {rgba:compositeResult.layer.rgba!,depth:compositeResult.layer.depth!,matte:compositeResult.layer.matte!,
      layers:results.map(({layer,...r})=>({id:layer.id,...r})),hash:compositeResult.hash,frame,variant:state,seconds,
      projected:{timber:ctx.project?.([-2,.35,.6]),actor:ctx.project?.([0,1.28,0]),horizon:ctx.project?.([0,1,-24])},
      timings:{baseDrawMs,effectDrawMs,compositeAndCacheMs:performance.now()-t,elapsedMs:performance.now()-from}}
  }
  return {draw,cache,code,revisions}
}
