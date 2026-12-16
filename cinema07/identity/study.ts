/** Local engineering fixture. No personal data or external files as inputs. */
import assert from 'node:assert/strict'
import {existsSync,mkdirSync,realpathSync,copyFileSync,constants,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {randomUUID} from 'node:crypto'
import {makeActor07,identityKey07} from './index'
import {bindSailor,face,tracks,type Face} from '../../rig05'
import {animateScene} from '../../animation/runtime'
import {normalPose} from '../../motion06/delivery'
import {inspectRasterFrame} from '../../inspection'
import {Stage} from '../../viewport/stage'
import {settings,collect,type Issue} from '../../inspection/setup'
import {png} from '../../app/render'
import {authorStudy,hash} from '../../world05/native'
import {planScene,probeHardware,decide} from '../../compute04/policy'
import type {Vector as V} from '../../app/contracts'
const base=resolve(import.meta.dir,'../..')
const runner=process.platform==='win32'?'veltris-core.exe':'veltris-core'
const binary=['.build/p3-native/release','core/target/release','target/release','core/target/debug','target/debug','bin'].map(f=>join(base,f,runner)).find(existsSync)
assert(binary,'Build the local engine before running the study')
const dir=join(import.meta.dir,'.build')
if(!existsSync(dir))mkdirSync(dir)
assert.equal(realpathSync(dir),dir)
const root=join(dir,'pose-'+randomUUID().slice(0,12))
mkdirSync(root);mkdirSync(join(root,'bin'))
copyFileSync(binary,join(root,'bin',runner),constants.COPYFILE_EXCL)
const actor=bindSailor(makeActor07())
const expressions:Face[]=[
  {gaze:[-.24,1.58,1.35],asymmetry:.22,brow:.25},
  {gaze:[.14,1.18,1.2],brow:-.64,asymmetry:.43,smile:-.6},
  {gaze:[-.18,1.71,1.5],brow:.86,open:.55},
  {blink:1,asymmetry:-.3,brow:-.09},
  {smile:.90,brow:.34,asymmetry:-.21,open:.14,gaze:[.2,1.58,1.2]},
  {gaze:[.32,1.48,1.25],open:.08,smile:.3}
]
const clip={id:'remy_looks',name:'Character continuity',duration:5,loop:false,
  tracks:tracks(actor,expressions.map((f,t)=>[t,face(actor,f)]))}
const cameras=[
  {id:'front',position:[0,1.646,1.04],target:[0,1.615,.035],fov:20},
  {id:'left',position:[.52,1.68,.91],target:[0,1.61,.032],fov:20},
  {id:'side',position:[-1,1.618,.012],target:[0,1.617,0],fov:21},
  {id:'wide',position:[1.18,1.06,3.5],target:[0,.89,.02],fov:31}
]
const lights:{key:string;position:V;color:V;intensity:number}[]=[
  {key:'warm',position:[-2,4,5],color:[1,.78,.56],intensity:3.24},
  {key:'cool',position:[3,3,5],color:[.5,.78,1],intensity:3.16},
  {key:'low',position:[-4,5,1],color:[.78,.69,.9],intensity:.6}
]
const commands=[...actor.commands,...cameras.map(c=>({op:'create_camera',args:{...c,name:c.id}})),
  {op:'create_light',args:{id:'key07',name:'Warm key',type:'directional',position:lights[0].position,
   target:[0,1.6,0],color:lights[0].color,intensity:lights[0].intensity}},
  {op:'set_animation',args:{animation:{version:1,active:clip.id,rigs:[actor.rig],clips:[clip]}}}]
const {scene,log,project}=await authorStudy(root,commands,'Remy')
console.log({identity:identityKey07(),native:log.hash,bytes:project.length,verified:log.verifiedReload,root})
if(Bun.argv.includes('--look')){
  const runs:[string,number,number][]=[['front',0,0],['left',1,1],['side',2,0],['front',3,0],['front',4,1],['wide',5,2]]
  const hw=probeHardware()
  const width=192,height=216
  const quote=planScene(scene,{backend:'raster',width,height,samples:4,frames:runs.length},hw)
  const priorMs=Number(Bun.argv.find(x=>x.startsWith('--prior-ms='))?.split('=')[1]??0)
  assert(Number.isFinite(priorMs)&&priorMs>=0&&priorMs<30000)
  const capMs=30000-priorMs, allowanceMs=1600
  console.log('Aggregate quote',quote.highMs,quote.decision)
  assert(quote.decision==='automatic'&&decide(quote.highMs+allowanceMs,runs.length)==='automatic'&&quote.highMs+allowanceMs<=capMs)
  const start=performance.now()
  const plate=new Uint8Array(width*height*6*4),stills=[]
  for(const [i,[cameraId,time,k]] of runs.entries()){
    const elapsed=performance.now()-start
    assert(elapsed+quote.highMs/runs.length+550<capMs,'Reserve before next pose')
    const pose=normalPose(animateScene(scene,time))
    const {position,color,intensity,key}=lights[k]
    pose.objects=pose.objects.map(x=>x.id==='key07'?{...x,transform:{...x.transform,position},metadata:{...x.metadata,color,intensity}}:x)
    const geometry:Issue[]=[],stage=new Stage()
    try{
      stage.set(pose)
      collect(stage,pose,settings({cameraId,width,height,lighting:'environment',quality:'final'}),geometry)
    }finally{stage.clear()}
    const image=inspectRasterFrame(pose,{quality:'final',cameraId,width,height,lighting:'environment'},
      {cancelled:()=>performance.now()-start>capMs-550})
    for(let y=0;y<height;y++)plate.set(image.rgba.subarray(y*width*4,(y+1)*width*4),
      (3*width*(Math.floor(i/3)*height+y)+i%3*width)*4)
    stills.push({cameraId,time,key,geometry,framingIssues:image.stats.issueCount-geometry.length,...image.stats,elapsedMs:performance.now()-start-elapsed})
  }
  const enc=performance.now(),bytes=png(width*3,height*2,plate),write=performance.now()
  const path=join(root,'Remy - Look.png')
  writeFileSync(path,bytes,{flag:'wx'})
  const end=performance.now()
  const receipt={identity:identityKey07(),native:log,expressions,lights,cameras,width,height,quote,allowanceMs,priorMs,capMs,stills,
    contactSha256:hash(bytes),elapsedMs:end-start,encodeMs:write-enc,writeMs:end-write}
  writeFileSync(join(root,'Look.json'),JSON.stringify(receipt,null,2),{flag:'wx'})
  console.log('Look contact',path,receipt.elapsedMs,'ms',stills.map(s=>[s.key,s.issueCount]))
}