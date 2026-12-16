/**
 * Veltris 08.2 / atmosphere. World-space event emitter, Y up, metres.
 * Every puff is a function of birth index and absolute time, never a
 * carried particle counter. Seeking, resuming and changing FPS are safe.
 */
import type { FXContext } from '../execution/contract'
import { random01 } from '../execution/particles'

export type V = [number,number,number]
export type WeatherContext = FXContext & { lantern?: V }
export type DustCue = { id:string; time:number; position:V; strength:number; kind:'fracture'|'contact' }
export type Component = 'mist' | 'shaft' | 'smoke' | 'fire' | 'ember' | 'dust'
export const components: Component[] = ['mist','shaft','smoke','fire','ember','dust']
export interface AtmosphereOptions {
  components?: readonly Component[]
  dust?: readonly DustCue[]
  /** Optional world-space anchor for distant sea fog and shaft openings. */
  centre?: V
  /** Use an open beacon only in scenes that actually contain one. */
  beacon?: { wick:V; scale:number }
  sun?: number
  density?: number
  /** Optional deterministic displacement integral; use this for rapidly varying winds. */
  drift?: (t0:number,t1:number)=>V
}
export interface Packet {
  kind: Component; centre:V; radius:V; opacity:number
  /** Incident linear-sRGB radiance with source brightness baked in. */
  color:V; key:number; phase:number; tilt:number
}
export const clamp = (x:number) => x<=0 ? 0 : x>=1 ? 1 : x
export const ramp = (v:number) => {const x=clamp(v); return x*x*(3-2*x)}
const plus=(p:V,x:number,y:number,z:number):V=>[p[0]+x,p[1]+y,p[2]+z]
const valid=(v:V)=>v.length===3&&v.every(Number.isFinite)

