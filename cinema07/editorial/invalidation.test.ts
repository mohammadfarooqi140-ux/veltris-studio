import {expect,test} from 'bun:test'
import {sample, timeline, validate, digest} from './index'
import {delta} from './revision'

test('09: trimming or restoring one PCM sample only invalidates the final audio frame',()=>{
  const a=timeline(),b=validate({...a,samples:a.samples-1})
  const tail=a.frames-1
  expect(sample(a,tail).audioKey).not.toEqual(sample(b,tail).audioKey)
  expect(sample(a,tail).visualKey).toEqual(sample(b,tail).visualKey)
  for(const [first,second] of [[a,b],[b,a]]){
    expect(delta(first,second).ranges).toEqual([{start:tail,end:tail+1,audio:true,visual:false}])
  }
})
test('09: sparse cache key arrays are not interchangeable with empty input',()=>{
  expect(()=>digest({input:new Array(1)})).toThrow()
  expect(()=>digest({input:[1,,3]})).toThrow()
  expect(digest({input:[]})).not.toBe(digest({input:[null]}))
})

