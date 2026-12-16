import type {Overlay} from './index'
import {safeFrame,requireThat} from './clock'
const decode=Float64Array.from({length:256},(_,i)=>i<11?i/3294.6:Math.pow((i/255+.055)/1.055,2.4))
const encode=(n:number)=>Math.round(255*(n<=.0031308?12.92*n:1.055*Math.pow(n,1/2.4)-.055))
/** Mutates a straight-alpha sRGB buffer; safe-frame bar/ring coordinates are normalized to title-safe area. */
export function paintOverlays(rgba:Uint8Array,width:number,height:number,overlays:Overlay[]){
  requireThat(rgba.length===4*width*height,'bad overlay buffer')
  const s=safeFrame(width,height)
  for(const {shape,box,rgba:fg} of overlays){
    const [x,y,w,h]=box,l=s.left+x*(s.right-s.left),t=s.top+y*(s.bottom-s.top),
      rw=w*(s.right-s.left),rh=h*(s.bottom-s.top)
    for(let py=Math.floor(t);py<t+rh;py++) for(let px=Math.floor(l);px<l+rw;px++){
      const ax=Math.abs(px+.5-l-rw/2),ay=Math.abs(py+.5-t-rh/2)
      const edge=shape==='ring' ? (.085-Math.abs(Math.hypot(2*ax/rw,2*ay/rh)-.91))*Math.min(rw,rh)/2 : Math.min(rw/2-ax,rh/2-ay)
      const a=Math.min(1,Math.max(0,.5+edge))*fg[3]/255, i=4*(py*width+px), b=(1-a)*rgba[i+3]/255
      if(a===0)continue
      for(let k=0;k<3;k++)rgba[i+k]=encode((decode[fg[k]]*a+decode[rgba[i+k]]*b)/(a+b))
      rgba[i+3]=Math.round(255*(a+b))
    }
  }
  return rgba
}
