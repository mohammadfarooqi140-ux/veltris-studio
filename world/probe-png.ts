/** Offline verification hook for embedded PNGs produced by Veltris. Skips no image data.
 * Designed for the encoder's non-interlaced 8-bit RGB/RGBA, filter-0 output only.
 * JPEG, external images, unbounded dimensions and other PNGs are not accepted.
 */
import {DataTexture,RepeatWrapping,type Texture} from 'three';
import {inflateSync} from 'node:zlib';
import {strict as assert} from 'node:assert';
export function cpuTexture(bytes:ArrayBuffer):Texture {
  const png=Buffer.from(bytes);
  assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a','PNG signature');
  let offset=8,w=0,h=0,channels=0;
  const parts:Buffer[]=[];
  while(offset+12<=png.length){
    const size=png.readUInt32BE(offset),name=png.toString('ascii',offset+4,offset+8);
    const chunk=png.subarray(offset+8,offset+8+size);
    assert(offset+12+size<=png.length,'Truncated PNG');
    if(name==='IHDR'){
      w=chunk.readUInt32BE(0);h=chunk.readUInt32BE(4);
      assert(w>0&&h>0&&w*h<=4096**2&&chunk[8]===8&&[2,6].includes(chunk[9])&&chunk[12]===0,'Unsupported probe PNG');
      channels=chunk[9]===6?4:3;
    }
    if(name==='IDAT')parts.push(chunk);
    offset+=size+12;
    if(name==='IEND')break;
  }
  const expected=(channels*w+1)*h;
  assert(expected>0&&parts.length);
  const src=inflateSync(Buffer.concat(parts),{maxOutputLength:expected});
  assert.equal(src.length,expected);
  const rgba=new Uint8Array(w*h*4);
  let k=0;
  for(let y=0;y<h;y++){
    assert.equal(src[k++],0,'Unsupported PNG filter');
    for(let x=0;x<w;x++){
      const index=(y*w+x)*4;
      rgba[index]=src[k++];rgba[index+1]=src[k++];rgba[index+2]=src[k++];
      rgba[index+3]=channels===4?src[k++]:255;
    }
  }
  const tex=new DataTexture(rgba,w,h);tex.wrapS=tex.wrapT=RepeatWrapping;tex.flipY=false;tex.needsUpdate=true;
  return tex;
}
