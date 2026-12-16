import {test,expect} from 'bun:test';
import {material,materialCommands,bakeSurface,channels,compressedTile,clearCache,cacheStats,f0,gltfExtensions,isSurface,upgradeOriole} from './index';
import {decodeTile,masterBytes} from '../materials/index.mjs';
import {exportGlb} from '../world/glb';
import {craftChannels} from '../inspection/craft';
import {exhibit} from './exhibit';
import type {Scene} from '../app/contracts';
import {createHash} from 'node:crypto';
const sha=(b:Uint8Array)=>createHash('sha256').update(b).digest('hex');
function tiny():Scene{
  return {schema_version:1,name:'Fixture',id:'minimal',objects:[],meshes:[],materials:[],revision:0,metadata:{}};
}
test('Optical models refuse nonphysical and unknown combinations',()=>{
  expect(f0(1.5)).toBeCloseTo(.04,7);
  const m=material({id:'glass',kind:'glass'});
  expect(gltfExtensions(m)).toMatchObject({KHR_materials_ior:{ior:1.517},KHR_materials_transmission:{transmissionFactor:.955},KHR_materials_volume:{thicknessFactor:.025}});
  expect(gltfExtensions({})).toEqual({});
  const bogus=[{kind:'glass',metallic:.1},{kind:'steel',roughness:Infinity},{kind:'rubber',size:16384},{kind:'lens',ior:0},
    {kind:'wood',optics:{attenuationDistance:0}},{kind:'wood',optics:{unknown:18}},{kind:'steel',optics:{thickness:.1}},
    {kind:'constructor'},{kind:'chrome',repeat:[0,1]},{kind:'enamel',color:'red'},{kind:'linen',url:'https://example.invalid'}];
  for(const arg of bogus)expect(()=>material({id:'bogus',...arg} as never)).toThrow();
});
test('Content cache, defensive copies, VST1 roundtrip, inspection budgets and digest rejection',()=>{
  clearCache();
  const a=bakeSurface({kind:'leather',id:'left',size:256}),b=material({kind:'leather',id:'right',size:256});
  expect(cacheStats().hits).toBe(1);
  expect(a.material.recipe.sha256).toEqual(b.recipe.sha256);
  a.maps.base_color.fill(44);
  const map=channels(a.material).maps;
  expect(sha(map.base_color)).toBe(b.recipe.sha256.base_color);
  for(const key of ['base_color','normal','orm','height','mask'] as const)
    expect(sha(decodeTile(compressedTile(b,key)).data)).toBe(b.recipe.sha256[key]);
  expect(craftChannels(b,{pixels:65535})).toBeUndefined();
  expect(craftChannels(b,{pixels:65536})?.albedo.width).toBe(256);
  expect(()=>channels(b,new Uint8Array(0))).toThrow();
  const c=structuredClone(b);c.roughness=.865;
  expect(()=>channels(c)).toThrow();
  c.roughness=b.roughness;c.recipe.optics.clearcoat=.98;
  expect(()=>channels(c)).toThrow();
  b.recipe.sha256.normal='a';
  expect(()=>channels(b)).toThrow();
  expect(cacheStats().bytes).toBeLessThanOrEqual(cacheStats().cap);
},90000);
test('Only a deliberate P04 replace may update the material',()=>{
  const scene=tiny();
  const m=material({id:'layer',kind:'enamel',color:'#a12345',optics:{clearcoat:.9}});
  scene.materials.push(m);
  expect(()=>materialCommands({id:'layer'},scene)).toThrow();
  const changed=materialCommands({id:'layer',roughness:.38,replace:true,optics:{clearcoatRoughness:.12}},scene);
  const post=changed.commands[0].args;
  if(!('recipe' in post))throw Error('missing material');
  expect(post.recipe.source.color).toBe('#a12345');
  expect(post.recipe.optics.clearcoat).toBe(.9);
  expect(post.roughness).toBe(.38);expect(m.roughness).not.toBe(.38);
  scene.materials.push({id:'old',name:'legacy',base_color:[1,1,1,1],roughness:.4,metallic:0});
  expect(()=>materialCommands({id:'old',replace:true,kind:'glass'},scene)).toThrow();
  expect(()=>upgradeOriole(scene)).toThrow();
},30000);
test('GLB preserves exact masters, PBR extension list, tangents and pre-existing light declarations',()=>{
  const scene=exhibit();
  const fixture=structuredClone(scene.objects.at(-1)!);
  scene.objects.push({...fixture,id:'sun',kind:'light',metadata:{type:'directional',intensity:1,color:[1,1,1]}});
  const {bytes}=exportGlb(scene,'archive');
  const glb=Buffer.from(bytes),size=glb.readUInt32LE(12),json=JSON.parse(glb.toString('utf8',20,20+size));
  const ext=new Set(json.extensionsUsed);
  for(const k of ['KHR_lights_punctual','KHR_materials_ior','KHR_materials_transmission','KHR_materials_anisotropy','KHR_materials_clearcoat','KHR_materials_volume'])expect(ext.has(k)).toBe(true);
  expect(json.materials.length).toBe(14);
  for(const m of scene.materials.filter(isSurface)){
    const mat=json.materials.find((a:any)=>a.extras.veltrisId===m.id);
    expect(mat.pbrMetallicRoughness.baseColorFactor).toEqual([1,1,1,1]);
    expect(mat.occlusionTexture.index).toBe(mat.pbrMetallicRoughness.metallicRoughnessTexture.index);
    expect(mat.normalTexture.scale).toBe(m.normal_strength);
    const ix=mat.pbrMetallicRoughness.baseColorTexture.index;
    const span=json.bufferViews[json.images[json.textures[ix].source].bufferView];
    const offset=28+size+(span.byteOffset??0);
    expect(sha(glb.subarray(offset,offset+span.byteLength))).toBe(sha(masterBytes(m.master_base)));
    expect(mat.extensions??{}).toEqual(gltfExtensions(m));
  }
  const primitive=json.meshes[0].primitives[0];
  expect(typeof primitive.attributes.TANGENT).toBe('number');
  expect(typeof primitive.attributes.NORMAL).toBe('number');
},120000);

test('Height to displaced cage is reversible and the UV footprint matches texture repeat',()=>{
  const scene=tiny();
  const args={id:'stone.study',kind:'stone',repeat:[4,2],patch:{id:'chip',columns:18,rows:12,depth:.04}};
  const preview=materialCommands(args,scene);
  const cage=preview.commands[1].args;
  if(!('vertices' in cage))throw Error('expected a displaced mesh');
  expect(cage.faces.length).toBe(18*12);
  expect(cage.vertices.length).toBe(19*13);
  expect(cage.uvs.slice(-2)).toEqual([.25,.5]);
  expect(cage.vertices.every(v=>v.every(Number.isFinite))).toBe(true);
  expect(cage.vertices.some(v=>Math.abs(v[2])>.0001)).toBe(true);
  expect(scene.objects.length).toBe(0);
  expect(()=>materialCommands({...args,patch:{id:'bad',columns:120,rows:120}},scene)).toThrow();
},30000);