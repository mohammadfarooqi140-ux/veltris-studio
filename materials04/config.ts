/** Project 04: bounded, serializable coated PBR workflows. All RGB parameters
 * are linear except explicitly #sRGB tints. Native units: metres. */
import {fields,integer,identifier,label,num,valid} from '../craft/common';
import type {Preset,RGB} from '../materials/index.mjs';
export interface Optics {
  transmission:number; clearcoat:number; clearcoatRoughness:number;
  anisotropy:number; anisotropyRotation:number;
  attenuationColor:RGB; attenuationDistance:number; thickness:number;
}
type LibraryItem={name:string;preset:Preset;color:string;roughness:number;metallic:number;ior:number;
  relief:number;dust?:number;wear?:number;patina?:number;scratches?:number;optics?:Partial<Optics>};
const recipes={
  chrome:{name:'Pearl chromium',preset:'metal',color:'#e5e9ef',roughness:.16,metallic:1,ior:1.5,relief:.05,scratches:.055,optics:{anisotropy:.14}},
  brass:{name:'Champagne brass',preset:'metal',color:'#edbe79',roughness:.24,metallic:.98,ior:1.5,relief:.11,scratches:.13,optics:{anisotropy:.32}},
  copper:{name:'Verdigris copper',preset:'metal',color:'#efa47d',roughness:.31,metallic:.99,ior:1.5,relief:.19,patina:.72,wear:.33,dust:.06,scratches:.24},
  steel:{name:'Drawn stainless steel',preset:'metal',color:'#c1c8cf',roughness:.305,metallic:.98,ior:1.5,relief:.22,scratches:.27,optics:{anisotropy:.67}},
  enamel:{name:'Deep lake lacquer',preset:'aged_plaster',color:'#136c72',roughness:.28,metallic:0,ior:1.49,relief:.08,wear:.085,dust:.032,optics:{clearcoat:.86,clearcoatRoughness:.16}},
  glass:{name:'Celadon crystal',preset:'glass',color:'#e5f8fc',roughness:.067,metallic:0,ior:1.517,relief:.006,optics:{transmission:.955,attenuationColor:[.49,.96,.91] as RGB,attenuationDistance:.085,thickness:.025}},
  lens:{name:'Blue optical crown',preset:'glass',color:'#aacbff',roughness:.048,metallic:0,ior:1.61,relief:.003,optics:{transmission:.89,clearcoat:.16,clearcoatRoughness:.045,attenuationColor:[.24,.51,.95] as RGB,attenuationDistance:.017,thickness:.003}},
  leather:{name:'Briar leatherette',preset:'fabric',color:'#894729',roughness:.55,metallic:0,ior:1.47,relief:.85,wear:.26,dust:.085,optics:{clearcoat:.16,clearcoatRoughness:.43}},
  rubber:{name:'Graphite elastomer',preset:'fabric',color:'#27313d',roughness:.71,metallic:0,ior:1.52,relief:.37,dust:.04},
  linen:{name:'Flax basket weave',preset:'fabric',color:'#c6ad88',roughness:.83,metallic:0,ior:1.48,relief:.9,optics:{anisotropy:.19}},
  wood:{name:'Oiled walnut',preset:'wood',color:'#844320',roughness:.51,metallic:0,ior:1.48,relief:.41,wear:.13,optics:{clearcoat:.3,clearcoatRoughness:.32}},
  stone:{name:'Travertine',preset:'limestone',color:'#d0b998',roughness:.81,metallic:0,ior:1.54,relief:.96,dust:.12}
} satisfies Record<string,LibraryItem>;
export type Kind=keyof typeof recipes;
export const kinds=Object.freeze(Object.keys(recipes) as Kind[]);
export function catalogue(){return structuredClone(recipes)}
export type Surface={
  id:string;kind:Kind;name?:string;color?:string;size?:128|256|512;seed?:number;
  roughness?:number;metallic?:number;ior?:number;normal_strength?:number;
  repeat?:[number,number];relief?:number;wear?:number;dust?:number;patina?:number;scratches?:number;
  optics?:Partial<Optics>;
};
const unit=(q:number,n:string)=>num(q,0,1,n);
export function configure(s:Surface){
  fields(s,'id kind name color size seed roughness metallic ior normal_strength repeat relief wear dust patina scratches optics');
  const id=identifier(s.id),kind=s.kind;
  valid(typeof kind==='string'&&Object.hasOwn(recipes,kind),'unknown P04 material');
  const p:LibraryItem=recipes[kind],color=s.color??p.color,size=s.size??128;
  valid(typeof color==='string'&&/^#[a-fA-F0-9]{6}$/.test(color),'expected #RRGGBB');
  valid([128,256,512].includes(size),'expected 128, 256 or 512');
  const r=s.repeat??[1,1];
  valid(Array.isArray(r)&&r.length===2,'expected UV repeat pair');
  const repeat:[number,number]=[num(r[0],.001,2048,'repeat.u'),num(r[1],.001,2048,'repeat.v')];
  const o=s.optics??{};
  fields(o,'transmission clearcoat clearcoatRoughness anisotropy anisotropyRotation attenuationColor attenuationDistance thickness');
  const raw={...p.optics,...o},att=raw.attenuationColor??[1,1,1];
  valid(Array.isArray(att)&&att.length===3,'expected RGB attenuation');
  const optics:Optics={
    transmission:unit(raw.transmission??0,'transmission'),
    clearcoat:unit(raw.clearcoat??0,'clearcoat'),clearcoatRoughness:unit(raw.clearcoatRoughness??.16,'clearcoatRoughness'),
    anisotropy:unit(raw.anisotropy??0,'anisotropy'),anisotropyRotation:num(raw.anisotropyRotation??0,-2*Math.PI,2*Math.PI,'anisotropyRotation'),
    attenuationColor:[unit(att[0],'attenuation.r'),unit(att[1],'attenuation.g'),unit(att[2],'attenuation.b')],
    attenuationDistance:num(raw.attenuationDistance??1,.000001,1e5,'attenuationDistance'),
    thickness:num(raw.thickness??0,0,1e4,'thickness')
  };
  const metallic=unit(s.metallic??p.metallic,'metallic');
  valid(!optics.transmission||!metallic,'transmission requires a dielectric');
  valid(!optics.thickness||optics.transmission>0,'volume requires transmission');
  return {id,kind,name:label(s.name??p.name),preset:p.preset,color,size,seed:integer(s.seed??751,-2147483648,2147483647,'seed'),
    metallic,roughness:num(s.roughness??p.roughness,.025,1,'roughness'),
    ior:num(s.ior??p.ior,1,3,'ior'),normal_strength:num(s.normal_strength??1,0,4,'normal strength'),
    repeat,relief:num(s.relief??p.relief,0,3,'relief'),wear:unit(s.wear??p.wear??0,'wear'),
    dust:unit(s.dust??p.dust??0,'dust'),patina:unit(s.patina??p.patina??0,'patina'),
    scratches:unit(s.scratches??p.scratches??0,'scratches'),optics};
}
export type Config=ReturnType<typeof configure>;
/** Normal-incidence Fresnel reflectance of an uncoated dielectric in air. */
export function f0(ior:number){num(ior,1,3,'ior');return ((ior-1)/(ior+1))**2}
