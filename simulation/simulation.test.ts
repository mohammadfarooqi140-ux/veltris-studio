import {test,expect,beforeAll} from 'bun:test'
import type {ScenePacket} from '../viewport/contracts'
import {fixture} from './fixture'
import {bakeSimulation,body,Cable,clearSimulationCache,contactPreview,Membrane,simulateScene,simulationCommands,simulationMorphs,simulationTracks,stepBoxes} from './index'
import {QUAY,HOOK,TOP} from './harbour'

let scene:ScenePacket
beforeAll(async()=>{scene=await fixture()},60000)
const point=(s:ScenePacket,id:string)=>s.objects.find(n=>n.id===id)!
const positions=(s:ScenePacket,id:string)=>s.meshes.find(m=>m.id===point(s,id).mesh_id)!.positions
const windy=(wind_mps:number)=>({...scene,objects:scene.objects.map(o=>o.id==='weather.harbour'?{...o,metadata:{wind_mps}}:o)})
test('Translational box impacts, damping, friction, limits and distance joint',()=>{
  const box=body('case',[0,4,0],[.5,.5,.5],2,[2,0,0]),floor=body('floor',[0,-.1,0],[8,.1,8],0)
  let peak=0
  for(let i=0;i<240;i++)for(const c of stepBoxes([box,floor],1/60))peak=Math.max(peak,c.impulse)
  expect(peak).toBeGreaterThan(8)
  expect(box.center[1]).toBeCloseTo(.5)
  expect(box.velocity[0]).toBeCloseTo(0)
  const link=body('link',[3,0,0],[.5,.5,.5]),other=body('other',[0,0,0],[.5,.5,.5])
  stepBoxes([link,other],1/60,0,[{a:'link',b:'other',length:2}])
  expect(link.center[0]-other.center[0]).toBeCloseTo(2)
  expect(()=>stepBoxes([box,box],1/60)).toThrow()
  expect(()=>stepBoxes(Array(49).fill(box),1/60)).toThrow()
  expect(()=>stepBoxes([floor],NaN)).toThrow()
  expect(()=>new Membrane(8,1024,true)).toThrow()
  expect(()=>new Cable([1,2,3])).toThrow()
  expect(()=>simulationCommands(-1)).toThrow()
})
test('Native packet and deterministic simulation leave source, unstaged scenes, and pinned geometry intact',()=>{
  const raw=JSON.stringify(scene)
  const a=simulateScene(scene,1.55),b=simulateScene(scene,1.55)
  expect(JSON.stringify(scene)).toBe(raw)
  expect(JSON.stringify(a)).toBe(JSON.stringify(b))
  const other={...scene,objects:scene.objects.filter(o=>o.id!=='weather.harbour')}
  expect(simulateScene(other,1)).toBe(other)
  expect(positions(a,'ship.hull')).toBe(positions(scene,'ship.hull'))
  expect(positions(a,'basin')).not.toEqual(positions(scene,'basin'))
  expect(positions(a,'ship.main.course.sail')).not.toEqual(positions(scene,'ship.main.course.sail'))
  expect(positions(a,'quay.lines').slice(0,18)).toEqual(positions(scene,'quay.lines').slice(0,18))
  const p=positions(a,'ship.flag0'),q=positions(a,'ship.flag1')
  for(let j=0;j<3;j++){
    expect(p.slice(j*15,j*15+3)).toEqual(positions(scene,'ship.flag0').slice(j*15,j*15+3))
    expect(p.slice(j*15+12,j*15+15)).toEqual(q.slice(j*15,j*15+3))
  }
  const still=simulateScene(windy(0),1.55)
  expect(positions(still,'ship.main.course.sail')).toEqual(positions(scene,'ship.main.course.sail'))
  expect(positions(still,'ship.flag1')).toEqual(positions(scene,'ship.flag1'))
  expect(()=>simulateScene(windy(21),1)).toThrow()
},60000)
test('Contact, cable attachment, motion coherence and small morph export',()=>{
  const tracks=simulationTracks(scene)
  expect(tracks.length).toBe(5)
  const track=(n:string,k:string)=>tracks.find(t=>t.target===n&&t.channel===k)!.keys
  const ys=track('weather.case','position').map(k=>k.value[1])
  const cable=track('weather.cable','scale')
  let max=0
  for(const [j,y] of ys.entries())max=Math.max(max,Math.abs(y+HOOK+cable[j].value[1]-TOP))
  expect(max).toBeLessThan(1e-5)
  expect(Math.min(...ys)).toBeCloseTo(QUAY)
  expect(Math.max(...ys)).toBeGreaterThan(3)
  expect(contactPreview(scene,3)?.inContact).toBeFalse()
  expect(contactPreview(scene,5)?.inContact).toBeTrue()
  expect(contactPreview(scene,5)?.impacts).toBeGreaterThan(0)
  const floats=track('weather.buoy','position').map(k=>k.value[1])
  expect(Math.max(...floats)-Math.min(...floats)).toBeGreaterThan(.06)
  const morphs=simulationMorphs(scene)
  expect(morphs.length).toBe(9)
  for(const m of morphs){
    expect(m.deltas[0]).toHaveLength(positions(scene,m.target).length)
    expect(m.deltas.at(-1)).toEqual(m.deltas[0])
    expect(m.deltas.every(k=>k.every(Number.isFinite))).toBeTrue()
    expect(m.deltas.some(k=>k.some(v=>Math.abs(v)>.005))).toBeTrue()
  }
})
test('Cancellable bounded bakes, exact revision and property invalidation, safe fallback',async()=>{
  clearSimulationCache()
  const cancel=new AbortController()
  await expect(bakeSimulation(scene,{signal:cancel.signal,onProgress:()=>cancel.abort()})).rejects.toThrow()
  const initial=await bakeSimulation(scene)
  expect(initial.cached).toBeFalse()
  expect((await bakeSimulation(scene)).cached).toBeTrue()
  expect((await bakeSimulation({...scene,revision:scene.revision+1})).cached).toBeFalse()
  expect((await bakeSimulation(windy(9))).cached).toBeFalse()
  const scratch=structuredClone(scene)
  const bad=positions(scratch,'ship.flag1')
  await bakeSimulation(scratch)
  bad[4]+=.25
  expect((await bakeSimulation(scratch)).cached).toBeFalse()
  bad.push(1,2,3)
  expect((await bakeSimulation(scratch)).warnings.some(w=>w.includes('flag1'))).toBeTrue()
  const high=await bakeSimulation(scene,{profile:'Maximum'})
  expect(high.fps).toBe(60)
  expect(high.bytes).toBeLessThan(4*1024*1024)
},60000)
