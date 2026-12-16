/** Veltris 07 | Shot-locked scenery reduction, no GPU or external image services.
 * Keep actor contacts, sight lines, and silhouettes live. Pre-painted opaque or
 * straight-alpha plates must be authorized and decoded locally by the operator.
 * This module does not render a sequence, upload or write cache files. */
import {createHash} from 'node:crypto'
import {Vector3,Box3} from 'three'
import {Stage} from '../../viewport/stage'
import type {Vec3 as V,ScenePacket} from '../../viewport/contracts'
import {project} from './post'
import type {Lens} from './lens'
export interface PlatePixels{width:number;height:number;rgba:Uint8Array}
export type Wall={id:string;origin:V;right:V;up:V;image:PlatePixels}
export type Faces='px'|'nx'|'py'|'ny'|'pz'|'nz'
export type Sky=Record<Faces,PlatePixels>
export type WorldLod='full'|'low'|'impostor'|'outside'
export interface Item {
  id:string;centre:V;radius:number;interaction?:boolean
  /** Impostor is optical, so its valid region must be declared. */
  impostor?:{anchor:V;maxAngle:number};hasReduced?:boolean
}
const unit=(v:number)=>Math.max(0,Math.min(1,v))
const v3=(v:V)=>new Vector3(...v)
const assert=(q:boolean,m:string)=>{if(!q)throw Error(m)}
function validate(p:PlatePixels){
  assert(!!p&&p.width>0&&p.height>0&&Number.isSafeInteger(p.width)&&Number.isSafeInteger(p.height)
    &&p.width*p.height<=8388608&&p.rgba?.length===4*p.width*p.height,'Invalid plate size')
}
export function platesKey(version:string,plates:Wall[],sky:Sky|undefined,lightingHash:string){
  const hash=createHash('sha256').update(JSON.stringify(['plates07/1',version,lightingHash]))
  const pixelDigest=(p:PlatePixels)=>{
    validate(p);hash.update(JSON.stringify([p.width,p.height]));hash.update(p.rgba)
  }
  if(sky)for(const face of ['px','nx','py','ny','pz','nz'] as const)pixelDigest(sky[face])
  for(const {id,origin,right,up,image} of plates){hash.update(JSON.stringify([id,origin,right,up]));pixelDigest(image)}
  return hash.digest('hex')
}
/** Projection matches lens.ts. For shots, supply every camera sample, or
 * conservative extrema plus safety padding. One immutable LOD per shot. */
export function shotLod(views:Lens[],w:number,h:number,assets:Item[],lowBelow=72,cardBelow=26):{
  id:string;route:WorldLod;boundPixels:number
}[]{
  assert(views.length>0&&views.length<=36000&&w>0&&h>0&&cardBelow>0&&lowBelow>=cardBelow,'Invalid shot coverage')
  return assets.map(obj=>{
    assert(Number.isFinite(obj.radius)&&obj.radius>0&&obj.centre.every(Number.isFinite),'Missing bounding volume')
    let vis=false,boundPixels=0,valid=!!obj.impostor
    const centre=v3(obj.centre)
    const anchor=obj.impostor?v3(obj.impostor.anchor).sub(centre).normalize():null
    for(const view of views){
      const p=project(view,w/h,obj.centre)
      if(p.depth+obj.radius<view.near||p.depth-obj.radius>view.far)continue
      if(p.depth-obj.radius<=view.near){vis=true;boundPixels=Math.max(w,h)*2;valid=false;break}
      // Bounding sphere, inflated by off-axis position and 2px reconstruction support.
      const dx=(p.x-.5)*w,dy=(p.y-.5)*h,pp=h*view.focalMM/24
      const radius=obj.radius*(pp+Math.hypot(dx,dy))/(p.depth-obj.radius)+2
      if(Math.abs(dx)>w*.5+radius||Math.abs(dy)>h*.5+radius)continue
      vis=true;boundPixels=Math.max(boundPixels,2*radius)
      if(obj.impostor&&anchor){
        const d=v3(view.position).sub(centre).normalize()
        if(anchor.angleTo(d)>obj.impostor.maxAngle||!Number.isFinite(obj.impostor.maxAngle))valid=false
      }
    }
    const route:WorldLod=obj.interaction?'full':!vis?'outside':boundPixels<cardBelow&&valid?'impostor':
      boundPixels<lowBelow&&obj.hasReduced?'low':'full'
    return {id:obj.id,route,boundPixels}
  })
}
/** Only opt-in stationary meshes may be removed. Preserve all hierarchy
 * nodes and draw the high-detail source unchanged outside a derived view. */
