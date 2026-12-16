/** Tiny CPU shader library. All shading in linear light; straight sRGB conversions
 * only at the byte boundary. No WebGL, non-CPU adapters, or external textures. */
import {noise3} from './noise'
export const clamp01=(x:number)=>Math.max(0,Math.min(1,x))
export const smooth=(x:number)=>{const t=clamp01(x);return t*t*(3-2*t)}
export const decode=(x:number)=>x<=.04045?x/12.92:Math.pow((x+.055)/1.055,2.4)
export const encode=(x:number)=>x<=.0031308?12.92*x:1.055*Math.pow(x,1/2.4)-.055
const lookup=Float64Array.from({length:256},(_,i)=>decode(i/255))
export const lin=(b:number)=>lookup[Math.round(clamp01(b/255)*255)]
export const byte=(e:number)=>Math.round(255*encode(clamp01(e)))
export function over(data:Uint8Array,i:number,r:number,g:number,b:number,a:number){
 const old=(data[i+3]/255)*(1-a),combined=a+old
 if(combined<.5/255)return
 data[i]=byte((r*a+old*lin(data[i]))/combined)
 data[i+1]=byte((g*a+old*lin(data[i+1]))/combined)
 data[i+2]=byte((b*a+old*lin(data[i+2]))/combined)
 data[i+3]=Math.round(255*combined)
}
/** Integrated circle coverage approximation; regularize tiny droplets and
 * compensate energy with projected area, rather than a one-pixel hard switch. */
export function coverage(d:number,r:number){
 const a=Math.max(.76,r)
 return smooth(.5+a-d)*Math.min(1,(r*r)/(a*a))
}
/** Anti-aliased rough noise. Fade each octave before the projected period
 * falls below two pixels, avoiding an abrupt octaves-by-distance jump. */
export function filteredNoise(x:number,y:number,z:number,seed:number,footprint:number,octaves=4){
 let n=.5,gain=.5
 for(let i=0;i<Math.min(octaves,8);i++){
   const w=smooth(2-4*footprint)
   if(!w)break
   n+=gain*w*(noise3(x,y,z,seed+i)-.5)
   gain*=.5;x*=2;y*=2;z*=2;footprint*=2
 }
 return n
}
