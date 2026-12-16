/** 08.4 | Terra. Only opt-in, non-interactive distant geography is painted.
 * Analytic cylindrical mattes preserve finite parallax. Six cached sky faces
 * ignore camera translation; the two never share the same depth model. */
import type {ScenePacket} from '../../viewport/contracts'
import type {Lens} from '../../cinema07/camera/lens'
import type {Sky,Faces} from '../../cinema07/camera/plates'
import {cubeUV} from '../../cinema07/camera/plates'
import {checkFX,type FXContext,type FXLayer} from '../execution/contract'
import {type V,unit,dot,mix,blend,ease,add,sub,scale,noise,basis,writeRGB,tau,dimensions,sat} from './common'
export const stormLight=(seconds:number,event=4.3)=>{
 if(!Number.isFinite(seconds+event))throw RangeError('Invalid weather clock')
 const t=seconds-event
 const windStrength=.16+.84*ease(-2.9,-.3,t)*(1-.75*ease(.36,3,t))
 const swellStrength=ease(-.58,.12,t)*(1-ease(.2,2.2,t))
 const transmission=1-.17*windStrength-.065*swellStrength
 return {light:unit([-.54,.64,.59]),windStrength,swellStrength,transmission,
  tint:blend([1,.88,.73],[.76,.86,1],windStrength*.66+swellStrength*.11)}
}
interface SkyState {
 seed:number; sun:V; transmission:number; offsetX:number; offsetZ:number; storm:number
}
function skyState(seconds:number,seed:number,wind:V,event=4.3,storm=false):SkyState{
 const light=stormLight(seconds,event)
 // The field translates continuously in world direction; no evolving PRNG.
 return {seed,sun:light.light,transmission:storm?light.transmission:1,
  offsetX:seconds*wind[0]*.006,offsetZ:seconds*wind[2]*.006,storm:storm?light.windStrength:0}
}
function illuminate(ray:V,s:SkyState):V{
 const [x,y,z]=ray,alt=Math.max(0,y),mu=dot(ray,s.sun)
 const haze=Math.exp(-4.1*alt)
 const horizon:V=[.78,.809,.81]
 const c=blend([.045,.193,.418],horizon,haze)
 const halo=.029*(1+mu*mu)+.09*(.06/(1.8464-1.84*mu))**1.3
 const day=add(c,scale([1,.78,.49],halo+.75*ease(.9997,.99991,mu)))
 if(y<0)return scale(blend([.014,.147,.195],day,Math.exp(23*y)),s.transmission)
 // Low stratus and high independent cloud stratum in direction space. The
 // soft toe below 2 degrees avoids compressing noise against the horizon.
 const u=(x/(.29+alt)-s.offsetX)*2.6,v=(z/(.29+alt)-s.offsetZ)*2.6
 const body=noise(u,v,s.seed)*.5+noise(2.3*u,2.3*v,s.seed+1)*.25+
  noise(5.3*u,5.3*v,s.seed+2)*.17+noise(12.5*u,12.5*v,s.seed+3)*.08
 const high=ease(.49,.78,noise(4*x+.34*s.offsetX,17*y+z+.55*s.offsetZ,s.seed+12))
 const cover=ease(.46-.105*s.storm,.65-.08*s.storm,body)*ease(0,.092,y)
 const cirrus=blend(day,[1,.948,.863],.26*high*ease(0,.12,y))
 const cloud=blend([1,.953,.865],[.29,.381,.47],ease(.49,.8,body)*(.68+.28*s.storm))
 return scale(blend(cirrus,cloud,cover),s.transmission)
}
export function skyRadiance(ray:V,seconds:number,seed=344):V{
 return illuminate(unit(ray),skyState(seconds,seed,[.25,0,1]))
}
const faceRay:Record<Faces,(x:number,y:number)=>V>={
 px:(x,y)=>[1,-y,-x],nx:(x,y)=>[-1,-y,x],pz:(x,y)=>[x,-y,1],
 nz:(x,y)=>[-x,-y,-1],py:(x,y)=>[x,1,y],ny:(x,y)=>[x,-1,-y]}
