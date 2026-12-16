/**
 * Bellwatch: original 8-second silent take. 1 metre per unit, Y up, +Z actor
 * front. Anatomical right hand faces the audience's left. Nominal clock is
 * in seconds; the director samples from the locked global frame clock.
 */
import {Quaternion,Vector3} from 'three'
import {face, fingers, localTransforms, enhanceClip, tracks, constrain,
  type Actor,type Face,type Pose} from '../../rig05'
import {angles, bend, curve, dif, mix, ramp, relative, rotate, sum, v, vec, xyz} from '../../motion05/curves'
import type {V, Clip, Key, Track} from '../../animation/runtime'

export const beats07 = {notice:.65, hesitate:2, decide:2.35, reach:3, grip:4.25,
  depart:4.75, raised:5.7, answer:6.25, soften:6.5, end:8} as const
export type Blocking07 = {
  /** Grip centre in world metres. Requires a clear deck. */
  rest: V; lift: number; signalYaw: number; effort: number; smile:number
}
export const defaultBlocking:Blocking07={rest:[-.375,1.05,.43],lift:.42, signalYaw:-.15, effort:1, smile:.88}
const sin=Math.sin, pi=Math.PI
const hump=(t:number,a:number,b:number)=> (t<=a||t>=b)?0:sin(pi*(t-a)/(b-a))**2
const unit=(x:number)=>Math.max(0,Math.min(x,1))
function checkBlocking(b:Blocking07) {
  const {rest:[x,y,z],lift,signalYaw,effort,smile}=b
  for(const [p,min,max] of [[x,-.41,-.34],[y,1,1.09],[z,.39,.45],[lift,.35,.45],
      [signalYaw,-.35,.13],[effort,.75,1.15],[smile,0,1]])
    if(!(p>=min && p<=max && Number.isFinite(p)))throw new RangeError('Acting outside calibrated blocking')
}
/** Luminaire path includes inertia at release and a small weight settle. */
export function lampAt(t:number,b:Blocking07=defaultBlocking):V{
  const q=ramp(t,4.75,5.73), load=q*(1-ramp(t,7.1,7.91)), breath=sin(5.2*t)
  return [b.rest[0]-.052*q-.023*hump(t,4.93,5.78)+.008*q*breath,
    b.rest[1]+q*(b.lift+.005*breath)+.029*hump(t,5.36,5.99)-.037*(q-load),
    b.rest[2]+.025*q-.052*hump(t,4.83,5.69)+.007*sin(2.8*t)*q]
}
type Shape = [number,number,number,number,number] // second, brow, smile, open, asymmetry
const faceKeys:Shape[]=[
  [0,-.15,-.08,.06,.28],[.63,-.12,-.12,.04,.32],[.95,.95,-.08,.54,.16],
  [1.23,.71,-.09,.4,.23],[1.58,.44,-.23,.14,.34],[1.86,-.46,-.43,0,.65],
  [2.16,-.24,-.28,.01,.51],[2.51,.09,-.11,.06,.3],[3.05,-.42,-.17,.01,-.06],
  [3.84,-.28,-.19,.08,-.08],[4.29,-.35,-.14,.01,.1],[4.7,-.57,-.35,0,.25],
  [5.21,-.31,-.14,.19,.2],[5.71,.38,-.07,.23,.34],[6.22,.12,-.17,.07,.43],
  [6.43,.88,.08,.41,.21],[6.7,.57,.49,.2,.08],[7.05,.28,.88,.08,.25],
  [7.4,.14,.81,.03,.14],[8,.23,.73,.06,.25]
]
const blinks=[[1.50,1.568,1.706],[2.4,2.465,2.6],[4.65,4.718,4.84],[6.75,6.825,6.961]]
export function performanceAt(t:number,b:Blocking07=defaultBlocking){
  if(!Number.isFinite(t)||t<0||t>beats07.end)throw new RangeError('Bellwatch clock is 0 to 8 seconds')
  checkBlocking(b)
  const channel=(i:number)=>curve(faceKeys.map(k=>[k[0],k[i]] as const), t)
  const blink=Math.max(...blinks.map(([a,c,d])=>ramp(t,a,c)*(1-ramp(t,c,d))))
  const breathe=sin(2.63*t+.35)*(1-.83*ramp(t,.68,1.04)*(1-ramp(t,1.8,2.2)))
  const reach=ramp(t,2.95,4.07)
  const contact=ramp(t,3.96,4.25)
  const close=ramp(t,4.225,4.54)
  const pickup=ramp(t,4.75,5.71)
  const bendIn=(ramp(t,2.79,4.08)-ramp(t,4.8,5.57))*b.effort
  const resolve=ramp(t,6.34,7.21)
  const turn=curve([[0,.33],[.63,.24],[1.05,b.signalYaw-.058],[1.31,b.signalYaw],
    [2.25,b.signalYaw],[2.8,-.44],[3.46,-.497],[4.6,-.456],[5.04,-.33],
    [5.48,b.signalYaw],[6.55,b.signalYaw],[7.15,b.signalYaw+.023],[8,b.signalYaw]],t)
  const pitch=curve([[0,.06],[.62,.09],[.99,-.10],[1.41,-.055],[1.98,.043],[2.3,-.005],
    [2.87,.55],[3.72,.653],[4.55,.584],[5.34,-.035],[5.85,.02],[6.24,.038],
    [6.5,-.069],[6.85,.11],[7.28,-.048],[8,-.017]],t)
  const smile=channel(2)
  const faceControl:Face={brow:channel(1),smile:smile<0?smile:smile*b.smile/.88,open:channel(3),asymmetry:channel(4),blink}
  return {faceControl,breathe,reach,contact,close,pickup,bendIn,resolve,turn,pitch}
}

