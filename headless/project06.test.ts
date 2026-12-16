import {strict as assert} from 'node:assert';
import {test,expect} from 'bun:test';
import {existsSync,copyFileSync,readFileSync,mkdirSync,mkdtempSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {Engine,encodeReply,location} from './engine';
import type {Args,Scene} from '../app/contracts';
import {decodePng,inspectRasterFrame,inspectScene} from '../inspection';
import {decodeHDR} from '../lighting04';
import {imageOptions} from '../app/project06';

test('P06 format policy distinguishes optical, alpha, preview and master',()=>{
 const opts=(args:Args)=>imageOptions(args,'Eco',false);
 expect(opts({})).toMatchObject({format:'jpg',backend:'raster'});
 expect(opts({purpose:'master'}).format).toBe('png');
 expect(opts({transparent:true}).format).toBe('png');
 expect(opts({purpose:'radiance'})).toMatchObject({format:'hdr',backend:'ray'});
 expect(opts({format:'jpeg'}).format).toBe('jpg');
 expect(()=>opts({transparent:true,format:'jpg'})).toThrow();
 expect(()=>opts({purpose:'master',format:'jpg'})).toThrow();
 expect(()=>opts({format:'hdr',backend:'raster'})).toThrow();
 expect(()=>opts({backend:'raster',intent:'optics'})).toThrow();
 expect(()=>opts({jpegQuality:101})).toThrow();
});

test('P06 raw raster matches legacy pixels and real JPEG, PNG and scene-linear HDR are saved independently',async()=>{
 const work=resolve(location,'.build');mkdirSync(work,{recursive:true});
 const root=mkdtempSync(join(work,'p06-headless-'));
 const exe=process.platform==='win32'?'veltris-core.exe':'veltris-core';
 const staged=join(work,'p3-native','release',exe);
 mkdirSync(join(root,'bin'));
 copyFileSync(existsSync(staged)?staged:join(location,'core','target','release',exe),join(root,'bin',exe));
 const engine=new Engine(root);
 let n=0;
 const call=async(op:string,args:Args={},expected_revision?:number,error?:string)=>{
  const reply=await engine.run({id:++n,op,args,expected_revision});
  assert(Buffer.byteLength(encodeReply(reply))<=65536);
  if(error){assert.equal(reply.error?.code,error,JSON.stringify(reply.error));return {} as Args;}
  assert(reply.ok,op+': '+JSON.stringify(reply.error));
  return reply.result as Args;
 };
 try{
  expect((await call('version')).project).toBe(6);
  expect((await call('describe',{op:'project06_image'})).expected_revision).toBe('required');
  expect((await call('describe',{op:'project06_exchange'})).expected_revision).toBe('required');
  await call('session_create',{name:'p06-output-proof',brief:{request:'Make and inspect one small studio finish sample.'}});
  let r=Number((await call('stats')).revision);
  await call('transaction',{commands:[
   {op:'create_material',args:{id:'paint',base_color:[.24,.51,.71,1],roughness:.34,metallic:.25}},
   {op:'create_primitive',args:{id:'sample',primitive:'sphere',radius:.35,segments:16,rings:8,position:[0,.36,0],material_id:'paint'}}
  ]},r);
  r=Number((await call('stats')).revision);
  const scene=await call('query_scene') as Scene;
  const settings={width:72,height:64,quality:'draft' as const,views:['perspective'],modes:['beauty']};
  const raw=inspectRasterFrame(scene,settings);
  const legacy=decodePng(inspectScene(scene,settings).images[0].bytes);
  expect(Buffer.from(raw.rgba).equals(Buffer.from(legacy.pixels))).toBe(true);
  expect(raw.stats.renderMs).toBeGreaterThanOrEqual(raw.stats.pixelMs);
  const predicted=await call('project06_estimate',{width:72,height:64},r);
  expect(predicted.format).toBe('jpg');
  await call('project06_image',{width:72,height:64,folder:'unbound'},undefined,'revision_required');
  const jpg=await call('project06_image',{width:72,height:64,folder:'opaque'},r);
  const img=(name:string,extension:string)=>readFileSync(join(root,'deliveries',name,'image.'+extension));
  const jpeg=img('opaque','jpg');
  expect([...jpeg.subarray(0,2)]).toEqual([255,216]);
  expect([...jpeg.subarray(jpeg.length-2)]).toEqual([255,217]);
  const timing=jpg.timing as Args;
  for(const k of ['renderMs','encodeMs','writeMs','wallMs'])expect(Number(timing[k])).toBeGreaterThanOrEqual(0);
  const png=await call('project06_image',{width:72,height:64,folder:'transparent',transparent:true},r);
  expect(png.format).toBe('png');
  const pixels=decodePng(img('transparent','png')).pixels;
  expect(pixels.some((v,i)=>i%4===3&&v===0)).toBe(true);
  const hdr=await call('project06_image',{width:64,height:64,folder:'radiance',purpose:'radiance',samples:1,bounces:1},r);
  expect(hdr.backend).toBe('ray');
  const linear=decodeHDR(img('radiance','hdr'));
  expect(linear.width).toBe(64);expect(linear.height).toBe(64);
  expect(linear.rgb.some(v=>v>0)).toBe(true);
  const gl=await call('project06_exchange',{folder:'sample-glb',options:{target:'web'}},r);
  expect(gl.format).toBe('glb');
  assert.equal(readFileSync(join(root,'deliveries','sample-glb','asset.glb')).toString('ascii',0,4),'glTF');
  const obj=await call('project06_exchange',{format:'obj',folder:'sample-obj',collision:true},r);
  expect(obj.format).toBe('obj');
  assert(readFileSync(join(root,'deliveries','sample-obj','asset.obj'),'utf8').includes('\nv '));
  expect(Number((await call('stats')).revision)).toBe(r);
  await call('project06_image',{format:'jpg',transparent:true,folder:'denied'},r,'invalid_request');
  assert(!existsSync(join(root,'deliveries','denied')));
 }finally{engine.close();}
},120000);
