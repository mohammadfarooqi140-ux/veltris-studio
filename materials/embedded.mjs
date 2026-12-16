// Small, project-owned, sRGB base map. No URL parser, fetch(), user-controlled
// path or image decoder in the renderer. Only the explicit importer reads files.
import {encodeTile,decodeTile,readImage} from './texture.mjs';
const LIMIT=128, TEXT_LIMIT=Math.ceil((9+4*LIMIT*LIMIT)/3)*4;
export function encodeBaseColor(tile){
  if(tile.width>LIMIT||tile.height>LIMIT)throw RangeError('Embedded textures are limited to 128 × 128');
  const bytes=encodeTile(tile);
  let raw='';
  for(let i=0;i<bytes.length;i+=4096)raw+=String.fromCharCode(...bytes.subarray(i,i+4096));
  return {codec:'vst1',data:btoa(raw)};
}
export function decodeBaseColor(value){
  if(!value||value.codec!=='vst1'||Object.keys(value).length!==2)return null;
  const s=value.data;
  if(typeof s!=='string'||s.length<16||s.length>TEXT_LIMIT||s.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/.test(s))return null;
  try{
    const raw=atob(s);
    if(raw.length<13||raw.length>9+4*LIMIT*LIMIT||btoa(raw)!==s)return null;
    const w=raw.charCodeAt(4)+256*raw.charCodeAt(5),h=raw.charCodeAt(6)+256*raw.charCodeAt(7);
    if(w<1||w>LIMIT||h<1||h>LIMIT)return null;
    const bytes=new Uint8Array(raw.length);
    for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
    return decodeTile(bytes);
  }catch{return null}
}
export async function importBaseColor(file){
  const {width,height,data}=await readImage(file,LIMIT);
  // Canvas row 0 is the image top. Mesh UV origin is lower left.
  const stride=4*width, bottomUp=new Uint8Array(data.length);
  for(let y=0;y<height;y++)bottomUp.set(data.subarray(y*stride,(y+1)*stride),(height-1-y)*stride);
  return encodeBaseColor({width,height,data:bottomUp});
}
