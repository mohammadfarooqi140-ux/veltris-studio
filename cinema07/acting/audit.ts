/** Post-bake check on interpolated tracks, not the authoring IK. */
import {strict as assert} from 'node:assert'
import {createHash} from 'node:crypto'
import {join} from 'node:path'
import {writeFileSync,mkdirSync} from 'node:fs'
import {sampleTrack,type V,type Clip} from '../../animation/runtime'
import {localTransforms,type Pose,type Actor} from '../../rig05'
import {Vector3} from 'three'
import {remy,skinProbe,digits} from './probe'
import {actingPlan,handle,defaultBlocking, type Blocking07} from './index'
const metric=(x:number)=>+x.toFixed(6)
type Extent={min:number,max:number,tmin:number,tmax:number}
function span():Extent{return {min:Infinity,max:-Infinity,tmin:0,tmax:0}}
function observe(e:Extent,x:number,t:number){
  if(x<e.min){e.min=x;e.tmin=t}
  if(x>e.max){e.max=x;e.tmax=t}
}
function format(e:Extent){return {min:metric(e.min),atMin:metric(e.tmin),max:metric(e.max),atMax:metric(e.tmax)}}
/** Closest projected point to cylinder axis over complete triangles. */
function handleGap(xyz:number[],faces:number[][],lamp:V){
  let min=Infinity
  for(const tri of faces){
    const ia=tri[0]*3,ib=tri[1]*3,ic=tri[2]*3
    let inside=0,distance=Infinity
    for(let j=0;j<3;j++){
      const a=j===0?ia:j===1?ib:ic,b=j===0?ib:j===1?ic:ia
      const x=xyz[a]-lamp[0],z=xyz[a+2]-lamp[2],dx=xyz[b]-xyz[a],dz=xyz[b+2]-xyz[a+2]
      const cross=x*dz-dx*z
      inside+=Math.sign(cross)
      const k=Math.max(0,Math.min(1,-(x*dx+z*dz)/(dx*dx+dz*dz||1)))
      const d=(x+k*dx)**2+(z+k*dz)**2
      distance=Math.min(d,distance)
    }
    if(Math.abs(inside)===3)return -handle.radius
    min=Math.min(min,distance)
  }
  return Math.sqrt(min)-handle.radius
}
export function sampleActing(actor:Actor,clip:Clip,t:number){
  const pose:Pose={}
  let lamp:V|undefined
  for(const tr of clip.tracks){
    if(tr.target.startsWith(actor.id+'.')&&(tr.channel==='rotation'||tr.channel==='position')){
      const key=tr.target.slice(actor.id.length+1)
      ;(pose[key]??={})[tr.channel]=sampleTrack(tr,t)
    } else if(tr.target==='signal_lamp'&&tr.channel==='position')lamp=sampleTrack(tr,t)
  }
  if(!lamp)throw Error('Missing sampled lamp transform')
  return {pose,lamp}
}
export function auditTake(s:Actor,clip:Clip,b:Blocking07=defaultBlocking,hz=60){
  assert(Number.isInteger(hz)&&hz>=12&&hz<=120)
  const partFaces=new Map(s.commands.filter(c=>c.op==='create_mesh').map(c=>[c.args.id as string,c.args.faces as number[][]]))
  const right=new Set(s.parts.filter(p=>p.side==='R'&&digits.includes(p.region)).map(p=>p.id))
  const parts=s.parts.filter(p=>right.has(p.id)||['torso','drape','leg','sash','armRoll','arm','boot','hand'].includes(p.region))
  const sole=span(),footDrift=span(),handleClosure=span(),handDrift=span(),lampClearance=span(),postClearance=span()
  const sleeveClearance=span(),hipX=span(),elbowDistance=span(),headLift=span(),speed=span()
  const digitsGap=Object.fromEntries(digits.map(k=>[k,span()]))
  const feet:Record<string,number[]>={}
  const sample:{time:number,eye:V,lamp:V,hand:V,soleGap:number}[]=[]
  let last:V|undefined
  for(let i=0;i<=8*hz;i++){
    const time=i/hz,{pose,lamp}=sampleActing(s,clip,time),skin=skinProbe(s,pose,parts)
    const fk=localTransforms(s,pose)
    function anchor(name:string){return new Vector3().setFromMatrixPosition(fk.get(name)!).toArray() as V}
    const eye=anchor('eyeL'),hand=anchor('handR')
    if(last)observe(speed,Math.hypot(hand[0]-last[0],hand[1]-last[1],hand[2]-last[2])*hz,time)
    last=hand
    observe(elbowDistance,Math.hypot(...anchor('elbowR').map((x,j)=>x-hand[j])),time)
    observe(hipX,anchor('hips')[0],time)
    observe(headLift,eye[1],time)
    let low=Infinity,grip=Infinity,other=Infinity,support=Infinity,sleeve=Infinity
    for(const o of skin){
      const p=o.xyz
      if(o.id.includes('.sole')){
        const ref=(feet[o.id]??=p)
        for(let j=0;j<p.length;j+=3){
          low=Math.min(low,p[j+1])
          observe(footDrift,Math.hypot(p[j]-ref[j],p[j+2]-ref[j+2]),time)
        }
      }
      if(right.has(o.id)){
        const d=handleGap(p,partFaces.get(o.id)!,lamp)
        grip=Math.min(grip,d)
        observe(digitsGap[o.region],d,time)
      }
      // Conservative finite-cylinder shells for the stand, the lamp
      // body, and the two handle straps. This is a vertex audit, not CCD.
      for(let k=0;k<p.length;k+=3){
        const x=p[k]-lamp[0],y=p[k+1]-lamp[1],z=p[k+2]-lamp[2]
        const dx=p[k]-b.rest[0]-.139,dz=p[k+2]-b.rest[2]
        const post=Math.max(Math.hypot(dx,dz)-.125,p[k+1]-(b.rest[1]-.19))
        const body=Math.max(Math.hypot(x-.139,z)-.08,Math.abs(y+.022)-.168)
        const bars=Math.max(Math.abs(x-.05)-.059,Math.abs(Math.abs(y)-.1)-.016,Math.abs(z)-.015)
        support=Math.min(support,post)
        other=Math.min(other,body,bars)
        if(!right.has(o.id))sleeve=Math.min(sleeve,Math.max(Math.hypot(x,z)-.014,Math.abs(y)-.10),body,bars,post)
      }
    }
    observe(sole,low,time)
    observe(lampClearance,other,time)
    observe(postClearance,support,time)
    observe(sleeveClearance,sleeve,time)
    if(time>=4.25){
      observe(handleClosure,grip,time)
      const c=new Vector3(handle.x,-handle.z,.025).applyMatrix4(fk.get('handR')!)
      observe(handDrift,c.distanceTo(new Vector3(...lamp)),time)
    }
    if(!(i%hz)||time===4.25||time===4.75)sample.push({time,eye,lamp,hand,soleGap:low})
  }
  return {hz,n:8*hz+1,actor:s.id,sha256:createHash('sha256').update(JSON.stringify(clip)).digest('hex'),
    unit:'m unless noted; times in s',channels:clip.tracks.length,keys:clip.tracks.reduce((n,k)=>n+k.keys.length,0),
    bounds:Object.fromEntries(Object.entries({sole,footDrift,handleClosure,handDrift,lampClearance,postClearance,
      sleeveClearance,hipX,elbowDistance,headLift,wristSpeedMps:speed}).map(([k,v])=>[k,format(v)])),
    handleMinima:Object.fromEntries(Object.entries(digitsGap).map(([k,v])=>[k,{min:metric(v.min),time:metric(v.tmin)}])),
    sample,limits:'Cylindrical handle vs projected triangles, conservative prop shells vs skin vertices; no self-collision or force solver. Drift is displacement from the initial stance.'}
}
if(import.meta.main){
  const s=remy(),plan=actingPlan(s)
  const result=auditTake(s,plan.clip,defaultBlocking,120)
  console.log(JSON.stringify({...result,sample:undefined},null,2))
  if(Bun.argv.includes('--record')){
    const path=join(import.meta.dir,'evidence')
    mkdirSync(path,{recursive:true})
    writeFileSync(join(path,'contacts.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'})
  }
}