/** Birth schedule starts before the edit. Trails do not reset on a camera cut. */
export function weatherField(c:WeatherContext,opt:AtmosphereOptions={}):Packet[]{
  const t=c.seconds, seed=c.seed, centre=opt.centre??[0,0,0], sun=opt.sun??1, density=opt.density??1
  const enabled=(k:Component)=>!opt.components||opt.components.includes(k)
  if(!valid(centre)||!valid(c.wind)||!Number.isFinite(t+c.event+seed)||t<0||!Number.isInteger(seed)||
    !(density>=0&&density<=3&&sun>=0&&sun<=2))throw Error('Invalid atmosphere inputs')
  const rnd=(id:number,lane=0)=>random01(seed,id,lane)
  const shift=(start:number):V=>opt.drift?.(start,t)??[c.wind[0]*(t-start),c.wind[1]*(t-start),c.wind[2]*(t-start)]
  const out:Packet[]=[]
  function add(kind:Component,p:V,rx:number,ry:number,rz:number,a:number,color:V,key:number,phase:number,tilt=0){
    if(!enabled(kind)||a<=0)return
    if(!valid(p)||!Number.isFinite(rx+ry+rz+a+phase+tilt))throw Error('Invalid atmosphere sample')
    out.push({kind,centre:p,radius:[rx,ry,rz],opacity:Math.min(.99,a),color,key,phase,tilt})
  }
  const front=ramp((t-c.event+2.4)/2)*(1-ramp((t-c.event-.75)/2.9))
  const veilShift=shift(0)
  // Distant wind-driven banks, behind the action. No foreground wash.
  if(enabled('mist'))for(let i=0;i<10;i++){
    const k=300+i,w=.045+.065*rnd(k)
    const pos=plus(centre,(i%5-2)*2.91+.41*rnd(k,1)+w*veilShift[0],
      -.18+rnd(k,2)*.92+w*veilShift[1],-4.5-4.3*Math.floor(i/5)+w*veilShift[2])
    add('mist',pos,3.8+rnd(k,3),.58+.62*rnd(k,4),.58,
      (.105+.105*front)*density,[.31+.15*sun,.43+.16*sun,.54+.15*sun],k,.29*t)
  }
  // Gaps in the clouds, lit from camera left. Shafts terminate behind the pier.
  if(enabled('shaft'))for(let i=0;i<3;i++){
    const k=600+i,x=[-1.55,-.23,3.3][i]+.085*veilShift[0]
    add('shaft',plus(centre,x,2.28,-5.2-.3*i),[.48,.24,.87][i],2.88,.4,
      .126*sun*density*(1-.65*front)*(.9+.1*Math.cos(.8*t+i)),[1,.826,.575],k,.22*t,.67)
  }
  const open=opt.beacon, wick=open?.wick??c.lantern, s=open?.scale??.153
  if(wick){
    if(!valid(wick)||!(s>0&&s<=16))throw Error('Invalid wick')
    const intensity=.93+.044*Math.sin(12.4*t)+.024*Math.cos(19.1*t+.4)
    const bend=clamp(Math.hypot(c.wind[0],c.wind[2])*.12)*(open?1:.045)
    const sway=.066*Math.sin(8.1*t)+.045*Math.sin(13.5*t+.18)
    // A closed lantern has one sheltered flame, very little smoke and no escaped sparks.
    add('fire',plus(wick,0,.18*s,0),.63*s,.63*s,.11*s,open ? .13:.072,[1,.24,.018],60,t,0)
    for(let i=0;i<(open?5:1);i++){
      const dx=i===0 ? 0 : (rnd(i,7)-.5)*.36
      const h=(i===0?.455:.29+.13*rnd(i,4))*intensity*(.91+.09*Math.sin(9.5*t+i*3))
      const tilt=bend*Math.sign(c.wind[0])+sway*(i===0?1:1.8)
      const p=plus(wick,s*(dx+h*tilt),h*s,s*(i===0?0:rnd(i)*.14-.09))
      add('fire',p,s*(i===0?.18:.086),s*h,s*.068,.965,[1,.27,.019],11+i,9*t+i,-tilt)
    }
    const count=open?28:7,life=open?2.33:.49
    const chimney=open?0:.57
    for(let i=Math.floor(t*count/life)-count;i<=Math.floor(t*count/life);i++){
      const birth=i*life/count,age=t-birth,f=age/life,key=100000+i
      if(f<0||f>=1)continue
      const d=shift(birth),r=.11+f*(.62+.41*rnd(key))
      const x=(rnd(key,1)-.5)*r+.16*f*Math.sin(6*f+.6*t)
      const p=plus(wick,s*x+d[0]*.27,s*(.46+chimney+f*(1.72+.48*rnd(key,2)))+d[1]*.21,
        s*(rnd(key,3)-.5)*r+d[2]*.27)
      const hot=Math.max(0,1-3*f)**2*intensity
      add('smoke',p,s*r*.94,s*r*1.2,s*r*.27,(open? .206:.039)*density*ramp(8*f)*ramp(1.7*(1-f)),
        [.047+.083*sun+.55*hot,.068+.085*sun+.173*hot,.092+.103*sun+.031*hot],key,1.06*age,-bend)
    }
    if(open&&enabled('ember'))for(let i=Math.floor(t*11)-19;i<=Math.floor(t*11);i++){
      const birth=i/11,age=t-birth,k=200000+i,f=age/(.65+1.03*rnd(k))
      if(f<0||f>=1)continue
      const d=shift(birth)
      const p=plus(wick, s*((rnd(k,1)-.5)*(.36+f*.85))+.54*d[0], s*(.28+f*(1.46+rnd(k,2))-.72*f*f)+d[1]*.4,
        .13*s+.14*s*rnd(k,3)+.45*d[2])
      add('ember',p,.012*s,.031*s,.01*s,ramp(7*f)*ramp(3*(1-f)),[1,.53-.38*f,.042],k,f,-bend*2)
    }
  }
  if(enabled('dust')){
    const events=opt.dust??[]
    if(events.length>128)throw Error('Dust cue cap')
    for(const cue of events){
      const age=t-cue.time
      if(!valid(cue.position)||!Number.isFinite(age)||!(cue.strength>=0&&cue.strength<=5))throw Error('Invalid dust cue')
      if(age<0||age>=2.5||!cue.strength)continue
      const primary=cue.kind==='fracture',d=shift(cue.time)
      let source=4711
      for(const ch of cue.id)source=Math.imul(source^ch.charCodeAt(0),16777619)>>>0
      for(let i=0;i<(primary?19:6);i++){
        const k=source+i,f=age/((primary?1.39:.71)*(.71+.64*rnd(k)))
        if(f>=1)continue
        const v=1-Math.exp(-5.3*age),spread=primary?.87:.29
        const x=(rnd(k,1)-.5)*spread*v, y=(.09+.66*rnd(k,2))*v*spread
        const r=(.046+(.15+.33*rnd(k,4))*Math.sqrt(f))*spread
        const p=plus(cue.position,x+d[0]*.32,y+.08*age+d[1]*.19,(.034+.29*rnd(k,3))*v*spread+d[2]*.32)
        const rim=clamp(.5-x*.78)*sun
        add('dust',p,r*1.22,r,r*.34,(primary?.38:.24)*density*cue.strength*ramp(f*12)*ramp((1-f)*1.36),
          [.345+.32*rim,.205+.26*rim,.094+.204*rim],k,3.02*age)
      }
    }
  }
  return out
}