export function skyCube(seconds:number,size=64,seed=344):Sky{
 if(!Number.isInteger(size)||size<4||size>256)throw RangeError('Sky resolution must be 4..256')
 const out={} as Sky,s=skyState(seconds,seed,[.25,0,1])
 for(const f of Object.keys(faceRay) as Faces[]){
  const rgba=new Uint8Array(4*size*size)
  for(let y=0,p=0;y<size;y++)for(let x=0;x<size;x++,p+=4)
   writeRGB(rgba,p,illuminate(unit(faceRay[f](2*x/(size-1)-1,2*y/(size-1)-1)),s))
  out[f]={width:size,height:size,rgba}
 }
 return out
}
const decode=Float32Array.from({length:256},(_,v)=>v<11?v/3294.6:((v/255+.055)/1.055)**2.4)
function lookup(sky:Sky,ray:V):V{
 const [face,u,v]=cubeUV(ray),{rgba,width:w,height:h}=sky[face]
 const x=(w-1)*sat(u),y=(h-1)*sat(v),i=Math.min(w-2,Math.floor(x)),j=Math.min(h-2,Math.floor(y))
 const k=(j*w+i)*4,l=k+4*w
 const channel=(c:number)=>mix(mix(decode[rgba[k+c]],decode[rgba[k+c+4]],x-i),
  mix(decode[rgba[l+c]],decode[rgba[l+c+4]],x-i),y-j)
 return [channel(0),channel(1),channel(2)]
}
interface RangeMatte{
 radius:number;n:number;ridge:Float32Array;shade:Float32Array;trees:Float32Array;tone:V;strength:number
}
function bank(radius:number,n:number,seed:number,tone:V,strength:number,amplitude:number):RangeMatte{
 const ridge=new Float32Array(n+1),shade=new Float32Array(n+1),trees=new Float32Array(n+1)
 for(let i=0;i<n;i++){
  const a=tau*i/n,x=Math.cos(a),y=Math.sin(a),p=(f:number)=>noise(x*f,y*f,seed)
  const hills=.51*p(3.2)+.25*p(9.1)+.145*p(26)+.071*p(60)+.024*p(151)
  ridge[i]=amplitude*Math.max(-.05,hills-.14-(radius<500?.235:0))
  // Distant tree groups are silhouette impostors, never walkable geometry.
  if(radius<500&&ridge[i]>.008){
   const grove=ease(.4,.73,p(15))
   trees[i]=grove*(.004+.012*ease(.28,.85,p(123)))
  }
  shade[i]=.72*p(10)+.28*p(59)
 }
 for(const a of [ridge,shade,trees])a[n]=a[0] // exact seam
 return {radius,n,ridge,shade,trees,tone,strength}
}
export function coast(seed=344,quality:'preview'|'premium'='preview'){
 const scale=quality==='premium'?2:1
 return [bank(1650,768*scale,seed+8,[.24,.36,.46],.52,.295),
  bank(730,1536*scale,seed+61,[.255,.362,.34],.78,.196),
  bank(240,3072*scale,seed+31,[.214,.289,.174],.96,.182)]
}
type Coast=ReturnType<typeof coast>
const cache=new Map<string,Coast>()
function terrain(seed:number,premium:boolean){
 const k=seed+'/'+premium
 let data=cache.get(k)
 if(!data){
  data=coast(seed,premium?'premium':'preview')
  if(cache.size>=3)cache.clear()
  cache.set(k,data)
 }
 return data
}
function plate(ray:V,eye:V,footprint:number,ranges:Coast,sky:V,light:number){
 const [x,y,z]=ray,r2=x*x+z*z
 let colour=sky,zMetres=60000
 if(r2<1e-6||y>.34)return {colour,zMetres}
 const q=eye[0]*x+eye[2]*z,h2=eye[0]**2+eye[2]**2
 for(const m of ranges){
  // Ray / vertical cylinder. Camera must stay inside the near scenery ring.
  const d=(Math.sqrt(q*q+r2*(m.radius**2-h2))-q)/r2
  const v=(eye[1]+d*y)/m.radius
  if(v<-.006-footprint)continue
  const u=(Math.atan2(eye[2]+z*d,eye[0]+x*d)/tau+1)%1*m.n
  const i=Math.floor(u),j=u-i
  const interp=(a:Float32Array)=>mix(a[i],a[i+1],j)
  const h=interp(m.ridge),tree=interp(m.trees)
  if(h+tree<v-footprint||h<=0)continue
  const edge=ease(-footprint,footprint,h+tree-v)*ease(-.005-footprint,.001+footprint,v)*ease(0,footprint,h)
  const slope=(m.ridge[(i+2)%m.n]-m.ridge[(i+m.n-2)%m.n])*m.n/tau*.25
  const relief=.53+.58*interp(m.shade)+.24*Math.tanh(slope)
  const bare=blend(m.tone,[.51,.484,.398],.62*ease(.3,1,v/Math.max(.001,h)))
  const land=blend(scale(bare,relief),[.055,.123,.075],.74*ease(h-.004,h+.003,v)*sat(tree*180))
  const shore=blend(land,[.78,.746,.636],.37*Math.exp(-Math.abs(v)*325))
  const fogged=blend(scale([.70,.759,.784],light),scale(shore,light),m.strength)
  colour=blend(colour,fogged,edge)
  if(edge>.5)zMetres=d
 }
 return {colour,zMetres}
}
/** Derived draw packet; never mutate production objects. Deny accidental
 * removal of locked meshes, actors, cameras or an unknown identifier. */
