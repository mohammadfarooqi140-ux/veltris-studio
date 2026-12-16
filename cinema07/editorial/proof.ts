/**
 * Synthetic selective-rerender proof. Real scheduler and FFmpeg assembly;
 * 124 seconds of an analytic timing chart, NOT a production film.
 */
import {join,resolve} from 'node:path'
import {readFileSync,writeFileSync,existsSync,mkdirSync,constants,copyFileSync,statfsSync} from 'node:fs'
import {digest,sha,timeline,sceneIndex,requireThat,type Sequence} from './index'
import {read,create,commit,propose,delta} from './revision'
import {pulse} from './pulse'
import {assemble} from '../qa/assembly'
import {runJob,withBudget,type RenderJob} from '../render'
type Quote=NonNullable<Parameters<typeof runJob>[1]>
type Receipt=Awaited<ReturnType<typeof runJob>>
type Frame=Receipt['frames'][number]
const save=(file:string,value:unknown)=>writeFileSync(file,JSON.stringify(value,null,2),{flag:'wx'})
const get=(file:string)=>JSON.parse(readFileSync(file,'utf8'))
const request='Move the lantern left in crossing.'
const job=(root:string,sequence:Sequence,id:string,extra:Partial<RenderJob>={}):RenderJob=>({
  id,sequence,root,source:'fixture',width:96,height:54,format:'png',workers:1,...extra
})
const timing=(r:Receipt)=>{
  const fresh=r.frames.filter(x=>!x.cached)
  return {state:r.state,elapsedMs:r.elapsedMs,accepted:r.frames.length,fresh:fresh.length,reused:r.frames.length-fresh.length,
    drawMs:fresh.reduce((s,x)=>s+x.renderMs,0),encodeMs:fresh.reduce((s,x)=>s+x.encodeMs,0),
    writeMs:fresh.reduce((s,x)=>s+x.writeMs,0)}
}
const check=(r:Receipt,seq:Sequence)=>{
  requireThat(r.state==='complete' && r.frames.length===seq.frames && r.frames.every((f,i)=>f.frame===i),
    'render checkpoint or frame gap; inspect remaining package and preserve valid frames')
}
const hashes=(frames:Frame[])=>frames.map(f=>{
  const actual=sha(readFileSync(f.path))
  requireThat(actual===f.hash.toLowerCase(),'source changed at frame '+f.frame)
  return actual
})
function picture(seq:Sequence,frames:Frame[],root:string,name:string,maxMs:number){
  const b=pulse(seq.samples,seq.markers.map(m=>m.at),seq.audio==='pulse-v2'),audio=join(root,name+'.wav')
  writeFileSync(audio,b,{flag:'wx'})
  const movie=assemble({frames,output:join(root,name+'.mp4'),fps:seq.fps,expectedCount:seq.frames,audio,
    audioSha256:sha(b),cuts:seq.shots.slice(1).map(s=>s.start),maxMs})
  requireThat(movie.verified.pcm?.hash===sha(b.subarray(44))&&movie.verified.pcm.samples===seq.samples,'decoded PCM mismatch')
  return movie
}

// Only run under an approved package. Use the same ledger across *all* jobs,
// including a fresh Bun process; never grant a new cap at a process boundary.
const run=(root:string,seq:Sequence,id:string,q:Quote,opts:Partial<RenderJob>={})=>
  runJob(job(root,seq,'clock-'+id,opts),q)

