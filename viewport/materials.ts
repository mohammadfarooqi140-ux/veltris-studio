import * as T from 'three'
import {bakeMaterial,decodeBaseColor} from '../materials/index.mjs'
import type {Limits,Mode,Surface} from './contracts'

type Tile={base:T.DataTexture;normal:T.DataTexture;orm:T.DataTexture;used:boolean}
type Embedded={base:T.DataTexture;used:boolean}
function texture(data:Uint8Array,w:number,h:number,repeats:number[],srgb=false){
  // Transfer an owned ArrayBuffer, never an external/shared view.
  const t=new T.DataTexture(new Uint8Array(data),w,h,T.RGBAFormat,T.UnsignedByteType)
  t.magFilter=T.LinearFilter;t.minFilter=T.LinearMipmapLinearFilter;t.generateMipmaps=true
  t.wrapS=t.wrapT=T.RepeatWrapping;t.repeat.set(repeats[0],repeats[1])
  t.colorSpace=srgb?T.SRGBColorSpace:T.NoColorSpace
  t.needsUpdate=true
  return t
}

// One mipmapped tile set per preset and UV frequency, not one per building.
// Strict local generators and verified raw embedded pixels only. Arbitrary
// material paths and URL-like metadata never become network requests.
export class SurfacePool {
  private tiles=new Map<string,Tile>()
  private images=new Map<string,Embedded>()
  private shaders=new Map<string,{material:T.Material;used:boolean}>()
  private perSurface=new WeakMap<Surface,{tile?:Tile;image?:Embedded;signature:string}>()
  bytes=0
  get embeddedCount(){return this.images.size}
  begin(){
    this.perSurface=new WeakMap()
    for(const t of this.tiles.values())t.used=false
    for(const t of this.images.values())t.used=false
    for(const m of this.shaders.values())m.used=false
  }
  finish(){
    this.bytes=0
    for (const [id,m] of this.shaders)if(!m.used){m.material.dispose();this.shaders.delete(id)}
    for(const [id,t] of this.tiles) {
      if(t.used)this.bytes+=Math.ceil(t.base.image.data.byteLength*4) // 3 mip pyramids at ~4/3 storage
      else {t.base.dispose();t.normal.dispose();t.orm.dispose();this.tiles.delete(id)}
    }
    for(const [id,t] of this.images) {
      if(t.used)this.bytes+=Math.ceil(t.base.image.data.byteLength*4/3)
      else {t.base.dispose();this.images.delete(id)}
    }
  }
  private tile(s:Surface,p:Limits){
    const preset=s.preset??s.metadata?.preset
    const size=2**Math.floor(Math.log2(Math.min(p.textureSize,p.renderingQuality==='draft'?64:p.renderingQuality==='high'?256:128)))
    const repeats=s.texture_scale??[1,1]
    const key=JSON.stringify([preset,size,repeats])
    let tile=this.tiles.get(key)
    if(!tile&&preset&&this.tiles.size<32) {
      const maps=bakeMaterial(preset,size)
      if(!maps)return
      tile={base:texture(maps.base_color,size,size,repeats,true),normal:texture(maps.normal,size,size,repeats),orm:texture(maps.orm,size,size,repeats),used:true}
      this.tiles.set(key,tile)
    }
    if(tile)tile.used=true
    return tile
  }
  private image(s:Surface,p:Limits){
    if(s.embedded_base==null)return
    const repeats=s.texture_scale??[1,1]
    const cap=Math.min(128,p.textureSize)
    const key=JSON.stringify([s.embedded_base,repeats,cap])
    if(key.length>100000)return
    let image=this.images.get(key)
    if(!image&&this.images.size<32) {
      const src=decodeBaseColor(s.embedded_base)
      if(!src)return
      const {width:w,height:h,data}=src
      if(w<1||h<1||w>128||h>128||data.length!==w*h*4)return
      const width=Math.min(w,cap),height=Math.min(h,cap)
      let pixels:Uint8Array=data
      if(width!==w||height!==h){
        pixels=new Uint8Array(width*height*4)
        for(let y=0;y<height;y++)for(let x=0;x<width;x++){
          const from=(Math.floor(y*h/height)*w+Math.floor(x*w/width))*4
          pixels.set(data.subarray(from,from+4),(y*width+x)*4)
        }
      }
      image={base:texture(pixels,width,height,repeats,true),used:true}
      this.images.set(key,image)
    }
    if(image)image.used=true
    return image
  }
  private resolve(s:Surface,p:Limits){
    const previous=this.perSurface.get(s)
    if(previous)return previous
    const tile=this.tile(s,p),image=this.image(s,p)
    // Use only material uniforms and derived resource identities. Never
    // stringify embedded payloads in a per-object shader key.
    const signature=JSON.stringify([s.base_color,s.metallic,s.roughness,s.emissive,
      s.normal_strength,tile?.base.uuid,image?.base.uuid])
    const record={tile,image,signature}
    this.perSurface.set(s,record)
    return record
  }
  material(s:Surface|undefined,mode:Mode,p:Limits,g:T.BufferGeometry){
    const uv=!!g.attributes.uv
    const sets=mode==='material'&&s?this.resolve(s,p):undefined
    const key=JSON.stringify([mode,sets?.signature,uv,!!g.attributes.normal])
    const cached=this.shaders.get(key)
    if(cached){cached.used=true;return cached.material}
    let material:T.Material
    if(mode==='wireframe')material=new T.MeshBasicMaterial({color:0xc9dbeb,wireframe:true,side:T.DoubleSide})
    else if(mode==='solid')material=new T.MeshLambertMaterial({color:0xaebcc9,side:T.DoubleSide,flatShading:!g.attributes.normal})
    else {
      const rgba=s?.base_color??[.4,.46,.51,1], opacity=rgba[3]??1
      const m=new T.MeshStandardMaterial({
        color:new T.Color().fromArray(rgba),roughness:s?.roughness??.68,metalness:s?.metallic??0,
        side:T.DoubleSide,transparent:opacity<1,opacity,depthWrite:opacity>.9,
        emissive:new T.Color().fromArray(s?.emissive??[0,0,0]),flatShading:!g.attributes.normal
      })
      if(uv&&sets) {
        const {image,tile}=sets
        m.map=image?.base??tile?.base??null
        if(tile){
          m.normalMap=tile.normal;m.normalScale.setScalar(s?.normal_strength??.5)
          m.aoMap=tile.orm;m.roughnessMap=tile.orm;m.metalnessMap=tile.orm
        }
      }
      material=m
    }
    this.shaders.set(key,{material,used:true})
    return material
  }
  clear(){this.begin();this.finish()}
}
export function gradient(day:boolean){
  const top=day?[112,162,198]:[26,34,46],bottom=day?[246,221,182]:[52,68,86]
  const rgba=new Uint8Array(4*128)
  for(let i=0;i<128;i++){
    const t=Math.min(1,(127-i)/127*(day?1.85:1))
    for(let j=0;j<3;j++)rgba[i*4+j]=Math.round(top[j]+(bottom[j]-top[j])*t)
    rgba[i*4+3]=255
  }
  const t=new T.DataTexture(rgba,1,128,T.RGBAFormat)
  t.colorSpace=T.SRGBColorSpace;t.magFilter=T.LinearFilter;t.minFilter=T.LinearFilter;t.needsUpdate=true
  return t
}
