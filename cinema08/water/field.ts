/** Ocean 08.3/1. Metres, +Y up, +Z forward; no integration history.
 * A kinematic water plane with a dispersive swell, analytic disturbance
 * and delayed volume probes. Deliberately not a CFD or resistance solver. */
import type {Vec3 as V} from '../../viewport/contracts'
export const clamp=(x:number)=>Math.max(0,Math.min(1,x))
export const ease=(x:number)=>clamp(x)**2*(3-2*clamp(x))
const {sin,cos,abs,exp,sqrt}=Math
const bell=(x:number)=>exp(-x*x)
export interface Shore {x:number;z:number;berm:number;level:number;deck:number;crest:number;speed:number;width:number}
export interface Vessel {length:number;beam:number;speed:number;origin:[number,number];sections?:number[]}
export interface Field {
 time:number; wind:V; seed:number; event:number; revision:number; premium:boolean
 shore?:Shore; vessel?:Vessel
}
export const westPier:Shore={x:-2,z:.6,berm:-1.71,level:-.678,deck:0,crest:.407,speed:3.88,width:1.06}
export const demoVessel:Vessel={length:30,beam:8,speed:1.65,origin:[0,0]}
export function checked(f:Field){
 if(!Number.isFinite(f.time)||!Number.isInteger(f.seed)||!Number.isFinite(f.event)||!Number.isInteger(f.revision)||
    f.wind.length!==3||!f.wind.every(Number.isFinite))throw Error('Bad sea clock')
 if(f.shore&&(!Object.values(f.shore).every(Number.isFinite)||f.shore.width<=0||f.shore.speed<=0||
  f.shore.crest<=f.shore.deck||f.shore.deck<f.shore.level||f.shore.berm>=f.shore.z))throw Error('Bad shoreline')
 if(f.vessel){
  const v=f.vessel
  if(![v.length,v.beam,v.speed,...v.origin].every(Number.isFinite)||v.length<=0||v.beam<=0||v.speed<0||
     v.sections&&(v.sections.length<2||v.sections.some(k=>!Number.isFinite(k)||k<0||k>v.beam)))throw Error('Bad hull')
 }
 return f
}
const waves=[[.151,48,.57,.43],[.076,25,-.98,1.28],[.047,17,1.33,-2.33],[.056,6.73,.17,-.6],[.037,3.7,-.54,1.44],[.022,1.73,.81,2.03],[.014,.88,-1.1,1.21],[.009,.59,.21,-.78],[.005,.41,-.27,.03]]
export function seaState(f:Field){
 checked(f)
 const {time:t,vessel:v,shore:s}=f
 const dir=Math.atan2(f.wind[0],Math.abs(f.wind[2])+.01)
 const amplitude=.88+.12*clamp(Math.hypot(...f.wind)/3)
 const basis=waves.slice(0,f.premium?9:6).map(([a,w,angle,phase],i)=>{
   const k=2*Math.PI/w,b=angle+.49*dir
   return {a:a*amplitude,kx:k*sin(b),kz:k*cos(b),w,p:phase-sqrt(9.81*k)*t+(f.seed%827)*.02*(1+i*.13)}
 })
 function swell(x:number,z:number,footprint=0,largeOnly=false){
   let h=0
   for(let i=0;i<(largeOnly?3:basis.length);i++){
     const b=basis[i],filter=clamp(1-(footprint*1.98/b.w)**2)
     if(filter>0)h+=b.a*filter*sin(b.kx*x+b.kz*z+b.p)
   }
   return h
 }
 const ox=v?v.origin[0]+.065*sin(t*.73):0,oz=v?v.origin[1]+v.speed*t:0
 function beam(z:number){
   if(!v)return 0
   const u=clamp(.5+z/v.length),d=v.sections
   if(!d)return .5*v.beam*(1-Math.pow(abs(2*u-1),2.43))**.72
   const i=u*(d.length-1),j=Math.min(d.length-2,Math.floor(i))
   return d[j]+(d[j+1]-d[j])*(i-j)
 }
 function buoyancy(){
   if(!v)return {position:[0,0,0] as V,rotation:[0,0,0] as V}
   const p=(x:number,z:number)=>swell(ox+x,oz+z,0,true)
   let heave=0,slope=0,total=0
   for(let i=-3;i<=3;i++){
     const z=i*v.length*.12,r=Math.max(.05,beam(z)*.74),a=p(-r,z),b=p(r,z)
     total+=r;heave+=r*(a+2*p(0,z)+b)*.25;slope+=(b-a)*.5
   }
   const roll=Math.atan(slope/total),pitch=-Math.atan((p(0,v.length*.36)-p(0,-v.length*.36))/(v.length*.72))
   return {position:[ox,heave/total,oz] as V,rotation:[pitch,.0026*sin(t*.39),roll] as V}
 }
 function sample(x:number,z:number,footprint=0){
   let y=swell(x,z,footprint),foam=0,contact=0,wet=0,opacity=1
   const texture=sin(3.5*x+.81*z-1.8*t)*sin(5.3*z-.9*x-2.57*t)
   if(v){
     const a=abs(x-ox),b=z-oz,half=v.length/2,side=a-beam(b)
     // Continuous signed half-breadth profile, rounded at bow and stern.
     const d=Math.hypot(Math.max(side,0),Math.max(0,abs(b)-half))+Math.min(0,side)
     const knot=clamp(v.speed/1.65),run=half-b,stern=Math.max(0,-half-b)
     const shoulder=ease((run+.95)/1.1)*(1-ease((run-6)/6))
     const phase=(.86*run+t*2.16+sin(x*2.2))
     const near=bell(d/.58),bow=bell((d-.24)/.71)*shoulder
     const width=.48+stern*.08
     const wash=bell((a-v.beam*.21-stern*.29)/width)*ease((-half-b+1)/2)*exp(-stern/23)
     const front=bell((a-.32*run-.11)/(.41+.038*Math.max(run,0)))*ease(run/2)*exp(-Math.max(run,0)/30)
     const trail=bell(a/(.34*v.beam+.077*stern))*ease((-half-b+1)/2)*exp(-stern/16)
     const turbulence=.82+.1*sin(phase)+.08*texture
     contact=exp(-Math.max(d,0)/1.42)
     foam=clamp(knot*(.42*near+bow*.88+wash*.96+trail*.45+front*.73)*turbulence)
     y+=knot*(.19*bow+.066*near+.071*front+.081*wash*cos(phase)+.038*trail*texture)
   }
   if(s){
     const dx=(x-s.x)/s.width,dz=z-s.z,age=t-f.event
     const envelope=bell(dx**2)*ease((age+2.08)/.98)*(1-ease((age-.17)/.73))
     const head=dz-s.speed*age+.072*sin(5*dx+age*4.7)+.13*dx**2
     const line=bell(head/(head<0?.92:.46))*envelope
     const shore=ease((z-s.berm+.55)/.55)
     const base=s.level+y*.45
     const y0=base+line*(s.crest-base)
     y=y0
     const inside=ease((z-s.berm)/.16)
     const pulse=ease((-head+.55)/.55)*bell(dx**2)*(1-ease((age-.12)/2.84))*(1-ease((dz-.65)/.77))
     const inundation=ease((y0-s.deck+.06)/.11)
     const lake=clamp(shore*pulse)*(1-ease((abs(dx)-1.18)/.18))
     wet=lake*(1-inundation)
     if(z>s.berm){
       // Millimetre-scale residual reflective coating on top of the deck.
       if(lake>0)y=Math.max(y,s.deck+.004*lake)
       opacity=1-inside+inside*Math.max(inundation,.40*lake)
     }
     contact=.35*shore*(1-wet)
     foam=clamp((.8*line+.64*bell((head+.37)/.29)*envelope+.22*shore*lake)*(.85+.15*texture))
   }
   return {y,foam,contact,wet,opacity}
 }
 return {sample,buoyancy,beam,swell,ox,oz}
}
