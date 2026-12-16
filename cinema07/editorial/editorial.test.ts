import {describe,expect,test} from 'bun:test'
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync} from 'node:fs'
import {join} from 'node:path'
import {sample,study,timeline,sceneIndex,lock,fromLocked,makeShot,verifySource,captions,ticks,
    safeFrame,wavLock,validate,sha,pins,type Overlay,type Sequence} from './index'
import {paintOverlays} from './overlays'
import {pulse} from './pulse'
import {read,create,edit,commit,missing,delta,fingerprint,propose,requireApproved} from './revision'
const ring:Overlay={id:'indicator',start:31,end:35,box:[.1,.1,.2,.25],rgba:[254,120,41,192],shape:'ring'}
describe('director 7.1',()=>{
  test('real rates share timecode, integer events and cut order',()=>{
    const a=study(),b=study(60)
    expect(a.frames).toBe(240);expect(b.frames).toBe(480)
    expect(a.markers).toEqual(b.markers)
    for(let f=0;f<a.frames;f++){
      const x=sample(a,f),y=sample(b,f*2),z=sample(b,f*2+1)
      expect(x.time).toEqual(y.time);expect(z.time).not.toEqual(y.time)
      expect(x.sampleStart).toBe(y.sampleStart);expect(x.sampleEnd).toBe(z.sampleEnd)
      expect(x.shot.camera).toBe(y.shot.camera)
    }
    expect(sample(a,35).shot.id).toBe('wide');expect(sample(a,36).shot.id).toBe('portrait')
    expect(()=>sample(a,240)).toThrow()
  })
  test('stable samples at 44.1k and 59fps; boundaries contiguous through 3 hours',()=>{
    for(const f of [0,59,1777,107938,637199]){
      const first=ticks(f,44100,59),end=ticks(f+1,44100,59)
      expect(end-first).toBeGreaterThanOrEqual(747)
      expect(first).toBe(Number(BigInt(f)*44100n/59n))
    }
    expect(ticks(637200,44100,59)).toBe(44100*10800)
  })
  test('audio clock, locked UTF8 spans, silent gaps, no lost partial last frame',()=>{
    const script='A & B. Go!',wav=pulse(44101,[10,24000],false,44100)
    const marks=[{start:10,end:20000,from:0,to:6},{start:24000,end:43000,from:7,to:10}]
    const source=lock(script,wav,marks,'observe'),draft=fromLocked('voice',source,
      [{...makeShot('a',0,1,'a'),marker:0},{...makeShot('b',0,1,'b'),marker:1}])
    expect(draft.frames).toBe(31);expect(sample(draft,30).sampleEnd).toBe(44101)
    expect(sample(draft,30).sampleStart).toBe(44100)
    expect(sceneIndex(draft).segments[1].start).toBe(16)
    expect(captions(source,script)).toContain('A &amp; B.')
    expect(()=>verifySource(source,script,wav,'observe')).not.toThrow()
    expect(()=>verifySource(source,'A & Q. Go!',wav,'observe')).toThrow()
    expect(()=>verifySource(source,script,wav,'different')).toThrow()
    expect(()=>lock(script,wav,[marks[1]])).toThrow()
    expect(()=>wavLock(wav.subarray(0,-1))).toThrow()
    expect(()=>edit(draft,0,{kind:'audioProof',take:'pulse-v2'})).toThrow()
    wav[44]^=1;expect(()=>verifySource(source,script,wav,'observe')).toThrow()
  })
  test('cut-aligned 124s index and audio-independent cache keys',()=>{
    const seq=timeline(),index=sceneIndex(seq)
    expect(index.batches.map(x=>[x.start,x.end])).toEqual([[0,120],[120,240],[240,248]])
    expect(index.batches[1].sampleEnd).toBe(index.batches[2].sampleStart)
    const revised=edit(seq,0,propose(seq,'Move the lantern left in crossing.'))
    expect(delta(seq,revised).ranges).toEqual([{start:120,end:136,visual:true,audio:false}])
    const audio=edit(revised,1,{kind:'audioProof',take:'pulse-v2'})
    expect(delta(revised,audio).ranges).toEqual([{start:0,end:248,visual:false,audio:true}])
    expect(sample(revised,125).id).toBe(sample(seq,125).id)
    expect(()=>propose(seq,'fix everything')).toThrow()
  })
  test('no automatic approval; locks survive only on unchanged versions',()=>{
    const a=study()
    expect(()=>requireApproved(a)).toThrow()
    const acceptance=a.shots.flatMap(s=>pins.map(pin=>({shotId:s.id,pin,fingerprint:fingerprint(a,s.id,pin)})))
    const b=edit(a,0,{kind:'approval',ownerReceipt:'TEST ONLY',evidenceHash:sha('TEST'),accept:acceptance})
    expect(()=>requireApproved(b)).not.toThrow()
    const c=edit(b,1,propose(b,'zoom out 10% in grip'))
    expect(missing(c)).toEqual(['grip:camera','grip:preview'])
    expect(missing(b)).toHaveLength(0)
    expect(()=>edit(c,2,{kind:'approval',ownerReceipt:'TEST ONLY',evidenceHash:sha('TEST'),accept:acceptance})).toThrow()
    expect(c.shots[2].zoom).toBe(.9)
    expect(delta(a,c).ranges).toEqual([{start:90,end:165,visual:true,audio:false}])
  })
  test('rebinding a scene cannot silently inherit a signed-off environment',()=>{
    const a=study(),shot=a.shots[2],prior=fingerprint(a,shot.id,'environment')
    const changed=structuredClone(a);changed.shots[2].scene='new-set'
    expect(fingerprint(changed,shot.id,'environment')).not.toBe(prior)
    expect(delta(a,changed).ranges).toEqual([{start:90,end:165,visual:true,audio:false}])
    expect(()=>edit(a,0,{kind:'camera',id:'wide',zoom:Infinity})).toThrow()
  })
  test('single edit rolls two adjacent edges only',()=>{
    const a=study(),b=edit(a,0,propose(a,'cut after wide at frame 42'))
    expect(sample(b,41).shot.id).toBe('wide');expect(sample(b,42).shot.id).toBe('portrait')
    expect(b.shots.slice(2)).toEqual(a.shots.slice(2))
    expect(()=>edit(a,0,{kind:'roll',id:'wide',cut:90})).toThrow()
    expect(()=>edit(a,1,{kind:'roll',id:'wide',cut:50})).toThrow()
    expect(()=>validate({...a,shots:a.shots.slice(1)})).toThrow()
  })
  test('optional graphics are safe in either crop, localized, no invisible colour bleed',()=>{
    const a=study(),b=edit(a,0,{kind:'overlay',item:ring})
    expect(delta(a,b).ranges).toEqual([{start:31,end:35,visual:true,audio:false}])
    for(const [w,h] of [[120,216],[216,120]]){
      const s=safeFrame(w,h),p=paintOverlays(new Uint8Array(w*h*4),w,h,[ring])
      const ix=p.findIndex((v,i)=>i%4===3&&v>0),x=(ix>>2)%w,y=Math.floor(ix/(4*w))
      expect(x).toBeGreaterThan(s.left);expect(y).toBeGreaterThan(s.top)
      expect(x).toBeLessThan(s.right);expect(y).toBeLessThan(s.bottom)
      expect(p[ix-3]).toBe(254)
    }
  })
  test('append-only CAS store, stale protection, restore, tamper detection',()=>{
    const dir=join(import.meta.dir,'../../.build')
    mkdirSync(dir,{recursive:true})
    const root=join(mkdtempSync(join(dir,'edit-fixture-')),'test')
    create(root,study())
    const p=join(root,'take-00000000.json'),original=readFileSync(p)
    commit(root,0,{kind:'camera',id:'grip',zoom:1.25})
    expect(()=>commit(root,0,{kind:'camera',id:'grip',zoom:.7})).toThrow()
    expect(read(root).sequence.shots[2].zoom).toBe(1.25)
    commit(root,1,{kind:'restore',revision:0})
    expect(read(root).sequence.shots[2].zoom).toBe(1)
    expect(readFileSync(p)).toEqual(original)
    writeFileSync(p,original.toString().replace('remy1','badActor'))
    expect(()=>read(root)).toThrow()
  })
})
