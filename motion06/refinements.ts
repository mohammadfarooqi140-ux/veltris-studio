/** Run from repository root. Before image generation, supply a directory
 * containing a known P05 archive followed by its expected SHA256. The original is copied, never opened for writing.
 * Repeat after correction using the current builder. */
import assert from 'node:assert/strict'
import {join,resolve} from 'node:path'
import {existsSync,readFileSync} from 'node:fs'
import {sampleHarbour05} from '../world05'
import {sampleDelivery} from './delivery'
import {writeEvidence,workspace,reopenStudy,hash} from '../world05/native'
import {inspectScene} from '../inspection'
import {settings,collect,type Issue} from '../inspection/setup'
import {Stage} from '../viewport/stage'
import {planScene,decide} from '../compute04/policy'
import type {Scene} from '../app/contracts'
import {checkPose} from '../world05/audit'
import {swell05} from '../physics05'
export function inspectGeometry(source:Scene){
  const stage=new Stage(),issues:Issue[]=[]
  stage.set(source)
  try{
    const ids=source.objects.filter(o=>o.mesh_id&&(o.id.startsWith('sailor.')||['p05_basin','p05_lateen','p05_bolt_rope','p05_moor','p05_stay'].includes(o.id)||o.id.startsWith('p05_counter.')||o.id.startsWith('p05_cargo.'))).map(o=>o.id)
    const cfg=settings({objectIds:ids})
    const selected=collect(stage,source,cfg,issues)
    return {meshes:selected.items.length,issues}
  }finally{stage.clear()}
}
export function waveError(p:number[],n:number[],t:number,wind:number){
  const err:number[]=[]
  const h=.00001
  for(let i=0;i<p.length/2;i+=3){
    const x=p[i],z=p[i+2]
    if(x< -8||Math.abs(z)>6)continue
    const dx=(swell05(x+h,z,t,wind)-swell05(x-h,z,t,wind))/(2*h)
    const dz=(swell05(x,z+h,t,wind)-swell05(x,z-h,t,wind))/(2*h)
    const d=Math.hypot(1,dx,dz)
    const cos=(-dx*n[i]+n[i+1]-dz*n[i+2])/d
    err.push(Math.acos(Math.min(1,Math.max(-1,cos)))*180/Math.PI)
  }
  return {count:err.length,rmsDegrees:Math.sqrt(err.reduce((a,b)=>a+b*b,0)/err.length),peakDegrees:Math.max(...err)}
}
/** Compare both restores as ONE gated CPU job. Pass an unmodified
 * P05 evidence directory, or set --current for just the current fixture. */
if(import.meta.main){
  const dir=join(import.meta.dir,'evidence')
  const selected=Bun.argv[2]??'--current'
  const studies:{name:string;master:Scene;sha:string}[]=[]
  if(selected!=='--current'){
    const prior=resolve(selected),file=join(prior,'The Harbour - A Living World.veltris.json')
    assert(existsSync(file))
    const sha=hash(readFileSync(file))
    assert.equal(sha,Bun.argv[3],'Provide the expected SHA256 of your reference after the directory')
    studies.push({name:'before',master:await reopenStudy(workspace().root,prior),sha})
  }
  studies.push({name:'after',master:await reopenStudy(workspace().root,dir,'Harbour'),sha:hash(readFileSync(join(dir,'Harbour.veltris.json')))})
  const times=[1.16,3.033333333333333,5.21,7.85,4.3]
  const gates=studies.map(({master})=>planScene(master,{backend:'raster',width:320,height:240,frames:times.length}))
  const highMs=gates.reduce((a,g)=>a+g.highMs,0),decision=decide(highMs,times.length*studies.length)
  const epoch=performance.now()
  for(const [k,{name,master,sha}] of studies.entries()){
    const study=inspectGeometry(master)
    const checks=[]
    const counts=master.objects.filter(o=>o.id.startsWith('sailor.')&&o.mesh_id).map(o=>{
      const mesh=master.meshes.find(m=>m.id===o.mesh_id)!
      return {id:o.id,vertices:mesh.positions.length/3,triangles:mesh.indices.length/3,normals:mesh.normals.length/3}
    })
    for(const [i,time] of times.entries()){
      const scene=(name==='after'?sampleDelivery:sampleHarbour05)(master,time)
      const posed=inspectGeometry(scene)
      const bay=scene.meshes.find(m=>m.id==='mesh.p05_basin')!
      const rest=master.meshes.find(m=>m.id===bay.id)!
      const water=waveError(bay.positions,bay.normals,time,5)
      const far:number[]=[],near:number[]=[]
      for(let j=0;j<bay.positions.length/2;j+=3){
        const [x,y,z]=bay.positions.slice(j,j+3)
        const disp=y-rest.positions[j+1]
        if(x<= -14||z<= -14||z>=10)far.push(disp)
        if(x>= -8&&Math.abs(z)<=6)near.push(disp)
      }
      const rms=(v:number[])=>Math.sqrt(v.reduce((s,x)=>s+x*x,0)/v.length)
      let output:string|undefined
      if(decision==='automatic'&&gates.every(g=>g.decision==='automatic')&&performance.now()-epoch<50000){
        const focus=i===2?['p05_basin']:i<2?['sailor.tail']:
          scene.objects.filter(o=>o.id.startsWith('sailor.geo.')&&o.mesh_id&&
            (i===3?/^(head|eye|lid|jaw|upperLip|lowerLip|brow|lip)$/.test(String(o.metadata.region))
            :/^(palm|thumb|index|middle|ring|pinky|forearm|roll)L$/.test(o.id.slice(11)))).map(o=>o.id)
        const {images}=inspectScene(scene,{width:320,height:240,quality:'draft',views:['perspective'],objectIds:focus,
          ...(i===2?{frameBounds:{min:[-8,-.9,-5],max:[-1.8,-.7,5]},azimuth:57,elevation:28}:
          i===3?{azimuth:-3,elevation:1}:i===4?{azimuth:74,elevation:11}:{azimuth:i===0?38:77,elevation:i===0?-30:32})})
        output=name+'-'+['sash-0','sash-1','water','face','sleeve'][i]+'.png'
        writeEvidence(dir,output,images[0].bytes)
      }
      checks.push({time,hand:checkPose(scene).hands,water:{...water,farRmsM:rms(far),nearRmsM:rms(near)},output,
        posedIssues:posed.issues.filter(s=>s.code==='opposed-normal')})
    }
    const result={sha,source:hash(JSON.stringify(master)),gate:gates[k],highMs,decision,checks,study,counts,elapsedMs:performance.now()-epoch}
    writeEvidence(dir,name+'-geometry.json',JSON.stringify(result,null,2))
    console.log({name,sha,meshes:study.meshes,issues:study.issues.length,
      geometry:checks.map(c=>c.posedIssues.length),water:checks[2].water,decision,highMs,elapsedMs:result.elapsedMs})
  }
}
