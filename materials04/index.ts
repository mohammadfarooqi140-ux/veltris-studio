/** Public P04 API. No file IO, engine mutation or out-of-band downloads.
 * Recipe and original baked master live in the native material record. */
import type {Scene,Material as NativeMaterial} from '../app/contracts';
import {asPNG,hashBytes} from '../craft/surface';
import {fields,valid,identifier} from '../craft/common';
import {encodeBaseColor,masterBytes,toLinear,mipChain,encodeTile,projectUV,type Tile,type MasterBase,type Material} from '../materials/index.mjs';
import {configure,f0,type Surface,type Config,type Optics} from './config';
import {generate,type Tiles} from './tiles';
import {displacedPatch} from '../materials/relief.mjs';
export {catalogue,kinds,f0} from './config';
export type {Surface,Optics,Kind} from './config';
export type {Tiles} from './tiles';
export {asPNG};
const STYLE='materials04.surface';
const DIGESTS=['base_color','orm','normal','height','mask'] as const;
function digests(m:Tiles){
  return Object.fromEntries(DIGESTS.map(k=>[k,hashBytes(m[k])])) as Record<keyof Tiles,string>;
}
export type ProfessionalMaterial=Material&{master_base:MasterBase;recipe:{
  type:typeof STYLE;version:1;source:Surface;optics:Optics;sha256:ReturnType<typeof digests>;master:string;
}};
export function isSurface(m:unknown):m is ProfessionalMaterial{
  return (m as ProfessionalMaterial|null)?.recipe?.type===STYLE;
}
const lru=new Map<string,Tiles>();
const cap=12*1024*1024;
let bytes=0,hits=0,misses=0;
export function cacheStats(){return {cap,bytes,hits,misses,count:lru.size}}
export function clearCache(){lru.clear();bytes=hits=misses=0}
function tiles(c:Config){
  const {id,name,preset,ior,repeat,normal_strength,optics,...pixel}=c;
  const k=JSON.stringify(pixel);
  const found=lru.get(k);
  if(found){hits++;lru.delete(k);lru.set(k,found);return structuredClone(found)}
  const m=generate(c),cost=m.height.byteLength*5;misses++;
  while(bytes+cost>cap&&lru.size){
    const old=lru.keys().next().value!;
    bytes-=5*lru.get(old)!.height.byteLength;lru.delete(old);
  }
  if(cost<=cap){lru.set(k,structuredClone(m));bytes+=cost}
  return m;
}
function preview(input:Tile,c:Config){
  // Standard native previews multiply a linear base factor by the decoded
  // sRGB tile; compensate here. Avoid div-by-zero for black channels.
  let tile=input;
  for(const level of mipChain(input,'srgb')){if(level.width<=128){tile=level;break}}
  const data=tile.data.slice(),tint=toLinear(c.color);
  for(let i=0;i<data.length;i+=4)for(let channel=0;channel<3;channel++){
    const x=data[i+channel]/255;
    const lin=x<=.04045?x/12.92:((x+.055)/1.055)**2.4;
    const rel=Math.min(1,lin/Math.max(1e-6,tint[channel]));
    data[i+channel]=Math.round(255*(rel<=.0031308?12.92*rel:1.055*rel**(1/2.4)-.055));
  }
  return encodeBaseColor({...tile,data});
}
export function bakeSurface(input:Surface) {
  const c=configure(input),n=c.size,maps=tiles(c),png=asPNG(maps.base_color,n);
  const sha256=digests(maps),master=hashBytes(png);
  valid(png.length<=4194304,'generated PNG exceeds master budget');
  const material:ProfessionalMaterial={
    id:c.id,name:c.name,preset:c.preset,base_color:[...toLinear(c.color),1],roughness:c.roughness,
    metallic:c.metallic,normal_strength:c.normal_strength,texture_scale:c.repeat,ior:c.ior,emissive:[0,0,0],maps:{},
    master_base:{width:n,height:n,mime:'image/png',data:png.toString('base64')},
    embedded_base:preview({width:n,height:n,data:maps.base_color},c),
    recipe:{type:STYLE,version:1,source:structuredClone(input),optics:c.optics,sha256,master}
  };
  return {material,maps,report:{id:c.id,kind:c.kind,resolution:n,bakedBytes:n*n*20,basePNGBytes:png.length,sha256,
    dielectricF0:f0(c.ior),limitations:'Local cavity occlusion and UV rim wear. Height and mask maps regenerate in native; they are not standard GLB channels.'}};
}
export function material(input:Surface){return bakeSurface(input).material}
function validate(m:ProfessionalMaterial) {
  const r=m.recipe;
  valid(r.version===1&&r.source?.id===m.id,'unsupported recipe or id mismatch');
  const c=configure(r.source),o=c.optics;
  valid(r.optics&&Object.keys(r.optics).length===Object.keys(o).length&&
    (Object.keys(o) as (keyof Optics)[]).every(k=>JSON.stringify(o[k])===JSON.stringify(r.optics[k])),
    'optics mismatch; rebake '+m.id);
  valid(m.base_color?.[3]===1&&toLinear(c.color).every((v,i)=>Math.abs(m.base_color[i]-v)<=1e-6)&&
    Math.abs(m.roughness-c.roughness)<=1e-6&&Math.abs(m.metallic-c.metallic)<=1e-6&&
    m.ior===c.ior&&m.normal_strength===c.normal_strength&&m.texture_scale?.every((v,i)=>v===c.repeat[i])&&m.texture_scale.length===2,
    'scalar mismatch; rebake '+m.id);
  return c;
}
export function channels(value:unknown,master?:Uint8Array) {
  valid(isSurface(value),'expected a P04 material');
  const c=validate(value),base=value.master_base;
  valid(base?.width===c.size&&base.height===c.size&&base.mime==='image/png','missing or resized PNG master');
  valid(hashBytes(master??masterBytes(base))===value.recipe.master,'master digest mismatch');
  const maps=tiles(c),hash=digests(maps);
  for(const k of DIGESTS)valid(hash[k]===value.recipe.sha256?.[k],'channel digest mismatch: '+value.id+'.'+k);
  return {maps,size:c.size};
}
export function gltfExtensions(m:unknown):Record<string,object>{
  const out:Record<string,object>={};
  if(!isSurface(m))return out;
  const {ior,optics:o}=validate(m);
  if(ior!==1.5)out.KHR_materials_ior={ior};
  if(o.clearcoat)out.KHR_materials_clearcoat={clearcoatFactor:o.clearcoat,clearcoatRoughnessFactor:o.clearcoatRoughness};
  if(o.anisotropy)out.KHR_materials_anisotropy={anisotropyStrength:o.anisotropy,anisotropyRotation:o.anisotropyRotation};
  if(o.transmission)out.KHR_materials_transmission={transmissionFactor:o.transmission};
  if(o.thickness)out.KHR_materials_volume={thicknessFactor:o.thickness,attenuationColor:[...o.attenuationColor],attenuationDistance:o.attenuationDistance};
  return out;
}
/** Native preview → apply transaction; caller controls revision. Never overwrite
 * an imported master or an existing unrelated P01–03 material. */
