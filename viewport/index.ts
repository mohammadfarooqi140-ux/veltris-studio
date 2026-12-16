import * as T from 'three'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'
import type {AxisView,Diagnostics,Limits,Mode,Projection,ScenePacket,Tool,ViewportOptions} from './contracts'
import {AdaptiveScale,limits,resolution} from './contracts'
import {Stage,viewDirection,fitPose,anchoredCamera} from './stage'
import {Gizmo} from './gizmo'
import {SurfaceRenderer} from './backend'
import {DrawList,Picker} from './draw'
export type * from './contracts'
export {renderCPU} from './cpu'

export function createViewport(container:HTMLElement,options:ViewportOptions={}) {return new Viewport(container,options)}
export class Viewport {
  private stage=new Stage()
  private draw=new DrawList(this.stage)
  private gpu:SurfaceRenderer
  private perspective=new T.PerspectiveCamera(46,1,.003,250)
  private ortho=new T.OrthographicCamera(-1,1,1,-1,.003,250)
  private camera:T.PerspectiveCamera|T.OrthographicCamera=this.perspective
  private projection:Projection='perspective'
  private orbit!:OrbitControls
  private heightWorld=2
  private gizmo:Gizmo
  private picker=new Picker()
  private selection:string|null=null
  private savedCamera?:string
  private grid?:boolean
  private profile:string
  private mode:Mode
  private policy:Limits
  private adaptive=new AdaptiveScale()
  private observer:ResizeObserver
  private width=1
  private height=1
  private raf=0
  private frames=0
  private lastFrame=-Infinity
  private dt=0
  private submit=0
  private lastReport=-Infinity
  private stats={triangles:0,drawCalls:0}
  private metrics={geometryBytes:0,textureBytes:0,batches:0,instances:0}
  private disposed=false
  private measuring=false
  private rebuildNeeded=false
  private lodPending=false
  private click?:{x:number;y:number;pointer:number}