/** Measured hand-to-handle frame in metres. The four fingers do NOT use
 * equal rotations: their proximal and distal lengths differ. */
export const handle={radius:.0122, x:.037, z:.077}
function gripPose(s:Actor,t:number,close:number):Pose{
  const out:Pose={}
  const easeOut=ramp(t,2.82,3.59)
  const base=(1-easeOut)*(.23+.12*hump(t,1.39,2.35))
  const closure=[.932,1.083,1.026,.736]
  for(const [i,key] of ['index','middle','ring','pinky'].entries()){
    const a=mix(base,closure[i],ramp(t,4.24-i*.009,4.52+.01*i))*(.88+.04*i)
    out[key+'R']={rotation:[0,0,.84*a]}
    out[key+'MidR']={rotation:[0,0,1.33*a]}
    out[key+'EndR']={rotation:[0,0,.69*a]}
  }
  out.thumbR={rotation:[-.03*easeOut,.2*easeOut,easeOut*mix(.965,.53,close)]}
  out.thumbMidR={rotation:[.03*easeOut,-.22*easeOut,easeOut*mix(-.24,-.13,close)]}
  return out
}
const position=(v:Vector3)=>v.toArray() as V
const rot=(x:number,y=0,z=0)=>({rotation:[x,y,z] as V})
/** In model coordinates. Translate and rotate the entire set, not the rig
 * alone. IK solutions use real segment lengths and fail on unreachable goals. */