export function materialCommands(args:unknown,scene:Scene){
  fields(args,'id kind name color size seed roughness metallic ior normal_strength repeat relief wear dust patina scratches optics replace patch');
  const {replace=false,patch,...edit}=args;
  valid(typeof replace==='boolean','replace must be Boolean');
  const id=identifier(edit.id as string),prior=scene.materials.find(m=>m.id===id);
  valid(!prior||replace,'material exists; set replace:true');
  valid(!prior||isSurface(prior),'preserve existing material; choose a new ID');
  const old=prior?.recipe.source;
  const spec={...old,...edit} as Surface;
  if(old&&edit.optics!==undefined){
    fields(edit.optics,'transmission clearcoat clearcoatRoughness anisotropy anisotropyRotation attenuationColor attenuationDistance thickness');
    spec.optics={...old.optics,...edit.optics};
  }
  const {material,report}=bakeSurface(spec);
  const command={op:prior?'modify_material':'create_material',args:material};
  if(patch===undefined)return {commands:[command],report};
  const mesh=displaceSurface(material,patch);
  valid(!scene.objects.some(o=>o.id===mesh.args.id),'pick a new patch ID');
  return {commands:[command,mesh],report:{...report,patch:{id:mesh.args.id,vertices:mesh.args.vertices.length,quads:mesh.args.faces.length}}};
}
/** Apply the height signal to a true editable mesh rather than parallax.
 * Native patch UVs cover one tile *after* material repeat, so the sampled
 * surface perturbation and its baked normal field share the same domain. */
