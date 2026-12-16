/** Weathered materials and local light study. All choices explicit; these
 * helpers operate on arbitrary ScenePackets, not filenames or live sessions. */
import type {ScenePacket,Vec3 as V} from '../../viewport/contracts'
import {Stage,makeCamera} from '../../viewport/stage'
import {Visibility,surfacePoint} from '../../inspection/buffer'
import {settings,collect,type Hooks} from '../../inspection/setup'
import {lighting,shade} from '../../inspection/shade'
import {Vector3} from 'three'
import type {Edit} from './set'

type Family='wood'|'canvas'|'brass'|'iron'|'glass'|'rope'|'flame'
export type Treatment=Record<string,Family>
type Finish={multiplier:V;roughness:number;metallic:number}
const recipes:Record<Family,Finish>={
  wood:{multiplier:[.82,.736,.612],roughness:.645,metallic:0},
  canvas:{multiplier:[.891,.823,.794],roughness:.91,metallic:0},
  brass:{multiplier:[.87,.979,1.16],roughness:.389,metallic:.83},
  iron:{multiplier:[.712,.861,.924],roughness:.639,metallic:.68},
  glass:{multiplier:[1.27,1.24,1.11],roughness:.171,metallic:0},
  rope:{multiplier:[.817,.726,.582],roughness:.922,metallic:0},
  flame:{multiplier:[1.1,1.07,.825],roughness:.264,metallic:0}
}
export const vesselFinish:Treatment={
  deck:'wood',deck_light:'wood',deck_dark:'wood',oak:'wood',oak_light:'wood',oak_dark:'wood',rail:'wood',
  walnut:'wood',canvas:'canvas',canvas_light:'canvas',canvas_dark:'canvas',brass:'brass',
  iron:'iron',glass:'glass',rope:'rope',tar:'rope',lamp:'flame'
}
export const pierFinish:Treatment={
  m_watchDeck_run0:'wood',m_watchDeck_run1:'wood',m_watchDeck_run2:'wood',m_watchDeck_run3:'wood',
  m_watchDeck_run4:'wood',m_watch07_shoes:'iron',m_watch07_rope:'rope',m_watch07_bands:'brass',m_watch07_sails:'canvas'
}
/** Versioned recipe mapped by surface ID. Existing artwork/UVs stay pinned.
 * Return edits for a single native transaction on a fork, never the master. */
export function weatherEdits(scene:ScenePacket,treatment:Treatment,age=.82):Edit[]{
  if(!Number.isFinite(age)||age<0||age>1)throw Error('Unexpected wear fraction')
  if(age===0)return []
  const edits:Edit[]=[]
  for(const m of scene.materials){
    if(!Object.hasOwn(treatment,m.id))continue
    const family=treatment[m.id],f=recipes[family]
    const base_color=m.base_color.map((v,i)=>i===3?v:Math.min(1,v*(1+age*(f.multiplier[i]-1))))
    const rough=m.roughness??.65,metal=m.metallic??0
    edits.push({op:'modify_material',args:{id:m.id,base_color,roughness:rough+(f.roughness-rough)*age,
      metallic:metal+(f.metallic-metal)*age,...(family==='flame'?{emissive:[.92,.26,.022]}:{})}})
  }
  return edits
}
export interface WindowBank {
  z:number;bottom:number;top:number;centres:number[];span:number
  /** Travel from window to receiving surface, not the inverse. */
  sun:V
}
export interface SurfaceLook {
  styles:Treatment; point?:V; port?:WindowBank; daylight?:number; lamp?:number; aerosol?:number
}
export const cabinLook:SurfaceLook={
  styles:vesselFinish,point:[.706,3.9015,-13.557],
  port:{z:-14.45,bottom:3.278,top:4.023,centres:[-1.604,-.802,0,.802,1.604],span:.588,sun:[.305,-.453,1]},
  daylight:1.53,lamp:1.33,aerosol:.058
}
const unit=(x:number)=>Math.max(0,Math.min(1,x))
/** Stern divided lights. Soft analytic window projection, not refracted rays. */
export function windowMask(p:V,a:WindowBank){
  const t=(p[2]-a.z)/a.sun[2]
  if(t<0)return 0
  const u=p[0]-a.sun[0]*t,v=p[1]-a.sun[1]*t,h=(a.top-a.bottom)/3
  const feather=.011+.009*t
  const span=Math.min(v-a.bottom,a.top-v)
  if(span<=0)return 0
  const row=Math.min(Math.abs(v-a.bottom-h),Math.abs(v-a.bottom-2*h))-.012
  let cx=Infinity
  for(const c of a.centres)cx=Math.min(cx,Math.abs(c-u))
  return unit(Math.min(span,row,cx-.0135,a.span*.5-cx-.022)/feather)
}
const toLinear=Float32Array.from({length:256},(_,i)=>i<11?i/3294.6:((i/255+.055)/1.055)**2.4)
const display=Uint8ClampedArray.from({length:8193},(_,i)=>255*(i<26?12.92*i/8192:1.055*(i/8192)**(1/2.4)-.055))
/** Surface-locked grain, salt, tool marks and cloth wear. Use projected pixel
 * footprint to attenuate high frequencies rather than sparkle in long shots. */
