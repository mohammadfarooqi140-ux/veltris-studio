// No DOM and no GPU required. A small deterministic floating z-buffer for the
// headless preview endpoint and the interactive compatibility viewport.
import * as T from 'three'
import {Stage,makeCamera} from './stage'
import type {ScenePacket,Mode,AxisView} from './contracts'
export interface Capture {width:number;height:number;pixels:Uint8ClampedArray;triangles:number;drawCalls:number}
export interface CaptureOptions {width?:number;height?:number;view?:AxisView;cameraId?:string;mode?:Mode;maxTriangles?:number}
const clamp=(n:number)=>Math.max(0,Math.min(1,n))
function srgb(v:number){
  return (v<=.0031308?12.92*v:1.055*Math.pow(v,1/2.4)-.055)*255
}

export class Raster {
  /** Transient read-only NDC depth. Invalid after the next render. */
  depthView(): Readonly<Float32Array> { return this.depth }
  private width=0
  private height=0
  private pixels=new Uint8ClampedArray()
  private depth=new Float32Array()
  private projected=new Float32Array()
  private triangles=0
  private drawCalls=0
  private red=0;private green=0;private blue=0;private alpha=1
  private wire=false
  private prepare(width:number,height:number,day:boolean){
    if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>3840||height>2160)
      throw new Error('CPU preview bounds: 1..3840 x 1..2160')
    this.width=width;this.height=height
    if(this.depth.length!==width*height){
      this.pixels=new Uint8ClampedArray(width*height*4);this.depth=new Float32Array(width*height)
    }
    this.triangles=0;this.drawCalls=0
    this.depth.fill(1)
    const rgba=new Uint32Array(this.pixels.buffer)
    const top=day?[112,162,198]:[26,34,46],bottom=day?[246,221,182]:[52,68,86]
    for(let y=0;y<height;y++){
      const f=Math.min(1,y/height*(day?1.85:1))
      const c=top.map((n,i)=>Math.round(n*(1-f)+bottom[i]*f))
      rgba.fill((255<<24)|(c[2]<<16)|(c[1]<<8)|c[0],width*y,width*(y+1))
    }
  }
  private tri(p:Float32Array,a:number,b:number,c:number) {
    const wa=p[a+3],wb=p[b+3],wc=p[c+3]
    if(wa<1e-9||wb<1e-9||wc<1e-9)return
    const w=this.width,h=this.height
    const x0=(p[a]/wa+1)*w*.5,x1=(p[b]/wb+1)*w*.5,x2=(p[c]/wc+1)*w*.5
    const y0=(1-p[a+1]/wa)*h*.5,y1=(1-p[b+1]/wb)*h*.5,y2=(1-p[c+1]/wc)*h*.5
    const z0=p[a+2]/wa,z1=p[b+2]/wb,z2=p[c+2]/wc
    const minX=Math.max(0,Math.floor(Math.min(x0,x1,x2))),maxX=Math.min(w-1,Math.ceil(Math.max(x0,x1,x2)))
    const minY=Math.max(0,Math.floor(Math.min(y0,y1,y2))),maxY=Math.min(h-1,Math.ceil(Math.max(y0,y1,y2)))
    if(minX>maxX||minY>maxY)return
    const area=(x1-x0)*(y2-y0)-(y1-y0)*(x2-x0)
    if(Math.abs(area)<1e-5)return
    this.triangles++
    const ax=(y1-y2)/area,ay=(x2-x1)/area,bx=(y2-y0)/area,by=(x0-x2)/area
    const rowA=(minX+.5-x2)*ax+(minY+.5-y2)*ay,rowB=(minX+.5-x2)*bx+(minY+.5-y2)*by
    const line=this.wire
    const l0=line?.72*Math.hypot(ax,ay):0,l1=line?.72*Math.hypot(bx,by):0,l2=line?.72*Math.hypot(ax+bx,ay+by):0
    const pixels=this.pixels,depth=this.depth,r=this.red,g=this.green,bv=this.blue,alpha=this.alpha
    for(let y=minY;y<=maxY;y++){
      let u=rowA+(y-minY)*ay,v=rowB+(y-minY)*by
      for(let x=minX,d=y*w+minX;x<=maxX;x++,d++,u+=ax,v+=bx){
        if(u<-.0000001||v<-.0000001||u+v>1.0000001)continue
        if(line && u>l0 && v>l1 && (1-u-v)>l2)continue
        const z=z2+u*(z0-z2)+v*(z1-z2)
        if(z<-1.00001||z>depth[d])continue
        const q=d*4
        depth[d]=z
        if(alpha===1){pixels[q]=r;pixels[q+1]=g;pixels[q+2]=bv}
        else { pixels[q]=r*alpha+pixels[q]*(1-alpha);pixels[q+1]=g*alpha+pixels[q+1]*(1-alpha);pixels[q+2]=bv*alpha+pixels[q+2]*(1-alpha) }
      }
    }
  }
  // Clip straddling triangles in homogeneous space. Without this, close
  // orbiting could drop a complete quay or water plane at the near plane.
  private clipped(p:Float32Array,a:number,b:number,c:number) {
    const q=new Float32Array(16)
    let j=0,prev=c
    for(const cur of [a,b,c]){
      const from=p[prev+2]+p[prev+3],to=p[cur+2]+p[cur+3]
      if((from>=0)!==(to>=0)) {
        const t=from/(from-to)
        for(let i=0;i<4;i++)q[j++]=p[prev+i]+t*(p[cur+i]-p[prev+i])
      }
      if(to>=0)for(let i=0;i<4;i++)q[j++]=p[cur+i]
      prev=cur
    }
    if(j>=12)this.tri(q,0,4,8)
    if(j===16)this.tri(q,0,8,12)
  }
  render(stage:Stage,camera:T.Camera,width:number,height:number,mode:Mode='material'):Capture {
    const day=mode==='material'&&!!stage.camera
    this.prepare(width,height,day)
    this.wire=mode==='wireframe'
    const vp=new T.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
    const frustum=new T.Frustum().setFromProjectionMatrix(vp)
    const a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3(),normal=new T.Vector3()
    const normalM=new T.Matrix3(), wvp=new T.Matrix4(),sphere=new T.Sphere()
    const {direction,intensity,color:sun}=stage.sun()
    // Opaque pass then opacity approximation; CPU preview is intentionally
    // not a material-match reference for the GPU studio renderer.
    for(let pass=0;pass<2;pass++)for(const node of stage.drawn){
      const mat=stage.surfaces.get(node.userData.material_id)
      const color=mode==='material'&&mat?mat.base_color:[.48,.55,.64,1]
      this.alpha=clamp(color[3]??1)
      if((this.alpha<1?1:0)!==pass||!this.alpha)continue
      const mesh=stage.geometry(node),world=node.matrixWorld
      if(!frustum.intersectsSphere(sphere.copy(mesh.boundingSphere!).applyMatrix4(world)))continue
      const pos=mesh.attributes.position.array,indices=mesh.index!.array
      const m=wvp.multiplyMatrices(vp,world).elements
      normalM.getNormalMatrix(world)
      const len=pos.length/3*4
      if(this.projected.length<len)this.projected=new Float32Array(len)
      const p=this.projected
      for(let i=0,j=0;i<pos.length;i+=3,j+=4){
        const x=pos[i],y=pos[i+1],z=pos[i+2]
        p[j]=x*m[0]+y*m[4]+z*m[8]+m[12];p[j+1]=x*m[1]+y*m[5]+z*m[9]+m[13]
        p[j+2]=x*m[2]+y*m[6]+z*m[10]+m[14];p[j+3]=x*m[3]+y*m[7]+z*m[11]+m[15]
      }
      this.drawCalls++
      for(let i=0;i<indices.length;i+=3){
        const f=indices[i],g=indices[i+1],h=indices[i+2],u=f*4,v=g*4,w=h*4
        const ca=p[u+2]<-p[u+3],cb=p[v+2]<-p[v+3],cc=p[w+2]<-p[w+3]
        if(ca&&cb&&cc)continue
        a.fromArray(pos,f*3);b.fromArray(pos,g*3);c.fromArray(pos,h*3)
        normal.crossVectors(b.sub(a),c.sub(a)).applyNormalMatrix(normalM)
        const d=normal.dot(direction), light=(d>0?d:-d*.24)*intensity*.36
        const sky=day?.46:.37,up=normal.y*.09
        this.red=this.wire?209:srgb(color[0]*(sky+up+light*sun.r))
        this.green=this.wire?223:srgb(color[1]*(sky+up+.02+light*sun.g))
        this.blue=this.wire?242:srgb(color[2]*(sky+up+.075+light*sun.b))
        if(ca||cb||cc)this.clipped(p,u,v,w)
        else this.tri(p,u,v,w)
      }
    }
    return {width,height,pixels:this.pixels,triangles:this.triangles,drawCalls:this.drawCalls}
  }
}
export function renderCPU(scene:ScenePacket,options:CaptureOptions={}):Capture {
  const {width=960,height=540,mode='material',view,cameraId}=options
  const stage=new Stage()
  try {
    stage.set(scene)
    const {camera}=makeCamera(stage,width,height,view,cameraId)
    stage.updateLOD(camera.position,options.maxTriangles??1500000)
    return new Raster().render(stage,camera,width,height,mode)
  } finally {stage.clear()}
}
