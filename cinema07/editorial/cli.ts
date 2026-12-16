/** Operator CLI. All paths are local and chosen by the operator, never from source text. */
import {readFileSync, writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import { create, read, edit, delta, propose, commit, missing, fingerprint } from './revision'
import { study,timeline,sceneIndex,sample,fromLocked,lock,pins,captions,verifySource,requireThat, type Sequence } from './index'
const arg=(s:string)=>{requireThat(s?.trim(),'missing argument; run help');return s}
const local=(p:string)=>{const r=resolve(arg(p));requireThat(!/^[\\/]{2}/.test(r),'local files only');return r}
const text=(p:string)=>{
  const bytes=readFileSync(local(p)),v=bytes.toString('utf8')
  requireThat(Buffer.from(v).equals(bytes),'source must be lossless UTF8');return v
}
const json=(p:string)=>JSON.parse(text(p).replace(/^\uFEFF/,''))
const summary=(s:Sequence)=>({id:s.id,revision:s.revision,mode:s.mode,fps:s.fps,frames:s.frames,open:missing(s),...sceneIndex(s)})
export async function main(command:string,params:string[]){
  const [dir,a,b,c,d,e,f,g]=params
  if(!command || command==='help') return [
    'study NEW_DIR [fps]  |  timeline NEW_DIR  |  inspect DIR [revision]  |  sample DIR globalFrame',
    'lock NEW_DIR ID brief.txt script.txt narration.wav markers.json directions.json [fps]',
    'verify DIR brief.txt script.txt narration.wav  |  captions DIR script.txt NEW.vtt',
    'propose DIR "zoom out 10% in grip"  |  revise DIR expectedRevision "zoom out 10% in grip"',
    'apply DIR expectedRevision change.json  |  pins DIR  |  restore DIR expectedRevision savedRevision',
    'demo NEW_DIR approved-package.json [absolute-cache-root] (synthetic proof only; explicit render approval required)',
    'See docs/agent/cinematics.md for timeline and rendering guidance. An editorial store is not a render authorization.'
  ]
  const root=local(dir)
  switch(command){
    case 'study':return create(root,study(a===undefined?30:Number(a)))
    case 'timeline':return create(root,timeline())
    case 'inspect':return summary(read(root,a===undefined?undefined:Number(a)).sequence)
    case 'sample':return sample(read(root).sequence,Number(arg(a)))
    case 'lock':{
      const locked=lock(text(c),readFileSync(local(d)),json(e),text(b))
      const seq=fromLocked(arg(a),locked,json(f),g===undefined?30:Number(g))
      return {sha256:create(root,seq).sha256,frames:seq.frames,samples:seq.samples,shots:seq.shots.length}
    }
    case 'verify':{
      const source=read(root).sequence.source;requireThat(source,'not locked')
      verifySource(source,text(b),readFileSync(local(c)),text(a));return {status:'source verified'}
    }
    case 'captions':{
      const source=read(root).sequence.source;requireThat(source,'not locked')
      writeFileSync(local(b),captions(source,text(a)),{flag:'wx'});return {file:resolve(b),cues:source.markers.length}
    }
    case 'pins': {
      const seq=read(root).sequence
      return {revision:seq.revision,open:missing(seq),pins:seq.shots.flatMap(s=>pins.map(pin=>({shotId:s.id,pin,fingerprint:fingerprint(seq,s.id,pin)})))}
    }
    case 'propose':{
      const seq=read(root).sequence, change=propose(seq,arg(a))
      return {revision:seq.revision,change,...delta(seq,edit(seq,seq.revision,change))}
    }
    case 'revise':case 'restore':case 'apply':{
      const seq=read(root).sequence,rev=Number(arg(a)),change=command==='revise'?propose(seq,arg(b)):
        command==='restore'?{kind:'restore',revision:Number(arg(b))}:json(b)
      const result=commit(root,rev,change)
      return {sha256:result.sha256,revision:result.sequence.revision,open:missing(result.sequence),...delta(seq,result.sequence)}
    }
    case 'demo':return (await import('./proof')).demo(root,json(a),b)
    default:throw Error('unknown command; run help')
  }
}
if(import.meta.main)try{
  console.log(JSON.stringify(await main(process.argv[2],process.argv.slice(3)),null,2))
}catch(e){
  console.error(e instanceof Error?e.message:'editorial command failed');process.exitCode=1
}
