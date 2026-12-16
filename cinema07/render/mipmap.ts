/** Deterministic periodic trilinear filtering. Input colour in sRGB; data channels linear. */
import type {Tile} from '../../materials/index.mjs'
import {Vector3} from 'three'
import {check} from './contract'
type Level={width:number;height:number;data:Float32Array}
export type Grad={du:number;dv:number;eu:number;ev:number}
export type Footprint={lod:number;dx:number;dy:number;taps:number}
export const toLinear=Float32Array.from({length:256},(_,i)=>i<=10?i/3294.6:((i/255+.055)/1.055)**2.4)
export const toSRGB=Uint8ClampedArray.from({length:4097},(_,i)=>255*(i<=12?12.92*i/4096:1.055*(i/4096)**(1/2.4)-.055))
export function footprint(g:Grad,w:number,h:number,limit=4):Footprint{
 // Eigenvectors of J*transpose(J) in TEXEL units. A diagonal sample need not align with either screen axis.
 const a=g.du*w,b=g.dv*h,c=g.eu*w,d=g.ev*h
 const X=a*a+c*c,Y=b*b+d*d,Z=a*b+c*d,disc=Math.hypot(X-Y,2*Z)
 const major=Math.sqrt(Math.max(0,(X+Y+disc)*.5))
 const minor=Math.sqrt(Math.max(0,(X+Y-disc)*.5))
 const scale=Math.max(1,minor,major/limit)
 const taps=Math.min(limit,Math.max(1,Math.ceil(major/scale-1e-6)))
 const angle=.5*Math.atan2(2*Z,X-Y)
 return {lod:Math.log2(scale),dx:major*Math.cos(angle)/w,dy:major*Math.sin(angle)/h,taps}
}
function chain(tile:Tile,raw:boolean){
 const {width:w,height:h,data}=tile
 check(w*h>0&&w*h<=8388608&&data.length===w*h*4,'tile size outside mip budget')
 const top=new Float32Array(3*w*h)
 for(let i=0;i<w*h;i++)for(let j=0;j<3;j++){
   const c=data[i*4+j];top[3*i+j]=raw?c/255:toLinear[c]
 }
 const levels:Level[]=[{width:w,height:h,data:top}]
 while(levels.at(-1)!.width>1||levels.at(-1)!.height>1){
   const prev=levels.at(-1)!,pw=prev.width,ph=prev.height
   const width=Math.max(1,pw>>1),height=Math.max(1,ph>>1),dst=new Float32Array(3*width*height)
   // Area averaging including uneven tail texels on non-power-of-two material atlases.
   for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      const a=x*pw/width,b=(x+1)*pw/width,c=y*ph/height,d=(y+1)*ph/height,k=3*(y*width+x)
      for(let yy=Math.floor(c);yy<d;yy++)for(let xx=Math.floor(a);xx<b;xx++){
        const f=(Math.min(b,xx+1)-Math.max(a,xx))*(Math.min(d,yy+1)-Math.max(c,yy))/((b-a)*(d-c))
        for(let j=0;j<3;j++)dst[k+j]+=prev.data[3*(yy*pw+xx)+j]*f
      }
   }
   levels.push({width,height,data:dst})
 }
 return levels
}
function bilinear(level:Level,u:number,v:number,target:Vector3,weight:number){
 const {width:w,height:h,data}=level
 const x=(u-Math.floor(u))*w-.5,y=(v-Math.floor(v))*h-.5,ix=Math.floor(x),iy=Math.floor(y),fx=x-ix,fy=y-iy
 const x0=(ix+w)%w,x1=(ix+1)%w,y0=(iy+h)%h,y1=(iy+1)%h
 const a=3*(x0+w*y0),b=3*(x1+w*y0),c=3*(x0+w*y1),d=3*(x1+w*y1)
 for(let j=0;j<3;j++)target.setComponent(j,target.getComponent(j)+weight*((1-fy)*((1-fx)*data[a+j]+fx*data[b+j])+fy*((1-fx)*data[c+j]+fx*data[d+j])))
}
export class MipSampler{
 private channels=[new WeakMap<Tile,Level[]>(),new WeakMap<Tile,Level[]>()]
 reads=0; anisotropic=0;minified=0
 reset(){this.reads=0;this.anisotropic=0;this.minified=0}
 sample(tile:Tile,u:number,v:number,g:Grad,target:Vector3,raw=false){
   const cache=this.channels[+raw]
   let levels=cache.get(tile)
   if(!levels){levels=chain(tile,raw);cache.set(tile,levels)}
   const {dx,dy,lod,taps}=footprint(g,tile.width,tile.height)
   const f=Math.min(levels.length-1,lod),base=Math.floor(f),q=f-base
   this.reads++;this.anisotropic+=+(taps>1);this.minified+=+(lod>0)
   target.setScalar(0)
   for(let i=0;i<taps;i++){
      const t=(i+.5)/taps-.5,x=u+t*dx,y=v+t*dy
      bilinear(levels[base],x,y,target,(1-q)/taps)
      if(q>0)bilinear(levels[base+1],x,y,target,q/taps)
   }
   return target
 }
}
