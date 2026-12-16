import assert from 'node:assert/strict'
import {Vector3,Matrix4,Euler,Quaternion} from 'three'
import type {Scene,Vector} from '../app/contracts'
import {animationOf,animateScene} from '../animation/runtime'
import {SpatialIndex} from '../world/spatial'
import {bakePhysics05,applyPhysics05} from '../physics05'
import {harbour05 as h,sampleHarbour05} from './index'
import {hash} from './native'
export function metrics(data:number[]){
  assert(data.length>0&&data.every(Number.isFinite),'Expected finite measurements')
  const sorted=data.slice().sort((a,b)=>a-b),pick=(f:number)=>+sorted[Math.max(0,Math.ceil(f*data.length)-1)].toFixed(6)
  return {count:sorted.length,min:pick(0),median:pick(.5),p95:pick(.95),max:pick(1)}
}
const r=(x:number)=>+x.toFixed(6)
export function checkPose(packet:Scene){
  const obj=new Map(packet.objects.map(o=>[o.id,o])),mesh=new Map(packet.meshes.map(m=>[m.id,m])),mat=new Map<string,Matrix4>()
  function matrix(id:string):Matrix4{
    if(mat.has(id))return mat.get(id)!
    const item=obj.get(id);assert(item,'Missing '+id)
    const {position,rotation,scale}=item.transform
    const local=new Matrix4().compose(new Vector3(...position),new Quaternion().setFromEuler(new Euler(...rotation,'XYZ')),new Vector3(...scale))
    if(item.parent_id)local.premultiply(matrix(item.parent_id))
    mat.set(id,local);return local
  }
  const at=(id:string)=>new Vector3().setFromMatrixPosition(matrix(id))
  const cargo=at(h.cargo.id)
  const foot=(side:string)=>{
    const id='sailor.geo.sole'+side,m=matrix(id)
    const pts=mesh.get(obj.get(id)!.mesh_id!)!.positions,p=new Vector3()
    let low=Infinity, x=0,z=0
    for(let j=0;j<pts.length;j+=3){p.fromArray(pts,j).applyMatrix4(m);low=Math.min(low,p.y);x+=p.x;z+=p.z}
    return {low:r(low),x:r(x*3/pts.length),z:r(z*3/pts.length)}
  }
  const grip=(side:string)=>{
    const p=at('sailor.grip'+side).applyMatrix4(matrix(h.cargo.id).clone().invert())
    const delta=p.toArray().map((x,i)=>Math.abs(x)-h.cargo.size[i]/2)
    return r(Math.min(0,Math.max(...delta))+Math.hypot(...delta.map(x=>Math.max(0,x))))
  }
  const skinClearance=(side:string)=>{
    const inv=matrix(h.cargo.id).clone().invert()
    const p=new Vector3()
    let min=Infinity,table=Infinity
    for(const part of ['palm','thumb','index','middle','ring','pinky','trousers']){
      const id='sailor.geo.'+part+side,m=matrix(id)
      const pts=mesh.get(obj.get(id)!.mesh_id!)!.positions
      for(let j=0;j<pts.length;j+=3){
        p.fromArray(pts,j).applyMatrix4(m)
        table=Math.min(table,Math.max(Math.abs(p.x-.15)-.935,Math.abs(p.y-.591)-.029,Math.abs(p.z-.512)-.194))
        if(part==='trousers')continue
        p.applyMatrix4(inv)
        min=Math.min(min,Math.max(Math.abs(p.x)-.2,Math.abs(p.y)-.17,Math.abs(p.z)-.152))
      }
    }
    return {min:r(min),table:r(table)}
  }
  return {hands:[skinClearance('L'),skinClearance('R')],feet:[foot('R'),foot('L')],grip:[grip('R'),grip('L')],cargo:cargo.toArray().map(r),
    hull:at(h.boat.id).toArray().map(r),camera:at(h.action.camera).toArray().map(r),head:at('sailor.head').toArray().map(r)}
}

