/** Brine | directional, orbital and planetary matte pass.
 * All radii, positions and heights are metres; body offsets, camera and sun
 * stay in the same frame. Do not subtract two float32 astronomical positions. */
import {type V,add,sub,scale,cross,unit,dot,blend,mix,ease,field,basis,tau,writeRGB,dimensions,sat} from './common'
export interface Orbit{
 version:'veltris.brine/1'
 center:V; radius:number; eye:V; aim:V; up:V; towardSun:V; solarSemiAngle:number
 vfovDeg:number; seed:number; seconds:number; spin:number; cloudPhase:number
 moon?:{offset:V;radius:number}
 strike?:{fixedNormal:V;flashAt:number}
}
export type Beat='approach'|'eclipse'|'impact'
const turn=([x,y,z]:V,theta:number):V=>[x*Math.cos(theta)+z*Math.sin(theta),y,z*Math.cos(theta)-x*Math.sin(theta)]
export const coordinates=(world:V,anchor:V):V=>sub(world,anchor)
export const localLighting=(normal:V,sun:V,referenceEast:V=[1,0,0])=>{
 const up=unit(normal),light=unit(sun)
 let east=cross([0,1,0],up)
 if(dot(east,east)<1e-9)east=sub(referenceEast,scale(up,dot(up,referenceEast)))
 east=unit(east)
 return {east,up,north:cross(up,east),elevation:Math.asin(Math.max(-1,Math.min(1,dot(up,light))))}
}
export function brine(beat:Beat,seconds:number,center:V=[0,0,0],seed=256):Orbit{
 const R=6_100_000,solar=unit([-.77,.29,.57]),t=seconds
 const close=beat==='approach'?ease(0,6,t):0
 const az=beat==='approach'?mix(-.52,.43,close):.016*(t-2)
 const altitude=R*(beat==='approach'?3.7*(.006**close):beat==='eclipse'?4.25:3.15)
 const offset=turn(scale(unit([0,.145,1]),R+altitude),az)
 // Bend towards the local tangent at the end of the scale transition.
 const theta=.975*close*Math.asin(R/(R+altitude))
 const {up,north}=localLighting(offset,solar)
 const aim=add(offset,scale(add(scale(up,-Math.cos(theta)),scale(north,Math.sin(theta))),R))
 const target=add(scale(unit([-.185,.238,.976]),R),scale(solar,1.34*R))
 const state:Orbit={version:'veltris.brine/1',center,radius:R,eye:add(center,offset),
  aim:add(center,aim),up:[0,1,0],towardSun:solar,solarSemiAngle:.026,
  vfovDeg:beat==='approach'?mix(29,62,close):beat==='eclipse'?28:34,
  seed,seconds:t,spin:.021*t,cloudPhase:.031*t}
 if(beat==='eclipse')state.moon={offset:turn(target,(t-2)*.18),radius:.167*R}
 if(beat==='impact')state.strike={fixedNormal:unit([-.19,.34,.95]),flashAt:1.5}
 return state
}
/** Fraction of an apparent circular emitter masked by a smaller or larger
 * disc. Flat angular disc approximation; not a solar irradiance calculation. */
export function occultation(a:number,b:number,d:number){
 if(!(a>0&&b>=0&&d>=0&&Number.isFinite(a+b+d)))throw RangeError('Invalid apparent discs')
 if(d>=a+b)return 0
 if(d<=Math.abs(a-b))return Math.min(1,b*b/(a*a))
 const A=a*a,B=b*b,D=d*d
 const sector=(v:number)=>Math.acos(Math.max(-1,Math.min(1,v)))
 const area=A*sector((D+A-B)/(2*d*a))+B*sector((D+B-A)/(2*d*b))-
  .5*Math.sqrt(Math.max(0,(a+b-d)*(a-b+d)*(b-a+d)*(a+b+d)))
 return sat(area/(Math.PI*A))
}
function shadow(o:Orbit,p:V,sun:V){
 if(!o.moon)return 0
 const v=sub(o.moon.offset,p),ld=dot(v,sun),d=Math.sqrt(dot(v,v))
 if(ld<=0||d<=o.moon.radius)return 0
 const r=Math.asin(o.moon.radius/d)
 if(ld<Math.cos(r+o.solarSemiAngle)*d)return 0
 return occultation(o.solarSemiAngle,r,Math.acos(Math.min(1,ld/d)))
}
export function impactFront(o:Orbit){
 if(!o.strike)return null
 const t=o.seconds-o.strike.flashAt
 const n=turn(unit(o.strike.fixedNormal),o.spin)
 return {normal:n,age:t,radians:Math.min(Math.PI,1.02*Math.log1p(Math.max(t,0)*1.48)),
  energy: t<0?0:Math.exp(-1.29*t)}
}
/** Work in camera-local doubles. Closest approach avoids cancellation in
 * b*b-4ac; edge coverage softens occulting silhouettes in pixel units. */
