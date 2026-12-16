import { expect,test } from 'bun:test'
import { AtmosphereCache, atmosphereAt, splitAtmosphere, weatherField, type Component, type WeatherContext } from './index'
import { beaconShot } from './fixture'
import { validateLayer } from '../qa/composite'

const make=(frame=144)=>beaconShot(frame,'premium',80,45)
const sum=(a:Uint8Array)=>a.reduce((n,v)=>n+v,0)
test('weather / independent mattes, alpha edges, holdouts, active and inactive cues',()=>{
  const {ctx,options}=make()
  const layer=atmosphereAt(ctx,options)
  validateLayer(ctx,layer)
  expect(sum(layer.matte)).toBeGreaterThan(0)
  let hidden=0,hot=0
  for(let i=0;i<layer.matte.length;i++){
    const a=layer.matte[i]
    if(a!==layer.rgba[4*i+3]||(!a&&Number.isFinite(layer.depth[i]))||
      (a&&!(layer.depth[i]<ctx.depth![i])))throw Error('Bad depth or matte')
    if(a>1&&a<80&&layer.rgba[4*i]>178)hot++
    if(ctx.depth![i]===Math.fround(2.8)&&!a)hidden++
  }
  expect(hot).toBeGreaterThan(0)
  expect(hidden).toBeGreaterThan(0)
  const outputs=[...splitAtmosphere({...ctx,depth:undefined},options)]
  expect(outputs.length).toBe(6)
  for(const pass of outputs)expect(sum(pass.matte)).toBeGreaterThan(0)
  const opaque={...ctx,depth:new Float32Array(ctx.width*ctx.height).fill(.01)}
  expect(sum(atmosphereAt(opaque,options).rgba)).toBe(0)
  expect(sum(atmosphereAt(make(128).ctx,{...options,components:['dust']}).rgba)).toBe(0)
})
test('weather / wind direction and illumination affect only intended samples',()=>{
  const {ctx,options}=make()
  const points=(wind:number)=>weatherField({...ctx,wind:[wind,0,0]},options)
  const a=points(1),b=points(-1)
  for(const k of ['dust','smoke','ember','mist'] as Component[]){
    const p=a.findIndex(p=>p.kind===k)
    expect(a[p].centre[0]).toBeGreaterThan(b[p].centre[0])
    expect(a[p].centre[1]).toBe(b[p].centre[1])
  }
  const sun=(x:number)=>sum(atmosphereAt(ctx,{...options,sun:x,components:['shaft']}).matte)
  expect(sun(1)).toBeGreaterThan(sun(0))
  const closed=weatherField({...ctx,lantern:[0,1,0]})
  expect(closed.some(p=>p.kind==='fire')).toBeTrue()
  expect(closed.some(p=>p.kind==='ember')).toBeFalse()
})
test('weather / exact global sampling and noncycling eddies',()=>{
  const {ctx,options}=make()
  const render=(c:WeatherContext)=>atmosphereAt(c,options).rgba
  const r=render(ctx)
  expect(Buffer.compare(r,render({...ctx,frame:288,fps:60}))).toBe(0)
  const cost=(b:Uint8Array)=>r.reduce((n,v,i)=>n+Math.abs(v-b[i])*(i%4===3?1:0),0)/(ctx.width*ctx.height)
  const at=(frame:number)=>render({...ctx,frame,seconds:frame/30})
  const jitter=cost(at(145))
  expect(jitter).toBeGreaterThan(0)
  expect(jitter).toBeLessThan(7)
  expect(cost(at(174))).toBeGreaterThan(jitter)
  expect(cost(at(204))).toBeGreaterThan(jitter)
  expect(Buffer.compare(r,at(144))).toBe(0)
})
test('weather / cache isolates mutation, quality, mask, camera, seed and budget',()=>{
  const {ctx,options}=make()
  const bytes=ctx.width*ctx.height*9,cache=new AtmosphereCache(bytes)
  const a=cache.resolve(ctx,options)
  a.layer.matte.fill(0)
  const b=cache.resolve(ctx,options)
  expect(b.hit).toBeTrue()
  expect(sum(b.layer.matte)).toBeGreaterThan(0)
  expect(cache.resolve({...ctx,seed:156},options).key).not.toBe(a.key)
  expect(cache.resolve({...ctx,quality:'preview'},options).key).not.toBe(a.key)
  expect(cache.resolve({...ctx,camera:'other'},options).key).not.toBe(a.key)
  ctx.depth![0]=.15
  expect(cache.resolve(ctx,options).key).not.toBe(a.key)
  expect(cache.bytes).toBe(bytes)
  cache.clear()
  expect(cache.bytes).toBe(0)
})
test('weather / implicit fracture path, fail-closed inputs',()=>{
  const {ctx}=make()
  expect(sum(atmosphereAt(ctx).matte)).toBeGreaterThan(0)
  expect(()=>atmosphereAt({...ctx,project:undefined})).toThrow()
  expect(()=>atmosphereAt({...ctx,depth:new Float32Array(2)})).toThrow()
  expect(()=>atmosphereAt({...ctx,seconds:ctx.seconds+.01})).toThrow()
  expect(()=>atmosphereAt(ctx,{density:4})).toThrow()
})
