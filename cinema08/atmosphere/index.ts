/**
 * 08.2. World-pinned finite optical sprites, CPU only.
 * The layer is straight sRGB at the edge; internally light is accumulated
 * premultiplied in linear sRGB. No temporal history or interpolated frames.
 */
import { createHash } from 'node:crypto'
import { checkFX, type FXLayer } from '../execution/contract'
import { dustEvents } from '../impact/fracture'
import { encode } from '../execution/shader'
import { random01 } from '../execution/particles'
import { components, weatherField, clamp, ramp, type WeatherContext, type AtmosphereOptions, type Packet, type V } from './field'
export * from './field'
export const atmosphereVersion='weather08.2/v1'
export type AtmosphereLayer = Required<Pick<FXLayer,'id'|'rgba'|'matte'|'depth'>>
type Projected = Packet & { x:number;y:number;z:number;rx:number;ry:number;weight:number }
function prepare(c:WeatherContext,opt:AtmosphereOptions):Projected[]{
  checkFX(c)
  const project=c.project
  if(!project)throw Error('Atmosphere requires world projection in pixels and linear metres')
  const cues=opt.dust??dustEvents({event:c.event,seed:c.seed,variant:c.variant})
  const packets=weatherField(c,{...opt,dust:cues}),list:Projected[]=[]
  for(const p of packets){
    const at=project(p.centre)
    if(!at||!at.every(Number.isFinite)||at[2]<=.01)continue
    const [x,y,z]=at
    // Project a local basis, use the smaller singular value to preserve shape
    // for off-axis perspective lenses. Sprites assume a level horizon.
    let xx=0,yy=0,xy=0
    const epsilon=Math.min(.01,.003*z)
    for(let i=0;i<3;i++){
      const d:V=[...p.centre];d[i]+=epsilon
      const b=project(d)
      if(!b)continue
      const u=(b[0]-x)/epsilon,v=(b[1]-y)/epsilon
      xx+=u*u;yy+=v*v;xy+=u*v
    }
    const size=Math.sqrt(Math.max(0,.5*(xx+yy-Math.hypot(xx-yy,2*xy))))
    const rawX=p.radius[0]*size,rawY=p.radius[1]*size
    const rx=Math.hypot(rawX,.875),ry=Math.hypot(rawY,.875)
    const bounds=rx*1.6+Math.abs(p.tilt)*ry
    if(!Number.isFinite(size)||!size||x+bounds<0||x-bounds>=c.width||y+ry<0||y-ry>=c.height)continue
    const coverage=rawX/rx*rawY/ry
    list.push({...p,x,y,z,rx,ry,weight:p.kind==='ember'?Math.sqrt(coverage):coverage})
  }
  return list.sort((a,b)=>b.z-a.z||a.key-b.key)
}

// Bilinear lattice reused across particles, advected continuously in two
// directions. Two incommensurate drifts, not a looping flipbook.
const lattice=Float32Array.from({length:128*128},(_,i)=>random01(814079,i)-.5)
function noise(x:number,y:number){
  const ix=Math.floor(x),iy=Math.floor(y),u=ramp(x-ix),v=ramp(y-iy)
  const p=ix&127,q=(ix+1)&127,r=(iy&127)<<7,s=((iy+1)&127)<<7
  return (1-v)*((1-u)*lattice[r+p]+u*lattice[r+q])+v*((1-u)*lattice[s+p]+u*lattice[s+q])
}
const oetf=Uint8Array.from({length:16385},(_,i)=>Math.round(255*encode(i/16384)))
const to8=(x:number)=>oetf[Math.round(16384*clamp(x))]

