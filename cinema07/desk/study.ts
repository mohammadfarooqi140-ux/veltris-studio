/** Public desk performance. Native project creation and low-cost two-frame check only. */
import assert from 'node:assert/strict'
import { existsSync, copyFileSync, constants, realpathSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { location, Engine } from '../../headless/engine'
import { editBatches, hash, reopenStudy } from '../../world05/native'
import { animateScene } from '../../animation/runtime'
import { normalPose } from '../../motion06/delivery'
import { planScene } from '../../compute04/policy'
import { saveImage } from '../../output06'
import { raster } from '../render/raster'
import { concierge, take, brassBell } from './press'
import { reception } from './set'
import { exportGlb } from '../../world/glb'
import { measurePress } from './audit'
import { animationOf } from '../../animation/runtime'
import type { Args, Scene } from '../../app/contracts'

const name='Desk call'
function isolate(){
  const file=process.platform==='win32'?'veltris-core.exe':'veltris-core'
  const src=['.build/p3-native/release','core/target/release','target/release','bin']
    .map(p=>join(location,p,file)).find(existsSync)
  assert(src,'Build native release first')
  const build=join(realpathSync(location),'.build')
  mkdirSync(build,{recursive:true})
  assert.equal(realpathSync(build),build)
  const base=mkdtempSync(join(build,'desk-'))
  mkdirSync(join(base,'bin'))
  copyFileSync(src,join(base,'bin',file),constants.COPYFILE_EXCL)
  return base
}
export async function deskStudy(){
  const t=performance.now(),actor=concierge(),animation=take(actor)
  const edits=[...actor.commands,...reception(),{op:'set_animation',args:{animation}}]
  const root=isolate(),engine=new Engine(root)
  let id=0
  const run=async(op:string,args:Args,expected_revision?:number)=>{
    const result=await engine.run({id:++id,op,args,expected_revision})
    if(!result.ok)throw Error(op+': '+result.error?.message)
    return result.result as {revision:number;sha256:string}
  }
  let revision=0,sha256=''
  try{
    revision=(await run('session_create',{name:'front-desk',brief:{
      request:'Animate a uniformed concierge pressing and releasing a desk bell, with both feet visible.',
      components:['ivo','plunger','portico'],acceptance:['Planted stance','Right index contacts button']}})).revision
    for(const commands of editBatches(edits,6*1024*1024)){
      revision=(await run('transaction',{name:'Desk study',commands},revision)).revision
    }
    await run('validate_scene',{})
    sha256=(await run('save_project',{name},revision)).sha256
  }finally{engine.close()}
  const folder=join(root,'projects')
  assert.equal(hash(readFileSync(join(folder,name+'.veltris.json'))),sha256)
  const scene=await reopenStudy(isolate(),folder,name)
  assert.equal(scene.revision,revision)
  assert.equal(scene.objects.length,edits.filter(x=>x.op==='create_mesh'||x.op==='create_object'||x.op==='create_camera'||x.op==='create_light').length)
  const glb=exportGlb(scene,'archive')
  writeFileSync(join(folder,name+'.glb'),glb.bytes,{flag:'wx'})
  const measured=measurePress(actor,animationOf(scene)!.clips[0],brassBell,120)
  writeFileSync(join(folder,'Contact.json'),JSON.stringify(measured,null,2),{flag:'wx'})
  const metadata={revision,sha256,glb:hash(glb.bytes),glbBytes:glb.bytes.byteLength,contact:measured.metrics,objects:scene.objects.length,meshes:scene.meshes.length,
    triangles:scene.meshes.reduce((n,m)=>n+m.indices.length/3,0),channels:animation.clips[0].tracks.length,
    keys:animation.clips[0].tracks.reduce((n,tr)=>n+tr.keys.length,0),nativeReopened:true,buildMs:performance.now()-t}
  writeFileSync(join(folder,'Receipt.json'),JSON.stringify(metadata,null,2),{flag:'wx'})
  return {scene,folder,metadata}
}

export function deskFrame(scene:Scene,folder:string,time:number,cameraId:string,label:string,cancelled:()=>boolean) {
  const t=performance.now()
  const posed=normalPose(animateScene(scene,time))
  const width=320,height=400
  const start=performance.now()
  const {rgba}=raster(posed,width,height,{cameraId,quality:'final',cancelled})
  const end=performance.now()
  const {path,...receipt}=saveImage(join(folder,label+'.png'),{rgba,width,height},{format:'png',purpose:'preview'})
  return {cameraId,time,label,poseMs:start-t,rasterMs:end-start,elapsedMs:performance.now()-t,...receipt}
}
if(import.meta.main){
  const {scene,folder,metadata}=await deskStudy()
  console.log(JSON.stringify({folder,metadata}))
  if(Bun.argv.includes('--views')){
    const plan=planScene(scene,{width:320,height:400,backend:'raster',frames:2,samples:4,animationSteps:scene.objects.length})
    assert(plan.decision==='automatic'&&plan.highMs<25000,'Stop for a new budget')
    const expiry=performance.now()+25000
    const rows=[]
    for(const [t,camera,label] of [[0,'full','Neutral'],[1.15,'full','Pressed']] as const){
      assert(performance.now()+plan.highMs/2<expiry)
      rows.push(deskFrame(scene,folder,t,camera,label,()=>performance.now()>=expiry))
    }
    const report={metadata,plan,rows,maxRSS:process.resourceUsage().maxRSS}
    writeFileSync(join(folder,'Checks.json'),JSON.stringify(report,null,2),{flag:'wx'})
    console.log(JSON.stringify(report))
  }
}
