/** Veltris 08 • ordered deep holdouts in camera z. CPU only, never a temporal accumulator.
 * Plate & FXLayer are straight sRGB RGBA8. Math, shutter and bloom are premultiplied
 * display-linear. Returned linear is before display grade; do not regrade rgba.
 * Supply translucent plates back to front. Only opaque hits write depth.
 */
import {display,unpack,linear,type Grade} from '../../cinema07/qa/composite'
import {checkFX,type FXContext,type FXLayer} from '../execution/contract'
export const COMP_VERSION='veltris.comp08/1'
type RGB=readonly [number,number,number]
type LayerControl={
  opacity?:number; gain?:RGB; mask?:Uint8Array
  /** Forward motion in pixels/frame, constant XY or dense XY at source pixels. */
  velocity?:readonly [number,number]|Float32Array; shutter?:number; samples?:number
  /** For sky, transmitted effects, smoke etc. */
  depthWrite?:boolean
}
export type CompositeOptions={
  baseDepth?:Float32Array
  /** White holdout protects the plate. White shadow attenuates by shadowStrength. */
  holdout?:Uint8Array; shadow?:Uint8Array; shadowStrength?:number
  /** Positive, scene-motivated illumination over explicit receiving surfaces. */
  spill?:{matte:Uint8Array;rgb:RGB}
  grade?:Grade; inputGraded?:boolean; controls?:Record<string,LayerControl>
  bloom?:{threshold:number;radius:number;strength:number}
  grain?:number
}
const ok=(q:unknown,why:string)=>{if(!q)throw Error('comp08: '+why)}
const bound=(x:number,m:number,M:number,name:string)=>ok(x>=m&&x<=M,name)
const v3=(v:RGB,name:string)=>ok(v.length===3&&v.every(x=>x>=0&&x<=4),name)
function checkMask(n:number,a?:Uint8Array){if(a!=null)ok(a instanceof Uint8Array&&a.length===n,'invalid mask')}
function checkZ(n:number,z?:Float32Array){
  if(z==null)return
  ok(z instanceof Float32Array&&z.length===n,'invalid depth size')
  for(let i=0;i<n;i++)if(!(z[i]>0))throw Error('comp08: depth must be positive camera z in metres or +Infinity, pixel '+i)
}
export function validateLayer(ctx:FXContext,l:FXLayer){
  checkFX(ctx)
  const n=ctx.width*ctx.height
  ok(typeof l.id==='string'&&!!l.id.trim()&&!!(l.rgba||l.additions||l.matte),'empty layer')
  if(l.rgba!=null)ok(l.rgba instanceof Uint8Array&&l.rgba.length===n*4,'RGBA8 dimensions')
  checkMask(n,l.matte);checkZ(n,l.depth)
  return l
}
/** Soft distance matte with linear feather on both outer edges. Sky always excluded. */
export function depthMatte(z:Float32Array,near:number,far:number,feather=0){
  checkZ(z.length,z)
  ok(near>=0&&near<far&&feather>=0&&Number.isFinite(far+feather),'depth interval')
  const m=new Uint8Array(z.length)
  for(let i=0;i<z.length;i++){
    const e=Math.max(near-z[i],z[i]-far)
    m[i]=e<=0?255:e>=feather?0:Math.round(255*(1-e/feather))
  }
  return m
}
const lut=Float32Array.from({length:256},(_,i)=>linear(i/255))
const white:RGB=[1,1,1]
const luma=(p:Float32Array,i:number)=>p[i]*.2126+p[i+1]*.7152+p[i+2]*.0722
function noise(v:number){
  v=Math.imul(v^(v>>>16),0x7feb352d)
  v=Math.imul(v^(v>>>15),0x846ca68b)
  return ((v^(v>>>16))>>>0)/4294967296-.5
}
/** Energy from bright pixels, bounded separable box; no matte expansion. */
function glow(p:Float32Array,w:number,h:number,o:NonNullable<CompositeOptions['bloom']>){
  const {threshold:t,radius:r,strength:s}=o
  ok(Number.isInteger(r)&&r>=1&&r<=32&&t>=0&&t<=8&&s>=0&&s<=.5,'bloom')
  const p1=new Float32Array(w*h),p2=new Float32Array(w*h)
  for(let k=0;k<p1.length;k++){
    const i=4*k,L=luma(p,i)
    p1[k]=L>0?Math.max(0,1-t*p[i+3]/L):0
  }
  for(let c=0;c<3;c++){
    for(let y=0;y<h;y++){
      let sum=0
      for(let x=-r;x<w;x++){
        const a=y*w+x+r,b=a-2*r-1
        if(x+r<w)sum+=p1[a]*p[4*a+c]
        if(x>r)sum-=p1[b]*p[4*b+c]
        if(x>=0)p2[y*w+x]=sum/(1+Math.min(x,r)+Math.min(w-1-x,r))
      }
    }
    for(let x=0;x<w;x++){
      let sum=0
      for(let y=-r;y<h;y++){
        if(y+r<h)sum+=p2[(y+r)*w+x]
        if(y>r)sum-=p2[(y-r-1)*w+x]
        if(y>=0){const i=4*(y*w+x);p[i+c]+=Math.max(0,sum)*s*p[i+3]/(1+Math.min(y,r)+Math.min(h-1-y,r))}
      }
    }
  }
}
/** Scatter source samples through a centered shutter. Per-tap z test against
 * the receiving plate prevents bright trails from crossing a nearer actor.
 * Input masks travel with the emitter. Outside-frame samples are transparent. */
