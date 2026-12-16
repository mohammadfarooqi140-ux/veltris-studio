import {expect,test} from 'bun:test'
import {body,sweep05,materialStudies05,cargoDrop05,spray05,bakePhysics05,bakePhysicsAsync05,clearPhysics05,
  deckPose05,applyPhysics05,physicsFromScene05,world,bollard,cleat,ctl05,names05,Net05} from './index'
import {harbourFixture05} from './fixture'
const peak=(a:ArrayLike<number>,b:ArrayLike<number>)=>Math.max(...Array.from(a,(x,i)=>Math.abs(x-b[i])))
test('swept moving boxes do not tunnel through 10 mm of timber',()=>{
  const a=body('case',[0,1,0],[.12,.05,.12],4,[3,-95,0])
  const b=body('wharf',[0,0,0],[4,.005,4],0)
  const hit=sweep05([a,b],1/30,0)
  expect(hit.contacts.length).toBe(1)
  expect(hit.contacts[0].seconds).toBeCloseTo(.945/95,8)
  expect(hit.bodies[0].velocity[1]).toBeCloseTo(95*.18,8)
  expect(hit.bodies[0].velocity[0]).toBeCloseTo(0,8)
  expect(hit.bodies[0].center[1]).toBeGreaterThan(.055)
  expect(a.center[1]).toBe(1)
})
test('opposing bodies conserve linear momentum and lose relative normal energy',()=>{
  const a=body('a',[-1,0,0],[.12,.12,.12],1,[65,0,0]),b=body('b',[1,0,0],[.12,.12,.12],2,[-45,0,0])
  const r=sweep05([a,b],1/30,0)
  const x=r.bodies[0].velocity[0],y=r.bodies[1].velocity[0]
  expect(x+2*y).toBeCloseTo(-25,7);expect(y-x).toBeCloseTo(.18*110,7)
  expect(()=>sweep05([a,a],1/30)).toThrow()
  expect(()=>sweep05([a,b],1)).toThrow()
})
test('counter catches crate at true height and friction stops slip',()=>{
  const a=cargoDrop05()
  expect(a.length).toBe(90)
  expect(Math.min(...a.map(x=>x.position[1]))).toBeCloseTo(.79,7)
  expect(a[89].position[1]).toBeCloseTo(.79,7)
  expect(Math.hypot(...a[89].velocity)).toBeLessThan(1e-7)
})
test('soft edge lattice stops on the floor, hair rooted, linked strand anchored',()=>{
  const a=materialStudies05(1),last=a[60]
  expect(last.hair.slice(0,3)).toEqual([0,1.66,0])
  expect(peak(last.hair,a[0].hair)).toBeGreaterThan(.01)
  expect(last.chain.slice(-3)).toEqual([1,.9,0])
  expect(Math.min(...a.flatMap(f=>f.soft.filter((_,i)=>i%3===1)))).toBeCloseTo(0,8)
  expect(()=>new Net05([],[])).toThrow()
})
test('spray deposits each particle once, seeded deterministic, bounded',()=>{
  const r=spray05(.3)
  expect(r.particles.length).toBeGreaterThan(6)
  expect(r.density.reduce((s,x)=>s+x,0)).toBeCloseTo(r.particles.length/3,4)
  expect(spray05(.3).density).toEqual(r.density)
  expect(()=>spray05(0,1,65536)).toThrow()
})
const offline=(name:string,fn:()=>void|Promise<void>)=>test(name,fn,60000)
offline('Eco deterministic poses, time seam, exact anchors and differential sag',()=>{
  clearPhysics05()
  const a=bakePhysics05()
  expect(a.frames).toBe(241)
  expect(bakePhysics05().cached).toBe(true)
  expect(a.at(0)).toEqual(a.at(8))
  expect(a.maxStretchM).toBeLessThan(.05)
  const sample=a.at(3);sample.sail.fill(1000)
  expect(a.at(3).sail[0]).toBeCloseTo(.1,5)
  let height=0,sheet=0,sash=0
  for(let i=0;i<480;i++){
    const f=a.at(i/60),rest=a.at(0)
    expect(peak(f.moor.slice(0,3),world(cleat,f.hull))).toBeLessThan(.000002)
    expect(peak(f.moor.slice(-3),bollard)).toBeLessThan(.000002)
    sheet=Math.max(sheet,peak(f.sail,rest.sail))
    sash=Math.max(sash,peak(f.sash,rest.sash))
    height=Math.max(height,Math.abs(f.hull.position[1]))
  }
  expect(height).toBeGreaterThan(.01);expect(sheet).toBeGreaterThan(.01);expect(sash).toBeGreaterThan(.01)
  clearPhysics05();expect(bakePhysics05().digest).toEqual(a.digest)
  expect(deckPose05(1)).toEqual(a.at(1).hull)
})
offline('protected source; motion and normals present; stale binding refused',()=>{
  const source=harbourFixture05(),before=JSON.stringify(source)
  const a=applyPhysics05({...source},1),b=applyPhysics05({...source},4)
  expect(JSON.stringify(source)).toBe(before)
  for(const id of Object.values(names05)){
    const index=a.meshes.findIndex(m=>m.id===a.objects.find(o=>o.id===id)!.mesh_id)
    expect(a.meshes[index].normals.every(Number.isFinite)).toBe(true)
    expect(peak(a.meshes[index].positions,b.meshes[index].positions)).toBeGreaterThan(.00001)
  }
  expect(a.meshes.at(-1)!.positions.slice(0,36)).toEqual(Array(36).fill(0))
  expect(()=>applyPhysics05(a,2)).toThrow()
  const cloned=structuredClone(source);cloned.meshes[0].positions.pop()
  expect(()=>applyPhysics05(cloned,3)).toThrow()
})
offline('cache invalidation + nonpublishing cancellation',async()=>{
  const source=harbourFixture05(),a=physicsFromScene05(source)
  source.objects.find(o=>o.id===ctl05)!.metadata.wind_mps=2
  const b=physicsFromScene05(source)
  expect(a.key).not.toBe(b.key);expect(a.digest).not.toBe(b.digest)
  const stop=new AbortController()
  await expect(bakePhysicsAsync05({mass:4100,signal:stop.signal,onProgress:()=>stop.abort()})).rejects.toThrow()
  expect(physicsFromScene05(source).cached).toBe(true)
  expect(()=>bakePhysics05({mass:Infinity})).toThrow()
})

test('irregular tessellation has positive area and a straight wharf boundary',()=>{
  const s=harbourFixture05(),mesh=s.meshes.find(m=>m.id==='mesh.'+names05.bay)!
  const p=mesh.positions,faces=mesh.indices,n=p.length/6
  let top=0,min=Infinity,quay=0
  for(let i=0;i<n;i++)if(Math.abs(p[i*3]+1.2)<1e-5)quay++
  for(let j=0;j<faces.length;j+=3){
    const a=3*faces[j],b=3*faces[j+1],c=3*faces[j+2]
    if(Math.max(a,b,c)>=3*n)continue
    top++
    const area=(p[b+2]-p[a+2])*(p[c]-p[a])-(p[b]-p[a])*(p[c+2]-p[a+2])
    min=Math.min(min,area)
  }
  expect(top).toBe(34*47*2);expect(quay).toBe(48);expect(min).toBeGreaterThan(.03)
})