export function patina(f:Family,X:number,Y:number,Z:number,pixel:number){
   const mono=Math.sin(5.19*X+4.1*Y-1.93*Z)*Math.cos(11*X+23*Y+6*Z)
   const detail=unit(1-68*pixel),pine=Math.sin(193*X+1.41*Math.sin(5*Z)+.96*Math.cos(31*X)+61*Y)
   switch(f){
     case 'wood': return .94+.079*mono+detail*(.15*pine+.064*Math.cos(531*X+4*pine))
     case 'canvas':return .978+.046*mono+unit(1-1.7*pixel)*.053*Math.cos(11*X+Y+11*Z)
     case 'glass':return .976+.016*Math.sin(31*X+23*Y)
     case 'iron':return .89+.17*mono+.051*pine*detail
     case 'brass':return .92+.076*mono+.105*detail*pine
     case 'rope':return .925+.077*mono+.168*detail*Math.sin(159*(X+Y+Z))
     default:return 1
   }
}
export function lightPass(scene:ScenePacket,id:string,width:number,height:number,look:SurfaceLook|undefined,hooks:Hooks={}){
  const cfg=settings({cameraId:id,width,height,quality:'draft',lighting:'environment',views:['camera'],modes:['beauty']})
  const stage=new Stage()
  try{
    stage.set(scene)
    const s=collect(stage,scene,cfg,[]),light=lighting(stage,s,cfg,hooks)
    const {camera,target}=makeCamera(stage,width,height,'camera',id)
    const b=new Visibility(width,height,{normals:true,wire:false,uv:light.mats.some(m=>!!m.tile),shadow:false})
    b.draw(s.items,camera,light.opacity,hooks)
    const {pixels}=shade(b,s,camera,light,cfg,'beauty',hooks)
    const seen:Record<string,number>={}
    let receiver=0,windowHits=0,lampHits=0,attenuated=0
    if(look){
      const pt=new Vector3(),n=new Vector3(),v=new Vector3(),tmp=new Vector3()
      const tag=s.items.map(x=>look.styles[x.material??''])
      const glass=s.items.map((x,i)=>x.id.includes('cabin')&&tag[i]==='glass')
      const down=look.port?new Vector3().fromArray(look.port.sun).normalize().negate():null
      const lamp=look.point?new Vector3().fromArray(look.point):null
      const pp=height/(2*Math.tan(camera.fov*Math.PI/360))
      for(let y=0,i=0;y<height;y++){
        if(y%16===0&&hooks.cancelled?.())throw Error('Budget exhausted')
        for(let x=0;x<width;x++,i++){
          if(!b.owner[i])continue
          const k=b.owner[i]-1,f=tag[k],a=4*i
          if(f)seen[f]=(seen[f]??0)+1
          surfacePoint(b,i,pt);n.fromArray(b.normal,i*3)
          v.copy(camera.position).sub(pt)
          if(n.dot(v)<0)n.negate()
          const range=v.length(),footprint=range/pp,grain=f?patina(f,pt.x,pt.y,pt.z,footprint):1
          let contact=0
          const stride=Math.max(1,Math.min(8,Math.round(.024/footprint)))
          for(let j=0;j<8;j++){
            const dx=x+((j+(j>=4?1:0))%3-1)*stride,dy=y+(j<3?-1:j<5?0:1)*stride
            const u=dx===x&&dy===y?x+stride:dx
            if(u<0||u>=width||dy<0||dy>=height)continue
            const key=u+dy*width;if(!b.owner[key])continue
            surfacePoint(b,key,tmp).sub(pt);const distance=tmp.length()
            if(distance>.001&&distance<.24)contact+=unit(n.dot(tmp)/distance-.08)*(1-distance/.24)
          }
          const shadow=1-Math.min(.55,.191*contact)
          if(shadow<.955)receiver++
          let spot=0,cast=0,fog=0
          if(lamp){
            tmp.copy(lamp).sub(pt)
            const d=tmp.lengthSq()
            spot=(look.lamp??1)*(.18+.82*unit(tmp.normalize().dot(n)))/(.35+2.04*d)
            if(spot>.187)lampHits++
          }
          if(look.port&&down){
            cast=windowMask([pt.x,pt.y,pt.z],look.port)*(look.daylight??1)*unit(down.dot(n))
            if(cast>.025)windowHits++
            const haze=look.aerosol??0
            for(let j=0;j<6;j++){
              const t=(j+.5)/6
              fog+=haze*range/6*windowMask([pt.x+t*v.x,pt.y+t*v.y,pt.z+t*v.z],look.port)
            }
            if(fog>.008)attenuated++
          }
          for(let c=0;c<3;c++){
            const src=toLinear[pixels[a+c]],reflection=glass[k]&&look.port?.span?[.757,.74,.643][c]:0
            const light=spot*[1,.423,.119][c]+cast*[1,.747,.404][c]
            const value=src*grain*shadow*(look.port ? .75 : 1)+shadow*light*(.071+src*.96)
              +reflection+fog*[.84,.622,.351][c]
            const shoulder=value<.69?value:1-.31/(1+(value-.69)/.31)
            pixels[a+c]=display[Math.round(8192*unit(shoulder))]
          }
        }
      }
    }
    return {rgba:pixels,camera:{position:camera.position.toArray(),target:target.toArray(),fov:camera.fov},
      diagnostics:{seen,receiver,windowHits,lampHits,attenuated},triangles:s.triangles}
  }finally{stage.clear()}
}