export function audit(source:Scene){
  const unmodified=hash(JSON.stringify(source))
  const ms=()=>performance.now()
  const begin=ms(),idx=new SpatialIndex(source)
  const indexingMs=r(ms()-begin)
  const views=[[-.45,1,0],[-3.2,1,-.9],[6,1,4],[10,1,12],[-.45,1,0]].map(c=>{
    const t=ms(),region=idx.region(c as Vector,6,2.75)
    return {center:c,elapsedMs:r(ms()-t),...region.stats}
  })
  assert.equal(views[0].triangles,views[4].triangles)
  const rig=animationOf(source)!.rigs[0]
  const targets=new Map(rig.skins.map(s=>[s.target,source.objects.find(o=>o.id===s.target)!.mesh_id!]))
  const heights=source.meshes.filter(m=>[...targets.values()].includes(m.id)).flatMap(m=>m.positions.filter((_,i)=>i%3===1))
  const restHeightM=metrics(heights)
  const t0=ms(),cache=bakePhysics05({profile:'Eco',wind:5}),bakeMs=r(ms()-t0)
  const contacts:Array<{time:number}&ReturnType<typeof checkPose>>=[]
  const rigMs:number[]=[],physicsMs:number[]=[],changes:Record<string,number[]>={}
  const ids=['p05_basin','p05_moor','p05_stay','p05_lateen','sailor.tail']
  const mid=new Map(source.objects.map(o=>[o.id,o.mesh_id]))
  for(let i=0;i<=480;i++){
    const t=i/60,t1=ms()
    const pose=animateScene(source,t,h.action.id)
    const t2=ms()
    const sample=applyPhysics05({...pose},t,cache)
    const t3=ms()
    rigMs.push(t2-t1);physicsMs.push(t3-t2)
    if(i%10===0){
      for(const id of ids){
        const a=pose.meshes.find(o=>o.id===mid.get(id))!.positions,b=sample.meshes.find(o=>o.id===mid.get(id))!.positions
        const peak=a.reduce((p,x,k)=>Math.max(p,Math.abs(b[k]-x)),0)
        ;(changes[id]??=[]).push(peak)
        if(id==='sailor.tail')assert.deepEqual(a.slice(0,36),b.slice(0,36))
      }
    }
    contacts.push({time:r(t),...checkPose(sample)})
  }
  const changed=Object.fromEntries(Object.entries(changes).map(([k,values])=>[k,metrics(values)]))
  for(const id of ids)assert(changed[id].max>1e-5,id+' static')
  const bottom=metrics(contacts.map(c=>Math.min(...c.feet.map(f=>f.low))))
  const grip=metrics(contacts.filter(c=>c.time>=3.4&&c.time<=7.1).flatMap(c=>c.grip))
  const crateGap=metrics(contacts.map(c=>c.cargo[1]-h.cargo.size[1]/2-h.cargo.tableTop))
  const movement=(key:'camera'|'cargo'|'head'|'hull')=>metrics(contacts.slice(1).map((c,i)=>Math.hypot(...c[key].map((x,k)=>x-contacts[i][key][k]))))
  const skinWorst=contacts.reduce((a,c)=>Math.min(...c.hands.map(h=>h.min))<Math.min(...a.hands.map(h=>h.min))?c:a)
  const slip:number[]=[]
  for(let i=1;i<contacts.length;i++)for(let j=0;j<2;j++){
    const a=contacts[i-1].feet[j],b=contacts[i].feet[j]
    if(a.low<=.001&&b.low<=.001)slip.push(Math.hypot(a.x-b.x,a.z-b.z))
  }
  const samples=[0,1.4,2.4,3.4,4.3,5.3,6.3,7.1,8].map(t=>contacts[Math.round(60*t)])
  const seaLoop=cache.at(0),end=cache.at(8)
  const loopError=metrics(['moor','stay','sail','sash'].map(k=>{
    const a=seaLoop[k as 'moor'],b=end[k as 'moor']
    return a.reduce((n,x,i)=>Math.max(n,Math.abs(x-b[i])),0)
  }))
  const repeat=(t:number)=>{
    const a=sampleHarbour05(source,t)
    return hash(JSON.stringify([checkPose(a),a.meshes.filter(m=>ids.some(id=>mid.get(id)===m.id))]))
  }
  const before=repeat(4.5333);repeat(2.2);assert.equal(before,repeat(4.5333))
  assert.equal(unmodified,hash(JSON.stringify(source)),'Master modified by preview')
  const peak=process.resourceUsage().maxRSS
  const report={skinWorst:{time:skinWorst.time,clearanceM:skinWorst.hands.map(h=>h.min)},nativeHz:60,frames:contacts.length,seconds:h.action.duration,restHeightM,soleGroundM:bottom,
    lowFootHorizontalStepM:metrics(slip),gripToCrateSurfaceM:grip,gripMarkerPadM:.0041,gripPadErrorM:metrics(contacts.filter(c=>c.time>=3.4&&c.time<=7.1).flatMap(c=>c.grip.map(x=>x-.0041))),crateClearanceM:crateGap,handVsCrateM:metrics(contacts.filter(c=>c.time>=3.4&&c.time<=7.1).flatMap(c=>c.hands.map(p=>p.min))),limbsVsTableM:metrics(contacts.flatMap(c=>c.hands.map(p=>p.table))),peakStepM:{hull:movement('hull'),camera:movement('camera'),cargo:movement('cargo'),head:movement('head')},
    changed,solverLoopError:loopError,bodyClipLoop:false,seekRepeatSha:before,masterSha:unmodified,
    poseMs:metrics(rigMs),physicsSampleMs:metrics(physicsMs),bakeMs,bakeCached:cache.cached,cacheBytes:cache.bytes,solverHz:cache.hz,physicsHz:cache.fps,
    processPeakRSSKiB:peak,processCurrentRSSBytes:process.memoryUsage().rss,indexingMs,views,samples}
  return {report,contacts}
}
