// One reusable visibility pass per camera. Raster samples are pixel centres in
// top-left image coordinates. All outputs share the winning object and face.
import * as T from 'three'
import { check,type Hooks,type Item,type Lens } from './setup'

export type BufferFlags={normals:boolean;uv:boolean;wire:boolean;shadow?:boolean}
export class Visibility {
  depth:Float32Array
  owner:Uint16Array
  face:Uint32Array
  normal:Float32Array
  uv:Float32Array
  edge:Uint8Array
  private p=new Float64Array()
  private clipped=new Float64Array(36)
  private flat=new T.Vector3()
  vp=new T.Matrix4()
  inverse=new T.Matrix4()
  constructor(readonly width:number,readonly height:number,readonly flags:BufferFlags){
    const count=width*height
    this.depth=new Float32Array(count)
    this.owner=new Uint16Array(flags.shadow?0:count)
    this.face=new Uint32Array(flags.shadow?0:count)
    this.normal=new Float32Array(flags.normals?count*3:0)
    this.uv=new Float32Array(flags.uv?count*2:0)
    this.edge=new Uint8Array(flags.wire?count:0)
  }
  private triangle(p:Float64Array,a:number,b:number,c:number,owner:number,face:number,flat:boolean) {
    const w=this.width,h=this.height,ia=1/p[a+3],ib=1/p[b+3],ic=1/p[c+3]
    const ax=(1+p[a]*ia)*w*.5,ay=(1-p[a+1]*ia)*h*.5,az=p[a+2]*ia
    const bx=(1+p[b]*ib)*w*.5,by=(1-p[b+1]*ib)*h*.5,bz=p[b+2]*ib
    const cx=(1+p[c]*ic)*w*.5,cy=(1-p[c+1]*ic)*h*.5,cz=p[c+2]*ic
    const xMin=Math.max(0,Math.ceil(Math.min(ax,bx,cx)-.5)),xMax=Math.min(w-1,Math.floor(Math.max(ax,bx,cx)-.5))
    const yMin=Math.max(0,Math.ceil(Math.min(ay,by,cy)-.5)),yMax=Math.min(h-1,Math.floor(Math.max(ay,by,cy)-.5))
    if(xMax<xMin||yMax<yMin)return
    const area=(bx-ax)*(cy-ay)-(by-ay)*(cx-ax)
    if(Math.abs(area)<1e-12)return
    const ux=(by-cy)/area,uy=(cx-bx)/area,vx=(cy-ay)/area,vy=(ax-cx)/area
    const startU=(xMin+.5-cx)*ux+(yMin+.5-cy)*uy,startV=(xMin+.5-cx)*vx+(yMin+.5-cy)*vy
    const {depth,owner:ids,face:faces,normal:ns,uv:tex,edge}=this,wire=!!edge.length
    const wu=wire?.68*Math.hypot(ux,uy):0,wv=wire?.68*Math.hypot(vx,vy):0,ww=wire?.68*Math.hypot(ux+vx,uy+vy):0
    for(let y=yMin;y<=yMax;y++){
      let u=startU+uy*(y-yMin),v=startV+vy*(y-yMin)
      for(let x=xMin,i=y*w+x;x<=xMax;x++,i++,u+=ux,v+=vx){
        if(u<-1e-8||v<-1e-8||u+v>1.00000001)continue
        const z=Math.fround(cz+u*(az-cz)+v*(bz-cz))
        if(z>1||z< -1||z>=depth[i])continue
        depth[i]=z
        if(!ids.length)continue
        ids[i]=owner;faces[i]=face
        if(wire)edge[i]=+(u<wu||v<wv||1-u-v<ww)
        if(!ns.length&&!tex.length)continue
        // UVs and normals are attributes, not screen-space affine quantities.
        const aa=u*ia,bb=v*ib,cc=(1-u-v)*ic,inv=1/(aa+bb+cc)
        if(tex.length){
          tex[2*i]=(p[a+7]*aa+p[b+7]*bb+p[c+7]*cc)*inv
          tex[2*i+1]=(p[a+8]*aa+p[b+8]*bb+p[c+8]*cc)*inv
        }
        if(ns.length){
          let nx=this.flat.x,ny=this.flat.y,nz=this.flat.z
          if(!flat){
            const x=p[a+4]*aa+p[b+4]*bb+p[c+4]*cc
            const y=p[a+5]*aa+p[b+5]*bb+p[c+5]*cc
            const z=p[a+6]*aa+p[b+6]*bb+p[c+6]*cc
            const norm=Math.sqrt(x*x+y*y+z*z)
            if(norm>1e-16){nx=x/norm;ny=y/norm;nz=z/norm}
          }
          ns[i*3]=nx;ns[i*3+1]=ny;ns[i*3+2]=nz
        }
      }
    }
  }
  private clip(a:number,b:number,c:number,owner:number,face:number,flat:boolean){
    // Clip against the near plane before perspective divide. Side/far clipping
    // is enforced by the integer raster bounds and NDC depth tests.
    let j=0,prev=c
    const q=this.clipped,p=this.p
    for(const curr of [a,b,c]){
      const from=p[prev+2]+p[prev+3],to=p[curr+2]+p[curr+3]
      if((from<0)!==(to<0)){
        const t=from/(from-to)
        for(let k=0;k<9;k++)q[j++]=p[prev+k]+(p[curr+k]-p[prev+k])*t
      }
      if(to>=0)for(let k=0;k<9;k++)q[j++]=p[curr+k]
      prev=curr
    }
    if(j>=27)this.triangle(q,0,9,18,owner,face,flat)
    if(j===36)this.triangle(q,0,18,27,owner,face,flat)
  }
  draw(items:Item[],camera:Lens,opacity:number[],hooks:Hooks){
    this.depth.fill(Infinity);this.owner.fill(0)
    this.vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
    this.inverse.copy(this.vp).invert()
    const frustum=new T.Frustum().setFromProjectionMatrix(this.vp)
    const mvp=new T.Matrix4(),normalMatrix=new T.Matrix3()
    const a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3(),n=new T.Vector3()
    for(let j=0;j<items.length;j++){
      const {node,g,box}=items[j]
      check(hooks)
      if(!opacity[j]||!frustum.intersectsBox(box))continue
      const m=mvp.multiplyMatrices(this.vp,node.matrixWorld).elements
      normalMatrix.getNormalMatrix(node.matrixWorld)
      const {position:pos,normal,uv}=g.attributes,index=g.index!.array
      const size=pos.count*9
      if(this.p.length<size)this.p=new Float64Array(size)
      const p=this.p
      for(let i=0,o=0;i<pos.count;i++,o+=9){
        const x=pos.getX(i),y=pos.getY(i),z=pos.getZ(i)
        p[o]=x*m[0]+y*m[4]+z*m[8]+m[12];p[o+1]=x*m[1]+y*m[5]+z*m[9]+m[13]
        p[o+2]=x*m[2]+y*m[6]+z*m[10]+m[14];p[o+3]=x*m[3]+y*m[7]+z*m[11]+m[15]
        if(this.flags.normals&&normal){
          n.fromBufferAttribute(normal,i).applyNormalMatrix(normalMatrix)
          p[o+4]=n.x;p[o+5]=n.y;p[o+6]=n.z
        }
        if(this.flags.uv){p[o+7]=uv?uv.getX(i):0;p[o+8]=uv?uv.getY(i):0}
      }
      for(let f=0;f<index.length;f+=3){
        if(!(f&16383))check(hooks)
        const i0=index[f],i1=index[f+1],i2=index[f+2],x=i0*9,y=i1*9,z=i2*9
        const cx=p[x+2]< -p[x+3],cy=p[y+2]< -p[y+3],cz=p[z+2]< -p[z+3]
        if(cx&&cy&&cz)continue
        if(this.flags.normals){
          a.fromBufferAttribute(pos,i0);b.fromBufferAttribute(pos,i1);c.fromBufferAttribute(pos,i2)
          this.flat.crossVectors(b.sub(a),c.sub(a)).applyNormalMatrix(normalMatrix)
        }
        if(cx||cy||cz)this.clip(x,y,z,j+1,f/3,!normal)
        else this.triangle(p,x,y,z,j+1,f/3,!normal)
      }
    }
    return this
  }
}
export function surfacePoint(buffer:Visibility,i:number,out:T.Vector3){
  return out.set(2*((i%buffer.width)+.5)/buffer.width-1,
    1-2*(Math.floor(i/buffer.width)+.5)/buffer.height,buffer.depth[i]).applyMatrix4(buffer.inverse)
}
export type PixelRect=[number,number,number,number]
export function coverage(buf:Visibility,items:Item[],factor:number){
  const counts=new Uint32Array(items.length),edge=new Uint8Array(items.length)
  const boxes:PixelRect[]=items.map(()=>[Infinity,Infinity,-1,-1])
  const w=buf.width,h=buf.height
  for(let i=0;i<buf.owner.length;i++){
    const j=buf.owner[i]-1;if(j<0)continue
    const x=i%w,y=Math.floor(i/w),b=boxes[j]
    b[0]=Math.min(b[0],x);b[1]=Math.min(b[1],y);b[2]=Math.max(b[2],x);b[3]=Math.max(b[3],y)
    if(!x||!y||x===w-1||y===h-1)edge[j]=1
    counts[j]++
  }
  return items.map(({id},i)=>({id,pixels:counts[i]/(factor*factor),
    bounds:counts[i]?boxes[i].map(x=>Math.floor(x/factor)) as PixelRect:null,touchesBorder:!!edge[i]}))
}