function hit(offset:V,d:V,r:number,angle:number){
 const t=dot(offset,d)
 if(t<=0)return null
 const side=sub(offset,scale(d,t)),q=dot(side,side),delta=r*r-q
 const coverage=sat(.5+delta/(2*r*t*angle))
 if(coverage<=0)return null
 const a=Math.sqrt(Math.max(0,delta))
 return {t:t-a,normal:unit(sub(scale(d,-a),side)),coverage}
}
export function brineField(v:V,frequency:number,seed:number,count:number,footprint:number){
 let sum=0,strength=1,norm=0
 let x=v[0]*frequency,y=v[1]*frequency,z=v[2]*frequency
 for(let j=0;j<count;j++){
  const f=frequency*footprint
  if(f>=1&&j>0)break
  const weight=strength*(j===0?1:1-ease(.32,1,f))
  sum+=weight*field(x,y,z,seed+j*117);norm+=weight
  const a=1.57*x+1.31*z,b=-1.31*x+1.57*z
  x=a+.391;z=2.042*y-.82;y=b+.67
  strength*=.55;frequency*=2.046
 }
 return sum/norm
}
type Blast=ReturnType<typeof impactFront>
function ground(o:Orbit,n:V,d:V,sun:V,foot:number,premium:boolean,blast:Blast):V{
 const v=turn(n,-o.spin),cos=dot(n,sun),facing=sat(-dot(n,d))
 const footprint=foot/Math.max(.18,facing)
 const edge=brineField(v,3.6,o.seed,premium?8:6,footprint)
 const land=ease(.486-footprint*.14,.504+footprint*.14,edge)
 const albedo=blend([.042,.125,.043],[.52,.325,.114],ease(.51,.68,edge))
 const ridge=brineField(v,16,o.seed+86,premium?6:4,footprint)
 const stone=scale(blend(albedo,[.805,.778,.626],ease(.63,.716,edge+.2*(ridge-.5))),.54+.98*ridge)
 const sea=blend([.007,.047,.108],[.03,.376,.334],ease(.429,.49,edge))
 const ice=ease(.755,.897,Math.abs(v[1])+.142*(ridge-.5))
 const bare=blend(blend(sea,stone,land),[.907,.944,.981],ice)
 const incident=ease(-.1,.125,cos),umbra=shadow(o,scale(n,o.radius),sun)
 const daylight=incident*(1-.993*umbra)*(.18+.94*sat(cos))
 const dusk=scale([.048,.077,.135],(.27+.35*facing)*(1-.85*incident))
 const reflection=dot(n,unitOr(sub(sun,d),n))
 const gloss=Math.max(0,reflection)**88*daylight*(1-land)*(1-ice)
 let lit=add(scale(bare,.019+daylight),add(scale([1,.868,.64],gloss*.88),scale(dusk,.25)))
 // Advect two cloud decks independently on the sphere; no UV seam.
 const air=turn(n,-o.cloudPhase+.078*Math.sin(8*n[1]))
 const fog=brineField([air[0],air[1]*1.84,air[2]],7.2,o.seed+324,premium?7:5,footprint)
 const wisps=brineField(turn(n,-o.cloudPhase*.74),25,o.seed+141,3,footprint)
 const cover=sat(.91*ease(.492,.693,fog)+.41*ease(.58,.71,wisps))
 const cloud:V=[.92,.945,1]
 lit=blend(lit,scale(cloud,.024+daylight*(.50+.74*wisps)),cover)
 const rim=(1-facing)**3.1
 const airLight=(.114+.88*ease(-.14,.64,cos))*(1-.88*umbra)
 lit=add(lit,scale([.185,.477,.957],airLight*(.075+.91*rim)))
 if(blast&&blast.age>=0){
  const r=Math.acos(Math.max(-1,Math.min(1,dot(n,blast.normal))))
  const width=.012+footprint*.69+.023*blast.radians
  const ring=Math.exp(-(((r-blast.radians)/width)**2))
  const fire=Math.exp(-r*r/.013),flash=Math.exp(-2.8*r)
  const heat=blast.energy*(2.35*fire+.39*flash+.87*ring)
  lit=add(lit,[heat*2.72,heat*(.73+fire*.66),heat*(.15+fire*.5)])
 }
 return lit
}
function unitOr(v:V,alt:V){return dot(v,v)>1e-12?unit(v):alt}
function validate(o:Orbit){
 if(o.version!=='veltris.brine/1'||!Number.isSafeInteger(o.seed)||!Number.isFinite(o.seconds+o.radius+o.spin+o.cloudPhase)||
   o.radius<=1||!(o.vfovDeg>=1&&o.vfovDeg<160)||!(o.solarSemiAngle>0&&o.solarSemiAngle<.5))
   throw RangeError('Invalid orbital plate')
 if(Math.hypot(...sub(o.eye,o.center))<=o.radius)throw RangeError('Observer inside planet')
 const m=o.moon
 if(m&&!(m.radius>0&&Math.hypot(...m.offset)>o.radius+m.radius&&
  Math.hypot(...sub(m.offset,sub(o.eye,o.center)))>m.radius))throw RangeError('Intersecting astronomical bodies')
 if(o.strike&&!Number.isFinite(o.strike.flashAt))throw RangeError('Invalid event time')
}
/** A reusable linear effect pass. Its depth is in camera-forward metres and
 * never a normalized device depth. Only compress to display at output. */
