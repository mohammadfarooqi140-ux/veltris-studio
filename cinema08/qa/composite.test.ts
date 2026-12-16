import {expect,test} from 'bun:test'
import {composite,depthMatte,validateLayer} from './composite'
import type {FXContext} from '../execution/contract'
const ctx:FXContext={width:3,height:1,frame:129,fps:30,seconds:4.3,seed:26,quality:'preview',variant:'after',revision:2,camera:'q',wind:[0,0,1],event:4.3}
const mono=(n:number,a=255)=>new Uint8Array([n,n,n,a,n,n,n,a,n,n,n,a])
const black=mono(0),white=mono(255)
const fg={id:'fg',rgba:white,depth:new Float32Array([1,3,Infinity])}
test('straight over is linear, unassociated RGBA and hidden colour does not leak',()=>{
  const r=composite(ctx,black,[{id:'linear',rgba:mono(255,128)}])
  expect(r.rgba[0]).toBe(188)
  expect(r.matte[0]).toBe(128)
  const h=mono(255,0);h[0]=0
  expect(composite(ctx,h,[]).rgba).toEqual(mono(0,0))
  expect(composite(ctx,h,[{id:'linear',rgba:mono(115,120)}]).rgba).toEqual(mono(115,120))
})
test('ordered linear z, actor mask and immutable sources',()=>{
  const bd=new Float32Array([2,2,Infinity])
  const r=composite({...ctx,depth:bd},black,[fg])
  expect([...r.matte]).toEqual([255,0,255]); expect([...bd]).toEqual([2,2,Infinity])
  expect(r.stats.layers[0].occluded).toBe(1)
  const receiver={id:'back',rgba:mono(20),depth:new Float32Array([1.01,5,2])}
  const b=composite(ctx,black,[fg,receiver],{baseDepth:bd})
  expect([...b.depth]).toEqual([1,2,2]);expect(b.rgba[0]).toBe(255)
  const m=depthMatte(new Float32Array([1,2,Infinity]),.2,1.5,1)
  expect([...m]).toEqual([255,128,0])
  const h=composite(ctx,black,[fg,receiver],{holdout:m})
  expect([...h.matte]).toEqual([0,127,255])
  expect(h.rgba[0]).toBe(0);expect(h.rgba[4]).toBe(187)
  expect(black).toEqual(mono(0));expect(white).toEqual(mono(255))
})
test('receiver light, contact shadow and channel match',()=>{
  const r=composite(ctx,mono(120),[],{spill:{matte:new Uint8Array([255,0,0]),rgb:[.4,.2,.1]},shadow:new Uint8Array([0,255,0]),shadowStrength:.6})
  expect(r.rgba[0]).toBeGreaterThan(r.rgba[1]);expect(r.rgba[1]).toBeGreaterThan(r.rgba[2])
  expect(r.rgba[4]).toBeLessThan(120);expect(r.rgba[8]).toBe(120)
  const s=composite(ctx,black,[fg],{controls:{fg:{gain:[0,1,0],mask:new Uint8Array([255,0,0])}}})
  expect([...s.rgba.slice(0,5)]).toEqual([0,255,0,255,0])
})
test('shutter motion blur tests each tap against plate and preserves transparent edges',()=>{
  const spark={id:'spark',rgba:new Uint8Array([255,0,0,0,0,255,0,255,255,0,0,0]),depth:new Float32Array([Infinity,2,Infinity])}
  const r=composite(ctx,mono(200,0),[spark],{baseDepth:new Float32Array([1,3,3]),controls:{spark:{velocity:[3,0],shutter:1,samples:3}}})
  expect([...r.matte]).toEqual([0,85,85]);expect(r.rgba[9]).toBe(255);expect(r.rgba[8]).toBe(0)
  expect(r.stats.layers[0].rejectedTaps).toBeGreaterThan(0)
})
test('grain and bloom: deterministic out of order, fully protected foreground stable',()=>{
  const plate=mono(100);plate.set([255,255,255,255],4)
  const cfg={holdout:new Uint8Array([255,0,0]),grain:.05,bloom:{radius:1,threshold:.6,strength:.2}}
  const a=composite(ctx,plate,[],cfg),b=composite({...ctx,frame:130,seconds:130/30},plate,[],cfg)
  expect(composite(ctx,plate,[],cfg).rgba).toEqual(a.rgba)
  expect(a.rgba[0]).toBe(100);expect(a.rgba[8]).toBeGreaterThan(100)
  expect(a.linear[8]).not.toBe(b.linear[8])
})
test('reject bad dimensions, stale controls, invalid depth, duplicate ids, repeated transform and clock drift',()=>{
  expect(()=>composite(ctx,black,[fg,fg])).toThrow()
  expect(()=>validateLayer(ctx,{...fg,depth:new Float32Array([0,2,3])})).toThrow()
  expect(()=>validateLayer(ctx,{...fg,depth:new Float32Array([NaN,2,3])})).toThrow()
  expect(()=>composite(ctx,black,[],{inputGraded:true,grade:{exposure:.01}})).toThrow()
  expect(()=>composite(ctx,black,[],{controls:{stale:{}}})).toThrow()
  expect(()=>composite(ctx,black,[],{baseDepth:new Float32Array(1)})).toThrow()
  expect(()=>composite({...ctx,seconds:4.2},black,[])).toThrow()
  expect(()=>composite(ctx,new Uint8Array(1),[])).toThrow()
})
