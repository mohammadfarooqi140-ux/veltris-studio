import {decide,estimateJob} from '../../compute04/policy'
import {settingsOf,modeOf,policyFor,inRange,pressure} from '../../compute/profiles'
import {Monitor} from '../../compute/resources'
import {validate,validId} from '../editorial'
import {requireApproved} from '../editorial/revision'
import {type RenderJob,type Budget,check,local} from './contract'
import {existsSync} from 'node:fs'
import {dirname} from 'node:path'
export function options(job:RenderJob){
 const seq=validate(job.sequence),{width,height}=job
 validId(job.id);validId(job.cacheNamespace??'shared');local(job.root)
 check(['study','fixture','native'].includes(job.source),'unknown source')
 check(job.source==='native'||seq.mode===job.source,'source and sequence type differ')
 const purpose=job.purpose??'preview'
 check(['preview','master','layout'].includes(purpose),'unknown intent')
 if(purpose==='master')requireApproved(seq)
 const format=job.format??(job.transparent||purpose==='master'?'png':'jpg')
 check(format==='jpg'||format==='png','invalid format')
 check(format==='png'||!job.transparent&&purpose!=='master','master and alpha require PNG')
 check(job.quality===undefined||format==='jpg'&&inRange(job.quality,1,100),'invalid JPEG quality')
 check(!job.layoutTriangles||purpose==='layout'&&inRange(job.layoutTriangles,100,3000000),'proxies are for layout only')
 check(!job.temporalSamples||job.temporalSamples===1||job.temporalSamples===2,'temporal samples')
 check(!job.temporalSamples||job.temporalSamples===1||job.source!=='fixture','fixture has no temporal sampling')
 check(inRange(width,32,4096)&&inRange(height,32,4096)&&width*height<=8388608,'invalid dimensions')
 check(inRange(job.workers??1,1,2),'use one or two local workers')
 check(job.stopAfter===undefined||inRange(job.stopAfter,1,seq.frames),'bad checkpoint')
 const selected=job.shotId===undefined?undefined:seq.shots.find(s=>s.id===job.shotId)
 if(job.shotId!==undefined)check(selected,'no such shot')
 const start=job.start??selected?.start??0,end=job.end??selected?.end??seq.frames
 check(inRange(start,selected?.start??0,(selected?.end??seq.frames)-1)&&inRange(end,start+1,selected?.end??seq.frames),'range outside shot')
 const profile=modeOf(job.profile??'Balanced')
 check(!job.custom||profile==='Custom','settings require Custom')
 const custom=settingsOf(job.custom??{})
 check(!custom.gpu||custom.gpu==='cpu','CPU only; no GPU adapter can be enabled')
 check(!custom.workers||custom.workers<=2,'no 3+ workers')
 let dir=local(job.root)
 while(!existsSync(dir)&&dirname(dir)!==dir)dir=dirname(dir)
 const monitor=new Monitor(dir),machine=monitor.read(),policy=policyFor(profile,{...custom,gpu:'cpu'},machine)
 const workers=Math.min(job.workers??1,policy.workers,end-start)
 const spec={width,height,source:job.source,format,quality:format==='jpg'?job.quality??93:undefined,
   antialias:job.antialias??purpose==='master',purpose,temporalSamples:job.temporalSamples??1,transparent:job.transparent??false,layoutTriangles:job.layoutTriangles,filaments:job.filaments}
 return {spec,start,end,workers,policy,monitor,machine,profile}
}
export function admit(b:Budget,requestFrames:number,production=false) {
 validId(b.id)
 const {frames,upperMs,expectedMs,capMs,assemblyReserveMs=0,priorMs=0}=b
 check(inRange(frames,requestFrames,1e8)&&inRange(expectedMs,1,86400000,false)&&inRange(upperMs,expectedMs,86400000,false)
   &&inRange(capMs,upperMs,86400000,false)&&inRange(priorMs,0,capMs,false)&&inRange(assemblyReserveMs,0,capMs,false),'whole job or cap invalid')
 check(upperMs<=1800000||b.exceptional===true,'optimize first; exceptional jobs require separate approval')
 check(capMs<=1800000||b.exceptional===true,'ordinary job cap exceeds 30 min')
 const decision=decide(Math.max(upperMs,capMs),Math.min(frames,3600))
 const approval=decision!=='automatic'||production||frames>=12||b.exceptional
 if(approval)check(typeof b.approvalId==='string'&&b.approvalId.trim().length>4,'whole package needs explicit user approval')
 check(priorMs+assemblyReserveMs<capMs,'no remaining time after prior work and assembly')
 return approval?'approved':'routine'
}
/** Uncalibrated prior for planning. The external package estimate can use measured end-to-end samples
 * of this exact worker path. P06 multi-frame >60s and the substantial-job guard still apply. */
export function estimate(job:RenderJob,triangles=120000,assemblyMs=2500){
 const {spec,start,end,workers,policy,machine,profile}=options(job)
 check(inRange(assemblyMs,0,86400000),'invalid assembly estimate')
 const frames=end-start
 const obs=estimateJob({width:spec.width,height:spec.height,backend:'raster',triangles,
   frames:1,mode:profile,custom:job.custom,samples:(spec.antialias&&spec.width*spec.height<=1048576?4:1)*(spec.temporalSamples??1)})
 const codec=8+spec.width*spec.height*.00045
 const prior=job.source==='fixture'?(10+spec.width*spec.height*.0006):obs.perFrameMs
 const expectedMs=Math.ceil(1200+frames*(prior+codec)+assemblyMs)
 const upperMs=Math.ceil(12000+frames*((job.source==='fixture'?prior*3:obs.highMs)+codec*3)+assemblyMs*2)
 const needsApproval=frames>=12||job.purpose==='master'||decide(upperMs,Math.min(frames,3600))!=='automatic'
 const resources=pressure(machine)==='critical'||policy.diskMB<1||obs.estimateMiB*workers>policy.memoryMB
 return {id:job.id,workers,frames,expectedMs,upperMs,assemblyMs,profile,confidence:'uncalibrated; no worker speedup assumed',
   decision:resources?'resource-limit':upperMs>1800000?'optimize':needsApproval?'approval':'automatic',
   alternatives:['Reduce preview resolution or use a proxy','Keep production masters untouched','Calibrate a bounded sample; never split to bypass approval'],
   policy,estimateMiB:obs.estimateMiB*workers}
}