export function renderOrbit(o:Orbit,w:number,h:number,quality:'preview'|'premium'='preview',deadline=Infinity){
 validate(o);dimensions(w,h)
 const E=coordinates(o.eye,o.center),B=basis(sub(o.aim,o.eye),o.up)
 const sun=unit(o.towardSun),pp=.5*h/Math.tan(o.vfovDeg*Math.PI/360),angle=1/pp
 const blast=impactFront(o),globe=scale(E,-1),moon=o.moon?sub(o.moon.offset,E):null
 const depth=new Float32Array(w*h).fill(Infinity),rgb=new Float32Array(3*w*h)
 const R=o.radius,haloMm=R*.019
 const sky:V=[.00095,.0024,.007]
 for(let y=0,i=0;y<h;y++){
  if(performance.now()>deadline)throw Error('Orbital plate deadline reached')
  for(let x=0;x<w;x++,i++){
   const d=unit(add(B.forward,add(scale(B.right,(x+.5-w*.5)/pp),scale(B.up,(h*.5-y-.5)/pp))))
   const z=dot(B.forward,d)
   const land=hit(globe,d,R,angle),satellite=moon&&o.moon?hit(moon,d,o.moon.radius,angle):null
   let c=sky
   if(!land||land.coverage<1){
    const tangent=sub(scale(d,dot(globe,d)),globe),length=Math.sqrt(dot(tangent,tangent))
    if(length>R*.999&&length<R+haloMm*8&&dot(globe,d)>0){
     const mu=dot(tangent,sun)/length
     const glow=(.15+.76*ease(-.15,.41,mu))*Math.exp(-Math.max(0,length-R)/haloMm)
     c=add(c,scale([.13,.58,.984],glow))
    }
   }
   if(land){
    const tint=ground(o,land.normal,d,sun,land.t*angle/R,quality==='premium',blast)
    c=blend(c,tint,land.coverage);depth[i]=z*land.t
   }
   if(satellite&&(!land||land.t>satellite.t)){
    const n=satellite.normal
    const rocky=.49+.96*brineField(n,5,o.seed+38,5,angle*satellite.t/(o.moon!.radius))
    const light=.034+sat(dot(n,sun))*rocky
    c=blend(c,scale([.432,.345,.287],light),satellite.coverage);depth[i]=z*satellite.t
   }
   rgb[3*i]=c[0];rgb[3*i+1]=c[1];rgb[3*i+2]=c[2]
  }
 }
 // A visual cue, not an impact calculation: ballistic arc offsets in the
 // tangent plane, depth tested against both bodies. No external assets.
 if(blast&&blast.age>-.76&&blast.age<1.85){
  const p=blast.normal,{east,north}=localLighting(p,sun)
  const splash=(q:V,width:number,power:number)=>{
   const v=sub(scale(q,R),E),z=dot(v,B.forward)
   if(z<=0)return
   const px=w*.5+pp*dot(v,B.right)/z,py=h*.5-pp*dot(v,B.up)/z
   for(let yy=Math.max(0,Math.floor(py-width*3));yy<Math.min(h,py+width*3);yy++)
    for(let xx=Math.max(0,Math.floor(px-width*3));xx<Math.min(w,px+width*3);xx++){
     const i=xx+w*yy
     if(depth[i]<z-R*.014)continue
     const r=((xx+.5-px)**2+(yy+.5-py)**2)/(width*width)
     const energy=power*Math.exp(-r)
     rgb[3*i]+=energy*1.45;rgb[3*i+1]+=energy*.61;rgb[3*i+2]+=energy*.14
    }
  }
  if(blast.age<0){
   const path=add(scale(p,1.14),scale(east,.74))
   for(let j=0;j<28;j++)splash(sub(p,scale(path,blast.age-.0037*j)),Math.max(.7,h*.012)*(1-.024*j),.87*Math.exp(-j*.17))
  }else{
   for(let j=0;j<58;j++){
    const a=tau*j*.6180339,z=.45+.55*Math.sin(.49+j*27.21)**2
    const tangent=add(scale(east,Math.cos(a)),scale(north,Math.sin(a)))
    const t=blast.age
    const drift=scale(tangent,(.55+.57*z)*t)
    const lift=scale(p,1+Math.max(0,t*(.77*z-.43*t)))
    splash(add(drift,lift),Math.max(.53,h*.0047*z),blast.energy*z**2*1.5)
   }
  }
 }
 const rgba=new Uint8Array(4*w*h)
 for(let i=0;i<w*h;i++)writeRGB(rgba,i*4,[rgb[i*3],rgb[i*3+1],rgb[i*3+2]])
 return {rgba,depth,rgb,width:w,height:h}
}
