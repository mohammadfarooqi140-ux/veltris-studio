/** Explicitly separate renderer, encoder, hashing, and exclusive disk commit.
 * The caller, e.g. session broker, owns destination policy and directory creation.
 * Only use trusted local destinations. Never treat scene text as a filename.
 */
import {createHash, randomUUID} from 'node:crypto'
import {closeSync, fsyncSync, linkSync, openSync, unlinkSync, writeFileSync} from 'node:fs'
import {dirname, extname, join} from 'node:path'
import {png} from '../app/render'
import {jpeg} from './jpeg'

export type Frame={width:number; height:number; rgba?:Uint8Array|Uint8ClampedArray; linearRGB?:Float32Array}
export type ImageFormat='jpg'|'png'|'hdr'
export type ImageOptions={
  purpose?:'inspection'|'preview'|'master'|'radiance'
  format?:ImageFormat
  /** Quantization quality in [1,100], baseline 4:4:4 JPEG only. */
  quality?:number
}
function check(condition:unknown, reason:string):asserts condition{
 if(!condition)throw Error('Image output: '+reason)
}
function sha(bytes:ArrayBufferView){
 return createHash('sha256').update(Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength)).digest('hex')
}

/** RGBE is positive scene-linear, shared exponent per RGB triple. No clipping to 1.
 * Standard -Y +X ordering. Emit literal component packets for the modern row
 * layout, or flat RGBE for tiny images where scanline RLE is not defined.
 */
function radiance(w:number,h:number,rgb:Float32Array){
 const header=Buffer.from('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y '+h+' +X '+w+'\n','ascii')
 const b=Buffer.allocUnsafe(header.length+h*(4*w+(w>=8?4+4*Math.ceil(w/128):0)))
 b.set(header)
 let at=header.length,k=0
 const row=new Uint8Array(4*w)
 for(let y=0;y<h;y++){
   for(let x=0;x<w;x++){
     const r=rgb[k++],g=rgb[k++],v=rgb[k++]
     const peak=Math.max(r,g,v)
     check(Math.min(r,g,v)>=0&&peak<2**127,'RGBE requires finite nonnegative channels below 2^127')
     const e=peak<2**-128?0:Math.floor(Math.log2(peak))+129
     const scale=e?2**(136-e):0
     row[4*x]=r*scale;row[4*x+1]=g*scale;row[4*x+2]=v*scale;row[4*x+3]=e
   }
   if(w<8){b.set(row,at);at+=4*w;continue}
   b[at++]=2;b[at++]=2;b[at++]=w>>8;b[at++]=w
   for(let c=0;c<4;c++)for(let start=0;start<w;start+=128){
     const n=Math.min(w-start,128)
     b[at++]=n
     for(let i=start;i<start+n;i++)b[at++]=row[4*i+c]
   }
 }
 check(at===b.length,'unexpected row size')
 return b
}
export function encodeImage(frame:Frame,options:ImageOptions={}){
 const {width:w,height:h,rgba,linearRGB}=frame
 check(Number.isInteger(w)&&Number.isInteger(h)&&w>=1&&h>=1&&w<=8192&&h<=8192&&w*h<=16777216,'invalid dimensions')
 check(options&&typeof options==='object'&&!Array.isArray(options)&&Object.keys(options).every(x=>['purpose','format','quality'].includes(x)),'unknown setting')
 const {purpose='inspection'}=options
 check(['inspection','preview','master','radiance'].includes(purpose),'unsupported purpose')
 check(!rgba||((rgba instanceof Uint8Array||rgba instanceof Uint8ClampedArray)&&rgba.length===4*w*h),'expected straight RGBA8')
 let opaque=true
 if(rgba)for(let k=3;k<rgba.length;k+=4)if(rgba[k]!==255){opaque=false;break}
 const format:ImageFormat=options.format===undefined?
   (purpose==='radiance'?'hdr':purpose==='master'||!opaque?'png':'jpg'):options.format
 check(['jpg','png','hdr'].includes(format),'unknown image format')
 check(purpose!=='master'||format==='png','lossless masters require PNG')
 check(purpose!=='radiance'||format==='hdr','radiance requires HDR')
 check(opaque||format==='png','alpha requires PNG, flatten explicitly before lossy/opaque delivery')
 if(format==='hdr'){
   check(linearRGB instanceof Float32Array&&linearRGB.length===3*w*h,'HDR needs original scene-linear RGB32F, not a display image')
 }else check(rgba,'display output needs RGBA8')
 const quality=options.quality===undefined?93:options.quality
 check(options.quality===undefined||format==='jpg','quality only applies to JPEG')
 check(Number.isInteger(quality)&&quality>=1&&quality<=100,'invalid JPEG quality')
 const sourceSha256=sha(format==='hdr'?linearRGB!:rgba!)
 const start=performance.now()
 const data=format==='hdr'?radiance(w,h,linearRGB!):format==='png'?png(w,h,rgba!):jpeg(w,h,rgba!,quality)
 const encodeMs=performance.now()-start
 const mime={jpg:'image/jpeg',png:'image/png',hdr:'image/vnd.radiance'}[format]
 return {data,format,mime,purpose,width:w,height:h,opaque,...(format==='jpg'?{quality}:{}),
   sourceSha256,sha256:sha(data),bytes:data.length,encodeMs}
}

/** Exclusive create via a flushed sibling and an atomic non-replacing hard link.
 * Filesystems lacking hard links fail closed. Duration includes fsync and publish,
 * not encoding, hashing, render, parent directory creation, or device idle time.
 */
export function saveExclusive(path:string,data:Uint8Array){
 const begin=performance.now()
 const temp=join(dirname(path),'.veltris-'+randomUUID()+'.tmp')
 const fd=openSync(temp,'wx',0o600)
 try{
   try{writeFileSync(fd,data);fsyncSync(fd)}finally{closeSync(fd)}
   linkSync(temp,path)
 }finally{unlinkSync(temp)}
 return performance.now()-begin
}
export function saveImage(stem:string,frame:Frame,options:ImageOptions={}){
 const {data,...receipt}=encodeImage(frame,options)
 const ext=extname(stem).toLowerCase()
 check(!ext||ext==='.'+receipt.format||(receipt.format==='jpg'&&ext==='.jpeg'),'file extension does not match selected format')
 const path=ext?stem:stem+'.'+receipt.format
 return {...receipt,path,writeMs:saveExclusive(path,data)}
}