function streak(ctx:FXContext,layer:FXLayer,c:LayerControl,z:Float32Array){
  const {width:w,height:h}=ctx
  const {velocity:v,shutter:sh=.5,samples:ns=5,mask}=c
  const src=layer.rgba!,d=layer.depth
  const acc=new Float32Array(src.length)
  let rejected=0
  ok(v&&(v.length===2||v instanceof Float32Array&&v.length===2*w*h),'velocity size')
  ok(sh>=0&&sh<=1&&Number.isInteger(ns)&&ns>=2&&ns<=17,'shutter samples')
  for(let k=0;k<w*h;k++){
    const j=v!.length===2?0:2*k,dx=v![j],dy=v![j+1],i=4*k
    if(!(Math.abs(dx)<=4*w&&Math.abs(dy)<=4*h))throw Error('comp08: nonfinite or excessive motion')
    const a=src[i+3]/255*(mask?mask[k]/255:1)
    if(!a)continue
    const u=k%w,b=(k/w)|0
    for(let t=0;t<ns;t++){
      const phase=((t+.5)/ns-.5)*sh,x=u+dx*phase,y=b+dy*phase
      const ix=Math.floor(x),iy=Math.floor(y)
      for(let yy=iy;yy<=iy+1;yy++)for(let xx=ix;xx<=ix+1;xx++){
        if(xx<0||xx>=w||yy<0||yy>=h)continue
        const part=a*(1-Math.abs(x-xx))*(1-Math.abs(y-yy))/ns
        if(part<=0)continue
        const q=yy*w+xx,jj=q*4
        if(d&&d[k]>z[q]){rejected++;continue}
        for(let m=0;m<3;m++)acc[jj+m]+=part*lut[src[i+m]]
        acc[jj+3]+=part
      }
    }
  }
  return {acc,rejected}
}
export function composite(ctx:FXContext,base:Uint8Array,layers:readonly FXLayer[],options:CompositeOptions={}){
  checkFX(ctx)
  const {width:w,height:h}=ctx,n=w*h
  ok(base instanceof Uint8Array&&base.length===4*n,'plate RGBA8 dimensions')
  const {baseDepth:bd=ctx.depth,holdout,shadow,shadowStrength:strength=.32,spill,grade:g,grain=0}=options
  if(options.inputGraded&&g)ok(!(g.exposure??0)&&(g.contrast??1)===1&&(g.saturation??1)===1&&(g.gain??white).every(x=>x===1),'second display grade')
  bound(strength,0,1,'shadow strength');bound(grain,0,.05,'grain')
  checkMask(n,holdout);checkMask(n,shadow);checkZ(n,bd)
  if(spill){checkMask(n,spill.matte);v3(spill.rgb,'spill rgb')}
  const p=unpack(base)
  const z=bd?new Float32Array(bd):new Float32Array(n).fill(Infinity)
  const coverage=new Float32Array(n)
  const stats={layers:[] as {id:string;visible:number;occluded:number;rejectedTaps:number;writtenDepth:number}[],protected:0,bloom:!!options.bloom,grain}
  if(shadow||spill)for(let k=0;k<n;k++){
    const i=k*4,a=1-(shadow?shadow[k]/255*strength:0),e=spill?spill.matte[k]/255*p[i+3]:0
    for(let m=0;m<3;m++)p[i+m]=p[i+m]*a+(spill?e*spill.rgb[m]:0)
  }
  const ids=new Set<string>()
  for(const layer of layers){
    validateLayer(ctx,layer)
    ok(!ids.has(layer.id),'duplicate id '+layer.id)
    ids.add(layer.id)
    const s=layer.rgba
    if(!s)throw Error('comp08: rasterize '+layer.id+' before compositing')
    const ctl=options.controls&&Object.hasOwn(options.controls,layer.id)?options.controls[layer.id]:{}
    const {opacity=1,gain=white,mask,depthWrite=true}=ctl
    bound(opacity,0,1,'opacity');v3(gain,'channel gain');checkMask(n,mask)
    ok(ctl.velocity||ctl.samples===undefined&&ctl.shutter===undefined,'velocity required')
    const blur=ctl.velocity?streak(ctx,layer,ctl,z):null
    const l={id:layer.id,visible:0,occluded:0,rejectedTaps:blur?.rejected??0,writtenDepth:0}
    const d=layer.depth
    for(let k=0;k<n;k++){
      const i=k*4,raw=blur?blur.acc[i+3]:s[i+3]/255
      const a=opacity*Math.min(1,raw)*(mask&&!blur?mask[k]/255:1)
      if(!a||holdout?.[k]===255)continue
      if(!blur&&d&&d[k]>z[k]){l.occluded++;continue}
      for(let m=0;m<3;m++){
        const col=blur?blur.acc[i+m]/raw:lut[s[i+m]]
        p[i+m]=a*col*gain[m]+p[i+m]*(1-a)
      }
      p[i+3]=Math.min(1,a+p[i+3]*(1-a))
      coverage[k]=a+coverage[k]*(1-a)
      if(!blur&&d&&depthWrite&&a===1){z[k]=d[k];l.writtenDepth++}
      l.visible++
    }
    stats.layers.push(l)
  }
  for(const id of Object.keys(options.controls??{}))ok(ids.has(id),'unknown layer '+id)
  if(options.bloom)glow(p,w,h,options.bloom)
  const matte=new Uint8Array(n),seed=ctx.seed^Math.imul(ctx.frame,0x9e3779b9)
  for(let k=0;k<n;k++){
    const i=4*k,a=holdout?holdout[k]/255:0
    if(grain){
      const delta=noise(seed^k)*grain*p[i+3]
      for(let j=i;j<i+3;j++)p[j]=Math.max(0,p[j]+delta)
    }
    // Resolve a feathered plate only once, after all FX, before the common display transform.
    if(a){
      const alpha=base[i+3]/255
      for(let j=i;j<i+3;j++)p[j]=p[j]*(1-a)+a*lut[base[j]]*alpha
      p[i+3]=Math.min(1,p[i+3]*(1-a)+a*alpha);stats.protected++
    }
    matte[k]=Math.round(255*coverage[k]*(1-a))
  }
  return {rgba:display(p,g),linear:p,depth:z,matte,stats}
}