export function displaceSurface(m:ProfessionalMaterial,patch:unknown){
  fields(patch,'id columns rows width height depth zero folds sag pinned');
  const {id,...settings}=patch;
  const objectID=identifier(id as string);
  const {size,maps}=channels(m);
  const cage=displacedPatch({width:size,height:size,data:maps.height},settings);
  cage.uvs=cage.uvs.map((x,i)=>x/m.texture_scale[i%2]);
  return {op:'create_mesh',args:{id:objectID,name:'Surface '+objectID,material_id:m.id,
    metadata:{relief:{heightSHA256:m.recipe.sha256.height,version:1,options:settings}},...cage}};
}
/** Bounded export of one channel to the existing lossless VST1 codec. */
export function compressedTile(m:ProfessionalMaterial,key:keyof Tiles){
  valid(DIGESTS.includes(key),'unknown P04 channel');
  const {size,maps}=channels(m);
  return encodeTile({width:size,height:size,data:maps[key]});
}
export const oriole:Record<string,Omit<Surface,'id'>>={
  enamel:{kind:'leather',color:'#137575',roughness:.40,wear:.014,relief:.52,dust:.007,repeat:[80,80],optics:{clearcoat:.22,clearcoatRoughness:.31}},
  petrol:{kind:'rubber',color:'#0d3e43',roughness:.52,repeat:[95,95]},
  cream:{kind:'enamel',color:'#ffedc7',roughness:.31,wear:0,dust:0,repeat:[19,19]},
  chrome:{kind:'chrome',color:'#dfe3e6',roughness:.235,repeat:[45,45]},
  gold:{kind:'brass',color:'#efb960',roughness:.245,repeat:[51,51]},
  black:{kind:'steel',color:'#38404d',roughness:.36,metallic:.7,repeat:[27,27],optics:{anisotropy:.33}},
  ink:{kind:'rubber',color:'#10141b',roughness:.52,dust:0},
  rubber:{kind:'rubber',color:'#273039',repeat:[58,58]},
  orange:{kind:'enamel',color:'#fc572a',wear:0,dust:0},
  light:{kind:'enamel',color:'#fff3d5',wear:0,dust:0},
  glass:{kind:'lens',color:'#678ac5',optics:{transmission:.65,thickness:.001}},
  violet:{kind:'lens',color:'#6f62ad',optics:{transmission:.38,thickness:.0007}},
  blue:{kind:'glass',color:'#5b9ec0',optics:{transmission:.48,thickness:.0007}},
  glint:{kind:'glass',color:'#a3e4f4',optics:{transmission:.76,thickness:.0005}},
  deep:{kind:'enamel',color:'#11203e',roughness:.15,wear:0,dust:0,optics:{clearcoat:.92,clearcoatRoughness:.085}}
};
/** Only material values change. This is not a geometry/glint removal pass. */
export function upgradeOriole<T extends Scene>(source:T):T{
  const scene=structuredClone(source);
  valid(scene.objects.some(o=>o.id==='case.wrap')&&scene.objects.some(o=>o.id==='lens.focus'),'not an Oriole scene');
  scene.materials=scene.materials.map((m):NativeMaterial=>{
    if(!Object.hasOwn(oriole,m.id))return m;
    valid(!m.master_base&&!m.embedded_base,'would replace existing master '+m.id);
    return material({id:m.id,name:m.name,...oriole[m.id]});
  });
  return scene;
}
export {projectUV};