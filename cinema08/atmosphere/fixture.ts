/** Synthetic optical proof only, not a production shot. The painted pier
 * supplies a held camera, sea, iron post, brazier and known depth edges. */
import { random01,noise3 } from '../execution/particles'
import { type WeatherContext, type AtmosphereOptions, type V, clamp } from './field'

export function beaconShot(frame=144,quality:WeatherContext['quality']='preview',width=320,height=180,fps=30){
  const depth=new Float32Array(width*height).fill(Infinity)
  const project=([x,y,z]:V):V|null=>{
    const d=3.8-z
    return d<=0?null:[width*.5+x*height*1.54/d,height*.5+(1.02-y)*height*1.54/d,d]
  }
  const ctx:WeatherContext={width,height,frame,fps,seconds:frame/fps,quality,variant:'after',revision:1,
    event:4.3,seed:8131,camera:'beacon',cameraPosition:[0,1.02,3.8],wind:[.93,0,.32],depth,project}
  const options:AtmosphereOptions={beacon:{wick:[-.78,.68,0],scale:.91},density:1.32,
    dust:[{id:'timber',time:ctx.event,position:[.9,.23,.08],kind:'fracture',strength:1}]}
  const plate=new Uint8Array(width*height*4)
  for(let j=0,k=0;j<height;j++)for(let i=0;i<width;i++,k++){
    const u=(i+.5-width*.5)/height,v=(j+.5)/height,x=u*3.8/1.54,y=1.02+(.5-v)*3.8/1.54
    const t=ctx.seconds,f=clamp(v*1.95)**1.47,noise=random01(2097,i,j)-.5
    const cloud=noise3(3*u+2-.038*t,v*18+.6,.021*t,5441)-.5
    const sun=Math.exp(-4.8*Math.hypot(u+.7,v-.5))
    let r=20+78*f+18*cloud+sun*91,g=35+90*f+18*cloud+sun*50,b=56+76*f+13*cloud+sun*17
    if(v>.495-.08*noise3(u*9,0,0,7)-.064*noise3(u*3,2,1,0)){
      r=68+65*sun;g=87+56*sun;b=101+36*sun;depth[k]=36
    }
    if(v>.508){
      const swell=noise3(16*u+t*.34,v*127-2*t,.23*t,994)
      const sheen=swell**3*(33+150*sun)
      r=21+sheen;g=50+sheen*.9;b=63+sheen*.71
      depth[k]=Math.min(35,2/(v-.5))
    }
    if(v>.868){
      const seam=(v-.868)**.7*18%1,grain=noise3(u*5,v*300,0,82)
      const spill=Math.exp(-4*Math.abs(x+.78))
      r=25+grain*21+spill*125;g=20+grain*17+spill*48;b=21+grain*18+spill*10
      if(seam<.09){r*=.5;g*=.5;b*=.5}
      depth[k]=1.54*1.02/(v-.5)
    }
    const dx=Math.abs(x+.78)
    const bowl=y>.404&&y<.717&&dx<.18+(y-.404)*.84
    const band=y>.653&&y<.724&&dx<.478||y>.36&&y<.44&&dx<.24||y>.041&&y<.17&&dx<.29
    if(bowl||band||y<.42&&y>.07&&dx<.16){
      const highlight=Math.exp(-17*Math.abs(.13*(x<-.78?1:-1)+dx))
      const fire=Math.exp(-9*Math.abs(y-.72))*(.89+.11*Math.sin(12.4*t))
      r=28+36*highlight+fire*182;g=26+37*highlight+fire*61;b=26+40*highlight+fire*12
      if(band){r+=32;g+=14}
      depth[k]=3.69
    }
    if(Math.abs(x-.024)<.085||Math.abs(x-.024)<.12&&(Math.abs(y-.43)<.034||Math.abs(y-1.65)<.043)){
      const edge=Math.exp(-64*Math.abs(x+.054))
      r=19+102*edge;g=25+50*edge;b=31+9*edge;depth[k]=2.8
    }
    if(x>.33&&x<1.84&&y>.057&&y<.235&&Math.abs(x-.9)>.032+.021*Math.sin(69*y)){
      const grain=noise3(x*2,y*140,0,829)*21
      r=67+grain;g=40+grain;b=24+grain;depth[k]=3.85
    }
    plate[4*k]=Math.max(0,Math.min(255,r+noise*4));plate[4*k+1]=Math.max(0,Math.min(255,g+noise*4))
    plate[4*k+2]=Math.max(0,Math.min(255,b+noise*4));plate[4*k+3]=255
  }
  return {ctx,options,plate}
}
