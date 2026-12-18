import {createHash} from 'node:crypto';
import {channels,isCraft} from '../craft/surface';
import {isSurface,gltfExtensions,channels as layeredChannels} from '../materials04/index';
import {png} from '../app/render';
import type {Material} from '../app/contracts';
import {decodeBaseColor,bakeMaterial,type Tile} from '../materials/index.mjs';
import {masterBytes} from '../materials/masters.mjs';
import {Writer,valid,type Json} from './binary';

function bitmap({width:w,height:h,data:d}:Tile){
  // Native VST1 and procedural tiles start at the bottom; PNG starts at the top.
  const b=new Uint8Array(w*h*4);
  for(let row=0;row<h;row++) b.set(d.subarray(4*w*row,4*w*(row+1)),4*w*(h-1-row));
  return png(w,h,b);
}
type Full=Material&{master_base?:{mime:'image/png'|'image/jpeg'|'image/webp';data:string;width:number;height:number};emissive?:number[]};
export class Textures {
  readonly images:Json[]=[];
  readonly textures:Json[]=[];
  readonly materials:Json[]=[];
  readonly emitted=new Map<string,number>();
  private digests=new Map<string,number>();
  private craftPixels=0;
  private extensions=new Set<string>();
  private tiles=new Map<string,{base:number;orm:number}>();
  constructor(readonly binary:Writer){}
  private image(bytes:Uint8Array,mimeType='image/png'){
    const key=createHash('sha256').update(bytes).digest('hex');
    const existing=this.digests.get(key);
    if(existing!==undefined)return existing;
    const source=this.images.push({mimeType,bufferView:this.binary.bytes(bytes)})-1;
    const id=this.textures.push({source})-1;
    this.digests.set(key,id);
    return id;
  }
  private procedural(preset:string,needBase:boolean){
    const key=preset+':'+needBase;
    if(this.tiles.has(key))return this.tiles.get(key);
    const size=this.binary.profile==='game'?64:128;
    const bake=bakeMaterial(preset,size);
    if(!bake)return;
    const tile=(data:Uint8Array)=>this.image(bitmap({width:size,height:size,data}));
    const rec={base:needBase?tile(bake.base_color):-1,orm:tile(bake.orm)};
    this.tiles.set(key,rec);return rec;
  }
  use(material:Material){ const m=material as Full;
    const old=this.emitted.get(m.id);
    if(old!==undefined)return old;
    const pbr:Json={baseColorFactor:m.base_color,roughnessFactor:m.roughness,metallicFactor:m.metallic};
    // Native viewport renders every material DoubleSide (viewport/materials.ts);
    // export must say so or engines cull back faces the author saw.
    const entry:Json={name:m.name,extras:{veltrisId:m.id},pbrMetallicRoughness:pbr,doubleSided:true};
    if(m.base_color[3]<1)entry.alphaMode='BLEND';
    if(m.emissive?.length===3&&m.emissive.every(v=>v>=0&&v<=1))entry.emissiveFactor=m.emissive;
    let base:number|undefined;
    const preview=m.embedded_base?decodeBaseColor(m.embedded_base):null;
    if(m.master_base){
      const bytes=masterBytes(m.master_base);
      if(m.master_base.mime==='image/webp'){
        valid(preview,'Missing VST1 preview for WebP master');
        this.binary.warnings.push(m.id+': WebP master replaced by a PNG of the preview in glTF.');
      }else if(this.binary.profile==='archive'||!preview)base=this.image(bytes,m.master_base.mime);
    }
    if(base===undefined&&preview&&!isCraft(m)&&!isSurface(m))base=this.image(bitmap(preview));
    const layered=isSurface(m);
    const crafted=isCraft(m)||layered;
    if(crafted){
      valid(m.master_base?.mime==='image/png','Craft surface requires its PNG master');
      this.craftPixels+=m.master_base.width*m.master_base.height;
      valid(this.craftPixels<=8*1024*1024,'Craft bake exceeds 8 megapixels; lower map size or export a region');
      const master=masterBytes(m.master_base);
      const {size,maps}=layered?layeredChannels(m,master):channels(m,master);
      // The authored maps already include their factors; the native scalar
      // fallbacks keep untextured previews readable, so do not tint twice.
      pbr.baseColorFactor=[1,1,1,m.base_color[3]];
      pbr.roughnessFactor=pbr.metallicFactor=1;
      base=this.image(master,'image/png');
      const map=(data:Uint8Array)=>this.image(bitmap({width:size,height:size,data}));
      const orm=map(maps.orm);
      pbr.metallicRoughnessTexture={index:orm};
      entry.occlusionTexture={index:orm};
      entry.normalTexture={index:map(maps.normal)};
      if(layered){
        const extra=gltfExtensions(m),names=Object.keys(extra);
        if(names.length){
          entry.extensions=extra;
          for(const key of names)this.extensions.add(key);
        }
        (entry.normalTexture as Json).scale=m.normal_strength;
      }
    }
    const tile=!crafted&&m.preset?this.procedural(m.preset,base===undefined):null;
    if(tile){
      if(base===undefined)base=tile.base;
      entry.occlusionTexture={index:tile.orm};
      pbr.metallicRoughnessTexture={index:tile.orm};
    }
    if(base!==undefined)pbr.baseColorTexture={index:base};
    const index=this.materials.push(entry)-1;
    this.emitted.set(m.id,index); return index;
  }
  attach(doc:Json){
    if(this.materials.length)doc.materials=this.materials;
    if(this.extensions.size)doc.extensionsUsed=[...new Set([...(doc.extensionsUsed as string[]??[]),...this.extensions])];
    if(this.images.length)Object.assign(doc,{images:this.images,textures:this.textures});
  }
}
