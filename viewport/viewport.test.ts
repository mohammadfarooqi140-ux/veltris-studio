import {test,expect} from 'bun:test'
import * as T from 'three'
import {fixture} from './fixture'
import {renderCPU} from './cpu'
import {hierarchy,GeometryStore} from './mesh'
import {makeCamera,Stage} from './stage'
import {Picker,DrawList} from './draw'
import {checkAdapter,limits,resolution,AdaptiveScale} from './contracts'

test('only allow the actual integrated Windows adapter, no guess when hidden',()=>{
  expect(checkAdapter('ANGLE (AMD, AMD Radeon(TM) R5 Graphics (0x00009851) Direct3D11 vs_5_0 ps_5_0, D3D11)').ok).toBeTrue()
  for(const s of ['', 'ANGLE (AMD, AMD Radeon HD 8500M (0x0000666F))','AMD Radeon R5 Graphics',
    'Radeon R5 M230','AMD Radeon R5 Graphics (0x666F)','AMD Radeon R5 Graphics (0x9851) + Radeon HD 8500M',
    'SwiftShader Device (Subzero)','Microsoft Basic Render Driver','ANGLE'])expect(checkAdapter(s).ok).toBeFalse()
})
test('profile resolution and hysteresis never exceed targets',()=>{
  expect(resolution(1600,900,limits('Eco'),1,false)).toEqual([1280,720])
  expect(resolution(7680,4320,limits('Maximum'),1,false)).toEqual([3840,2160])
  expect(resolution(3840,2160,limits('Maximum'),1,true)).toEqual([1280,720])
  const a=new AdaptiveScale()
  for(let i=0;i<4;i++)a.observe(70,30)
  expect(a.factor).toBe(1);a.observe(70,30);expect(a.factor).toBe(.875)
  for(let i=0;i<36;i++)a.observe(33.3,30)
  expect(a.factor).toBe(1)
})
test('transforms honor parent rotation, reject cycles',()=>{
  const scene=fixture(2),p=scene.objects[0],child=scene.objects[1]
  p.transform.position=[4,0,0];p.transform.rotation=[0,Math.PI/2,0]
  child.parent_id=p.id;child.transform.position=[0,0,1]
  expect(hierarchy(scene.objects).nodes.get(child.id)!.matrixWorld.elements[12]).toBeCloseTo(5,5)
  p.parent_id=child.id
  expect(()=>hierarchy(scene.objects)).toThrow(/cycle/)
})
test('reuses unchanged buffers, invalidates changed attributes, survives invalid packet',()=>{
  const m=fixture().meshes,store=new GeometryStore()
  store.update(m)
  const g=store.get('sphere')
  store.update(structuredClone(m))
  expect(store.hits).toBe(1)
  m[0].positions[0]+=.1
  store.update(m)
  expect(store.get('sphere')).not.toBe(g)
  const stillGood=store.get('sphere')
  m[0].indices[0]=1e8
  expect(()=>store.update(m)).toThrow(/Bad preview/)
  expect(store.get('sphere')).toBe(stillGood)
  store.clear();expect(store.bytes()).toBe(0)
})
test('headless: retained geometry, rerender deterministic, material and camera changes visible',()=>{
  const scene=fixture(), before=JSON.stringify(scene)
  const render=()=>renderCPU(scene,{width:128,height:128,view:'front'})
  const a=render(),b=render()
  expect(a.drawCalls).toBe(1);expect(a.triangles).toBeGreaterThan(50)
  expect(a.pixels).toEqual(b.pixels)
  expect(JSON.stringify(scene)).toBe(before)
  const center=(64*128+64)*4
  expect(a.pixels[center]).toBeGreaterThan(a.pixels[center+2])
  scene.materials[0].base_color=[.02,.3,.9,1]
  const updated=render()
  expect(updated.pixels[center]).toBeLessThan(updated.pixels[center+2])
  expect(renderCPU(scene,{width:128,height:128,view:'top'}).pixels).not.toEqual(updated.pixels)
  expect(()=>renderCPU(scene,{width:999999})).toThrow(/bounds/)
  expect(()=>renderCPU(scene,{cameraId:'not-a-camera'})).toThrow(/Unknown camera/)
})
test('picking and CPU depth favor near surface; projected proxies preserve editable master',()=>{
  const scene=fixture(),a=scene.objects[0]
  const b=structuredClone(a)
  b.id='nearer';b.transform.position=[0,0,.8];b.material_id='jade'
  scene.objects.unshift(b)
  const stage=new Stage(),picker=new Picker()
  stage.set(scene)
  const {camera}=makeCamera(stage,128,128,'front')
  expect(picker.get(stage,camera,new T.Vector2())).toBe(b.id)
  expect(picker.get(stage,camera,new T.Vector2(.99,.99))).toBeNull()
  const r=renderCPU(scene,{width:128,height:128,view:'front'}),i=(64*128+64)*4
  expect(r.pixels[i+1]).toBeGreaterThan(r.pixels[i])
  stage.updateLOD(camera.position,12,b.id)
  expect(stage.proxies.size).toBe(1);expect(stage.proxies.has(b.id)).toBeFalse()
  expect(stage.geometry(stage.nodes.get(a.id)!).index!.count).toBe(36)
  expect(scene.meshes[0].indices.length).toBeGreaterThan(36)
  stage.clear();picker.dispose()
})
test('batching groups compatible instances, preserves mirrored draws and releases resources',()=>{
  const scene=fixture(5),stage=new Stage(),draw=new DrawList(stage)
  scene.objects[0].transform.scale=[-1,1,1]
  stage.set(scene)
  const setup={shadowMap:{enabled:false,needsUpdate:false}} as unknown as T.WebGLRenderer
  draw.rebuild(setup,'material',limits('Balanced'))
  expect(draw.stats().instances).toBeGreaterThan(12)
  expect(draw.stats().textureBytes).toBeGreaterThan(0)
  expect(draw.stats().batches).toBeLessThan(scene.objects.length)
  draw.rebuild(setup,'wireframe',limits('Eco'))
  expect(draw.stats().textureBytes).toBe(0)
  draw.dispose();stage.clear()
})

