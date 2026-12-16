import {describe,test,expect} from 'bun:test'
import {checkFX,type FXContext} from './contract'
import {random01,noise3} from './noise'
import {FXCache,fxKey} from './cache'
import {MistTrack,type Emitter} from './mist'
import {chunks,preflight} from './guard'
import {coverage,filteredNoise} from './shader'
import {sha} from '../../cinema07/editorial/clock'

const c:FXContext={frame:1800,fps:30,seconds:60,seed:43,revision:1,width:2,height:2,camera:'still',variant:'before',quality:'preview',wind:[1,0,2],event:4.3}
const e:Emitter={count:6,origin:[-2,0,1],wind:[.1,.1,.2],seed:4,lift:.8,span:.7}
const key=fxKey('base',c,{mesh:sha('orig')})
describe('08.5 local guard, immutable pixels, continuous state',()=>{
 test('global clock; reject synthetic time and drift',()=>{
  expect(checkFX(c)).toBe(c);expect(()=>checkFX({...c,seconds:59.999})).toThrow()
  expect(()=>checkFX({...c,frame:-2})).toThrow()
  expect(()=>checkFX({...c,depth:new Float32Array(1)})).toThrow()
 })
 test('never wake an adapter, allow no extra workers or unapproved sequence',()=>{
  const b={id:'probe',frames:13,expectedMs:1000,upperMs:4500,capMs:5000}
  expect(()=>preflight(import.meta.dir,b,1,'Balanced','1002:666F')).toThrow(/CPU only/)
  expect(()=>preflight(import.meta.dir,b,3 as 1)).toThrow(/worker/)
  expect(()=>preflight(import.meta.dir,b,1)).toThrow(/approval/)
  expect(chunks(125,130,2)).toEqual([{start:125,end:127},{start:127,end:130}])
 })
 test('one and two independently evaluated simulation lanes match, including boundary overlap and seek',()=>{
  const frames=[1799,1800,1801,3599,3600,3601],one=new MistTrack(e),many=new MistTrack(e)
  const ref=frames.map(f=>{one.at(f,30);return one.stateHash})
  many.at(1798,30)
  const checkpoint=many.checkpoint(),two=new MistTrack(e)
  two.restore(checkpoint)
  const actual=[many,two].flatMap((lane,i)=>frames.slice(i*3,i*3+3).map(f=>{lane.at(f,30);return lane.stateHash}))
  expect(actual).toEqual(ref)
  expect(two.at(3600,60)).toEqual(one.at(1800,30))
  expect(one.stateHash).toEqual(ref[1])
  expect(one.stateBytes).toBe(40+3*6*7*8)
 })
 test('corrupt history or a different emitter must not enter active state',()=>{
  const m=new MistTrack(e);m.at(19,30);const before=m.stateHash,b=m.checkpoint()
  expect(()=>new MistTrack({...e,seed:8}).restore(b)).toThrow()
  b[3]^=3;expect(()=>m.restore(b)).toThrow();expect(m.stateHash).toBe(before)
 })
 test('noise repeatability, smooth lattice and subpixel footprint response',()=>{
  expect(random01(7,8,9)).toBe(random01(7,8,9));expect(random01(7,8,8)).not.toBe(random01(7,8,9))
  expect(Math.abs(noise3(.999999,.2,.33)-noise3(1.000001,.2,.33))).toBeLessThan(1e-8)
  expect(filteredNoise(.4,.3,0,11,.53)).toBe(.5)
  expect(coverage(0,.1)).toBeLessThan(coverage(0,.4))
 })
 test('linear Z and straight bytes survive compression; changing retrieved bytes cannot contaminate a hit',()=>{
  const cache=new FXCache({maxBytes:8192}),input={id:'test',rgba:new Uint8Array([55,177,13,99]),matte:new Uint8Array([99]),depth:new Float32Array([Infinity])}
  const a=cache.obtain(key,()=>input)
  input.rgba[0]=0
  const b=cache.obtain(key,()=>{throw Error('recomputed')})
  expect(b.hash).toBe(a.hash);expect(b.layer.rgba![0]).toBe(55);expect(b.layer.depth![0]).toBe(Infinity)
  expect(b.layer.matte![0]).toBe(99)
  expect(()=>cache.obtain('x',()=>input)).toThrow()
 })
 test('global rev and unrelated effects do not evict immutable plates, but full dependency keys do',()=>{
  expect(fxKey('base',{...c,revision:3,variant:'after'},{mesh:sha('orig')})).toBe(key)
  for(const k of [fxKey('base',c,{mesh:sha('edited')}),fxKey('base',c,{mesh:sha('orig')},[key]),
    fxKey('base',{...c,quality:'premium'},{mesh:sha('orig')}),fxKey('base',{...c,seed:42},{mesh:sha('orig')})])expect(k).not.toBe(key)
  expect(()=>fxKey('base',c,{bytes:new Uint8Array(3)})).toThrow()
 })
 test('LRU payload cap, no stale pixels after eviction',()=>{
   const cache=new FXCache({maxBytes:256})
   for(let i=0;i<3;i++)cache.obtain(sha('frame'+i),()=>({id:'layer',rgba:new Uint8Array([0,0,0,i])}))
   expect(cache.stats().rows).toBe(1);expect(cache.stats().evictions).toBe(2)
   expect(cache.stats().bytes).toBeLessThanOrEqual(256)
 })
})
