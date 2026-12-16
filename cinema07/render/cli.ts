/** Local operator only. Job files are data, never imported as executable modules.
 * Budget receipts come from a separate operator argument, never the scene or job. */
import {resolve} from 'node:path'
import {readFileSync} from 'node:fs'
import {estimate,runJob,type RenderJob} from './index'
import {check,hash,local,getJson} from './contract'
import {study} from '../editorial'
import {edit,propose} from '../editorial/revision'
const [action,input,...args]=Bun.argv.slice(2)
async function main(){
 if(action==='example')return {id:'signal-test',root:resolve('.build/render07'),source:'study',sequence:study(),width:320,height:180,start:0,end:1,workers:1}
 if(action==='verify'){
   const r=getJson(input)
   check(r.schema==='veltris.batch/7.1'&&r.state==='complete'&&r.frames.length===r.end-r.start,'manifest incomplete')
   for(const [i,f] of r.frames.entries()){
     check(f.frame===r.start+i&&hash(readFileSync(local(f.path)))===f.hash,'missing, corrupt or out of order: '+i)
   }
   return {verified:r.frames.length,sha256:hash(readFileSync(input))}
 }
 check(['estimate','preview','range','resume','revise'].includes(action),'example | estimate <job> [triangles] | preview/resume <job> [budget] | range <job> <shotID> [budget] | revise <job> <expectedRevision> <request> | verify <manifest>')
 const job=getJson(input) as RenderJob
 check(!('budget' in job)&&!('approvalId' in job),'budget must be separate')
 if(action==='revise'){
   job.sequence=edit(job.sequence,Number(args[0]),propose(job.sequence,args.slice(1).join(' ')))
   return job
 }
 if(action==='estimate')return estimate(job,args.length?Number(args[0]):undefined)
 if(action==='range'){job.shotId=args.shift();check(!!job.shotId,'shot ID needed');delete job.start;delete job.end}
 if(action==='preview')check(job.purpose!=='master','use a reviewed range for masters')
 if(action==='resume')delete job.stopAfter
 const result=await runJob(job,args.length?getJson(args[0]):undefined)
 const {frames,...receipt}=result
 if(result.state!=='complete')process.exitCode=2
 return {...receipt,frameCount:frames.length,first:frames[0]?.path,last:frames.at(-1)?.path}
}
try{console.log(JSON.stringify(await main(),null,2))}catch(e){console.error(String(e));process.exitCode=1}
