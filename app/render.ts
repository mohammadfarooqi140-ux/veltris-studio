import {deflateSync} from 'node:zlib';
import {ensure,only} from './guard';
import type {Scene,Args} from './contracts';
import {renderCPU} from '../viewport/cpu';

const crcTable=Uint32Array.from({length:256},(_,i)=>{
  for(let n=0;n<8;n++)i=(i>>>1)^((i&1)?0xedb88320:0);
  return i>>>0;
});
function chunk(tag:string,data:Buffer) {
  const out=Buffer.allocUnsafe(data.length+12);
  out.writeUInt32BE(data.length,0);out.write(tag,4,4,'ascii');data.copy(out,8);
  let crc=0xffffffff;
  for(let i=4;i<out.length-4;i++)crc=(crc>>>8)^crcTable[(crc^out[i])&255];
  out.writeUInt32BE((crc^0xffffffff)>>>0,out.length-4);
  return out;
}
export function png(width:number,height:number,pixels:Uint8Array|Uint8ClampedArray) {
  ensure(width*height*4===pixels.length,'Invalid RGBA image');
  const stride=width*4, lines=Buffer.alloc((stride+1)*height);
  for(let y=0;y<height;y++)lines.set(pixels.subarray(y*stride,(y+1)*stride),y*(stride+1)+1);
  const head=Buffer.alloc(13);
  head.writeUInt32BE(width,0);head.writeUInt32BE(height,4);head[8]=8;head[9]=6;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',head),chunk('IDAT',deflateSync(lines,{level:3})),chunk('IEND',Buffer.alloc(0))]);
}
export function renderScene(scene:Scene,args:Args) {
  only(args,['width','height','view','camera_id','mode']);
  const {width=960,height=540,view='perspective',camera_id,mode='material'}=args;
  for(const n of [width,height])ensure(typeof n==='number'&&Number.isSafeInteger(n)&&n>=64&&n<=2048,'Dimensions must be integers from 64 to 2048');
  ensure((width as number)*(height as number)<=2097152,'Preview exceeds 2 megapixels');
  ensure(view==='front'||view==='top'||view==='right'||view==='perspective','Unsupported view');
  ensure(mode==='material'||mode==='solid'||mode==='wireframe','Unsupported viewport mode');
  ensure(camera_id===undefined||typeof camera_id==='string'&&scene.objects.some(o=>o.id===camera_id&&o.kind==='camera'),'Unknown camera');
  const image=renderCPU(scene as Parameters<typeof renderCPU>[0],{width:width as number,height:height as number,view,mode,cameraId:camera_id});
  const bytes=png(image.width,image.height,image.pixels);
  return {mime:'image/png',backend:'cpu',revision:scene.revision,width:image.width,height:image.height,bytes:bytes.length,base64:bytes.toString('base64')};
}
