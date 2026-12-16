/**
 * Editable desk study. Local metres in the performer's rest frame (+Y up, +Z front).
 * The key is a mesh-to-surface constraint: the moving button is under the lowest
 * skinned index pad vertex, not under a surrogate point on the wrist.
 */
import { tailor } from './tailor'
import { Quaternion, Vector3 } from 'three'
import { bindSailor, enhanceClip, face, fingers, localTransforms, tracks, type Actor, type Pose } from '../../rig05'
import { angles, bend, curve, dif, mix, ramp, relative, rotate, sum, v, vec, xyz } from '../../motion05/curves'
import type { Animation, Clip, V } from '../../animation/runtime'
import { makeActor07, type Actor07Options } from '../identity'
import { skinProbe } from '../acting/probe'

export const ivoRecipe: Actor07Options = {
  id: 'ivo', identity: -.35, height: 1.777, build: -.29,
  hipWidth: .985, shoulderWidth: .99, legRatio: 1.012,
  muscles: { calf: .05, deltoid: -.16, forearm: -.08 },
  hair: 'sweep', hairColor: [.046,.022,.019],
  skin: [.487,.229,.125], iris: [.067,.168,.137],
  cheekDepth: .36, tipProjection: .14, jawWidth: .32, wardrobe: 'harbour'
}

export function concierge(overrides:Actor07Options={}) {
  const source=tailor(makeActor07({...ivoRecipe,...overrides}))
  const swatches: Record<string,V> = {
    indigo: [.026,.100,.116], linen: [.86,.773,.598], cuff: [.59,.496,.346],
    piping: [.568,.325,.114], canvas: [.048,.049,.062], turnup: [.061,.064,.075],
    neckcloth: [.445,.064,.038], sash: [.209,.023,.021], leather: [.102,.049,.028]
  }
  for(const {op,args} of source.commands) {
    const key=String(args.id).split('.').pop()!
    if(op==='upsert_material' && Object.hasOwn(swatches,key))args.base_color=[...swatches[key],1]
    args.name='Ivo / '+(key===source.id?'desk concierge':key)
  }
  return bindSailor(source)
}

export type Press = { top: V; travel: number; aim: V; brace: number }
export const brassBell: Press = {top:[-.357,1.077,.463], travel:.018, aim:[-.3,1.68,3.2], brace:1}
export const beats={look:.13, reach:.3, station:.93, touch:1, press:1.1, rebound:1.2, release:1.3, end:2} as const
const rot=(x:number,y=0,z=0)=>({rotation:[x,y,z] as V})
const coord=(p:Vector3)=>p.toArray() as V
const pulse=(t:number,start:number,peak:number,end:number)=>ramp(t,start,peak)-ramp(t,peak,end)

/** Project a deformed mesh onto the contact normal. Can also measure a shoe or palm. */
export function lowest(positions:number[]):V {
  if(positions.length<3||positions.length%3!==0||!positions.every(Number.isFinite))
    throw RangeError('Expected finite xyz triplets')
  let at=0
  for(let i=3;i<positions.length;i+=3)if(positions[i+1]<positions[at+1])at=i
  return [positions[at],positions[at+1],positions[at+2]]
}

