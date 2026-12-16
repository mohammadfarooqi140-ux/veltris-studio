import {masterBytes} from './masters.mjs';
export {masterBytes,importSurfaceImage,preserveImage,bakeOriginal,weatheredLimestone} from './masters.mjs';
// Material wire records deliberately carry no engine or DOM objects.
import { decodeBaseColor } from './embedded.mjs';
export { decodeBaseColor, encodeBaseColor, importBaseColor } from './embedded.mjs';
import { bakeMaterial } from './bake.mjs';
export { bakeMaterial };
export { mipChain, sample, projectUV, encodeTile, decodeTile, TexturePool, readImage } from './texture.mjs';

const library = [
  // key, name, sRGB tint, roughness, metallic, alpha, normal scale, IOR, repeat
  ['wood', 'Oiled chestnut', '#BB804F', .79, 0, 1, .64, 1.5, 1],
  ['limestone', 'Chiselled limestone', '#EDDCBA', .96, 0, 1, .85, 1.5, 2],
  ['aged_plaster', 'Limewash · ochre', '#FFCE94', .96, 0, 1, .62, 1.5, 2],
  ['metal', 'Forged iron', '#98A2AA', .58, .98, 1, .31, 1.5, 1],
  ['terracotta', 'Fired terracotta', '#CA6542', .85, 0, 1, .52, 1.5, 1],
  ['fabric', 'Woven linen', '#FFF2CE', .94, 0, 1, .7, 1.5, 3],
  ['glass', 'Sea glass', '#94D4E4', .125, 0, .52, .12, 1.52, 1],
  ['water', 'Harbour water', '#248D98', .32, .13, .96, .84, 1.333, 4],
];
export const presets = Object.freeze(library.map(([id,name,swatch]) => Object.freeze({id,name,swatch})));
function range(v,lo=0,hi=1) {
  if (!Number.isFinite(v) || v<lo || v>hi) throw RangeError('Material value outside '+lo+'..'+hi);
  return v;
}
export function toLinear(hex) {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) throw TypeError('Expected #RRGGBB');
  return [1,3,5].map(i=>{
    const v=parseInt(hex.slice(i,i+2),16)/255;
    return v<=.04045 ? v/12.92 : ((v+.055)/1.055)**2.4;
  });
}
export function toSRGB(rgba) {
  if (rgba.length<3) throw RangeError('Expected linear RGB');
  return '#'+Array.from(rgba).slice(0,3).map(x=>{
    const v=range(x)<=.0031308 ? 12.92*x : 1.055*x**(1/2.4)-.055;
    return Math.round(v*255).toString(16).padStart(2,'0');
  }).join('').toUpperCase();
}
export function validateMaterial(m) {
  if (!m?.id || typeof m.id!=='string' || typeof m.name!=='string') throw TypeError('Material id/name');
  if (!presets.some(p=>p.id===m.preset)) throw RangeError('Unknown preset');
  for (const [key,n,min,max] of [['base_color',4,0,1],['texture_scale',2,.001,65536],['emissive',3,0,65504]]) {
    if (!Array.isArray(m[key]) || m[key].length!==n) throw TypeError(key+' must have length '+n);
    for (const v of m[key]) range(v,min,max);
  }
  range(m.metallic); range(m.roughness); range(m.normal_strength,0,16); range(m.ior,1,5);
  if (m.maps===null || Array.isArray(m.maps) || typeof m.maps!=='object') throw TypeError('Maps must be an object');
  for (const [key,path] of Object.entries(m.maps)) {
    if (!['base_color','normal','ao','height','roughness','metallic','emissive','opacity','orm'].includes(key)
     || typeof path!=='string' || !/^[\w. /-]+$/.test(path) || path.startsWith('/') || path.split('/').includes('..')) {
      throw TypeError('Unsupported map slot or non-project path: '+key);
    }
  }
  if(m.master_base!=null)masterBytes(m.master_base);
  if(m.embedded_base!=null && !decodeBaseColor(m.embedded_base))throw TypeError('Invalid embedded base-color map');
  return m;
}
export function makeMaterial(preset,id=preset,overrides={}) {
  const def=library.find(row=>row[0]===preset);
  if (!def) throw RangeError('Unknown preset '+preset);
  const [,name,hex,roughness,metallic,a,normal_strength,ior,tile]=def;
  return validateMaterial({name,base_color:[...toLinear(hex),a],roughness,metallic,
    normal_strength,ior,emissive:[0,0,0],texture_scale:[tile,tile],maps:{},
    ...overrides,id,preset});
}
