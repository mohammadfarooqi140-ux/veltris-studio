/** Budgeted CPU lens finish. Display-linear (after native shoulder), not HDR.
 * One depth layer only; silhouette holdouts reject foreground/background bleed.
 * Contact shapes are adjustable receiver-space bakes for the fixed pier.
 * No previous-frame feedback; time comes from an explicit global sample. */
import {lampAt} from '../acting/motion'
import {studyCamera,type Overrides,type Lens} from './lens'
import type {Vec3 as V} from '../../viewport/contracts'
const linear=Float32Array.from({length:256},(_,i)=>i<=10?i/3294.6:((i/255+.055)/1.055)**2.4)
const display=Uint8ClampedArray.from({length:8193},(_,i)=>255*(i<26?12.92*i/8192:1.055*(i/8192)**(1/2.4)-.055))
const encode=(x:number)=>display[Math.max(0,Math.min(8192,Math.round(8192*x)))]
/** For a physically re-evaluated set of shutter samples, not duplicated images. */
export function motionResolve(samples:Uint8Array[]){
  const len=samples[0]?.length
  if(!len||len%4||samples.length>16||samples.some(x=>x.length!==len))throw Error('Mismatched shutter samples')
  const out=new Uint8Array(len)
  for(let i=0;i<len;i+=4){
    let r=0,g=0,b=0,a=0
    for(const s of samples){
      const q=s[i+3];a+=q
      r+=linear[s[i]]*q;g+=linear[s[i+1]]*q;b+=linear[s[i+2]]*q
    }
    if(a){out[i]=encode(r/a);out[i+1]=encode(g/a);out[i+2]=encode(b/a);out[i+3]=Math.round(a/samples.length)}
  }
  return out
}
function axes(L:Lens){
  const dir=L.target.map((v,i)=>v-L.position[i]),d=Math.hypot(...dir)
  const [x,y,z]=dir.map(v=>v/d),xz=Math.hypot(x,z)
  return {dir:[x,y,z],right:[-z/xz,0,x/xz],up:[-x*y/xz,xz,-z*y/xz]}
}
export function project(L:Lens,aspect:number,p:V){
  const {dir,right,up}=axes(L)
  const dot=(v:number[])=>v.reduce((s,x,i)=>s+x*(p[i]-L.position[i]),0)
  const z=dot(dir),halfY=12*z/L.focalMM
  return {x:.5+dot(right)/(2*halfY*aspect),y:.5-dot(up)/(2*halfY),depth:z}
}
export interface Lighting{
   haze?:number;dof?:boolean;contacts?:Array<[number,number,number,number,number]>;lamp?:V
}
export function throughLens(raw:Uint8Array,w:number,h:number,L:Lens,z?:Float32Array,light:Lighting={}){
  const {haze=.012,dof=true,contacts=[],lamp}=light
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w*h>8388608||w*h*4!==raw.length||
    z&&z.length!==w*h||!(haze>=0&&haze<=.1))throw Error('Invalid lens buffers')
  const {dir,right,up}=axes(L)
  const gain=2**L.exposure,pp=L.focalMM*h/24,src=new Uint8Array(raw.length)
  for(let v=0,i=0;v<h;v++){
    const y=(h*.5-v-.5)/pp
    for(let u=0;u<w;u++,i++){
      const j=4*i,x=(u+.5-w*.5)/pp
      src[j+3]=raw[j+3];if(!src[j+3])continue
      let r=linear[raw[j]],g=linear[raw[j+1]],b=linear[raw[j+2]]
      const d=z?.[i]
      if(d===Infinity){
        // Sky tied to world elevation, not a screen-fixed gradient.
        const k=Math.min(1,Math.max(0,(dir[1]+y*up[1]+.08)*1.75))
        r=.83-.705*k;g=.688-.368*k;b=.48+.086*k
      }else if(d!==undefined&&d>0){
        const fog=Math.min(.36,1-Math.exp(-haze*Math.max(0,d-4.5)))
        r+=(.562-r)*fog;g+=(.621-g)*fog;b+=(.67-b)*fog
        const X=L.position[0]+d*(dir[0]+x*right[0]+y*up[0])
        const Y=L.position[1]+d*(dir[1]+y*up[1])
        const Z=L.position[2]+d*(dir[2]+x*right[2]+y*up[2])
        if(Math.abs(Y)<.01&&contacts.length){
          let shade=1
          for(let k=0;k<contacts.length;k++){
            const c=contacts[k],q=((X-c[0])/c[2])**2+((Z-c[1])/c[3])**2
            if(q<1)shade*=1-c[4]*(1-q)**2
          }
          r*=shade;g*=shade;b*=shade
        }
        if(lamp){
          const dd=(X-lamp[0])**2+(Y-lamp[1])**2+(Z-lamp[2])**2
          if(dd<.52){
            const glow=.035*(1-dd/.52)**2/(.045+dd)
            r+=(1-r)*(.09+r)*glow*2.05;g+=(1-g)*(.065+g)*glow*.84;b+=(1-b)*.018*glow
          }
        }
      }
      src[j]=encode(gain*r);src[j+1]=encode(gain*g);src[j+2]=encode(gain*b)
    }
  }
  if(!dof||!z)return src
  // Thin-lens diameter converted to pixel radius at the focal plane.
  const f=L.focalMM*.001,coc=pp*f/(2*L.fStop*Math.max(.03,L.focus-f)),cap=Math.min(5,h*.006)
  const out=src.slice()
  for(let v=0,i=0;v<h;v++)for(let u=0;u<w;u++,i++){
    const d=z[i],rho=Math.min(cap,coc*Math.abs(1-L.focus/d))
    if(!(rho>=.51&&d>0))continue
    const a=Math.round(.89*rho),q=Math.round(.55*rho)
    let r=0,g=0,b=0,weight=0
    for(let s=0;s<9;s++){
      const du=s===0?0:s===1?a:s===2?-a:s<5?0:s<7?q:-q
      const dv=s<3?0:s===3?a:s===4?-a:s%2?q:-q
      if(u+du<0||u+du>=w||v+dv<0||v+dv>=h)continue
      const k=i+du+dv*w
      if((z[k]<d*.82||z[k]>d*1.18)&&Math.min(z[k],d)<L.focus*1.6)continue
      const l=4*k,amount=src[l+3]*(s===0?2:1)
      r+=linear[src[l]]*amount;g+=linear[src[l+1]]*amount;b+=linear[src[l+2]]*amount;weight+=amount
    }
    if(weight){out[4*i]=encode(r/weight);out[4*i+1]=encode(g/weight);out[4*i+2]=encode(b/weight)}
  }
  return out
}
export function finishFrame(rgba:Uint8Array,width:number,height:number,seconds:number,camera:string,
  depth?:Float32Array,options:Overrides & {lamp?:V}={}){
  const L=studyCamera(seconds,width/height,{...options,camera:camera||undefined})
  const grasp=lampAt(seconds)
  return throughLens(rgba,width,height,L,depth,{
    contacts:[[-.127,.056,.15,.241,.58],[.127,-.056,.15,.241,.58],
      [-.236,.43,.254,.207,.61],[.129,-.16,.51,.366,.27],[-2.465,-1.4,.455,.403,.43],[2.135,-1.4,.455,.403,.43]],
    lamp:options.lamp??[grasp[0]+.139,grasp[1]-.02,grasp[2]]
  })
}
