import type {Vec3,ScenePacket,MeshData} from '../viewport/contracts'
import {body,stepBoxes,Membrane,Cable,finite,vector} from './mechanics'
import {QUAY,TOP,HOOK,WIND_ID} from './harbour'
import {Basin} from './waves'

export const LENGTH=8
export type Profile='Eco'|'Balanced'|'Maximum'|'Custom'|'Distributed'
type Binding={id:string;mesh:MeshData; kind:'canvas'|'jib'|'flag'|'cable'|'water';panel:number}
type Inputs={wind:number;gravity:number;mass:number;hoist:number;rate:number;duration:number;hz:number;fps:number;profile:Profile;
  origin:Vec3;float:Vec3;bindings:Binding[];warnings:string[];revision:number;scene:string}
export interface SimOptions {profile?:Profile;signal?:AbortSignal;onProgress?:(done:number,total:number)=>void}
export type Timing={step_ms:number;cloth_ms:number;flag_ms:number;rope_ms:number;rigid_ms:number;buoy_ms:number;water_setup_ms:number}
export type Bake={inputs:Inputs;water?:Basin;caseY:Float32Array;floatPose:Float32Array;rope:Float32Array;
  flag:Float32Array;canvas:Float32Array[];hits:number;peakImpulse:number;timing:Timing;bytes:number;key:string}
const table=[
  ['ship.main.course.sail','canvas',182],['ship.fore.course.sail','canvas',182],
  ['ship.main.topsail.sail','canvas',182],['ship.fore.topsail.sail','canvas',182],['ship.jib','jib',180],
  ['ship.flag0','flag',30],['ship.flag1','flag',30],['ship.flag2','flag',30],
  ['quay.lines','cable',156],['basin','water',4472],
] as const
export const dynamicObjects=table.map(t=>t[0])
const match=(s:ScenePacket,id:string)=>s.objects.find(o=>o.id===id)
export function input(scene:ScenePacket,profile:Profile='Eco'):Inputs|undefined{
  if(scene.objects.length>50000||scene.meshes.length>50000)throw RangeError('Scene out of budget')
  const weather=match(scene,WIND_ID)
  if(!weather)return
  if(!['Eco','Balanced','Maximum','Custom','Distributed'].includes(profile))throw RangeError('Unknown profile')
  const fps=profile==='Maximum'?60:profile==='Balanced'?30:15
  const hz=profile==='Maximum'?120:60
  const item=match(scene,'weather.case'),fp=match(scene,'weather.buoy')
  const wind=finite(weather.metadata?.wind_mps??5,0,20,'Wind m/s')
  const gravity=finite(weather.metadata?.gravity_mps2??9.81,3,16,'Gravity')
  const mass=finite(item?.metadata?.mass_kg??32,1,500,'Case mass')
  const hoist=finite(item?.metadata?.hoist_m??1.78,0,1.92,'Case lift')
  const origin=vector(item?.transform.position??[-3,QUAY,-7.35]),float=vector(fp?.transform.position??[8.4,0,4])
  const bindings:Binding[]=[],warnings:string[]=[]
  for(const [id,kind,n] of table){
    const node=match(scene,id)
    if(!node?.mesh_id)continue
    const mesh=scene.meshes.find(m=>m.id===node.mesh_id)
    if(!mesh||mesh.positions.length!==n*3||mesh.indices.length>n*10||
      scene.objects.filter(o=>o.mesh_id===mesh.id).length!==1){
      warnings.push(id+': missing, shared or changed topology; static preview retained')
      continue
    }
    // Native validation already rejects invalid index buffers. Repeat at the public boundary.
    if(mesh.positions.some(p=>!Number.isFinite(p)||Math.abs(p)>1e4)||mesh.indices.length%3||
      mesh.indices.some(i=>!Number.isInteger(i)||i<0||i>=n))throw RangeError('Invalid moving surface: '+id)
    bindings.push({id,mesh,kind,panel:kind==='flag'?Number(id.slice(-1)):0})
  }
  if(origin[1]>TOP-HOOK-hoist||origin[1]<QUAY-.02)warnings.push('Moving case outside its lifting zone; no cable stretch')
  return {wind,gravity,mass,hoist,rate:fps*LENGTH+1,duration:LENGTH,hz,fps,profile,origin,float,bindings,warnings,
    revision:scene.revision,scene:scene.id}
}

