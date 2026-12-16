import * as T from 'three'
import {checkAdapter} from './contracts'
import type { GPU,Mode } from './contracts'
import {Raster} from './cpu'
import type {Stage} from './stage'

export type Capabilities=Record<string,unknown>
// Capability detection precedes renderer construction. Chrome's power hint
// is NOT device binding. No scene submission occurs on disallowed adapters.
export class SurfaceRenderer {
  canvas:HTMLCanvasElement
  gl?:T.WebGLRenderer
  private ctx?:CanvasRenderingContext2D
  private raster?:Raster
  private error?:string
  info={backend:'CPU raster',renderer:'None',reason:'CPU-only policy',capabilities:{} as Capabilities}
  private lost=(e:Event)=>{e.preventDefault();this.onFailure('WebGL context lost; CPU fallback')}
  constructor(gpu:GPU,private onFailure:(reason:string)=>void){
    this.canvas=document.createElement('canvas')
    if(gpu!=='cpu'){
      let gl:WebGL2RenderingContext|null=null
      try{
        gl=this.canvas.getContext('webgl2',{powerPreference:'low-power',alpha:false,
          antialias:false,depth:true,stencil:false,preserveDrawingBuffer:false})
        if(!gl)throw new Error('WebGL2 unavailable')
        const debug=gl.getExtension('WEBGL_debug_renderer_info')
        const renderer=debug ? String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)||'') : ''
        this.info.renderer=renderer||'Hidden'
        const r=checkAdapter(renderer)
        this.info.capabilities={webgl2:true,allowed:r.ok,version:gl.getParameter(gl.VERSION),
          textureLimit:gl.getParameter(gl.MAX_TEXTURE_SIZE),samples:gl.getParameter(gl.SAMPLES),
          maxSamples:gl.getParameter(gl.MAX_SAMPLES),maxRenderbufferSize:gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),
          timerQuery:!!gl.getExtension('EXT_disjoint_timer_query_webgl2'),driverHint:gl.getContextAttributes()?.powerPreference}
        if(!r.ok)throw new Error(r.reason)
        this.gl=new T.WebGLRenderer({context:gl,canvas:this.canvas,antialias:false,alpha:false})
        this.gl.debug.checkShaderErrors=true
        this.gl.debug.onShaderError=(g,program,vertex,frag)=>{
          this.error='Shader error: '+[g.getProgramInfoLog(program),g.getShaderInfoLog(vertex),g.getShaderInfoLog(frag)].join(' ').slice(0,280)
        }
        this.gl.outputColorSpace=T.SRGBColorSpace
        this.gl.shadowMap.type=T.PCFShadowMap
        this.gl.shadowMap.autoUpdate=false
        this.gl.setPixelRatio(1)
        this.info.backend='WebGL2';this.info.reason=r.reason
        this.canvas.addEventListener('webglcontextlost',this.lost)
      }catch(e){
        this.info.reason=e instanceof Error?e.message:'WebGL initialization failed'
        this.gl?.dispose();this.gl=undefined
        gl?.getExtension('WEBGL_lose_context')?.loseContext()
        this.canvas=document.createElement('canvas')
      }
    }
    if(!this.gl){
      const c=this.canvas.getContext('2d',{alpha:false,willReadFrequently:true})
      if(!c)throw new Error('Canvas2D unavailable; headless render_view still available')
      this.ctx=c;this.raster=new Raster()
    }
    this.canvas.style.cssText='position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;outline:none'
    this.canvas.tabIndex=0
    this.canvas.setAttribute('aria-label','Editable 3D viewport. Drag to orbit, right drag to pan, scroll to zoom.')
  }
  size(w:number,h:number){
    if(this.canvas.width===w&&this.canvas.height===h)return
    if(this.gl)this.gl.setSize(w,h,false)
    else {this.canvas.width=w;this.canvas.height=h}
  }
  draw(stage:Stage,world:T.Scene,camera:T.Camera,mode:Mode){
    if(this.gl){
      this.gl.render(world,camera)
      if(this.error)throw new Error(this.error)
      const stats=this.gl.info.render
      return {triangles:stats.triangles,drawCalls:stats.calls}
    }
    const {width,height}=this.canvas
    const {pixels,triangles,drawCalls}=this.raster!.render(stage,camera,width,height,mode)
    this.ctx!.putImageData(new ImageData(pixels as Uint8ClampedArray<ArrayBuffer>,width,height),0,0)
    return {triangles,drawCalls}
  }
  dispose(){
    this.canvas.removeEventListener('webglcontextlost',this.lost)
    this.gl?.dispose();this.gl?.forceContextLoss()
    this.raster=undefined
    this.canvas.remove()
  }
}