export function solveActing(s:Actor,t:number,b:Blocking07=defaultBlocking){
  const {faceControl,breathe,reach,contact,close,pickup,bendIn,resolve,turn,pitch}=performanceAt(t,b)
  const lamp=lampAt(t,b)
  const brace=hump(t,4.22,5.22)*b.effort
  const sway=.012*sin(1.62*t)-.039*bendIn-.018*pickup+.015*resolve
  const lean=.168*bendIn+.034*hump(t,.66,1.94)-.052*pickup+.014*breathe
  const twist=-.136*bendIn-.038*pickup+.04*sin(1.95*t)
  const roll=.079*bendIn+.024*brace+.013*sin(1.75*t)
  const h=s.anchors.hips[1]-.015-.049*bendIn-.017*brace+.0022*breathe
  const hip=v(sway,h,-.013-.031*bendIn+.013*pickup)
  const hq=xyz(.35*lean,.17*twist,.23*roll)
  const p:Pose={
    hips:{position:position(hip),rotation:angles(hq)},
    spine:rot(.32*lean,.33*twist,.35*roll),
    chest:rot(.33*lean,.5*twist,.42*roll),
    neck:rot(.37*pitch-.24*lean,.35*turn,-.31*roll),
    head:rot(.63*pitch-.68*lean,.65*turn-twist,-.64*roll+.057*hump(t,1.26,2.65)-.055*hump(t,6.45,7.48)),
    clavicleR:rot(0,.045*reach+.07*bendIn,-.056*pickup+.06*brace-.019*breathe),
    clavicleL:rot(.04*pickup,.035*reach,.009*breathe-.021*resolve),
    armL:rot(.1+.18*reach-.29*pickup,-.04,.087+.10*bendIn+.043*pickup),
    elbowL:rot(-.23-.11*brace-.15*pickup),
    handL:rot(-.055,-.068,-.048),
    ...fingers(s,'L',.26+.14*brace+.21*hump(t,1.54,2.46)-.085*resolve),
    ...gripPose(s,t,close),
  }
  // Retracted belt tail: torso acceleration, delayed recoil, then small wind.
  p.drape=rot(-.185-.18*bendIn-.064*hump(t,5.21,5.93)+.048*sin(5*t),
    .048*sin(3.8*t),.046*sin(3.23*t-.6))
  function d(one:string,two:string){return dif(vec(s.anchors[one]),vec(s.anchors[two]))}
  for(const n of ['L','R']){
    const sign=n==='L'?1:-1
    const foot=v(.127*sign,s.anchors['foot'+n][1],-.06*sign)
    const leg=bend(d('shin'+n,'thigh'+n),d('foot'+n,'shin'+n),
      sum(hip,rotate(d('thigh'+n,'hips'),hq)),foot,v(sign*.18,0,1))
    if(leg.miss>.0001)throw new Error('Unreachable sole at '+t)
    p['thigh'+n]={rotation:angles(relative(hq,leg.q1))}
    p['shin'+n]={rotation:angles(relative(leg.q1,leg.q2))}
    p['foot'+n]={rotation:angles(relative(leg.q2,xyz(0,.092*sign,0)))}
  }
  const fk=localTransforms(s,p)
  const arm=new Vector3().setFromMatrixPosition(fk.get('armR')!)
  const clav=new Quaternion().setFromRotationMatrix(fk.get('clavicleR')!)
  const handQ=xyz(-pi/2)
  const goal=v(lamp[0]-handle.x-.069*(1-contact),lamp[1]-.025+.011*(1-contact),lamp[2]-handle.z)
  const armSolve=bend(d('elbowR','armR'),d('handR','elbowR'),arm,goal,v(-.66,-.79,-.75))
  if(armSolve.miss>.0001&&reach>.98)throw new Error('Unreachable handle at '+t+' : '+armSolve.miss)
  // Release the idle arm into the reach, lifting elbow before extending the wrist.
  const anticipation=hump(t,2.48,3.35)
  const r=xyz(.07+.17*anticipation-.152*hump(t,1.06,2.3),.014,
    -.073-.204*hump(t,3.09,3.84))
  const e=xyz(-.244-.19*anticipation-.22*hump(t,1.1,2.01))
  const w=xyz(-.051,.06,.024)
  p.armR={rotation:angles(r.slerp(relative(clav,armSolve.q1),reach))}
  p.elbowR={rotation:angles(e.slerp(relative(armSolve.q1,armSolve.q2),reach))}
  p.handR={rotation:angles(w.slerp(relative(armSolve.q2,handQ),reach))}
  // Eyes lead the turn and settle on object in hand; final glance up to answer.
  const read=ramp(t,2.3,2.45)-ramp(t,4.85,5.13)
  const yaw=curve([[0,.37],[.37,.36],[.47,.27],[.63,.27],[.711,b.signalYaw-.09],
    [.88,b.signalYaw],[1.54,b.signalYaw],[1.64,b.signalYaw+.123],[1.93,b.signalYaw+.123],
    [2.05,b.signalYaw],[5.15,b.signalYaw],[6.19,b.signalYaw+.036],[6.267,b.signalYaw-.019],[6.37,b.signalYaw]],t)
  const horizon=v(11*Math.tan(yaw),1.85+1.46*hump(t,.64,1.56)+.39*hump(t,6.23,6.92),11)
  const eye=new Vector3().setFromMatrixPosition(fk.get('eyeR')!)
  const gaze=eye.add(horizon.sub(eye).normalize().lerp(vec(lamp).sub(eye).normalize(),read).normalize().multiplyScalar(mix(11,.7,read)))
  const control={...faceControl,gaze:position(gaze)}
  const pose={...p,...face(s,control,p)}
  for(const [k,c] of Object.entries(pose))if(c.rotation&&constrain(s,k,c.rotation).some((x,i)=>Math.abs(x-c.rotation![i])>1e-6))
    throw new Error('Joint limit '+k+' @ '+t+' : '+c.rotation)
  return {pose,lamp,control}
}
function fit(tr:Track,epsilon:number) {
  const k=tr.keys
  const retained=new Set([0,k.length-1]),stack=[[0,k.length-1]]
  while(stack.length){
    const [i,j]=stack.pop()!
    let d=epsilon,m=-1
    for(let n=i+1;n<j;n++){
      const w=(k[n].time-k[i].time)/(k[j].time-k[i].time)
      for(let a=0;a<3;a++){
        const delta=Math.abs(mix(k[i].value[a],k[j].value[a],w)-k[n].value[a])
        if(delta>d){d=delta;m=n}
      }
    }
    if(m>i){retained.add(m);stack.push([i,m],[m,j])}
  }
  return {...tr,keys:k.filter((_,i)=>retained.has(i))}
}
export function act07(s:Actor,settings:Partial<Blocking07>={}):Clip{
  const b={...defaultBlocking,...settings}
  const body:[number,Pose][]=[],light:Key[]=[]
  for(let i=0;i<=480;i++){
    const time=i/60,{pose,lamp}=solveActing(s,time,b)
    body.push([time,pose]);light.push({time,value:lamp.map(p=>+p.toFixed(6)) as V})
  }
  const dense=tracks(s,body,'linear')
  const tr=dense.map(k=>fit(k,k.channel==='position'?.000015:
    /\.(armR|elbowR|handR|thigh.|foot.|shin.|clavicleR|chest|spine|hips)$/.test(k.target)?.000064:.00036))
  tr.push(fit({target:'signal_lamp',channel:'position',interpolation:'linear',keys:light},.000018))
  return enhanceClip(s,{id:'beacon07',name:'Answer from shore',loop:false,duration:8,tracks:tr})
}
