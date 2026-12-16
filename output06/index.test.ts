import {test,expect} from 'bun:test'
import {mkdtempSync,readdirSync,readFileSync,unlinkSync,rmdirSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {decodePng} from '../inspection/png'
import {decodeHDR} from '../lighting04/hdr'
import {encodeImage,saveImage} from './index'
const width=139,height=11
const rgba=Uint8ClampedArray.from({length:width*height*4},(_,i)=>i%4===3?255:(i*197)%256)
const frame={width,height,rgba}
test('Opaque previews are high quality 444 JPEG; valid one-pixel and odd-sized inputs',()=>{
 const a=encodeImage(frame), b=encodeImage(frame,{quality:40})
 expect(a.format).toBe('jpg');expect(a.quality).toBe(93)
 expect(a.data.subarray(0,4).toString('hex')).toBe('ffd8ffe0')
 expect(a.data.subarray(-2).toString('hex')).toBe('ffd9')
 expect(a.sourceSha256).toBe(b.sourceSha256)
 expect(a.sha256).not.toBe(b.sha256)
 for(const quality of [1,100])expect(encodeImage({width:1,height:1,rgba:rgba.slice(0,4)},{quality}).bytes).toBeGreaterThan(300)
})
test('Lossless masters, exact RGBA including hidden color; never silently flatten',()=>{
 const transparent={...frame,rgba:rgba.slice()}
 transparent.rgba[3]=0;transparent.rgba[39]=132
 for(const image of [frame,transparent]){
   const a=encodeImage(image,{purpose:'master'})
   expect(a.format).toBe('png')
   expect(Buffer.from(decodePng(a.data).pixels).equals(Buffer.from(image.rgba))).toBe(true)
 }
 expect(encodeImage(transparent).format).toBe('png')
 expect(()=>encodeImage(transparent,{format:'jpg'})).toThrow('alpha')
 expect(()=>encodeImage(transparent,{format:'hdr'})).toThrow('alpha')
 expect(()=>encodeImage(frame,{purpose:'master',format:'jpg'})).toThrow('master')
})
test('Positive RGBE stores values above one; small flat row and component packet boundaries',()=>{
 for(const w of [4,8,128,139,257]){
   const linearRGB=Float32Array.from({length:w*height*3},(_,i)=>Math.abs(Math.cos(i))*30)
   const a=encodeImage({width:w,height,linearRGB},{purpose:'radiance'})
   const d=decodeHDR(a.data)
   expect(d.width).toBe(w);expect(d.height).toBe(height)
   expect(d.rgb[0]).toBeGreaterThan(29)
   expect(d.rgb.every((x,i)=>Math.abs(x-linearRGB[i])<=.063)).toBe(true)
 }
})
test('Reject bogus options, dimensions, fake radiance and unsafe numerics',()=>{
 expect(()=>encodeImage(frame,{format:'hdr'})).toThrow('scene-linear')
 for(const x of [-.1,NaN,Infinity,2**127])expect(()=>encodeImage({width:1,height:1,linearRGB:Float32Array.of(1,x,1)},{format:'hdr'})).toThrow('nonnegative')
 expect(()=>encodeImage({...frame,width:6454})).toThrow('RGBA')
 expect(()=>encodeImage(frame,{format:'gif' as any})).toThrow('format')
 expect(()=>encodeImage(frame,{quality:101})).toThrow('quality')
 expect(()=>encodeImage(frame,{quality:95,format:'png'})).toThrow('quality')
})
test('Exclusive publish refuses clobbers or incompatible extensions and never leaves temp files',()=>{
 const base=mkdtempSync(join(tmpdir(),'vs-image06-')),name=join(base,'take')
 try{
   expect(()=>saveImage(name+'.png',frame)).toThrow('extension')
   const a=saveImage(name,frame)
   expect(()=>saveImage(name,frame,{quality:28})).toThrow()
   expect(readFileSync(a.path).equals(encodeImage(frame).data)).toBe(true)
   expect(readdirSync(base)).toEqual(['take.jpg'])
   expect(a.writeMs).toBeGreaterThanOrEqual(0)
 }finally{
   if(readdirSync(base).includes('take.jpg'))unlinkSync(name+'.jpg')
   rmdirSync(base)
 }
})