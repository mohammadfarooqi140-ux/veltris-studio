/** SDR display pipeline. Straight sRGB RGBA8 on input/output, premultiplied
 * linear RGBA32F while working. Keep HDR scene-linear until the display step. */
export type Grade = { exposure?:number, contrast?:number, saturation?:number, gain?: readonly [number,number,number] }
export const neutral:Grade = { exposure:0, contrast:1, saturation:1, gain:[1,1,1] }
const clamp=(v:number)=>Math.max(0,Math.min(1,v))
export const linear=(v:number)=>v<=.04045?v/12.92:Math.pow((v+.055)/1.055,2.4)
export const srgb=(v:number)=>v<=.0031308?v*12.92:1.055*Math.pow(v,1/2.4)-.055
const lut = Float32Array.from({length:256},(_,i)=>linear(i/255))

export function unpack(s:Uint8Array){
  if(!s.length||s.length%4) throw Error("Expected RGBA")
  const d=new Float32Array(s.length)
  for(let i=0;i<d.length;i+=4){
    const a=d[i+3]=s[i+3]/255
    d[i]=lut[s[i]]*a; d[i+1]=lut[s[i+1]]*a; d[i+2]=lut[s[i+2]]*a
  } return d
}
/** Porter-Duff source over. Mutation applies only to the working background. */
export function over(d:Float32Array,s:Float32Array,opacity=1){
  if(s.length!==d.length||s.length%4||!(opacity>=0&&opacity<=1)) throw Error("Incompatible layers or opacity")
  for(let i=0;i<d.length;i+=4){
    const blend=1-s[i+3]*opacity
    for(let c=i;c<i+4;c++) d[c]=s[c]*opacity+d[c]*blend
  } return d
}
/** Optional look at final display only; pivot contrast around linear 18% grey.
 * Input is premultiplied. Fully transparent pixels carry zero hidden colour. */
export function display(p:Float32Array,g:Grade=neutral){
  if(!p.length||p.length%4)throw Error("Expected RGBA")
  const {exposure=0,contrast=1,saturation=1,gain=[1,1,1]}=g
  if(!(Math.abs(exposure)<=10&&saturation>=0&&saturation<=4&&contrast>=0&&contrast<=4&&gain.length===3&&gain.every(x=>x>=0&&x<=4)))throw Error("Grade out of range")
  const scale=2**exposure, d=new Uint8Array(p.length)
  for(let i=0;i<d.length;i+=4){
    const a=p[i+3]
    if(!(a>=0&&a<=1&&Number.isFinite(p[i]+p[i+1]+p[i+2]))) throw Error("Invalid premultiplied RGBA")
    if(a<.5/255)continue
    const luma=.2126*p[i]*gain[0]+.7152*p[i+1]*gain[1]+.0722*p[i+2]*gain[2]
    for(let k=0;k<3;k++){
      const v=(luma+(p[i+k]*gain[k]-luma)*saturation)*scale/a
      d[i+k]=Math.round(255*srgb(clamp(.18+contrast*(v-.18))))
    }
    d[i+3]=Math.round(255*a)
  }
  return d
}
/** Never infer transparency from RGB colour. */
export function opaque(s:Uint8Array){
  if(!s.length||s.length%4)throw Error("Expected RGBA")
  for(let i=3;i<s.length;i+=4)if(s[i]!==255)return false
  return true
}
export function formatFor(s:Uint8Array,master=false,quality=93){
  if(!Number.isInteger(quality)||quality<1||quality>100)throw Error("JPEG quality out of range")
  return !master&&opaque(s)?{format:"jpeg",quality} as const:{format:"png"} as const
}
