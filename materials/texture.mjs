import { bakeMaterial } from './bake.mjs';
const check=(w,h)=>{
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<=0||h<=0||w>4096||h>4096) throw RangeError('Maximum RGBA tile 4096 × 4096');
};
function validate({width:w,height:h,data}) {
  check(w,h);
  if(!(data instanceof Uint8Array)||data.length!==w*h*4) throw RangeError('RGBA8 byte count mismatch');
}
export function projectUV([x,y,z],[nx,ny,nz],mode='box',s=1) {
  if(![x,y,z,nx,ny,nz,s].every(Number.isFinite)) throw RangeError('Finite UV inputs required');
  switch(mode) {
    case 'xy': return [x*s,y*s];
    case 'xz': return [x*s,-z*s];
    case 'box': {
      const a=Math.abs(nx), b=Math.abs(ny), c=Math.abs(nz);
      return a>b&&a>c ? [(nx>0?-z:z)*s,y*s] : b>c ? [x*s,(ny>0?-z:z)*s] : [(nz>0?x:-x)*s,y*s];
    }
    case 'cylindrical': return [.5+Math.atan2(z,x)/(Math.PI*2),y*s];
    case 'spherical': return [.5+Math.atan2(z,x)/(Math.PI*2),.5+Math.atan2(y,Math.hypot(x,z))/Math.PI];
    default: throw TypeError('Unknown projection: '+mode);
  }
}
// Repeat wrap; linear interpolation in supplied channel space. Callers sampling sRGB
// images for CPU photometry should linearize texels before interpolation.
export function sample(tile,u,v) {
  validate(tile);
  if(!Number.isFinite(u)||!Number.isFinite(v)) throw RangeError('Finite UVs required');
  const {width:w,height:h,data}=tile;
  const x=(u-Math.floor(u))*w-.5,y=(v-Math.floor(v))*h-.5;
  const x0=Math.floor(x),y0=Math.floor(y),p=x-x0,q=y-y0;
  const I=(i,j)=>4*(((j+h)%h)*w+(i+w)%w);
  const a=I(x0,y0),b=I(x0+1,y0),c=I(x0,y0+1),d=I(x0+1,y0+1);
  return [0,1,2,3].map(k=>((1-q)*((1-p)*data[a+k]+p*data[b+k])+q*((1-p)*data[c+k]+p*data[d+k]))/255);
}
const decode=x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4;
const encode=x=>Math.round(255*(x<=.0031308?12.92*x:1.055*x**(1/2.4)-.055));
// Box filter preserving the last row and column for non-power-of-two images.
// Lazily consume to avoid allocating all tiers at large resolutions.
export function* mipChain(tile,kind='linear') {
  validate(tile);
  if(!['linear','srgb','normal'].includes(kind)) throw TypeError('Invalid filter');
  yield tile;
  while(tile.width>1||tile.height>1) {
    const {width:w,height:h,data:a}=tile;
    const width=Math.max(1,w>>1),height=Math.max(1,h>>1);
    const data=new Uint8Array(width*height*4);
    for(let y=0;y<height;y++) for(let x=0;x<width;x++) {
      const i=(y*width+x)*4;
      const x0=Math.floor(x*w/width), x1=Math.floor((x+1)*w/width);
      const y0=Math.floor(y*h/height), y1=Math.floor((y+1)*h/height);
      const n=(x1-x0)*(y1-y0);
      for(let k=0;k<4;k++) {
        const color=kind==='srgb'&&k!==3;
        let sum=0;
        for(let dy=y0;dy<y1;dy++) for(let dx=x0;dx<x1;dx++) {
          const c=a[(dy*w+dx)*4+k];
          sum+=color?decode(c/255):c;
        }
        data[i+k]=color?encode(sum/n):Math.round(sum/n);
      }
      if(kind==='normal') {
        const ax=data[i]-127.5, ay=data[i+1]-127.5, az=data[i+2]-127.5;
        const len=Math.sqrt(ax*ax+ay*ay+az*az);
        const vec=len<2?[0,0,1]:[ax/len,ay/len,az/len];
        for(let k=0;k<3;k++) data[i+k]=Math.round((vec[k]+1)*127.5);
      }
    }
    tile={width,height,data}; yield tile;
  }
}
// Small lossless run-length tile codec for masks and labels. Raw fallback if not
// smaller. This is for local CPU caching, not a substitute for GPU BC/ETC/ASTC.
export function encodeTile(tile) {
  validate(tile);
  const {width,height,data}=tile,I=data.length;
  const bytes=new Uint8Array(I+9);
  bytes.set([86,83,84,1,width&255,width>>8,height&255,height>>8,1]);
  let w=9;
  for(let i=0;i<I;) {
    if(w+5>=bytes.length) {bytes[8]=0;bytes.set(data,9);return bytes}
    let end=i+4;
    while(end<I && end-i<1020 && data[i]===data[end] && data[i+1]===data[end+1] &&
        data[i+2]===data[end+2] && data[i+3]===data[end+3]) end+=4;
    bytes[w++]=(end-i)/4;
    bytes.set(data.subarray(i,i+4),w);w+=4;i=end;
  }
  return bytes.slice(0,w);
}
export function decodeTile(bytes) {
  if(!(bytes instanceof Uint8Array)||bytes.length<9||bytes[0]!==86||bytes[1]!==83||bytes[2]!==84||bytes[3]!==1||bytes[8]>1) throw TypeError('Invalid tile');
  const width=bytes[4]+bytes[5]*256,height=bytes[6]+bytes[7]*256;
  check(width,height);
  const length=width*height*4;
  if(!bytes[8]) {
    if(bytes.length!==length+9) throw RangeError('Bad raw length');
    return {width,height,data:bytes.slice(9)};
  }
  if((bytes.length-9)%5 || bytes.length>length+9 || (bytes.length-9)/5*255<width*height) throw RangeError('Bad RLE length');
  const data=new Uint8Array(length);
  let i=0;
  for(let j=9;j<bytes.length;j+=5) {
    if(!bytes[j] || i+bytes[j]*4>length) throw RangeError('RLE overrun');
    const rgba=bytes.subarray(j+1,j+5);
    for(let k=0;k<bytes[j];k++){data.set(rgba,i);i+=4}
  }
  if(i!==length) throw RangeError('RLE underrun');
  return {width,height,data};
}
// Guard dimensions before asking native decoders to allocate. This is a
// conservative header parser, not a replacement decoder. Reject animated WEBP,
// delayed JPEG height, and JPEG frames after an oversized metadata prefix.
export async function imageDimensions(file) {
  const MAX_BYTES=8*1024*1024;
  if(!(file instanceof Blob)||file.size<12||file.size>MAX_BYTES||!['image/png','image/jpeg','image/webp'].includes(file.type))
    throw TypeError('Choose a PNG, JPEG or WebP file up to 8 MiB.');
  const a=new Uint8Array(await file.slice(0,256*1024).arrayBuffer());
  const view=new DataView(a.buffer);
  const tag=(p,s)=>p+s.length<=a.length&&Array.from(s).every((c,i)=>a[p+i]===c.charCodeAt(0));
  const result=(width,height)=>{check(width,height);return {width,height}};
  const le24=p=>a[p]+a[p+1]*256+a[p+2]*65536;
  if(file.type==='image/png'&&a.length>=33&&view.getUint32(0)===0x89504e47&&view.getUint32(4)===0x0d0a1a0a
     && view.getUint32(8)===13&&tag(12,'IHDR')){
    return result(view.getUint32(16),view.getUint32(20));
  }
  if(file.type==='image/webp'&&a.length>=25&&tag(0,'RIFF')&&tag(8,'WEBP')&&view.getUint32(4,true)+8===file.size){
    if(tag(12,'VP8X')&&a.length>=30&&!(a[20]&2))return result(1+le24(24),1+le24(27));
    if(tag(12,'VP8L')&&a[20]===47){
      const word=view.getUint32(21,true);
      return result(1+(word&16383),1+((word>>>14)&16383));
    }
    if(tag(12,'VP8 ')&&a.length>=30&&a[23]===157&&a[24]===1&&a[25]===42)
      return result(view.getUint16(26,true)&16383,view.getUint16(28,true)&16383);
  }
  if(file.type==='image/jpeg'&&a[0]===255&&a[1]===216){
    let i=2;
    while(i+4<a.length&&a[i]===255){
      while(i<a.length&&a[i]===255)i++;
      const type=a[i++];
      if(i+2>a.length||type===217||type===218)break;
      const n=view.getUint16(i);
      if(n<2||i+n>a.length)break;
      if([192,193,194].includes(type)&&n>=8)return result(view.getUint16(i+5),view.getUint16(i+3));
      i+=n;
    }
  }
  throw TypeError('Unsupported or invalid image header. Try a static PNG or JPEG.');
}
// Explicit local file only; no implicit URL fetch. Browser-provided decoding.
// Importers own file persistence and must associate the resulting project asset.
export async function readImage(file,maximumSize=1024) {
  check(maximumSize,maximumSize);
  await imageDimensions(file);
  const bitmap=await createImageBitmap(file,{premultiplyAlpha:'none',colorSpaceConversion:'none'});
  try {
    check(bitmap.width,bitmap.height);
    const factor=Math.min(1,maximumSize/Math.max(bitmap.width,bitmap.height));
    const width=Math.max(1,Math.round(bitmap.width*factor)),height=Math.max(1,Math.round(bitmap.height*factor));
    const ctx=new OffscreenCanvas(width,height).getContext('2d');
    if(!ctx) throw Error('No Canvas2D decoder');
    ctx.imageSmoothingQuality='high';
    ctx.drawImage(bitmap,0,0,width,height);
    return {width,height,data:new Uint8Array(ctx.getImageData(0,0,width,height).data.buffer)};
  } finally {bitmap.close()}
}
export class TexturePool {
  #memo=new Map(); #used=0; #limit;
  constructor(limit=4*1024*1024) {
    if(!Number.isSafeInteger(limit)||limit<1024) throw RangeError('Invalid budget');
    this.#limit=limit;
  }
  get used(){return this.#used}
  get count(){return this.#memo.size}
  #drop(key){this.#used-=this.#memo.get(key).bytes;this.#memo.delete(key)}
  invalidate(name) {
    for(const key of this.#memo.keys()) if(!name || key.startsWith(name+'|')) this.#drop(key);
  }
  get(name,size=128,seed=913) {
    const bytes=size*size*16;
    if(!Number.isInteger(size)||size<8||size>2048||(size&(size-1))||bytes>this.#limit) throw RangeError('Tile exceeds size or pool budget');
    if(typeof name!=='string'||!Number.isSafeInteger(seed)) throw TypeError('Invalid tile key');
    const key=name+'|'+size+'|'+seed;
    if(this.#memo.has(key)) {
      const hit=this.#memo.get(key);
      this.#memo.delete(key);this.#memo.set(key,hit);return hit.maps;
    }
    const maps=bakeMaterial(name,size,seed);
    if(!maps) throw TypeError('Unknown preset');
    while(this.used+bytes>this.#limit) this.#drop(this.#memo.keys().next().value);
    this.#memo.set(key,{bytes,maps});this.#used+=bytes;return maps;
  }
  async *stream(name,size=128,seed=913,signal) {
    if(!Number.isInteger(size)||size<8||size>2048||(size&(size-1))) throw RangeError('Invalid streaming target');
    for(let tier=Math.min(32,size); tier<=size; tier*=2) {
      if(signal?.aborted) return;
      yield {size:tier,maps:this.get(name,tier,seed)};
      if (tier!==size) await new Promise(resolve=>setTimeout(resolve,0));
    }
  }
}