export function removeDistant(scene:ScenePacket,ids:string[]):ScenePacket{
 const selected=new Set(ids)
 for(const id of selected){
  const o=scene.objects.find(v=>v.id===id)
  if(!o?.mesh_id||o.locked||o.kind!=='mesh')throw Error('Expected unlocked scenery mesh: '+id)
 }
 return {...scene,objects:scene.objects.map(o=>selected.has(o.id)?{...o,mesh_id:null}:o)}
}
export function withHorizon(L:Lens,width:number,height:number,foreground:Uint8Array,depth:Float32Array,seconds:number,seed=344){
 dimensions(width,height)
 if(foreground.length!==width*height*4||depth.length!==width*height||!Number.isSafeInteger(seed)||
   !(L.focalMM>0&&Number.isFinite(L.focalMM))||!(Math.hypot(...L.position)<=180))throw Error('Invalid plate input or eye outside shot domain')
 const rgba=new Uint8Array(foreground),outDepth=depth.slice()
 const B=basis(sub(L.target,L.position)),pp=height*L.focalMM/24
 const sky=skyCube(seconds,64,seed),ranges=terrain(seed,true)
 for(let j=0,k=0;j<height;j++)for(let i=0;i<width;i++,k++){
  if(depth[k]!==Infinity)continue
  const r=unit(add(B.forward,add(scale(B.right,(i+.5-width*.5)/pp),scale(B.up,(height*.5-j-.5)/pp))))
  const p=plate(r,L.position,.64/pp,ranges,lookup(sky,r),1)
  writeRGB(rgba,k*4,p.colour);outDepth[k]=p.zMetres*dot(B.forward,r)
 }
 return {rgba,depth:outDepth}
}
/** Sky-only holdout. Supply the calibrated lens for world-space parallax;
 * otherwise a far-view reference eye is assumed by the integration contract. */
export function planetFX(ctx:FXContext,lens?:Lens):FXLayer{
 const {width:w,height:h,seconds,event,wind,depth,seed}=checkFX(ctx)
 dimensions(w,h)
 if(!ctx.ray||!depth||depth.length!==w*h)throw Error('Sky needs empty-depth mask and world camera rays')
 const rgba=new Uint8Array(w*h*4),Z=new Float32Array(w*h).fill(Infinity)
 const s=skyState(seconds,seed,wind,event,true)
 const ranges=terrain(seed,ctx.quality==='premium')
 const eye:V=lens?.position??ctx.cameraPosition??[0,1.7,0]
 if(!eye.every(Number.isFinite)||Math.hypot(...eye)>180)throw RangeError('Move backdrop anchor before approaching background')
 const forward=unit(ctx.ray(w/2,h/2))
 const adjacent=unit(ctx.ray(w/2,h/2+.5))
 const footprint=.64*(lens?24/(h*lens.focalMM):2*Math.hypot(...sub(adjacent,forward)))
 if(!(footprint>0&&Number.isFinite(footprint)))throw Error('Invalid perspective sky lens')
 for(let j=0,k=0;j<h;j++)for(let i=0;i<w;i++,k++){
  if(depth[k]!==Infinity)continue
  const ray=unit(ctx.ray(i+.5,j+.5))
  const p=plate(ray,eye,footprint,ranges,illuminate(ray,s),s.transmission)
  writeRGB(rgba,k*4,p.colour);Z[k]=p.zMetres*dot(forward,ray)
 }
 return {id:'planet',rgba,depth:Z}
}

/** A JSON-safe companion includes the actual perspective lens, not only its
 * name. The caller binds the object to the host frame, file digest and clock. */
export interface CoastFrame {
 version:'veltris.coast/1';lens:Lens;width:number;height:number
 seconds:number;seed:number;restore:'withHorizon'
}
export function coastFrame(L:Lens,width:number,height:number,seconds:number,seed=344):CoastFrame{
 dimensions(width,height)
 if(!(Number.isFinite(seconds)&&Number.isSafeInteger(seed)))throw RangeError('Invalid coast sample')
 return {version:'veltris.coast/1',lens:{...L,position:[...L.position],target:[...L.target]},
  width,height,seconds,seed,restore:'withHorizon'}
}
export function replayCoast(frame:CoastFrame,foreground:Uint8Array,depth:Float32Array){
 if(frame.version!=='veltris.coast/1'||frame.restore!=='withHorizon')throw Error('Unsupported geography')
 return withHorizon(frame.lens,frame.width,frame.height,foreground,depth,frame.seconds,frame.seed)
}
