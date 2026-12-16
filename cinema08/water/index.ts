/** Flood Watch adapter. Standalone vessel and shoreline profiles in field.ts. */
import {checkFX,type FXContext,type FXLayer} from '../execution/contract'
import {particleLayer,random01,type Particle} from '../execution/particles'
import {ease,westPier,type Field,type Shore} from './field'
import {waterSurface} from './surface'
export * from './field'
export * from './surface'
export function flood(ctx:FXContext,s:Shore=westPier):Field{
 checkFX(ctx)
 return {time:ctx.seconds,seed:ctx.seed,wind:ctx.wind,event:ctx.event,revision:ctx.revision,
   premium:ctx.quality==='premium',shore:s}
}
export function waterAt(ctx:FXContext):FXLayer{return waterSurface(ctx,flood(ctx)).layer}
/** Lagrangian splash. Stable launch IDs, SI velocity and gravity, finite deck lifetime. */
export function spray(ctx:FXContext,s:Shore=westPier):Particle[]{
 const {time:t,wind,event,seed,premium}=flood(ctx,s)
 if(t<event-1||t>event+1.6)return []
 const result:Particle[]=[]
 const r=(id:number,lane:number)=>random01(seed,id,lane)
 for(let i=0;i<(premium?195:104);i++){
   const rail=i%4===0, start=rail?s.berm:s.z
   const when=event+(start-s.z)/s.speed-.08+.25*r(i,0),age=t-when
   if(age<0||age>.98)continue
   const u=2*r(i,1)-1,vx=1.37*u+wind[0]*.15,vy=1.43+r(i,2)*2.74,vz=.53+1.76*r(i,3)+wind[2]*.089
   const x=s.x+s.width*u*.59+vx*age,z=start+vz*age,y=s.crest*.83+vy*age-4.905*age*age
   if(y<s.deck+.025||x>-.57)continue
   const strength=ease(age/.04)*(1-ease((age-.45)/.5))*ease((y-s.deck)/.22)*ease((-x-.57)/.19)
   result.push({id:i,position:[x,y,z],velocity:[vx,vy-9.81*age,vz],
     color:[207,235,241],radius:(.013+.041*r(i,5))*(i<104?1:.63),opacity:strength*(.52+.37*r(i,6))})
 }
 return result
}
export function sprayAt(ctx:FXContext):FXLayer{return particleLayer(ctx,spray(ctx),'spray')}
