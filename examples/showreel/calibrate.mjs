// Measure a small, bounded single-lane inspection sample, NOT a production run.
// Count the TOTAL cost of this exercise in any later approval. Do not repeat to
// evade limits. The files are not reused in the motion render.
import { join,resolve } from 'node:path'
import { mkdirSync,writeFileSync } from 'node:fs'
import { FilmStage } from './film.mjs'
import { hero } from '../showcase091/hero.mjs'
import { Monitor } from '../../compute/resources.ts'
import { pressure } from '../../compute/profiles.ts'
import { saveImage } from '../../output06/index.ts'
import { admit } from '../../cinema07/render/policy.ts'
import { check, local } from '../../cinema07/render/contract.ts'

const [destination, size='768',portion='all']=Bun.argv.slice(2)
check(destination && ['all','camera','lamp','coast'].includes(portion),'provide a new local directory, optional width and asset')
const started=performance.now()
const path=local(resolve(destination))
const width=Number(size), height=width*9/16
check(Number.isInteger(width)&&width%32===0&&width>=320&&width<=800,'use 320 through 800 at multiples of 32')
const schedule=[['camera',.29],['camera',.3],['lamp',.6],['coast',.10],['coast',.11]]
  .filter(([name])=>portion==='all'||name===portion)
const capMs=24500
const decision=admit({id:'showreel-cal',frames:schedule.length,expectedMs:12500,upperMs:capMs,capMs},schedule.length)
check(decision==='routine','needs an approved application-specific plan')
mkdirSync(path)
const stage=new FilmStage(), monitor=new Monitor(path), timings=[]
const cancelled=()=>performance.now()-started>=capMs-700
for (const [name,u] of schedule) {
  const sample=monitor.read()
  if (cancelled()||sample.diskFreeMB<1100||pressure(sample)==='critical') break
  const frame=performance.now()
  const {scene}=hero(name,u)
  const built=performance.now()
  const image=stage.draw(scene,width,height,{coast:name==='coast',cancelled})
  const rendered=performance.now()
  const {encodeMs,writeMs,bytes,sourceSha256}=saveImage(join(path,name+'-'+u+'.png'),image,{format:'png',purpose:'inspection'})
  let jpeg
  if (timings.length===0 && !cancelled()) {
    const {encodeMs,writeMs,bytes}=saveImage(join(path,name+'-'+u+'.jpg'),image,{format:'jpg',quality:94})
    jpeg={encodeMs,writeMs,bytes}
  }
  const row={name,u,width,height,buildMs:built-frame,renderMs:rendered-built,encodeMs,writeMs,bytes,
    jpeg,sourceSha256,triangles:image.triangles,objects:image.objects,lane:1,ms:performance.now()-frame,
    resources:monitor.read()}
  console.log(JSON.stringify(row))
  timings.push(row)
}
stage.clear()
writeFileSync(join(path,'calibration.json'),JSON.stringify({hardware:monitor.hardware,
  totalMs:performance.now()-started,timings},null,2), {flag:'wx'})
check(schedule.length===timings.length,'not all samples completed')
