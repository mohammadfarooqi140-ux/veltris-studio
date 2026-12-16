import * as T from 'three'
import {craftChannels,tangents,type CraftMaps} from './craft'
import {bakeMaterial,decodeBaseColor,type Tile} from '../materials/index.mjs'
import type {Stage,Sun} from '../viewport/stage'
import {check,encode,fit,type Lens,type Config,type Selection,type Hooks} from './setup'
import {Visibility,surfacePoint} from './buffer'

const clamp=(x:number)=>Math.min(1,Math.max(0,x))
const linear=Float32Array.from({length:256},(_,i)=>i<=10?i/3294.6:((i/255+.055)/1.055)**2.4)
const srgb=Uint8ClampedArray.from({length:4097},(_,i)=>255*(i<=12?12.92*i/4096:1.055*(i/4096)**(1/2.4)-.055))
function film(x:number){
  // Identity at low exposure, soft highlight shoulder.
  const v=x<.73?x:1-.27/(1+(x-.73)/.27)
  return srgb[Math.round(clamp(v)*4096)]
}
const cache=new Map<string,Tile>()
function texture(preset:string,size:number) {
  const key=preset+':'+size
  let tile=cache.get(key)
  if(!tile){
    const maps=bakeMaterial(preset,size)
    if(!maps)return null
    tile={data:maps.base_color,width:size,height:size};cache.set(key,tile)
  }
  return tile
}
function sample(tile:Tile,u:number,v:number,out:T.Vector3,raw=false){
  const {width:w,height:h,data}=tile
  const x=(u-Math.floor(u))*w-.5,y=(v-Math.floor(v))*h-.5
  const ix=Math.floor(x),iy=Math.floor(y),fx=x-ix,fy=y-iy
  const x0=(ix+w)%w,y0=(iy+h)%h,x1=(ix+1)%w,y1=(iy+1)%h
  const a=(y0*w+x0)*4,b=(y0*w+x1)*4,c=(y1*w+x0)*4,d=(y1*w+x1)*4
  if(raw){
    for(let k=0;k<3;k++)out.setComponent(k,((1-fy)*((1-fx)*data[a+k]+fx*data[b+k])+fy*((1-fx)*data[c+k]+fx*data[d+k]))/255)
    return
  }
  for(let k=0;k<3;k++)out.setComponent(k,(1-fy)*((1-fx)*linear[data[a+k]]+fx*linear[data[b+k]])+
    fy*((1-fx)*linear[data[c+k]]+fx*linear[data[d+k]]))
}
export function lighting(stage:Stage,s:Selection,cfg:Config,hooks:Hooks) {
  const beauty=cfg.modes.includes('beauty'),final=cfg.quality==='final'
  const sun:Sun=cfg.lighting==='environment'?stage.sun():{
    direction:new T.Vector3(-.53,.87,.74).normalize(),color:new T.Color(1,.98,.95),intensity:2.65}
  const surfaces=new Map<string,Tile|null>()
  const channels=new Map<string,CraftMaps|undefined>(),budget={pixels:2097152}
  let tileBytes=0
  const mats=s.items.map(item=>{
    check(hooks)
    const surface=item.material?stage.surfaces.get(item.material):undefined
    const {base_color:color=[.44,.49,.55,1],metallic=0,roughness=.69,texture_scale:repeat=[1,1],emissive=[0,0,0]}=surface??{}
    let tile:Tile|null=null
    if(beauty&&surface&&item.g.attributes.uv){
      if(!surfaces.has(surface.id)){
        const prepared=final?craftChannels(surface,budget):undefined
        channels.set(surface.id,prepared)
        tile=prepared?.albedo??decodeBaseColor(surface.embedded_base)
        if(tile&&(tileBytes+=tile.data.byteLength)>33554432)throw Error('Isolate materials: >32 MiB inspection texture payload')
        if(!tile&&surface.preset)tile=texture(surface.preset,final?128:32)
        surfaces.set(surface.id,tile)
      } else tile=surfaces.get(surface.id)??null
    }
    const craft=surface&&tile?channels.get(surface.id):undefined
    return {tile,craft,basis:craft?tangents(item):undefined,color:craft?[1,1,1]:color,metallic:clamp(metallic),roughness:Math.max(.09,clamp(roughness)),repeat,emissive,alpha:clamp(color[3]??1)}
  })
  const opacity=mats.map(m=>m.alpha)
  let shadow:Visibility|undefined
  if(cfg.modes.includes('shadow')||(beauty&&final)){
    const dim=Math.min(1536,Math.max(384,Math.round(Math.max(cfg.width,cfg.height)*1.5)))
    const up=Math.abs(sun.direction.y)>.995?new T.Vector3(0,0,-1):new T.Vector3(0,1,0)
    const {camera}=fit(s.frame,s.frame,sun.direction,up,true,1,.01,40)
    shadow=new Visibility(dim,dim,{normals:false,wire:false,uv:false,shadow:true})
    shadow.draw(s.items,camera,opacity,hooks)
  }
  return {sun,mats,opacity,shadow,contactRadius:Math.max(1e-9,s.detail.getSize(new T.Vector3()).length()*.044)}
}
type Lighting=ReturnType<typeof lighting>
function shadowAt(map:Visibility,pos:T.Vector3,temp:T.Vector3,noL:number) {
  temp.copy(pos).applyMatrix4(map.vp)
  const n=map.width,x=(temp.x+1)*.5*n-.5,y=(1-temp.y)*.5*n-.5
  const ix=Math.floor(x),iy=Math.floor(y),dx=x-ix,dy=y-iy
  const current=temp.z-(.65+1.6*(1-clamp(noL)))/n
  let sum=0
  for(let j=-1;j<=2;j++){
    const wy=j===-1?1-dy:j===2?dy:1
    for(let i=-1;i<=2;i++){
      if(ix+i<0||iy+j<0||ix+i>=n||iy+j>=n)continue
      if(map.depth[(iy+j)*n+ix+i]<current)sum+=wy*(i===-1?1-dx:i===2?dx:1)
    }
  }
  return 1-sum/9
}
const taps=[1,0,-1,0,0,1,0,-1,.707,.707,-.707,-.707,.707,-.707,-.707,.707]
function occlusion(b:Visibility,x:number,y:number,pos:T.Vector3,n:T.Vector3,t:T.Vector3,radius:number) {
  // Horizon proxy, restricted to nearby actually visible surface samples.
  const step=Math.max(1,Math.round(Math.min(b.width,b.height)/220)),r2=radius*radius
  let sum=0
  for(let k=0;k<taps.length;k+=2) {
    let horizon=0
    for(let q=step;q<=step*4;q*=4) {
      const sx=x+Math.round(taps[k]*q),sy=y+Math.round(taps[k+1]*q)
      if(sx<0||sy<0||sx>=b.width||sy>=b.height)continue
      const j=sy*b.width+sx;if(!b.owner[j])continue
      surfacePoint(b,j,t).sub(pos)
      const d2=t.lengthSq()
      if(d2<=0||d2>=r2)continue
      horizon=Math.max(horizon,(n.dot(t)/Math.sqrt(d2)-.035)*(1-d2/r2))
    }
    sum+=horizon
  }
  return clamp(sum*.27)
}
function backdrop(dst:Uint8ClampedArray,w:number,h:number,mode:string,cfg:Config){
  if(cfg.transparent)return
  if(mode!=='beauty'){
    const code=mode==='wireframe'?0xff241b14:0xff000000
    new Uint32Array(dst.buffer).fill(code);return
  }
  const day=cfg.lighting==='environment'
  for(let y=0,i=0;y<h;y++){
    const v=y/h,base=day?Math.min(1,v*1.62):v
    for(let x=0;x<w;x++,i+=4){
      const dx=x/w-.49,dy=v-.42,light=day?0:42*Math.max(0,1-2*(dx*dx+dy*dy))
      dst[i]=day?107+125*base:22+26*base+light
      dst[i+1]=day?154+65*base:29+26*base+light
      dst[i+2]=day?194+2*base:39+29*base+light
      dst[i+3]=255
    }
  }
}
const rim=new T.Vector3(.53,.27,-.84).normalize()
export function shade(b:Visibility,s:Selection,camera:Lens,light:Lighting,cfg:Config,mode:string,hooks:Hooks) {
  const {normal:ns,owner,face,width:w,height:h,uv,edge,depth}=b
  const {sun,mats,shadow,contactRadius}=light
  const out=new Uint8ClampedArray(w*h*4),final=cfg.quality==='final'
  backdrop(out,w,h,mode,cfg)
  const tangent=new T.Vector3(),bitangent=new T.Vector3(),detail=new T.Vector3(),orm=new T.Vector3()
  const pos=new T.Vector3(),n=new T.Vector3(),eye=new T.Vector3(),temp=new T.Vector3(),texel=new T.Vector3()
  const ortho=camera instanceof T.OrthographicCamera,parallel=camera.getWorldDirection(new T.Vector3()).negate()
  let d0=Infinity,d1=-Infinity
  function distance(i:number){
    const z=depth[i],a=camera.near,f=camera.far
    return ortho?a+(f-a)*(z+1)*.5:2*f*a/(f+a-z*(f-a))
  }
  if(mode==='depth')for(let i=0;i<owner.length;i++)if(owner[i]){const d=distance(i);d0=Math.min(d0,d);d1=Math.max(d1,d)}
  for(let y=0,i=0;y<h;y++){
    if(!(y&31))check(hooks)
    for(let x=0;x<w;x++,i++){
      if(!owner[i])continue
      const idx=owner[i]-1,item=s.items[idx],j=i*4
      const bg0=out[j],bg1=out[j+1],bg2=out[j+2]
      out[j+3]=255
      if(mode==='object-id'||mode==='material-id'||mode==='face-id'){
        const color=mode==='object-id'?item.code:mode==='material-id'?item.matCode:encode(item.firstFace+face[i])
        out[j]=color>>16;out[j+1]=(color>>8)&255;out[j+2]=color&255;continue
      }
      if(mode==='wireframe'||mode==='silhouette'||mode==='depth'){
        const shade=mode==='wireframe'?(edge[i]?236:57):mode==='depth'?255-225*(distance(i)-d0)/Math.max(1e-12,d1-d0):255
        out[j]=out[j+1]=out[j+2]=shade;continue
      }
      if(mode==='uv'){
        if(!item.g.attributes.uv){out[j]=255;out[j+1]=0;out[j+2]=210;continue}
        const u=uv[i*2],v=uv[i*2+1],line=Math.min(Math.abs(u-Math.round(u)),Math.abs(v-Math.round(v)))<.006
        out[j]=line?255:255*(u-Math.floor(u));out[j+1]=line?216:255*(v-Math.floor(v))
        out[j+2]=line?0:((Math.floor(12*u)+Math.floor(12*v))&1)?230:57;continue
      }
      n.fromArray(ns,i*3)
      if(mode==='normals'){
        out[j]=(n.x+1)*127.5;out[j+1]=(n.y+1)*127.5;out[j+2]=(n.z+1)*127.5;continue
      }
      surfacePoint(b,i,pos)
      if(ortho)eye.copy(parallel);else eye.copy(camera.position).sub(pos).normalize()
      const mat=mats[idx]
      let aoMap=1,m=mat.metallic,r=mat.roughness
      const u=uv.length?uv[i*2]*mat.repeat[0]:0,v=uv.length?uv[i*2+1]*mat.repeat[1]:0
      if(mode==='beauty'&&mat.craft&&mat.basis){
        sample(mat.craft.orm,u,v,orm,true)
        aoMap=orm.x;m=orm.z;r=Math.max(.09,orm.y)
        const t=face[i]*4,sign=mat.basis[t+3]
        if(sign){
          sample(mat.craft.normal,u,v,detail,true)
          tangent.fromArray(mat.basis,t);tangent.addScaledVector(n,-n.dot(tangent)).normalize()
          bitangent.crossVectors(n,tangent).multiplyScalar(sign)
          // Tangent maps were authored for exported glTF +V down, native +V up.
          n.multiplyScalar(2*detail.z-1).addScaledVector(tangent,2*detail.x-1).addScaledVector(bitangent,1-2*detail.y).normalize()
        }
      }
      if(n.dot(eye)<0)n.negate()
      const nl=clamp(n.dot(sun.direction))
      const visibility=shadow&&mode!=='contact'?shadowAt(shadow,pos,temp,nl):1
      const ao=mode==='contact'||(mode==='beauty'&&final)?occlusion(b,x,y,pos,n,temp,contactRadius):0
      if(mode==='shadow'||mode==='contact'){
        out[j]=out[j+1]=out[j+2]=mode==='shadow'?32+223*visibility:255*(1-clamp(ao*2.5));continue
      }
      const {alpha,tile,color,emissive}=mat
      if(tile)sample(tile,u,v,texel);else texel.setScalar(1)
      // GGX-like direct lobe plus analytic softbox and hemisphere approximations.
      const nv=Math.max(.015,n.dot(eye)),rimLight=clamp(n.dot(rim))
      temp.copy(eye).add(sun.direction).normalize()
      const nh=clamp(temp.dot(n)),vh=clamp(temp.dot(eye)),a2=r*r*r*r,k=(r+1)*(r+1)*.125
      const D=a2/(Math.PI*(nh*nh*(a2-1)+1)**2)
      const G=1/(4*(nv*(1-k)+k)*(nl*(1-k)+k))
      const F=(1-vh)**5,edgeLight=(1-nv)**3
      const reflected=temp.copy(eye).negate().reflect(n)
      const broad=.13+.35*clamp(.5+reflected.y*.5)+.82*clamp(.19+reflected.dot(rim))**(3+10*(1-r))
      const studio=broad+Math.exp(-((reflected.y-.32)**2)/(.008+r*r*.27))*(1-.6*r)
      const ambient=.31+.115*n.y+.22*rimLight
      const direct=visibility*nl*sun.intensity*.32
      for(let c=0;c<3;c++){
        const base=color[c]*texel.getComponent(c),f0=.04*(1-m)+m*base,light=c===0?sun.color.r:c===1?sun.color.g:sun.color.b
        const diffuse=base*(1-m)*(ambient*(1+.055*c)+light*direct)
        const spec=(f0+(1-f0)*F)*D*G*direct*light*2.1
        const reflected=studio*(f0+(1-f0)*edgeLight*(1-r*.65))*(1+.04*c)
        const channel=film((diffuse+spec+reflected)*aoMap*(1-.77*ao)+(emissive[c]??0))
        out[j+c]=cfg.transparent?channel:channel*alpha+(1-alpha)*(c===0?bg0:c===1?bg1:bg2)
      }
      if(cfg.transparent)out[j+3]=alpha*255
    }
  }
  return {pixels:out,depthRange:mode==='depth'&&isFinite(d0)?[d0,d1]:undefined}
}
export function resolve2x(p:Uint8ClampedArray,width:number,height:number){
  const dst=new Uint8ClampedArray(width*height*4),stride=width*8
  for(let y=0,j=0;y<height;y++)for(let x=0;x<width;x++,j+=4){
    const i=y*2*stride+x*8,a=i,b=i+4,c=i+stride,d=c+4
    const aa=p[a+3],bb=p[b+3],cc=p[c+3],dd=p[d+3],sum=aa+bb+cc+dd
    if(!sum)continue
    for(let k=0;k<3;k++)dst[j+k]=(p[a+k]*aa+p[b+k]*bb+p[c+k]*cc+p[d+k]*dd)/sum
    dst[j+3]=sum*.25
  }
  return dst
}
