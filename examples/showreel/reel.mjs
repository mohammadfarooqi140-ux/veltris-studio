// Reproducible, single-CPU-worker reel. No automatic approval. Every elapsed
// second, including earlier attempts and related jobs, belongs in one budget.
import { readFileSync, mkdirSync, writeFileSync, appendFileSync } from 'node:fs'
import { resolve,join } from 'node:path'
import { Monitor } from '../../compute/resources.ts'
import { pressure } from '../../compute/profiles.ts'
import { admit } from '../../cinema07/render/policy.ts'
import { check,hash,local } from '../../cinema07/render/contract.ts'
import { saveImage } from '../../output06/index.ts'
import { hero } from '../showcase091/hero.mjs'
import { plan } from './edit.mjs'
import { FilmStage } from './film.mjs'
import { verifyEdit } from './proof.mjs'

export const number=n=>String(n).padStart(4,'0')+'.png'
export const readJSON=p=>JSON.parse(readFileSync(p,'utf8').replace(/^\uFEFF/,''))
export function authorize(budget) {
  const {width,compact,workers,priorMs,capMs,assemblyReserveMs,reelCapMs}=budget
  check(typeof compact==='boolean' && [480,608].includes(width)&&workers===1,'expected 480 or 608 width and one worker')
  const height=width*9/16
  const sequence=plan(compact)
  check(budget.exceptional!==true&&capMs<=1800000&&Number.isInteger(priorMs)&&priorMs>=0&&
    Number.isInteger(reelCapMs)&&reelCapMs+priorMs<=capMs&&assemblyReserveMs>=30000&&
    assemblyReserveMs<reelCapMs,'supply cumulative prior cost and a bounded reel allocation with an assembly reserve')
  check(admit(budget,sequence.slots.length,true)==='approved','a human-approved production plan is required')
  return {width,height,sequence}
}

export function plates(budget,root) {
  const start=performance.now()
  const {width,height,sequence}=authorize(budget)
  const renderCap=budget.reelCapMs-budget.assemblyReserveMs
  const cancelled=()=>performance.now()-start>=renderCap-500
  const monitor=new Monitor(root)
  const safe=()=>{
    const state=monitor.read()
    check(pressure(state)!=='critical'&&state.diskFreeMB>=2048&&state.rssMB<700,'resource pressure, stop')
    check(!cancelled(),'render allocation exhausted')
    return state
  }
  const editProof=verifyEdit()
  const {jobs}=sequence
  const stage=new FilmStage(), dir=join(root,'plates')
  mkdirSync(dir)
  const log=join(dir,'render.jsonl')
  const summary=[]
  try {
    for(let f=0;f<jobs.length;f++) {
      safe()
      const {name,u}=jobs[f]
      const begin=performance.now()
      const {scene}=hero(name,u)
      const built=performance.now()
      const image=stage.draw(scene,width,height,{coast:name==='coast',cancelled})
      const drawn=performance.now()
      const {encodeMs,writeMs,sha256,sourceSha256,bytes}=saveImage(join(dir,number(f)),image,{purpose:'master'})
      const row={f,name,u,sha256,sourceSha256,bytes,buildMs:built-begin,renderMs:drawn-built,
        encodeMs,writeMs,totalMs:performance.now()-begin,triangles:image.triangles,objects:image.objects,
        elapsedMs:performance.now()-start,state:safe()}
      appendFileSync(log,JSON.stringify(row)+'\n')
      summary.push(row)
      if (!(f%15)||f===jobs.length-1) console.log(name,f+1,'/',jobs.length,'elapsed',Math.ceil(row.elapsedMs/1000),'s')
    }
  } finally {stage.clear()}
  const receipt={width,height,compact:budget.compact,rendered:jobs.length,spans:sequence.spans,
    budgetHash:hash(JSON.stringify(budget)),ledgerHash:hash(readFileSync(log)),editProof,
    formats:'Opaque sRGB PNG, 4 coverage samples per pixel',hardware:monitor.hardware,
    last:safe(),uniqueSHA256:new Set(summary.map(s=>s.sha256)).size,
    elapsedMs:Math.ceil(performance.now()-start)}
  writeFileSync(join(root,'plates.json'),JSON.stringify(receipt,null,2),{flag:'wx'})
  console.log(JSON.stringify(receipt))
}

if (import.meta.main) {
  const [action,destination,path]=Bun.argv.slice(2)
  if(action==='plan') {
    for(const compact of [true,false]) {
      const {slots,jobs,spans,fps}=plan(compact)
      console.log({compact,fps,frames:slots.length,seconds:slots.length/fps,geometrySamples:jobs.length,spans})
    }
  } else {
    check(action==='plates' && destination && path,'use plan or plates <new-directory> <approved-budget.json>')
    const root=local(resolve(destination)), budget=readJSON(local(resolve(path)))
    authorize(budget)
    mkdirSync(root)
    plates(budget,root)
  }
}