async function resumed(dir:string,cache:string){
  const input=get(join(dir,'resume.json'))
  requireThat(input.budget.approvalId && input.cache===cache,'missing package binding')
  const seq=read(join(dir,'edits'),1).sequence
  requireThat(seq.mode==='fixture' && digest(seq)===input.sha256,'wrong resume inputs')
  const receipt=await run(cache,seq,'resume',input.budget)
  check(receipt,seq)
  save(join(dir,'resumed.json'),{pid:process.pid,receipt})
}
if(import.meta.main){
  const [action,dir,cache]=Bun.argv.slice(2)
  requireThat(action==='--child-resume' && dir && cache,'use the editorial demo command')
  await resumed(dir,cache)
}
export async function demo(output:string,budget:Quote,cacheRoot?:string){
  const dir=resolve(output),cache=cacheRoot?resolve(cacheRoot):join(dir,'cache'),store=join(dir,'edits')
  requireThat(!/^[\\/]{2}/.test(dir) && budget.approvalId?.trim() && budget.frames>=512 && (budget.assemblyReserveMs??0)>0,'approved whole package, assembly reserve and 512 fresh frames required')
  requireThat(!existsSync(dir),'choose a fresh proof folder')
  mkdirSync(dir,{recursive:true})
  const disk=statfsSync(dir);requireThat(disk.bsize*disk.bavail>160*1024*1024,'insufficient free space')
  const start=performance.now(),base=create(store,timeline()).sequence,edited=commit(store,0,propose(base,request)).sequence
  const revisedAudio=commit(store,1,{kind:'audioProof',take:'pulse-v2'}).sequence
  const original=await run(cache,base,'baseline',budget)
  check(original,base)
  const originalHashes=hashes(original.frames)
  copyFileSync(original.frames[124].path,join(dir,'Before.png'),constants.COPYFILE_EXCL)
  const partial=await run(cache,edited,'interrupt',budget,{start:120,end:136,stopAfter:3})
  requireThat(partial.state==='checkpoint' && partial.frames.length===3,'expected three-frame correction checkpoint; check approved balance')
  save(join(dir,'resume.json'),{cache,budget,sha256:digest(edited),checkpoint:partial.manifest})
  const child=Bun.spawnSync({cmd:[process.execPath,'--no-env-file',import.meta.path,'--child-resume',dir,cache],
    windowsHide:true,stdout:'pipe',stderr:'pipe',stdin:'ignore'})
  requireThat(child.success,'resume failed: '+child.stderr.toString().slice(-400))
  const fresh=get(join(dir,'resumed.json')),resumedRun=fresh.receipt as Receipt
  requireThat(fresh.pid!==process.pid,'resume process not fresh')
  check(resumedRun,edited)
  requireThat(partial.frames.every(f=>resumedRun.frames[f.frame].cached&&resumedRun.frames[f.frame].hash===f.hash),'checkpoint frames not restored')
  const corrected=hashes(resumedRun.frames)
  copyFileSync(resumedRun.frames[124].path,join(dir,'After.png'),constants.COPYFILE_EXCL)
  const clean=await run(cache,edited,'clean',budget,{cacheNamespace:'clean-clock'})
  check(clean,edited);const independent=hashes(clean.frames)
  requireThat(clean.frames.every(f=>!f.cached),'reference run reused cache')
  requireThat(corrected.every((h,i)=>h===independent[i]),'resume mismatch against clean images')
  const changed=corrected.flatMap((hash,i)=>hash!==originalHashes[i]?[i]:[])
  requireThat(changed.length===16 && changed.every((f,i)=>f===120+i),'edit leaked or no visual correction')
  requireThat(resumedRun.frames.every(f=>f.cached===(f.frame<123||f.frame>=136)),'untouched frame miss')
  const audio=await run(cache,revisedAudio,'audio',budget)
  check(audio,revisedAudio)
  requireThat(audio.frames.every((f,i)=>f.cached && f.hash===resumedRun.frames[i].hash && f.audioKey!==resumedRun.frames[i].audioKey),'audio edit changed picture')
  const mux=(s:Sequence,receipt:Receipt,name:string)=>withBudget(cache,budget,'clock-'+name,
    ms=>picture(s,receipt.frames,dir,name,Math.min(600000,ms)))
  const a=await mux(edited,resumedRun,'Revised'),b=await mux(edited,clean,'Clean'),c=await mux(revisedAudio,audio,'AudioOnly')
  const boundaries=[0,39,40,119,120,135,136,239,240,247]
  requireThat(a.verified.decodedSHA256===b.verified.decodedSHA256 && a.verified.decodedSHA256===c.verified.decodedSHA256,
    'decoded picture mismatch')
  requireThat(a.verified.pcm!.hash===b.verified.pcm!.hash && c.verified.pcm!.hash!==a.verified.pcm!.hash,'decoded PCM proof mismatch')
  requireThat(a.verified.boundaries.map(x=>x.frame).join(',')===boundaries.join(',') &&
    digest(a.verified.boundaries)===digest(b.verified.boundaries),'boundary mismatch')
  const overview=(movie:typeof a)=>({sha256:movie.sha256,bytes:movie.bytes,sourceFramesSha256:movie.sourceFramesSha256,
    muxMs:movie.muxMs,elapsedMs:movie.elapsedMs,verified:movie.verified})
  const report={
    schema:'veltris.editorial-proof/7.1',synthetic:true,package:budget.id,
    index:sceneIndex(edited),request,revision:delta(base,edited),audioChange:delta(edited,revisedAudio),
    independentProcess:fresh.pid!==process.pid,rate:base.fps,seconds:124,size:[96,54],boundaries,
    correctedFrames:changed,untouchedMatching:base.frames-changed.length,identicalToClean:corrected.length,
    absoluteSamples:base.samples,sourceFrameHashes:{base:originalHashes,revised:corrected,clean:independent},
    render:{original:timing(original),partial:timing(partial),resume:timing(resumedRun),clean:timing(clean),audio:timing(audio)},
    measuredRenderDifferenceMs:clean.elapsedMs-resumedRun.elapsedMs-partial.elapsedMs,
    note:'Difference compares batch times only, including cache inspection but not child startup or assembly. Not a general speed claim.',
    revised:overview(a),reference:overview(b),audioOnly:overview(c),wallMs:performance.now()-start}
  save(join(dir,'Editorial proof.json'),report)
  return {output:dir,frames:base.frames,untouched:report.untouchedMatching,changed:changed.length,
    audioOnlyFresh:report.render.audio.fresh,wallMs:report.wallMs,decoded:a.verified.decodedSHA256}
}
