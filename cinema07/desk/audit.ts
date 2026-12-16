/**
 * Measurements on played-back channels, not authored IK goals.
 * Support is a segment-weighted balance hint, not a force measurement.
 */
import { Vector3 } from 'three'
import { localTransforms, type Actor, type Pose } from '../../rig05'
import { sampleTrack, type Clip, type V } from '../../animation/runtime'
import { skinProbe } from '../acting/probe'
import { brassBell, beats, concierge, lowest, pressClip, type Press } from './press'

type Point=[number,number]
const cross=(a:Point,b:Point,c:Point)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])
/** Signed edge clearance on the common ground plane; positive inside. */
export function supportMargin(feet:Point[],point:Point){
  const sorted=feet.slice().sort(([x,z],[u,v])=>x-u||z-v)
  const side=(order:Point[])=>{
    const out:Point[]=[]
    for(const p of order) {
      while(out.length>1&&cross(out[out.length-2],out[out.length-1],p)<=0)out.pop()
      out.push(p)
    }
    return out.slice(0,-1)
  }
  const hull=side(sorted).concat(side(sorted.reverse()))
  if(hull.length<3)throw Error('Need a nondegenerate stance polygon')
  return Math.min(...hull.map((p,i)=>{
    const q=hull[(i+1)%hull.length]
    return cross(p,q,point)/Math.hypot(p[0]-q[0],p[1]-q[1])
  }))
}

export function samplePress(a:Actor,c:Clip,t:number){
  const pose:Pose={}
  let button:V|undefined
  for(const tr of c.tracks){
    if(tr.target==='plunger'&&tr.channel==='position')button=sampleTrack(tr,t)
    else if(tr.target.startsWith(a.id+'.')&&(tr.channel==='rotation'||tr.channel==='position')){
      const id=tr.target.slice(a.id.length+1)
      ;(pose[id]??={})[tr.channel]=sampleTrack(tr,t)
    }
  }
  if(!button)throw Error('Missing spring animation')
  return {pose,button}
}

const at=(p:number[],i:number):V=>[p[i],p[i+1],p[i+2]]
const distance=(a:V,b:V)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2])
export function measurePress(a:Actor,c:Clip,b:Press=brassBell,hz=60) {
  if(!Number.isInteger(hz)||hz<10||hz>120)throw RangeError('Measure from 10 to 120 samples/s')
  const parts=a.parts.filter(o=>o.id.includes('.sole')||o.side==='R'&&['index','thumb','middle','ring','pinky','hand','arm','armRoll'].includes(o.region))
  const startFeet=new Map<string,number[]>()
  const rows=[]
  let last:V|undefined
  for(let i=0;i<=c.duration*hz;i++){
    const time=i/hz
    const {pose,button}=samplePress(a,c,time)
    const fk=localTransforms(a,pose)
    const joint=(name:string)=>new Vector3().setFromMatrixPosition(fk.get(name)!)
    const skin=skinProbe(a,pose,parts)
    const soles=skin.filter(o=>o.id.includes('.sole'))
    if(soles.length!==2)throw Error('Expected two shoes')
    const footprint:Point[]=[]
    let slip=0,yError=0
    for(const {id,xyz} of soles){
      const rest=startFeet.get(id)??xyz
      if(i===0)startFeet.set(id,xyz)
      yError=Math.max(yError,Math.abs(lowest(xyz)[1]))
      for(let j=0;j<xyz.length;j+=3)if(Math.abs(rest[j+1])<.0001){
        footprint.push([xyz[j],xyz[j+2]])
        slip=Math.max(slip,Math.hypot(rest[j]-xyz[j],rest[j+2]-xyz[j+2]))
      }
    }
    const pad=lowest(skin.find(o=>o.region==='index')!.xyz)
    const contact=time>=beats.touch&&time<=beats.release
    let otherClearance=Infinity,standClearance=Infinity,capGap=Infinity
    for(const o of skin)if(!o.id.includes('.sole')){
      for(let j=0;j<o.xyz.length;j+=3) {
        const [x,y,z]=at(o.xyz,j)
        const radius=Math.hypot(x-button[0],z-button[2])
        if(o.region!=='index')otherClearance=Math.min(otherClearance,Math.max(radius-.018,y-button[1]))
        if(radius<=.018)capGap=Math.min(capGap,y-button[1])
        standClearance=Math.min(standClearance,Math.max(y-b.top[1]+.041,radius-.063),Math.max(y-b.top[1]+.123,radius-.17))
      }
    }
    // Deliberately simple proportions (tenths of total weight); projected not kinetic.
    const centre=joint('hips').multiplyScalar(.29).addScaledVector(joint('chest'),.275).addScaledVector(joint('head'),.095)
    for(const side of ['L','R'])
      centre.addScaledVector(joint('shin'+side),.09).addScaledVector(joint('foot'+side),.03)
        .addScaledVector(joint('elbow'+side),.03).addScaledVector(joint('hand'+side),.02)
    const gazeError=Math.max(...['eyeL','eyeR'].map(n=>new Vector3(0,0,1).transformDirection(fk.get(n)!)
      .angleTo(new Vector3(...button).sub(joint(n)))*180/Math.PI))
    const wrist=joint('handR').toArray() as V
    rows.push({time,travel:b.top[1]-button[1],padGap:pad[1]-button[1],contact,
      padError:distance(pad,button),otherClearance,standClearance,capGap:Number.isFinite(capGap)?capGap:null,
      yError,slip,margin:supportMargin(footprint,[centre.x,centre.z]),centre:centre.toArray(),
      wristSpeed:last?distance(wrist,last)*hz:0,armLength:joint('handR').distanceTo(joint('elbowR')),
      flex:pose.middleMidR.rotation![2],hipX:joint('hips').x,gazeError,
      drop:joint('hips').y,secondary:pose.drape.rotation![0]})
    last=wrist
  }
  const marked=rows.filter(k=>k.contact)
  const range=(n:number[])=>[Math.min(...n),Math.max(...n)]
  return {hz,n:rows.length,contactSamples:marked.length,
    metrics:{yError:Math.max(...rows.map(o=>o.yError)),slip:Math.max(...rows.map(o=>o.slip)),
      supportMargin:range(rows.map(o=>o.margin)), lateralShift:range(rows.map(o=>o.centre[0])),
      strikeError:Math.max(...marked.map(o=>o.padError)),stroke:Math.max(...rows.map(o=>o.travel)),
      maxEyeMissDegrees:Math.max(...marked.map(o=>o.gazeError)),
      otherClearance:Math.min(...rows.map(o=>o.otherClearance)),standClearance:Math.min(...rows.map(o=>o.standClearance)),
      minCapGap:Math.min(...rows.map(o=>o.capGap??Infinity)),
      hipX:range(rows.map(o=>o.hipX)),hipY:range(rows.map(o=>o.drop)),
      armLength:range(rows.map(o=>o.armLength)),middleFlexRadians:range(rows.map(o=>o.flex)),
      sash:range(rows.map(o=>o.secondary)),maxWristSpeed:Math.max(...rows.map(o=>o.wristSpeed))},
    units:'m, s, rad except as noted; sample clock includes endpoint',
    limits:'Vertex probes and simple conservative button, desk and dome envelopes; not continuous collision, cloth or force validation. Projected stance uses authored approximate body weights.',
    rows}
}
if(import.meta.main) {
  const actor=concierge()
  const {rows,...result}=measurePress(actor,pressClip(actor),brassBell,120)
  console.log(JSON.stringify(result,null,2))
}
