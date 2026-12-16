/** CPU-only: produce or re-open the Project 06 delivery, then inspect all
 * 481 poses, 961 independently solved FK samples and a GLB from the same edit. */
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {readFileSync} from 'node:fs'
import {authorStudy,workspace,hash,writeEvidence,reopenStudy} from '../world05/native'
import {makeHarbour05,sampleHarbour05} from '../world05'
import {audit,metrics} from '../world05/audit'
import {harbourExchange} from '../world05/export'
import {compareImported} from '../world05/compare'
import {animationOf} from '../animation/runtime'
import {makeSailor} from '../character05'
import {bindSailor} from '../rig05'
import {inspectMotion} from '../motion05/inspect'
import {normalPose} from './delivery'
import {handSurvey} from '../motion05/clearance'
import {inspectGeometry} from './refinements'

const dir=join(import.meta.dir,'evidence')
const file='Harbour.veltris.json'
async function source(){
  const {root}=workspace()
  if(!Bun.argv.includes('--build'))return reopenStudy(root,dir,'Harbour')
  const plan=makeHarbour05()
  const {scene,project,log}=await authorStudy(root,plan.commands,'Harbour')
  writeEvidence(dir,file,project)
  console.log(log)
  return scene
}
const master=await source(),sha=hash(readFileSync(join(dir,file)))
const {report,contacts}=audit(master)
const actor=bindSailor(makeSailor())
const clip=animationOf(master)!.clips.find(c=>c.id==='p05_delivery')!
const FK=inspectMotion(actor,'delivery',clip)
const hands=handSurvey()
const lifted=contacts.filter(c=>c.time>=4.3&&c.time<=6.3)
const phase={
  pickup:contacts.find(c=>c.cargo[1]>.79001)?.time,
  setDown:contacts.find(c=>c.time>6.3&&c.cargo[1]<=.79001)?.time,
  travelM:contacts.at(-1)!.cargo[0]-contacts[0].cargo[0],
  loadedLowFootM:metrics(lifted.map(c=>Math.min(...c.feet.map(f=>f.low)))),
  torsoDipM:contacts[0].head[1]-Math.min(...contacts.map(c=>c.head[1])),
  carriedHorizontalHeadMinusLoadM:metrics(lifted.map(c=>c.head[0]-c.cargo[0])),
  loadedHeadOverFootSpanX:lifted.filter(c=>c.head[0]>=Math.min(...c.feet.map(f=>f.x))-.052&&
    c.head[0]<=Math.max(...c.feet.map(f=>f.x))+.052).length,
  loadedSamples:lifted.length,
  scope:'Balance screen only: lateral head projection against both sole centres plus 52 mm boot half-width. Not a centre-of-mass, support force or dynamics solution.'
}
const overhead:number[]=[],posed=[]
for(const t of [0,1.16,2.4,3.033333333333333,3.4,4.3,5.21,6.3,7.1,8]){
  const p=sampleHarbour05(master,t)
  const start=performance.now(),s=normalPose(p)
  overhead.push(performance.now()-start)
  posed.push({t,...inspectGeometry(s)})
}
const result={sha,report,FK,hands,phase,poseNormalsMs:metrics(overhead),posed}
writeEvidence(dir,'harbour-motion.json',JSON.stringify(result,null,2))
console.log({sha,FK,phase,hands,grip:report.gripPadErrorM,feet:report.soleGroundM,held:report.handVsCrateM,
  normalMs:result.poseNormalsMs,flags:posed.map(p=>p.issues.length),any:posed.find(p=>p.issues.length)?.issues})
assert.equal(report.frames,481)
assert.equal(FK.invalid.length,0)
assert(FK.footMaxMm<1&&FK.palmMaxMm<1&&report.limbsVsTableM.min>0&&report.skinWorst.clearanceM.every(x=>x>=0))
const x=harbourExchange(master)
const imported=await compareImported(master,x.bytes)
const proof={source:sha,glb:hash(x.bytes),bytes:x.bytes.length,exchange:x.exchange,...imported}
writeEvidence(dir,'harbour-readback.json',JSON.stringify(proof,null,2))
assert(Object.values(imported.maxima).every(x=>x<.001))
console.log({maxima:imported.maxima})
