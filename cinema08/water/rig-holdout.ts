/** P08 maritime AA holdout. Visibility Z is linear camera depth in metres,
 * not ray distance or NDC. Infinity denotes sky or no foreground sample. */
import type {Lens} from '../../cinema07/camera/lens'
import {withHorizon} from '../planet/horizon'
type Plate={rgba:Uint8Array;depth:Float32Array}
const linear=Float64Array.from({length:256},(_,i)=>{
 const u=i/255
 return u<=.04045?u/12.92:((u+.055)/1.055)**2.4
})
const byte=(light:number)=>Math.round(255*(light<=.0031308?12.92*light:1.055*light**(1/2.4)-.055))
/** Safe to cache for a stationary camera, plate time, seed and dimensions.
 * Build a *complete* underlay. The horizon function transforms its ray
 * distances by dot(forward,ray), yielding the same depth as the raster. */
export function rigBackdrop(lens:Lens,width:number,height:number,seconds:number,seed=344):Plate{
 if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||width*height>8_388_608)
   throw RangeError('Rig holdout: bad raster extent')
 const n=width*height
 return withHorizon(lens,width,height,new Uint8Array(n*4),new Float32Array(n).fill(Infinity),seconds,seed)
}
/** Straight sRGB inputs, exact linear-light over and an opaque output. Do
 * not use *any* covered depth as a substitute for *full* alpha coverage. */
export function mergeRigHoldout(foreground:Plate,backdrop:Plate):Plate{
 const {rgba:F,depth:Fz}=foreground,{rgba:B,depth:Bz}=backdrop,n=Fz.length
 if(!n||Bz.length!==n||F.length!==4*n||B.length!==4*n)throw RangeError('Rig holdout: unaligned plates')
 const rgba=new Uint8Array(F.length),depth=new Float32Array(n)
 for(let p=0,i=0;p<n;p++,i+=4){
   if(!(Fz[p]>0&&Bz[p]>0)||B[i+3]!==255)throw Error('Rig holdout: expected positive view depth and opaque backdrop')
   const alpha=F[i+3]
   if(!alpha||Fz[p]>Bz[p]){
     for(let c=0;c<3;c++)rgba[i+c]=B[i+c]
     depth[p]=Bz[p]
   }else{
     if(alpha===255){
       for(let c=0;c<3;c++)rgba[i+c]=F[i+c]
     }else{
       const a=alpha/255
       for(let c=0;c<3;c++)rgba[i+c]=byte(a*linear[F[i+c]]+(1-a)*linear[B[i+c]])
     }
     depth[p]=Fz[p]
   }
   rgba[i+3]=255
 }
 return {rgba,depth}
}
export function withRigHoldout(lens:Lens,width:number,height:number,rgba:Uint8Array,depth:Float32Array,seconds:number,seed=344):Plate{
 return mergeRigHoldout({rgba,depth},rigBackdrop(lens,width,height,seconds,seed))
}