function paint(c:WeatherContext,list:Projected[],id='atmosphere'):AtmosphereLayer {
  const {width:w,height:h,depth:hold}=c,n=w*h,high=c.quality==='premium'
  const rgba=new Uint8Array(n*4),matte=new Uint8Array(n),depth=new Float32Array(n).fill(Infinity)
  if(!list.length)return {id,rgba,depth,matte}
  const accum=new Float32Array(n*4)
  for(const p of list){
    const {kind,x,y,z,rx,ry,tilt,key,color,phase}=p
    const flame=kind==='fire'&&key!==60,shaft=kind==='shaft',haze=kind==='mist'
    const flow=haze||kind==='smoke'||kind==='dust'
    const freq=haze?4.4:2.31
    const oct2=ramp(Math.min(rx,ry)/freq/3-1),oct3=ramp(Math.min(rx,ry)/freq/7-1)
    const a0=p.weight*p.opacity,soft=Math.min(z*.3,p.radius[2])
    const sx=random01(c.seed,key,12)*128+.38*phase,sy=random01(c.seed,key,13)*128+.8345*phase
    const y0=Math.max(0,Math.floor(y-ry)),y1=Math.min(h,Math.ceil(y+ry))
    for(let j=y0;j<y1;j++){
      const v=(j+.5-y)/ry,axis=x+tilt*(j+.5-y)
      // Ember rooted in the wick: the tip responds more to the wind than the base.
      const wiggle=flame?.27*(1-v)*Math.sin(phase+v*3.24):0
      const shape=flame?.64+.46*v:shaft?1+.27*v:1
      const x0=Math.max(0,Math.floor(axis+rx*(wiggle-shape))),x1=Math.min(w,Math.ceil(axis+rx*(wiggle+shape)))
      for(let i=x0,k=j*w+i;i<x1;i++,k++){
        const u=((i+.5-axis)/rx-wiggle)/shape,d2=u*u+v*v
        if(d2>=1)continue
        const l=1-d2,r=Math.sqrt(l)
        const nearest=z-soft*r
        const visibility=hold?ramp((hold[k]-nearest)/(2*soft)):1
        if(!(visibility>0))continue
        let alpha=a0*visibility,red=color[0],green=color[1],blue=color[2]
        if(flow){
          const a=u*freq+sx,b=v*freq+sy
          let f=noise(a,b)
          if(high&&oct2>0){
            f+=.55*oct2*noise(1.68*a-1.14*b+phase*.78,1.14*a+1.68*b+35)
            if(oct3>0)f+=.26*oct3*noise(a*4+16,b*4+.182*phase)
          }
          const warp=clamp(l+f*.66*r)
          const side=1-.21*(u+v)-f*.32
          red*=side;green*=side;blue*=side
          alpha*=warp*warp*(1+.76*f)
        }else if(shaft){
          // Finite solar shafts; smoother than smoke, taper toward the opening.
          alpha*=l*l*(.94+.28*noise(3*u+sx,v*.55+sy))
        }else if(flame){
          const hot=ramp(l*1.22+.52*v-.31)
          red=1;green=.16+.74*hot;blue=.017+.31*hot
          alpha*=ramp(l*1.86)
        }else alpha*=l*l
        alpha=clamp(alpha)
        if(alpha<.0005)continue
        const m=4*k,inv=1-alpha
        accum[m]=red*alpha+inv*accum[m];accum[m+1]=green*alpha+inv*accum[m+1]
        accum[m+2]=blue*alpha+inv*accum[m+2];accum[m+3]=alpha+inv*accum[m+3]
        depth[k]=Math.min(depth[k],nearest)
      }
    }
  }
  for(let k=0;k<n;k++){
    const i=4*k,a=accum[i+3],m=Math.round(255*a)
    if(!m){depth[k]=Infinity;continue}
    rgba[i]=to8(accum[i]/a);rgba[i+1]=to8(accum[i+1]/a);rgba[i+2]=to8(accum[i+2]/a)
    matte[k]=rgba[i+3]=m
  }
  return {id,rgba,matte,depth}
}

export function atmosphereAt(c:WeatherContext,opt:AtmosphereOptions={}):AtmosphereLayer {
  return paint(c,prepare(c,opt))
}
/** Inspect or grade one component at a time, without retaining six full-frame buffers. */
export function* splitAtmosphere(c:WeatherContext,opt:AtmosphereOptions={}){
  const points=prepare(c,opt)
  for(const kind of components)if(!opt.components||opt.components.includes(kind)){
    yield paint(c,points.filter(p=>p.kind===kind),'atmosphere.'+kind)
  }
}
const clone=(l:AtmosphereLayer):AtmosphereLayer=>({id:l.id,rgba:l.rgba.slice(),depth:l.depth.slice(),matte:l.matte.slice()})
/** Byte-bounded worker-local LRU. Hash actual projected data, not callback names.
 * No stateful history: time, wind, emission history and light are resolved into packets. */
export class AtmosphereCache {
  private entries=new Map<string,AtmosphereLayer>()
  private used=0
  constructor(readonly budget=24*1024*1024){
    if(!Number.isSafeInteger(budget)||budget<0||budget>128*1024*1024)throw Error('Atmosphere cache budget')
  }
  get bytes(){return this.used}
  clear(){this.entries.clear();this.used=0}
  resolve(c:WeatherContext,opt:AtmosphereOptions={}){
    const list=prepare(c,opt)
    const hash=createHash('sha256').update(JSON.stringify([atmosphereVersion,c.camera,c.cameraPosition,c.width,c.height,
      c.frame,c.fps,c.seed,c.quality,c.wind,c.event,c.variant,c.revision,list]))
    if(c.depth)hash.update(new Uint8Array(c.depth.buffer,c.depth.byteOffset,c.depth.byteLength))
    const key=hash.digest('hex'),found=this.entries.get(key)
    if(found){
      this.entries.delete(key);this.entries.set(key,found)
      return {key,hit:true,layer:clone(found)}
    }
    const layer=paint(c,list),size=layer.matte.length*9
    if(size<=this.budget){
      while(this.used+size>this.budget){
        const oldest=this.entries.entries().next().value!
        this.used-=oldest[1].matte.length*9;this.entries.delete(oldest[0])
      }
      this.entries.set(key,clone(layer));this.used+=size
    }
    return {key,hit:false,layer}
  }
}