  constructor(private container:HTMLElement,private options:ViewportOptions={}){
    this.profile=options.profile??'Eco';this.mode=options.mode??'material'
    this.policy=limits(this.profile,{...options.policy,gpu:options.gpu??options.policy?.gpu})
    if(getComputedStyle(container).position==='static')container.style.position='relative'
    this.gpu=new SurfaceRenderer(this.policy.gpu,this.fallback)
    this.perspective.position.set(4,3,6)
    this.bind()
    this.gizmo=new Gizmo(container,this.stage,()=>{
      this.stage.root.updateMatrixWorld(true)
      this.draw.sync()
      this.request()
    },(id,t)=>this.options.onTransform?.(id,t))
    this.observer=new ResizeObserver(()=>this.resize())
    this.observer.observe(container)
    this.rebuildNeeded=true
    this.resize()
  }
  private bind(target=new T.Vector3()){
    const canvas=this.gpu.canvas
    this.container.prepend(canvas)
    this.orbit=new OrbitControls(this.camera,canvas)
    this.orbit.enableDamping=false
    this.orbit.screenSpacePanning=true
    this.orbit.target.copy(target)
    this.orbit.minDistance=.001
    this.orbit.maxDistance=1e6
    this.orbit.minZoom=.001;this.orbit.maxZoom=1e4
    this.orbit.update()
    this.orbit.addEventListener('change',this.request)
    this.orbit.addEventListener('end',this.stopNavigation)
    canvas.addEventListener('pointerdown',this.down)
    canvas.addEventListener('pointerup',this.up)
  }
  private unbind(){
    this.orbit.dispose()
    this.orbit.removeEventListener('change',this.request)
    this.orbit.removeEventListener('end',this.stopNavigation)
    this.gpu.canvas.removeEventListener('pointerdown',this.down)
    this.gpu.canvas.removeEventListener('pointerup',this.up)
  }
  private down=(e:PointerEvent)=>{
    this.click=e.button===0?{x:e.clientX,y:e.clientY,pointer:e.pointerId}:undefined
  }
  private up=(e:PointerEvent)=>{
    const start=this.click
    this.click=undefined
    if(!start||e.pointerId!==start.pointer||Math.hypot(e.clientX-start.x,e.clientY-start.y)>4)return
    const r=this.gpu.canvas.getBoundingClientRect()
    if(!r.width||!r.height)return
    this.camera.updateMatrixWorld(true)
    const point=new T.Vector2(((e.clientX-r.left)/r.width)*2-1,1-((e.clientY-r.top)/r.height)*2)
    const id=this.picker.get(this.stage,this.camera,point)
    this.select(id);this.options.onSelect?.(id)
  }
  private switchSurface(reason?:string){
    const target=this.orbit.target.clone()
    this.unbind();this.gpu.dispose()
    this.gpu=new SurfaceRenderer(reason?'cpu':this.policy.gpu,this.fallback)
    if(reason)this.gpu.info.reason=reason
    this.bind(target);this.rebuildNeeded=true;this.request()
  }
  private fallback=(reason:string)=>{
    if(this.disposed||!this.gpu.gl)return
    this.switchSurface(reason)
    this.options.onError?.(reason)
  }
  private stopNavigation=()=>{this.savedCamera=undefined;if(this.stage.proxies.size)this.lodPending=true;this.request()}
  private resize(){
    if(this.disposed||this.measuring)return
    this.width=Math.max(1,this.container.clientWidth);this.height=Math.max(1,this.container.clientHeight)
    this.cameraAspect();this.request()
  }
  private cameraAspect(){
    const aspect=this.width/this.height
    this.perspective.aspect=aspect;this.perspective.updateProjectionMatrix()
    const hh=this.heightWorld/2
    this.ortho.left=-hh*aspect;this.ortho.right=hh*aspect
    this.ortho.top=hh;this.ortho.bottom=-hh;this.ortho.updateProjectionMatrix()
  }
  private request=()=>{
    if(this.raf||this.disposed||this.measuring)return
    this.raf=requestAnimationFrame(this.tick)
  }
  private tick=(now:number)=>{
    this.raf=0
    if(this.disposed||this.measuring)return
    if(now-this.lastFrame+1<1000/this.policy.fps){this.request();return}
    const delta=now-this.lastFrame
    this.dt=delta<=500?delta:0
    this.lastFrame=now
    if(this.policy.adaptive)this.adaptive.observe(this.dt,this.policy.fps)
    try{
      this.paint()
      if(now-this.lastReport>=225||!this.dt) {
        this.lastReport=now
        this.options.onDiagnostics?.(this.diagnostics())
      }
    } catch(e){
      if(this.gpu.gl)this.fallback('WebGL drawing failed: '+String(e))
      else this.options.onError?.('CPU drawing failed: '+String(e))
    }
  }
  private paint(exactSize?:[number,number]){
    const start=performance.now()
    if(this.rebuildNeeded||this.lodPending){
      if(this.stage.updateLOD(this.camera.position,this.policy.maxTriangles,this.selection))this.rebuildNeeded=true
      this.lodPending=false
    }
    if(this.rebuildNeeded) {
      this.draw.rebuild(this.gpu.gl,this.mode,this.policy,this.grid)
      this.metrics=this.draw.stats()
      this.rebuildNeeded=false
    }
    const [w,h]=exactSize??resolution(this.width,this.height,this.policy,this.adaptive.factor,!this.gpu.gl)
    this.gpu.size(w,h)
    this.camera.updateMatrixWorld(true)
    this.stats=this.gpu.draw(this.stage,this.draw.world,this.camera,this.mode)
    if(!this.measuring)this.gizmo.update(this.selection,this.camera,this.width,this.height)
    this.submit=performance.now()-start
    this.frames++
  }
  setScene(packet:ScenePacket){
    this.gizmo.finish()
    const first=!this.stage.packet||this.stage.packet.id!==packet.id||(!this.stage.drawn.length&&packet.objects.some(o=>o.mesh_id))
    this.stage.set(packet)
    if(this.selection&&!this.stage.nodes.has(this.selection))this.selection=null
    if(first){
      this.selection=null;this.savedCamera=undefined
      if(this.stage.camera)this.setCamera(this.stage.camera)
      else this.setView('perspective')
    } else if(this.savedCamera&&!this.setCamera(this.savedCamera))this.savedCamera=undefined
    this.rebuildNeeded=true;this.request()
  }
  setAnimationPreview(packet:ScenePacket){
    if(!this.stage.pose(packet)){this.setScene(packet);return}
    if(this.savedCamera)this.setCamera(this.savedCamera)
    this.draw.sync()
    this.request()
  }
  select(id:string|null){
    if(id===this.selection)return
    this.gizmo.finish()
    this.selection=id&&this.stage.nodes.has(id)?id:null
    this.lodPending=!!this.stage.proxies.size;this.request()
  }
  setMode(mode:Mode){
    if(!['wireframe','material','solid'].includes(mode))throw new Error('Unknown display mode')
    if(mode===this.mode)return
    this.mode=mode;this.rebuildNeeded=true;this.lastReport=-Infinity;this.request()
  }
  setProfile(name:string,p:Partial<Limits>={}){
    const old=this.policy.gpu
    this.profile=name
    this.policy=limits(name,{...p,gpu:this.options.gpu==='cpu'?'cpu':p.gpu??this.options.gpu})
    this.adaptive=new AdaptiveScale()
    if(old!==this.policy.gpu)this.switchSurface()
    this.rebuildNeeded=true;this.lastReport=-Infinity;this.request()
  }
  setGrid(on:boolean){this.grid=on;this.draw.showGrid(on);this.request()}
  setTransformMode(mode:Tool){
    if(!['none','translate','rotate','scale'].includes(mode))throw new Error('Unknown transform mode')
    this.gizmo.finish();this.gizmo.tool=mode;this.request()
  }
  setProjection(projection:Projection){
    if(projection===this.projection)return
    const from=this.camera,target=this.orbit.target.clone()
    const ray=from.position.clone().sub(target)
    this.projection=projection
    this.camera=projection==='orthographic'?this.ortho:this.perspective
    const ratio=2*Math.tan(this.perspective.fov*Math.PI/360)
    if(projection==='orthographic')this.heightWorld=ray.length()*ratio
    else ray.setLength(this.heightWorld/(this.ortho.zoom*ratio))
    this.camera.position.copy(target).add(ray)
    this.camera.near=from.near;this.camera.far=from.far
    this.camera.zoom=1
    this.cameraAspect()
    this.orbit.object=this.camera;this.orbit.update()
    this.savedCamera=undefined;this.request()
  }
  fit(id?:string|null){
    const box=this.stage.bounds(id)
    const {center,distance}=fitPose(box,this.perspective.fov,this.width/this.height)
    const ray=this.camera.position.clone().sub(this.orbit.target)
    if(ray.lengthSq()===0)ray.set(.6,.4,1)
    this.camera.position.copy(ray.setLength(distance)).add(center)
    this.heightWorld=distance*2*Math.tan(this.perspective.fov*Math.PI/360)
    this.camera.zoom=1
    this.camera.near=Math.max(.0001,distance/10000)
    this.camera.far=Math.max(1,distance*100,this.stage.extents.getSize(new T.Vector3()).length()*4)
    this.cameraAspect()
    this.orbit.target.copy(center);this.orbit.update()
    this.savedCamera=undefined;this.lodPending=true;this.request()
  }
  setView(view:AxisView){
    if(view==='camera'&&this.stage.camera)return this.setCamera(this.stage.camera)
    this.setProjection(view==='perspective'||view==='camera'?'perspective':'orthographic')
    this.camera.position.copy(viewDirection(view)).add(this.orbit.target)
    this.fit();return true
  }
  setCamera(id:string){
    const obj=this.stage.objects.get(id),n=this.stage.nodes.get(id)
    if(!obj||!n||obj.kind.toLowerCase()!=='camera')return false
    this.setProjection('perspective')
    const distance=n.getWorldPosition(new T.Vector3()).distanceTo(this.stage.extents.getCenter(new T.Vector3()))
    this.orbit.target.copy(anchoredCamera(this.perspective,n,obj,distance))
    this.orbit.update();this.savedCamera=id
    this.lodPending=true;this.request()
    return true
  }
  // Programmatic navigation uses the same target as the mouse controller.
  orbitBy(azimuth:number,elevation=0){
    if(!Number.isFinite(azimuth)||!Number.isFinite(elevation))throw new Error('Invalid orbit')
    const spherical=new T.Spherical().setFromVector3(this.camera.position.clone().sub(this.orbit.target))
    spherical.theta+=azimuth;spherical.phi=T.MathUtils.clamp(spherical.phi+elevation,.0001,Math.PI-.0001)
    this.camera.position.setFromSpherical(spherical).add(this.orbit.target)
    this.orbit.update();this.savedCamera=undefined;this.request()
  }
  diagnostics():Diagnostics{
    const idle=!this.raf&&performance.now()-this.lastFrame>500
    return {...this.gpu.info,...this.metrics,...this.stats,mode:this.mode,profile:this.profile,projection:this.projection,
      width:this.gpu.canvas.width,height:this.gpu.canvas.height,objects:this.stage.drawn.length,sceneTriangles:this.stage.sceneTriangles,
      proxies:this.stage.proxies.size,fps:!idle&&this.dt>0?1000/this.dt:0,frameMs:this.dt,lastSubmitMs:this.submit,frames:this.frames,
      gpu:this.gpu.gl?'integrated':'cpu',idle,maxFps:this.policy.fps,scale:this.adaptive.factor*this.policy.renderScale}
  }
  capture(){
    this.paint()
    return this.gpu.canvas.toDataURL('image/png')
  }
  dispose(){
    if(this.disposed)return
    this.disposed=true;cancelAnimationFrame(this.raf)
    this.observer.disconnect();this.gizmo.dispose();this.unbind();this.draw.dispose()
    this.picker.dispose();this.stage.clear();this.gpu.dispose()
  }
}