export function reduceShot(scene:ScenePacket,views:Lens[],w:number,h:number,
  replacements:Record<string,{meshId?:string;wall?:Wall;anchor?:V;maxAngle?:number}>,
  keep:string[],limits={low:72,card:26}){
  const stage=new Stage()
  try{
    stage.set(scene)
    const fixed=new Set(keep)
    const items:Item[]=[]
    for(const id of Object.keys(replacements)){
      const node=stage.nodes.get(id),o=stage.objects.get(id),r=replacements[id]
      if(!node||!o?.mesh_id)throw Error('Static mesh required: '+id)
      if(r.meshId&&!scene.meshes.some(m=>m.id===r.meshId))throw Error('Missing reduced mesh')
      if(r.wall&&!r.anchor)throw Error('Missing impostor anchor')
      const bounds=new Box3().copy(stage.geometry(node).boundingBox!).applyMatrix4(node.matrixWorld)
      const centre=bounds.getCenter(new Vector3()).toArray() as V
      let retain=!!o.locked
      node.traverseAncestors(n=>{if(fixed.has(n.userData.id))retain=true})
      items.push({id,centre,radius:bounds.getSize(new Vector3()).length()*.5,interaction:retain||fixed.has(id),
        hasReduced:!!r.meshId,impostor:r.wall&&r.anchor?{anchor:r.anchor,maxAngle:r.maxAngle??.077}:undefined})
    }
    const routes=shotLod(views,w,h,items,limits.low,limits.card),map=new Map(routes.map(x=>[x.id,x.route]))
    const walls:Wall[]=[]
    const objects=scene.objects.map(o=>{
      const route=map.get(o.id)
      if(!route||route==='full')return o
      if(route==='impostor')walls.push(replacements[o.id].wall!)
      return {...o,mesh_id:route==='low'?replacements[o.id].meshId!:null}
    })
    return {scene:{...scene,objects},routes,walls}
  }finally{stage.clear()}
}
/** Cubemap tangent coordinates: Y+ up for horizontal faces; Y faces point
 * toward negative Z on top, positive Z at the bottom. No camera translation. */
export function cubeUV([x,y,z]:V):[Faces,number,number]{
  const a=Math.abs(x),b=Math.abs(y),c=Math.abs(z)
  if(!Number.isFinite(a+b+c)||a+b+c===0)throw Error('Invalid sky ray')
  if(a>=b&&a>=c)return [x>0?'px':'nx',.5-.5*z/x,.5-.5*y/a]
  if(b>=c)return [y>0?'py':'ny',.5+.5*x/b,.5+.5*z/y]
  return [z>0?'pz':'nz',.5+.5*x/z,.5-.5*y/c]
}
const decode=Float32Array.from({length:256},(_,i)=>i<11?i/3294.6:((i/255+.055)/1.055)**2.4)
const encode=Uint8ClampedArray.from({length:8193},(_,i)=>255*(i<26?12.92*i/8192:1.055*(i/8192)**(1/2.4)-.055))
/** Bilinear, premultiplied in display-linear. Background plates are
 * raycast against real finite quads, preserving parallax on camera travel. */