export function pressMotion(s:Actor, settings:Press=brassBell) {
  const {top,travel,aim,brace}=settings
  if(!top.every(Number.isFinite)||!aim.every(Number.isFinite)||!(travel>=.004&&travel<=.02&&brace>=.5&&brace<=1.2))
    throw RangeError('Expected finite targets, 4..20 mm travel, brace 0.5..1.2')
  const index=s.parts.find(o=>o.side==='R'&&o.region==='index')
  if(!index)throw Error('Press requires skinned right index finger')
  const delta=(end:string,start:string)=>dif(vec(s.anchors[end]),vec(s.anchors[start]))
  // Freeze only the extended fingertip shape during the press. Other digits can follow.
  const digits:Pose={indexR:rot(-.21,0,-.18),indexMidR:rot(0,0,.17),indexEndR:rot(0,0,.12)}
  const wristQ=xyz(-.61,-.055,-.092)
  const restSkin=skinProbe(s,digits,[index])[0].xyz
  const pad=coord(rotate(dif(vec(lowestRelative()),vec(s.anchors.handR)),wristQ))
  function lowestRelative():V{
    let h=Infinity, p:V=[0,0,0]
    for(let i=0;i<restSkin.length;i+=3){
      const at=restSkin.slice(i,i+3) as V
      const y=rotate(vec(at),wristQ).y
      if(y<h){p=at;h=y}
    }
    return p
  }

  return (t:number)=>{
    if(!(t>=0&&t<=beats.end))throw RangeError('Desk take runs from 0 to 2 s')
    const key=ramp(t,beats.touch,beats.press)-ramp(t,beats.rebound,beats.release)
    const button:V=[top[0],top[1]-travel*key,top[2]]
    const breath=Math.sin(3.4*t)
    const align=ramp(t,beats.reach,.81)-ramp(t,1.51,2)
    const engage=ramp(t,.243,.54)-ramp(t,1.73,2)
    const gather=ramp(t,.24,.91)-ramp(t,1.38,2.03)
    const prepare=pulse(t,.135,.335,.615)
    const load=brace*(.87*gather+.13*pulse(t,.918,1.16,1.45))
    const look=ramp(t,.216,.68)-ramp(t,1.39,1.875)
    const glance=ramp(t,beats.look,.38)-ramp(t,1.29,1.586)
    const send=pulse(t,1.48,1.82,2.4)
    const y=s.anchors.hips[1]-.016-.031*load+.002*breath
    const hip=v(.008-.060*load+.009*prepare,y,-.008+.019*load)
    const tilt=.166*load+.006*breath
    const twist=-.102*load
    const roll=.058*load-.023*prepare
    const root=xyz(tilt*.31,twist*.23,roll*.26)
    const p:Pose={
      hips:{position:coord(hip),rotation:angles(root)},
      spine:rot(.36*tilt,.34*twist,.39*roll),chest:rot(.33*tilt,.43*twist,.35*roll),
      neck:rot(.205*look,-.174*look,-roll*.38),
      head:rot(.395*look-.032*send-.013,-.313*look-.06,-.61*roll+.057*send),
      clavicleR:rot(.035*prepare,.112*gather,-.08*align+.034*prepare),
      clavicleL:rot(-.04*load,.028*load,-.014*breath),
      armL:rot(.075+.181*load,-.03,.078+.107*load),
      elbowL:rot(-.215-.086*load),handL:rot(-.078,-.04,-.035),
      drape:rot(-.158-.168*(ramp(t,.36,.97)-ramp(t,1.45,2))+.026*Math.sin(9*t),-.054*load,.069*send),
      ...fingers(s,'L',.24+.08*load,.13),...fingers(s,'R',.195+.583*gather+.041*key,-.078)
    }
    p.thumbR=rot(.084,-.138,.27*align)
    for(const [name,value] of Object.entries(digits))
      p[name]=rot(...value.rotation!.map((r,j)=>mix(p[name].rotation![j],r,align)) as V)
    // Contrapposto: plant both ankles and compensate for hips and shin in shoe orientation.
    for(const side of ['L','R']){
      const sign=side==='L'?1:-1
      const foot=v(.137*sign,s.anchors['foot'+side][1],-.081*sign)
      const leg=bend(delta('shin'+side,'thigh'+side),delta('foot'+side,'shin'+side),
        sum(hip,rotate(delta('thigh'+side,'hips'),root)),foot,v(.22*sign,0,1))
      if(leg.miss>.00001)throw Error('Unreachable ankle at '+t)
      p['thigh'+side]={rotation:angles(relative(root,leg.q1))}
      p['shin'+side]={rotation:angles(relative(leg.q1,leg.q2))}
      p['foot'+side]={rotation:angles(relative(leg.q2,xyz(0,.12*sign,0)))}
    }
    const fk=localTransforms(s,p)
    const shoulder=new Vector3().setFromMatrixPosition(fk.get('armR')!)
    const parent=new Quaternion().setFromRotationMatrix(fk.get('clavicleR')!)
    const lift=curve([[0,.051],[.55,.073],[.82,.056],[1,0],[1.3,0],[1.5,.079],[2,.024]],t)
    // Clear the lip before crossing the plinth; lead with the wrist on the return.
    const wrist=dif(vec(button),vec(pad)).add(v(0,lift,0))
    const across=ramp(t,.457,.849)-ramp(t,1.486,1.816)
    const high=ramp(t,.286,.719)-ramp(t,1.617,2)
    wrist.x=mix(-.33-.064*high,wrist.x,across)
    wrist.y=mix(.942,wrist.y,high)
    wrist.z=mix(.092,wrist.z,across)
    const arm=bend(delta('elbowR','armR'),delta('handR','elbowR'),shoulder,wrist,v(-.546,-.812,-.76))
    if(engage>.98&&arm.miss>.00001)throw Error('Reblock out-of-range button at '+t)
    p.armR={rotation:angles(xyz(.035+.161*prepare-.062*send,0,-.083-.16*pulse(t,.26,.55,.89)).slerp(relative(parent,arm.q1),engage))}
    p.elbowR={rotation:angles(xyz(-.21-.31*prepare-.17*send).slerp(relative(arm.q1,arm.q2),engage))}
    p.handR={rotation:angles(xyz(-.065,.07,.042).slerp(relative(arm.q2,wristQ),engage))}
    // Eyes find the object ahead of the head; attention returns to guest during release.
    const eye=new Vector3().setFromMatrixPosition(fk.get('eyeR')!)
    const axis=dif(vec(aim),eye).normalize().lerp(dif(vec(button),eye).normalize(),glance).normalize()
    const gaze=coord(eye.addScaledVector(axis,mix(3,dif(vec(button),eye).length(),glance)))
    Object.assign(p,face(s,{gaze,brow:.07-.28*gather+.35*send,smile:.088+.46*send,open:.024+.075*send,
      blink:pulse(t,1.362,1.426,1.534),asymmetry:.21},p))
    return {pose:p,button}
  }
}

export function pressClip(actor:Actor,settings:Press=brassBell):Clip{
  const sample=pressMotion(actor,settings)
  const keys:[number,Pose][]=[]
  const button:{time:number;value:V}[]=[]
  for(let i=0;i<=120;i++) {
    const t=i/60,{pose,button:point}=sample(t)
    keys.push([t,pose])
    button.push({time:t,value:point})
  }
  const channels=tracks(actor,keys,'linear')
  channels.push({target:'plunger',channel:'position',interpolation:'linear',keys:button})
  return enhanceClip(actor,{id:'reception',name:'Desk call',loop:false,duration:2,tracks:channels})
}

export function take(actor:Actor,settings:Press=brassBell):Animation {
  const clip=pressClip(actor,settings)
  return {version:1,active:clip.id,rigs:[actor.rig],clips:[clip]}
}
