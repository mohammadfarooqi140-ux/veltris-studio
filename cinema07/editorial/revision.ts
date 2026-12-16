import { join } from 'node:path'
import { readFileSync, writeFileSync, readdirSync, linkSync, unlinkSync, mkdirSync, lstatSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { validate, requireThat, digest, sample, pins, integer, type Sequence, type Pin, type Shot, type Overlay } from './index'
const find=(seq:Sequence,id:string)=>{const shot=seq.shots.find(s=>s.id===id);requireThat(shot,'unknown shot '+id);return shot}
const dependencies=(seq:Sequence,s:Shot)=>{
  const key={
    script:[seq.source?.script??'synthetic',seq.source?.notes??'',seq.source?.markers??[]],
    audio:[seq.audio,seq.sampleRate,seq.samples],
    identity:s.versions.identity,look:[s.versions.identity,s.versions.look],
    action:[s.versions.identity,s.versions.action,s.versions.seed],
    camera:[s.camera,s.offset,s.zoom], environment:[s.scene,s.versions.environment],effects:s.versions.effects,
    edit:[s.start,s.end,seq.fps,s.assets,s.framing,s.action,s.review,s.continuity,seq.overlays.filter(o=>o.end>s.start&&o.start<s.end)]}
  return {...key,preview:key}
}
export function fingerprint(seq:Sequence,shotId:string,pin:Pin){
  return digest([seq.schema,seq.id,seq.mode,shotId,pin,dependencies(seq,find(seq,shotId))[pin]])
}
export function missing(seq:Sequence){
  validate(seq)
  return seq.shots.flatMap(s=>pins.filter(pin=>!seq.approvals.some(a=>a.shotId===s.id && a.pin===pin &&
    !!a.ownerReceipt.trim() && /^[0-9a-f]{64}$/.test(a.evidenceHash) &&
    a.fingerprint===fingerprint(seq,s.id,pin))).map(pin=>s.id+':'+pin))
}
/** Trusted local operator record, not an identity provider. A chat owner decision and its evidence are both mandatory. */
export function requireApproved(seq:Sequence){
  const open=missing(seq)
  requireThat(open.length===0,'missing creative approval: '+open.join(', '))
  if(seq.mode==='locked')for(const s of seq.shots)for(const k of ['identity','look','action','environment','effects'] as const){
    requireThat(/^[0-9a-f]{64}$/.test(s.versions[k]),'bind version '+k+' to actual content before a production final')
  }
}
type Change =
  | {kind:'camera';id:string;offset?:Shot['offset'];zoom?:number;camera?:string}
  | {kind:'version';id:string;key:Exclude<keyof Shot['versions'],'seed'>;value:string}
  | {kind:'roll';id:string;cut:number}
  | {kind:'overlay';item:Overlay}
  | {kind:'omit';id:string}
  | {kind:'audioProof';take:'pulse-v1'|'pulse-v2'}
  | {kind:'approval';ownerReceipt:string;evidenceHash:string;accept:{shotId:string;pin:Pin;fingerprint:string}[]}
export type {Change}
export function edit(seq:Sequence,expected:number,change:Change){
  validate(seq);requireThat(expected===seq.revision,'stale revision')
  const next=structuredClone(seq);next.revision++
  switch(change.kind){
    case 'camera': {
      const s=find(next,change.id)
      if(change.offset!==undefined)s.offset=[...change.offset]
      if(change.zoom!==undefined)s.zoom=change.zoom
      if(change.camera!==undefined)s.camera=change.camera
      break
    }
    case 'version': {
      requireThat(['identity','look','action','environment','effects'].includes(change.key) && change.value.trim(),'bad asset binding')
      find(next,change.id).versions[change.key]=change.value
      break
    }
    case 'roll': {
      const s=find(next,change.id),other=next.shots[next.shots.indexOf(s)+1]
      requireThat(other,'last edge belongs to locked clock')
      s.end=other.start=integer(change.cut,'cut',s.start+1,other.end-1)
      break
    }
    case 'overlay': {
      requireThat(!next.overlays.some(o=>o.id===change.item.id),'duplicate overlay')
      next.overlays.push(structuredClone(change.item));break
    }
    case 'omit': {
      requireThat(next.overlays.some(o=>o.id===change.id),'unknown overlay')
      next.overlays=next.overlays.filter(o=>o.id!==change.id);break
    }
    case 'audioProof':
      requireThat(next.mode==='fixture' && ['pulse-v1','pulse-v2'].includes(change.take),'locked audio is immutable')
      next.audio=change.take; break
    case 'approval':
      requireThat(change.ownerReceipt.trim() && /^[a-f0-9]{64}$/.test(change.evidenceHash) && change.accept.length,'approval evidence required')
      for(const a of change.accept){
        requireThat(pins.includes(a.pin) && fingerprint(seq,a.shotId,a.pin)===a.fingerprint,'stale decision')
        next.approvals.push({shotId:a.shotId,pin:a.pin,fingerprint:a.fingerprint,ownerReceipt:change.ownerReceipt,
          evidenceHash:change.evidenceHash,revision:seq.revision})
      }
      break
    default:throw Error('unknown change')
  }
  return validate(next)
}
/** Bounded language: never execute pasted text or silently invent a scope. */
export function propose(seq:Sequence,request:string):Change{
  const q=request.toLowerCase().trim().replace(/[.!]$/,'').replace(/\s+/g,' ')
  if(q==='move the lantern left in crossing' && seq.mode==='fixture')return {kind:'camera',id:'crossing',offset:[-.144,0,0]}
  const z=/^zoom (in|out) (\d{1,2})% (?:in|on) ([a-z0-9._-]+)$/.exec(q)
  if(z && +z[2]>0 && +z[2]<=50){
    const shot=find(seq,z[3])
    return {kind:'camera',id:shot.id,zoom:shot.zoom*(1+(z[1]==='out'?-1:1)*Number(z[2])/100)}
  }
  const cut=/^cut after ([a-z0-9._-]+) at frame (\d+)$/.exec(q)
  if(cut)return {kind:'roll',id:find(seq,cut[1]).id,cut:Number(cut[2])}
  throw Error('ambiguous request; clarify shot and change before editing')
}
export function delta(before:Sequence,after:Sequence){
  requireThat(before.id===after.id&&before.frames===after.frames&&before.fps===after.fps,'incompatible clocks')
  const ranges:{start:number,end:number,visual:boolean,audio:boolean}[]=[]
  // Hash only at segment boundaries: visual inputs and the audio lock are
  // piecewise constant, and time is identical for both versions.
  validate(before);validate(after)
  // The final frame alone may be shorter if the PCM tail is retrimmed.
  const edges=[...new Set([0,before.frames-1,before.frames,...[before,after].flatMap(s=>
    [...s.shots.map(x=>x.start),...s.overlays.flatMap(o=>[o.start,o.end])])])].sort((a,b)=>a-b)
  for(let i=0;i<edges.length-1;i++){
    const f=edges[i],end=edges[i+1]
    const a=sample(before,f),b=sample(after,f),visual=a.visualKey!==b.visualKey,audio=a.audioKey!==b.audioKey
    if(!visual&&!audio)continue
    const prev=ranges.at(-1)
    if(prev&&prev.end===f&&prev.visual===visual&&prev.audio===audio)prev.end=end
    else ranges.push({start:f,end,visual,audio})
  }
  return {before:digest(before),after:digest(after),ranges}
}
type Entry={sequence:Sequence,parent:string,sha256:string}
const path=(root:string,n:number)=>join(root,'take-'+String(integer(n,'revision',0,99999999)).padStart(8,'0')+'.json')
function immutableWrite(root:string,sequence:Sequence,parent:string){
  validate(sequence)
  const payload={sequence,parent}, entry={...payload,sha256:digest(payload)},dest=path(root,sequence.revision)
  const tmp=join(root,'.txn-'+randomUUID())
  writeFileSync(tmp,JSON.stringify(entry,null,2),{flag:'wx',mode:0o600})
  try{linkSync(tmp,dest)}finally{unlinkSync(tmp)}
  return entry
}
export function create(root:string,seq:Sequence){
  validate(seq);requireThat(seq.revision===0,'new sequence must be revision 0')
  mkdirSync(root,{recursive:false});return immutableWrite(root,seq,'genesis')
}
export function read(root:string,rev?:number):Entry{
  requireThat(!lstatSync(root).isSymbolicLink(),'no linked stores')
  const count=readdirSync(root).filter(n=>/^take-\d{8}\.json$/.test(n)).length
  const last=integer(rev??count-1,'revision',0,count-1)
  let parent='genesis', entry:Entry|undefined
  for(let i=0;i<=last;i++){
    const file=path(root,i)
    requireThat(!lstatSync(file).isSymbolicLink(),'no linked revisions')
    entry=JSON.parse(readFileSync(file,'utf8')) as Entry
    const sequence=validate(entry.sequence)
    requireThat(sequence.revision===i&&entry.parent===parent&&digest({sequence,parent})===entry.sha256,'revision integrity failure')
    parent=entry.sha256
  }
  return entry!
}
export function commit(root:string,expected:number,command:Change|{kind:'restore';revision:number}){
  const current=read(root)
  requireThat(current.sequence.revision===expected,'stale revision')
  const next=command.kind==='restore'?{...read(root,command.revision).sequence,revision:expected+1}:edit(current.sequence,expected,command)
  return immutableWrite(root,next,current.sha256)
}