import {SurfacePool} from './materials'
import {encodeBaseColor} from '../materials/index.mjs'
test('embedded images use verified lower-left RGBA, reuse a shared tile, invalidate, clear',()=>{
  const pool=new SurfacePool(),g=new T.PlaneGeometry()
  const p=limits('Custom',{textureSize:100,renderingQuality:'standard'})
  const surface=fixture().materials[0]
  const pixel=(r:number,g:number,b:number)=>encodeBaseColor({width:1,height:1,data:new Uint8Array([r,g,b,255])})
  const get=()=>pool.material(surface,'material',p,g) as T.MeshStandardMaterial
  surface.embedded_base=pixel(255,0,0)
  pool.begin()
  const red=get()
  expect(red.map?.colorSpace).toBe(T.SRGBColorSpace)
  expect(Array.from((red.map as T.DataTexture).image.data)).toEqual([255,0,0,255])
  expect((red.normalMap as T.DataTexture).image.width).toBe(64)
  expect(red.map).toBe(get().map)
  pool.finish()
  expect(pool.embeddedCount).toBe(1)
  surface.embedded_base=pixel(0,0,255)
  pool.begin()
  const blue=get()
  expect(blue.map).not.toBe(red.map)
  expect(Array.from((blue.map as T.DataTexture).image.data)).toEqual([0,0,255,255])
  pool.finish()
  expect(pool.embeddedCount).toBe(1)
  surface.embedded_base='https://invalid.example.invalid/must-not-fetch'
  pool.begin();const plain=get();pool.finish()
  expect((plain.map as T.DataTexture).image.width).toBe(64)
  expect(pool.embeddedCount).toBe(0)
  pool.clear();g.dispose()
  expect(pool.bytes).toBe(0)
})



test('derived pose reuses buffers without changing the master on reset or rejected topology',()=>{
  const stage=new Stage(),master=fixture(1), original=master.meshes[0]
  const dynamic={...original,metadata:{dynamic_surface:true}}
  const sample={...master,meshes:[dynamic]}
  stage.set(sample)
  const geometry=stage.store.get(dynamic.id)!
  const x=original.positions[0]
  const moved={...dynamic,positions:dynamic.positions.map((v,i)=>i===0?v+.25:v)}
  const packet={...sample,meshes:[moved],objects:sample.objects.map(o=>({...o,transform:{...o.transform,position:[1,2,3] as [number,number,number]}}))}
  expect(stage.pose(packet)).toBeTrue()
  expect(stage.store.get(dynamic.id)).toBe(geometry)
  expect(geometry.attributes.position.getX(0)).toBeCloseTo(x+.25)
  expect(stage.nodes.get(sample.objects[0].id)!.position.toArray()).toEqual([1,2,3])
  expect(original.positions[0]).toBe(x)
  expect(stage.pose({...packet,meshes:[{...moved,indices:[0,1,2]}]})).toBeFalse()
  expect(geometry.attributes.position.getX(0)).toBeCloseTo(x+.25)
  stage.set(master)
  expect(stage.store.get(dynamic.id)!.attributes.position.getX(0)).toBeCloseTo(x)
  stage.clear()
})

