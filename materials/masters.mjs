// Portable, project-owned full-resolution raster master. No network or pathname.
import { importBaseColor, encodeBaseColor } from './embedded.mjs';
import { imageDimensions, mipChain } from './texture.mjs';
import { bakeMaterial } from './bake.mjs';
const maxBytes=4*1024*1024;
const mimes=new Set(['image/png','image/jpeg','image/webp']);
function base64(bytes) {
  const pieces=[];
  for(let i=0;i<bytes.length;i+=16384)pieces.push(String.fromCharCode(...bytes.subarray(i,i+16384)));
  return btoa(pieces.join(''));
}
function descriptor(mime,width,height,bytes) {
  if(bytes.length<12||bytes.length>maxBytes)throw RangeError('Master image limit is 4 MiB, original image not changed.');
  return {mime,width,height,data:base64(bytes)};
}
export function masterBytes(m) {
  if(!m || !mimes.has(m.mime) || Object.keys(m).length!==4 ||
      ![m.width,m.height].every(n=>Number.isInteger(n)&&n>0&&n<=4096) ||
      typeof m.data!=='string'||m.data.length<16||m.data.length>Math.ceil(maxBytes/3)*4||
      m.data.length%4 || !/^[a-zA-Z0-9+/]+={0,2}$/.test(m.data))throw TypeError('Invalid portable image descriptor');
  const raw=atob(m.data);
  if(raw.length>maxBytes||btoa(raw)!==m.data)throw TypeError('Noncanonical master image data');
  const u=new Uint8Array(raw.length);
  for(let i=0;i<u.length;i++)u[i]=raw.charCodeAt(i);
  const v=new DataView(u.buffer);
  const sig=(i,s)=>raw.slice(i,i+s.length)===s;
  if(m.mime==='image/png' && !(u.length>=33 && v.getUint32(0)===0x89504e47 && v.getUint32(4)===0x0d0a1a0a && sig(12,'IHDR') && v.getUint32(16)===m.width && v.getUint32(20)===m.height) ||
     m.mime==='image/jpeg' && !(u[0]===255&&u[1]===216&&u[2]===255) ||
     m.mime==='image/webp' && !(sig(0,'RIFF')&&sig(8,'WEBP')&&v.getUint32(4,true)+8===u.length))
      throw TypeError('Portable image MIME or header mismatch');
  return u;
}
export async function preserveImage(file) {
  if(!(file instanceof Blob)||file.size>maxBytes)throw RangeError('Choose a PNG, JPEG or WebP up to 4 MiB; original image not changed.');
  const {width,height}=await imageDimensions(file);
  const m=descriptor(file.type,width,height,new Uint8Array(await file.arrayBuffer()));
  masterBytes(m);return m;
}
export async function importSurfaceImage(file) {
  const master_base=await preserveImage(file);
  const embedded_base=await importBaseColor(file);
  return {master_base,embedded_base};
}
// Minimal RGBA PNG writer: zlib uncompressed blocks plus Adler32 and PNG CRC.
// Generated originals are offline, deterministic and independent of a canvas.
const crcTable=new Uint32Array(256);
for(let i=0;i<256;i++){
  let u=i;
  for(let k=0;k<8;k++)u=(u&1)?(u>>>1)^0xedb88320:u>>>1;
  crcTable[i]=u;
}
function concat(parts) {
  const o=new Uint8Array(parts.reduce((n,a)=>n+a.length,0));
  let i=0;
  for(const b of parts){o.set(b,i);i+=b.length}
  return o;
}
function chunk(key,payload){
  const out=new Uint8Array(12+payload.length), dv=new DataView(out.buffer);
  dv.setUint32(0,payload.length);out.set(new TextEncoder().encode(key),4);out.set(payload,8);
  let r=0xffffffff;
  for(const b of out.subarray(4,out.length-4))r=(r>>>8)^crcTable[(r^b)&255];
  dv.setUint32(out.length-4,r^0xffffffff);
  return out;
}
function zlib(bytes){
  let a=1,b=0;const blocks=[new Uint8Array([120,1])];
  for(let i=0;i<bytes.length;i+=65535){
    const block=bytes.subarray(i,i+65535),n=block.length;
    blocks.push(new Uint8Array([+(i+n===bytes.length),n,n>>>8,~n,(~n)>>>8]),block);
    for(const x of block){a=(a+x)%65521;b=(b+a)%65521}
  }
  blocks.push(new Uint8Array([b>>>8,b,a>>>8,a]));
  return concat(blocks);
}
export function bakeOriginal(tile) {
  const {width:w,height:h,data}=tile;
  if(![w,h].every(n=>Number.isInteger(n)&&n>=1&&n<=4096)||!(data instanceof Uint8Array)||w*h*4!==data.length||data.length+h+512>maxBytes)throw RangeError('RGBA master exceeds offline PNG budget');
  const hdr=new Uint8Array(13),dv=new DataView(hdr.buffer);
  dv.setUint32(0,w);dv.setUint32(4,h);hdr.set([8,6],8);
  const scan=new Uint8Array((w*4+1)*h);
  // VST1 and baked tiles use lower-left, PNG uses upper-left.
  for(let y=0;y<h;y++)scan.set(data.subarray((h-y-1)*w*4,(h-y)*w*4),1+y*(w*4+1));
  const out=concat([new Uint8Array([137,80,78,71,13,10,26,10]),chunk('IHDR',hdr),chunk('IDAT',zlib(scan)),chunk('IEND',new Uint8Array(0))]);
  return descriptor('image/png',w,h,out);
}
const prior=new Map();
export function weatheredLimestone(id='living.limestone',seed=1856) {
  if(typeof id!=='string'||!/^[A-Za-z0-9_.:-]{1,180}$/.test(id)||!Number.isSafeInteger(seed))throw TypeError('Expected stable material ID and safe integer seed');
  const cached=prior.get(seed);
  if(cached)return {...structuredClone(cached),id};
  const size=256, maps=bakeMaterial('limestone',size,seed);
  const data=maps.base_color;
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const v=y/size, i=(x+y*size)*4;
    const u=x/size+(Math.floor(4*v)%2)*.125;
    const d=Math.min(Math.abs(Math.sin(Math.PI*4*u)),Math.abs(Math.sin(Math.PI*4*v)));
    const joint=1-Math.min(1,d*9);
    const weather=Math.max(0,(121-maps.height[i])/90);
    // Recessed seams darken around the edges of alternating limestone courses.
    const light=.985-.21*joint-.14*Math.min(weather,1);
    data[i]=Math.round(light*data[i]);
    data[i+1]=Math.round(light*data[i+1]*.975);
    data[i+2]=Math.round(light*data[i+2]*.934);
  }
  const tile={width:size,height:size,data};
  const mips=mipChain(tile,'srgb');mips.next();
  const mat={id,name:'Salt-worn coursed limestone',preset:'limestone',base_color:[.86,.75,.61,1],
    roughness:.92,metallic:0,normal_strength:.89,ior:1.5,emissive:[0,0,0],
    texture_scale:[1,1],maps:{},recipe:{type:'weathered_limestone',seed,version:1},
    master_base:bakeOriginal(tile),embedded_base:encodeBaseColor(mips.next().value)};
  if(prior.size>=2)prior.delete(prior.keys().next().value);
  prior.set(seed,structuredClone(mat));
  return mat;
}
