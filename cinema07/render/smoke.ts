import {runJob} from './index'
import {timeline} from '../editorial'
import {join,resolve} from 'node:path'
import {writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const root=resolve('.build/render07-smoke'),id='probe'+Date.now()
const j={id,root,source:'fixture' as const,sequence:timeline(),width:96,height:54,workers:1 as const,format:'png' as const,end:2}
const b={id,expectedMs:5000,upperMs:24000,capMs:24000,frames:3}
const a=await runJob(j,b)
console.log(a.state,a.reason,a.elapsedMs,a.frames.length,a.warmupMs)
assert.equal(a.state,'complete')
const where=a.frames[1].path
writeFileSync(where,new Uint8Array([0]))
const replay=await runJob(j,b)
assert.deepEqual(replay.frames.map(f=>f.hash),a.frames.map(f=>f.hash))
assert.deepEqual(replay.frames.map(f=>f.cached),[true,false])
console.log(JSON.stringify({probe:'corrupt managed frame isolated and repaired; clean hash unchanged',state:replay.state,manifest:replay.manifest,ms:b.capMs-replay.remainingMs,peakMiB:replay.peakRSS}))
