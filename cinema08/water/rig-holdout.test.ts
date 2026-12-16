import {expect,test} from 'bun:test'
import {mergeRigHoldout} from './rig-holdout'
const RGBA=(values:number[])=>Uint8Array.from(values)
const Z=(values:number[])=>Float32Array.from(values)
test('partial shroud coverage retains sky and honest depth, with no black transparent hole',()=>{
 const front={rgba:RGBA([45,36,30,64, 0,0,0,0, 115,33,7,255, 11,12,13,255]),depth:Z([13.25,4,5.5,99])}
 const sky={rgba:RGBA([210,228,246,255, 201,207,223,255, 0,128,234,255, 210,222,230,255]),depth:Z([Infinity,50,Infinity,44])}
 const result=mergeRigHoldout(front,sky)
 expect(Array.from(result.rgba)).toEqual([186,201,217,255, 201,207,223,255, 115,33,7,255, 210,222,230,255])
 expect(Array.from(result.depth)).toEqual([13.25,50,5.5,44])
 expect(front.rgba[3]).toBe(64)
 expect(front.depth[1]).toBe(4)
})
test('holdout rejects nonlinear/negative Z sentinels, unaligned shapes and nonopaque skies',()=>{
 const a={rgba:RGBA([20,30,40,24]),depth:Z([2])}
 expect(()=>mergeRigHoldout(a,{rgba:RGBA([100,100,100,255]),depth:Z([0])})).toThrow()
 expect(()=>mergeRigHoldout(a,{rgba:RGBA([100,100,100,40]),depth:Z([Infinity])})).toThrow()
 expect(()=>mergeRigHoldout(a,{rgba:RGBA([]),depth:Z([Infinity])})).toThrow()
})