function same(a:ArrayLike<number>,b:ArrayLike<number>){
  if(a.length!==b.length)return false
  for(let i=0;i<a.length;i++)if(a[i]!==b[i])return false
  return true
}
function stamp(p:Inputs){
  return JSON.stringify([p.scene,p.revision,p.profile,p.wind,p.gravity,p.mass,p.hoist,p.origin,p.float,
    p.bindings.map(b=>[b.id,b.mesh.id]),p.warnings])
}
// Only one active bake. Retain checked data copies, never a scene reference, so topology changes
// invalidate even after reopen at an identical scene id/revision. Never publish incomplete work.
function retain(p:Inputs):Inputs{
  return {...p,bindings:p.bindings.map(b=>({...b,mesh:{id:b.mesh.id,
    positions:b.mesh.positions.slice(),indices:b.mesh.indices.slice()}}))}
}
let stored:Bake|undefined,epoch=0
export function clearSimulationCache(){stored=undefined;epoch++}
export function cacheMatch(x:Inputs){
  const b=stored
  if(!b||b.key!==stamp(x))return
  if(!x.bindings.every((k,i)=>same(k.mesh.positions,b.inputs.bindings[i].mesh.positions)
    &&same(k.mesh.indices,b.inputs.bindings[i].mesh.indices)))return
  return b
}
const cosEase=(x:number)=>.5-.5*Math.cos(Math.PI*Math.min(1,Math.max(0,x)))
const pi=Math.PI,period=pi/4
function* work(p:Inputs):Generator<number,Bake,void>{
  const started=performance.now(),{wind,rate,hz,fps,gravity,mass,hoist,bindings}=p
  const timing:Timing={step_ms:0,cloth_ms:0,flag_ms:0,rope_ms:0,rigid_ms:0,buoy_ms:0,water_setup_ms:0}
  const step=1/hz,stride=hz/fps,frames=LENGTH*hz
  const buf=(n:number)=>new Float32Array(n*rate)
  const caseY=buf(1),floatPose=buf(3),rope=buf(78),flag=buf(39),canvas:Float32Array[]=[]
  const basin=bindings.find(b=>b.kind==='water')
  const water=basin?new Basin(basin.mesh,wind):undefined
  timing.water_setup_ms=performance.now()-started
  yield 1
  let t0=performance.now()
  const crane=body('weather.case',[0,.565,0],[.625,.565,.67],mass)
  const floor=body('quay',[0,-.1,0],[5,.1,5],0)
  const bodies=[floor,crane]
  let hits=0,peakImpulse=0
  for(let j=1;j<=frames;j++){
    const t=j*step
    // One-sided, motor-driven lift: cable tension may lift the case but cannot push it down.
    // At t=3.3 the drum pays out; release into gravity and impact. Pulley takes up slack.
    const height=t<3.3?hoist*cosEase((t-.65)/2.1):0
    const old=crane.center[1]
    const contacts=stepBoxes(bodies,step,gravity)
    if(crane.center[1]<height+.565){
      crane.center[1]=height+.565;crane.velocity[1]=(crane.center[1]-old)/step
    }
    for(const c of contacts)if(c.impulse>mass*.48){hits++;peakImpulse=Math.max(peakImpulse,c.impulse)}
    if(j%stride===0)caseY[j/stride]=Math.max(0,crane.center[1]-.565)
  }
  timing.rigid_ms=performance.now()-t0
  yield 2
  t0=performance.now()
  if(basin&&water){
    let y=0,v=0
    // Spring-damper approximation to a heaving displacement float. 4 s warm-up.
    for(let j=-4*hz;j<=frames;j++){
      const {height,dx,dz}=water.sample(basin.mesh,p.float[0],p.float[2],j*step)
      v+=(51*(height-y)-7.8*v)*step;y+=step*v
      if(j>=0&&j%stride===0){
        const k=j/stride*3
        floatPose[k]=y;floatPose[k+1]=-.86*Math.atan(dz);floatPose[k+2]=.86*Math.atan(dx)
      }
    }
  }
  timing.buoy_ms=performance.now()-t0
  yield 3
  t0=performance.now()
  const mooring=bindings.find(b=>b.kind==='cable')
  if(mooring){
    const pos=mooring.mesh.positions
    for(let side=0;side<2;side++){
      const centers=new Float64Array(39)
      for(let j=0;j<13;j++)for(let v=0;v<6;v++)for(let k=0;k<3;k++)
        centers[3*j+k]+=pos[(side*13+j)*18+3*v+k]/6
      const cable=new Cable(centers)
      for(let j=1;j<=frames;j++){
        const t=j*step
        cable.step(step,wind*(.57*Math.sin(2*period*t+side)+.2),p.profile==='Maximum'?10:5,gravity)
        if(j%stride===0)for(let i=0;i<39;i++)
          rope[j/stride*78+side*39+i]=(cable.x[i]-centers[i])*(1-cosEase(t-7))
      }
    }
  }
  timing.rope_ms=performance.now()-t0
  yield 4
  // The flag's three colour panels use a single membrane to avoid seam splitting.
  t0=performance.now()
  const cloth=new Membrane(13,3,true)
  for(let j=-3*hz;j<=frames;j++){
    cloth.step(step,j*step,wind)
    if(j>=0&&j%stride===0)flag.set(cloth.offset,j/stride*39)
  }
  timing.flag_ms=performance.now()-t0
  yield 5
  for(let panel=0;panel<5;panel++){
    t0=performance.now()
    const sail=new Membrane(panel===4?10:13,panel===4?9:7,false)
    const count=sail.offset.length,A=buf(count)
    for(let j=-3*hz;j<=frames;j++){
      sail.step(step,j*step,wind,panel*.64)
      if(j>=0&&j%stride===0)A.set(sail.offset,j/stride*count)
    }
    canvas.push(A)
    timing.cloth_ms+=performance.now()-t0
    yield panel+6
  }
  // Warm-up leaves a small residual on the first sample. Explicitly close the loop.
  for(const arr of [floatPose,rope,flag,...canvas]){
    const stride=arr.length/rate;arr.set(arr.subarray(0,stride),arr.length-stride)
  }
  const bytes=[caseY,floatPose,rope,flag,...canvas].reduce((n,a)=>n+a.byteLength,water?.bytes??0)
    +bindings.reduce((n,b)=>n+8*(b.mesh.positions.length+b.mesh.indices.length),0)
  if(bytes>4*1024*1024)throw RangeError('Simulation cache over budget')
  timing.step_ms=performance.now()-started
  return {inputs:p,water,caseY,floatPose,rope,flag,canvas,hits,peakImpulse,timing,bytes,key:stamp(p)}
}
export function bakeNow(inputs:Inputs) {
  const found=cacheMatch(inputs)
  if(found)return found
  const source=work(retain(inputs))
  let stage=source.next()
  while(!stage.done)stage=source.next()
  epoch++
  return stored=stage.value
}
export function summary(b:Bake,cached:boolean){
  const s=b.inputs
  return {cached,profile:s.profile,fps:s.fps,substeps_hz:s.hz,samples:s.rate,seconds:LENGTH,
    bytes:b.bytes,timing:b.timing,impacts:b.hits,peak_impulse_ns:b.peakImpulse,warnings:s.warnings.slice(),wind_mps:s.wind,
    strategy:s.profile==='Maximum'?'Local high-quality fixed step':'Local bounded fixed step',
    reason:'Fixed topology and finite 8 s clip, no network or GPU compute. Buffers capped at 4 MiB.'}
}
export async function bakeSimulation(scene:ScenePacket,options:SimOptions={}){
  const {profile,signal,onProgress}=options
  const p=input(scene,profile)
  if(!p)throw Error('Scene has no weather controller')
  signal?.throwIfAborted()
  const current=cacheMatch(p)
  if(current)return summary(current,true)
  const id=++epoch,snapshot=retain(p),source=work(snapshot)
  for(;;){
    signal?.throwIfAborted()
    if(epoch!==id)throw Error('Simulation superseded')
    const stage=source.next()
    if(stage.done){
      const last=input(scene,profile)
      if(!last||stamp(last)!==stamp(snapshot)||!last.bindings.every((b,i)=>same(b.mesh.positions,snapshot.bindings[i].mesh.positions)
        &&same(b.mesh.indices,snapshot.bindings[i].mesh.indices)))throw Error('Simulation input changed during bake')
      return summary(stored=stage.value,false)
    }
    onProgress?.(stage.value,10)
    await new Promise<void>(resolve=>setTimeout(resolve,0))
  }
}
