import {Monitor} from '../../compute/resources'
import {policyFor,pressure,type Mode} from '../../compute/profiles'
import {admit} from '../../cinema07/render/policy'
import {type Budget} from '../../cinema07/render/contract'
import {integer,requireThat as ok} from '../../cinema07/editorial/clock'
import {local} from '../../cinema07/render/contract'
/** Local preflight only. Actual production charges including assembly belong
 * to the parent withBudget ledger; workers cannot mint separate approvals. */
export function preflight(workspace:string,budget:Budget,requested:1|2=1,mode:Mode='Balanced',backend='cpu'){
 ok(backend==='cpu','CPU only; no GPU including 1002:666F')
 integer(requested,'CPU worker request',1,2)
 const decision=admit(budget,budget.frames)
 const monitor=new Monitor(local(workspace))
 const check=()=>{
  const sample=monitor.read(),policy=policyFor(mode,{gpu:'cpu'},sample)
  ok(pressure(sample)!=='critical'&&policy.diskMB>0&&sample.rssMB<policy.memoryMB,'checkpoint: critical resource limit')
  return {decision,backend:'cpu' as const,workers:Math.min(requested,policy.workers) as 1|2,sample,policy}
 }
 return {status:check(),check}
}
/** Partition absolute frames; pre-roll sequential particle state per lane
 * using a boundary checkpoint. Never slice the budget into these ranges. */
export function chunks(start:number,end:number,workers:1|2){
 integer(start,'first frame');integer(end,'exclusive last frame',start+1);integer(workers,'workers',1,2)
 const n=Math.min(workers,end-start)
 return Array.from({length:n},(_,i)=>({start:start+Math.floor((end-start)*i/n),end:start+Math.floor((end-start)*(i+1)/n)}))
}