function sample(img:PlatePixels,u:number,v:number){
  const x=unit(u)*(img.width-1),y=unit(v)*(img.height-1),x0=Math.floor(x),y0=Math.floor(y)
  const dx=x-x0,dy=y-y0
  let r=0,g=0,b=0,a=0
  for(let j=0;j<2;j++)for(let i=0;i<2;i++){
    const q=(Math.min(img.height-1,y0+j)*img.width+Math.min(img.width-1,x0+i))*4
    const w=img.rgba[q+3]/255*(i?dx:1-dx)*(j?dy:1-dy)
    a+=w;r+=decode[img.rgba[q]]*w;g+=decode[img.rgba[q+1]]*w;b+=decode[img.rgba[q+2]]*w
  }
  return {r,g,b,a}
}
function mapWall(w:Wall,eye:Vector3){
  validate(w.image)
  const r=v3(w.right),u=v3(w.up),n=r.clone().cross(u)
  assert(n.length()>.000001&&Math.abs(r.dot(u))<1e-6,'Plate axes must be orthogonal')
  const normal=n.normalize(),delta=eye.clone().sub(v3(w.origin))
  const distance=-delta.dot(normal)
  r.divideScalar(r.lengthSq());u.divideScalar(u.lengthSq())
  return {normal,distance,r,u,s:delta.dot(r),t:delta.dot(u),image:w.image}
}
export function parallax(L:Lens,width:number,height:number,foreground:Uint8Array,depth:Float32Array,plates:Wall[],sky?:Sky){
  validate({width,height,rgba:foreground})
  assert(width*height===depth.length&&plates.length<=24,'Invalid scene depth or excessive plates')
  if(sky)for(const k of ['px','nx','py','ny','pz','nz'] as const)validate(sky[k])
  const eye=v3(L.position),dir=v3(L.target).sub(eye).normalize()
  const right=dir.clone().cross(new Vector3(0,1,0)).normalize(),up=right.clone().cross(dir)
  const maps=plates.map(p=>mapWall(p,eye)),ray=new Vector3(),pp=height*L.focalMM/24
  const result=foreground.slice(),outDepth=depth.slice()
  for(let y=0,i=0;y<height;y++)for(let x=0;x<width;x++,i++){
    const k=i*4
    ray.copy(dir).addScaledVector(right,(x+.5-width*.5)/pp).addScaledVector(up,(height*.5-y-.5)/pp)
    const layers:Array<{depth:number;rgb:ReturnType<typeof sample>}>=[]
    for(const m of maps){
      const q=ray.dot(m.normal)
      if(Math.abs(q)<1e-8)continue
      const z=m.distance/q
      if(z<=L.near||z>=L.far||z>=depth[i])continue
      const u=.5+m.s+z*ray.dot(m.r),v=.5-m.t-z*ray.dot(m.u)
      if(u<0||u>1||v<0||v>1)continue
      layers.push({depth:z,rgb:sample(m.image,u,v)})
    }
    let a=foreground[k+3]/255,r=decode[foreground[k]]*a,g=decode[foreground[k+1]]*a,b=decode[foreground[k+2]]*a
    if(sky&&depth[i]===Infinity){
      const [key,s,t]=cubeUV([ray.x,ray.y,ray.z])
      const rgba=sample(sky[key],s,t);a=rgba.a;r=rgba.r;g=rgba.g;b=rgba.b
    }
    for(const f of layers.sort((a,b)=>b.depth-a.depth)){
      const p=f.rgb
      r=r*(1-p.a)+p.r;g=g*(1-p.a)+p.g;b=b*(1-p.a)+p.b;a=a*(1-p.a)+p.a
      if(p.a>=.5)outDepth[i]=f.depth
    }
    if(a>0){
      result[k]=encode[Math.round(8192*unit(r/a))]
      result[k+1]=encode[Math.round(8192*unit(g/a))]
      result[k+2]=encode[Math.round(8192*unit(b/a))]
      result[k+3]=Math.round(255*a)
    }
  }
  return {rgba:result,depth:outDepth}
}
