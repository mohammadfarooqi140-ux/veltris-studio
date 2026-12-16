import { test } from 'bun:test';
import assert from 'node:assert/strict';
import * as M from './index.mjs';
test('eight PBR presets: reproducible and distinct RGBA maps',()=>{
 assert.equal(M.presets.length,8);
 const signatures=new Set();
 for(const {id,swatch} of M.presets) {
   const def=M.makeMaterial(id);
   assert.equal(M.toSRGB(def.base_color),swatch);
   assert.deepEqual(M.validateMaterial(JSON.parse(JSON.stringify(def))),def);
   const mats=M.bakeMaterial(id,64);
   assert.deepEqual(mats,M.bakeMaterial(id,64));
   assert.notDeepEqual(mats,M.bakeMaterial(id,64,33));
   signatures.add(String(mats.base_color.slice(0,128)));
   for (const map of Object.values(mats)) assert.equal(map.length,64*64*4);
   for (let i=0;i<mats.normal.length;i+=4) {
     const [r,g,b,a]=mats.normal.subarray(i,i+4);
     assert.equal(a,255);
     assert(Math.abs(Math.hypot(r-127.5,g-127.5,b-127.5)/127.5-1)<.008);
   }
 }
 assert.equal(signatures.size,8);
});
test('material validation and allocation guards',()=>{
 assert.equal(M.bakeMaterial('bad'),null);
 for(const overrides of [{roughness:-1},{ior:6},{base_color:[1,0,0]},{maps:{ao:'../personal.png'}},{texture_scale:[Infinity,-1]}]) {
   assert.throws(()=>M.makeMaterial('wood','elm',overrides));
 }
 for(const size of [65536,7,0,11,NaN]) assert.throws(()=>M.bakeMaterial('wood',size));
 assert.throws(()=>M.toLinear('gibberish'));
});
test('bilinear wrap, linear light mips, vector normals and projections',()=>{
 const tile={width:2,height:1,data:Uint8Array.of(0,0,0,255,255,255,255,255)};
 assert.deepEqual(M.sample(tile,.5,2),[.5,.5,.5,1]);
 assert.deepEqual(M.sample(tile,-.25,.5),[1,1,1,1]);
 assert.deepEqual([...M.mipChain(tile,'srgb')].at(-1).data,Uint8Array.of(188,188,188,255));
 const odd={width:3,height:1,data:Uint8Array.of(...tile.data,0,0,0,255)};
 assert.equal([...M.mipChain(odd)].at(-1).data[0],85);
 assert.deepEqual([...M.mipChain(tile,'normal')].at(-1).data,Uint8Array.of(128,128,255,255));
 assert.deepEqual(M.projectUV([2,3,4],[0,1,0]),[2,-4]);
 assert.deepEqual(M.projectUV([2,0,0],[1,0,0],'spherical'),[.5,.5]);
});
test('lossless tile compression, fallback and corrupt packet rejection',()=>{
 const width=64,height=64;
 for(const data of [new Uint8Array(64*64*4),M.bakeMaterial('wood',64).base_color]) {
   const tile={width,height,data},bytes=M.encodeTile(tile);
   assert.deepEqual(M.decodeTile(bytes),tile);
   assert.throws(()=>M.decodeTile(bytes.slice(0,-1)));
   if(data[0]===0) assert(bytes.length<256); else assert.equal(bytes[8],0);
 }
 assert.throws(()=>M.decodeTile(Uint8Array.of(86,83,84,1,0,0,0,0,0)));
});
test('progressive material refinement: strict resident-byte budget & cancellation',async()=>{
 const pool=new M.TexturePool(128*128*16);
 const levels=[];
 for await(const tier of pool.stream('metal')) levels.push(tier.size);
 assert.deepEqual(levels,[32,64,128]);
 assert.equal(pool.count,1); assert.equal(pool.used,128*128*16);
 const original=pool.get('metal');
 assert.equal(pool.get('metal'),original);
 assert.throws(()=>pool.get('wood',256));
 const ctrl=new AbortController();
 for await(const tier of pool.stream('fabric',64,1,ctrl.signal)){assert.equal(tier.size,32);ctrl.abort()}
 pool.invalidate('fabric');assert.equal(pool.used,0);
});
import {imageDimensions} from './texture.mjs';
test('project-owned embedded maps: raw and compressed, strict limits and corruption fallback',()=>{
  const width=128,height=128;
  for(const data of [new Uint8Array(width*height*4).fill(7),M.bakeMaterial('limestone',128).base_color]){
    const tile={width,height,data};
    const embedded_base=M.encodeBaseColor(tile);
    const record=M.makeMaterial('wood','elm',{embedded_base});
    const reloaded=JSON.parse(JSON.stringify(record));
    assert.deepEqual(M.decodeBaseColor(reloaded.embedded_base),tile);
    assert(embedded_base.data.length<=87396);
  }
  const red={codec:'vst1', data:'VlNUAQEAAQAA/wAA/w=='};
  assert.deepEqual(M.decodeBaseColor(red).data,Uint8Array.of(255,0,0,255));
  const invalid=[{}, {...red,href:'https://invalid.example/'}, {...red,codec:'other'},
    ...['','File:///example/invalid','VlNUAQEAAQAA/wAA/x==','a'.repeat(87400),'VlNUAYEAAQAA/wAA/w=='].map(data=>({...red,data}))];
  for(const v of invalid) {
    assert.equal(M.decodeBaseColor(v),null);
    assert.throws(()=>M.makeMaterial('glass','sample',{embedded_base:v}));
  }
  assert.throws(()=>M.encodeBaseColor({width:129,height:2,data:new Uint8Array(129*8)}));
});
test('image importer validates signature and dimensions before native decode',async()=>{
  const file=(bytes,type)=>new Blob([Uint8Array.from(bytes)],{type:'image/'+type});
  const png=[137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,0,12,0,0,0,16,...new Uint8Array(9)];
  assert.deepEqual(await imageDimensions(file(png,'png')),{width:12,height:16});
  const jpg=[255,216,255,224,0,3,80,255,194,0,8,8,0,6,0,7,1];
  assert.deepEqual(await imageDimensions(file(jpg,'jpeg')),{width:7,height:6});
  const webp=[82,73,70,70,22,0,0,0,87,69,66,80,86,80,56,88,10,0,0,0,0,0,0,0,1,0,0,2,0,0];
  assert.deepEqual(await imageDimensions(file(webp,'webp')),{width:2,height:3});
  webp[20]=2; await assert.rejects(imageDimensions(file(webp,'webp')));
  await assert.rejects(M.importBaseColor(file(png,'jpeg')));
  png[16]=8; await assert.rejects(M.importBaseColor(file(png,'png')));
  await assert.rejects(M.importBaseColor(file(png,'svg+xml')));
  await assert.rejects(M.importBaseColor(new Blob([new Uint8Array(8*1024*1024+1)],{type:'image/png'})));
});
