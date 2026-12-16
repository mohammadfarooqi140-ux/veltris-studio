import {test,expect} from 'bun:test'
import {benchMotion,signalPlan,apparatus} from './index'
import {sampleTrack} from '../animation/runtime'
import {makeSailor} from '../character05'
import {surface} from '../simulation/waves'
import {handSurvey} from '../motion05/clearance'
import {boardMesh,deliveryProps} from '../motion05'
import {physicsPlan05,applyPhysics05,names05,ctl05,waterNormals05} from '../physics05'
import {harbourFixture05} from '../physics05/fixture'
import {waveError} from './refinements'
test('shore controls vary the quay edge only and preserve 8s timing',()=>{
  const scene=harbourFixture05(),meta=scene.objects.find(o=>o.id===ctl05)!.metadata
  meta.solver='harbour06.1'
  function sample(shore_return:number,t:number){
    meta.shore_return=shore_return
    return applyPhysics05({...scene},t).meshes.find(m=>m.id==='mesh.'+names05.bay)!
  }
  const a=sample(0,1.8),b=sample(1,1.8),c=sample(1,0),d=sample(1,8)
  let maxQuay=0,maxOffshore=0,loop=0
  for(let i=0;i<a.positions.length/2;i+=3){
    const change=Math.abs(b.positions[i+1]-a.positions[i+1])
    if(a.positions[i]<= -2.2)maxOffshore=Math.max(maxOffshore,change)
    else maxQuay=Math.max(maxQuay,change)
    loop=Math.max(loop,Math.abs(c.positions[i+1]-d.positions[i+1]))
  }
  expect(maxQuay).toBeGreaterThan(.005)
  expect(maxQuay).toBeLessThanOrEqual(.01200001)
  expect(maxOffshore).toBe(0)
  expect(loop).toBeLessThan(1e-9)
  expect(()=>sample(1.4,.1)).toThrow()
},30000)
test('inspector and sailor issue native bind normals; refuse malformed boards',()=>{
  for(const commands of [makeSailor().commands,signalPlan().actor.commands]){
    for(const c of commands.filter(c=>c.op==='create_mesh')){
      const n=c.args.normals as number[]
      expect(n.length).toBe((c.args.vertices as number[][]).length*3)
      let err=0
      for(let i=0;i<n.length;i+=3)err=Math.max(err,Math.abs(1-Math.hypot(n[i],n[i+1],n[i+2])))
      expect(err).toBeLessThan(1e-6)
    }
  }
  expect(()=>boardMesh([1,0,1])).toThrow()
},30000)
test('knuckle ridges remain outward as shoulders and stature change',()=>{
  const forms=[{height:2.05,build:1,stylization:1,shoulderWidth:1.10},
    {height:1.49,build:-1,shoulderWidth:.92},{height:1.82,build:.43,shoulderWidth:1.055,legRatio:1.02}]
  for(const form of forms){
    for(const c of makeSailor(form).commands.filter(c=>c.op==='create_mesh'&&/\.(index|middle|ring|pinky)[LR]$/.test(String(c.args.id)))){
      const p=c.args.vertices as number[][],n=c.args.normals as number[]
      let min=Infinity
      for(const [a,b,d] of c.args.faces as number[][]){
        const [x,y,z]=p[b].map((v,i)=>v-p[a][i]),[u,v,w]=p[d].map((q,i)=>q-p[a][i])
        const f=[y*w-z*v,z*u-x*w,x*v-y*u]
        min=Math.min(min,f.reduce((s,q,i)=>s+q*(n[3*a+i]+n[3*b+i]+n[3*d+i]),0))
      }
      expect(min).toBeGreaterThan(0)
    }
  }
},30000)
function faces(f:number[][]){
  return f.flatMap(a=>a.slice(2).flatMap((v,i)=>[a[0],a[i+1],v]))
}
function chart(input:number[][]|number[],index:number[]){
  const u=input.flat(),count=index.length
  let min=Infinity
  for(let j=0;j<count;j+=3){
    const a=index[j]*2,b=index[j+1]*2,c=index[j+2]*2
    min=Math.min(min,Math.abs((u[a]-u[c])*(u[b+1]-u[c+1])-(u[a+1]-u[c+1])*(u[b]-u[c])))
  }
  return min
}
test('all generated character, delivery prop and weather charts have area without skin splits',()=>{
  const a=makeSailor()
  expect(a.parts.length).toBe(60)
  for(const p of a.parts)expect(chart(p.uvs,faces(p.faces))).toBeGreaterThan(1e-10)
  const plan=[...physicsPlan05(),...deliveryProps()].filter(c=>c.op==='create_mesh')
  expect(plan.length).toBe(35)
  for(const c of plan)expect(chart(c.args.uvs as number[][],faces(c.args.faces as number[][]))).toBeGreaterThan(1e-10)
  const b=boardMesh([.4,.34,.304])
  expect(b.vertices.length).toBe(8)
  expect(b.uvs.flat().every(n=>n>=0&&n<=1)).toBe(true)
})
test('approach thumb stays outside crate throughout 361 samples; transfer retains natural contact',()=>{
  const s=handSurvey()
  expect(s.thumb.crate).toBeGreaterThan(0)
  expect(s.thumb.crate).toBeLessThan(.0001)
  expect(s.palm.crate).toBeLessThan(.001)
  expect(Math.min(...Object.values(s).map(p=>p.table))).toBeGreaterThan(.0038)
},60000)
test('sash caps and exposed tip are outward under wind; pinned ring never shifts',()=>{
  const p=makeSailor().parts.find(p=>p.id==='sailor.tail')!
  const source=harbourFixture05(),target=source.meshes.at(-1)!
  target.positions=p.positions;target.indices=faces(p.faces)
  let weakest=Infinity
  for(const t of [0,1.16,2.1,3.033333333,5.1,6,7.5,8]){
    const packet=applyPhysics05({...source},t)
    const {positions:q,indices,normals:n}=packet.meshes.at(-1)!
    expect(q.slice(0,36)).toEqual(p.positions.slice(0,36))
    for(let j=0;j<indices.length;j+=3){
      const [a,b,c]=indices.slice(j,j+3).map(i=>3*i)
      const x=q[b]-q[a],y=q[b+1]-q[a+1],z=q[b+2]-q[a+2]
      const u=q[c]-q[a],v=q[c+1]-q[a+1],w=q[c+2]-q[a+2]
      const f=[y*w-z*v,z*u-x*w,x*v-y*u]
      const dot=f.reduce((s,d,i)=>s+d*(n[a+i]+n[b+i]+n[c+i]),0)
      weakest=Math.min(weakest,dot/Math.hypot(...f))
    }
  }
  expect(weakest).toBeGreaterThan(-.5)
},60000)
test('new water field tracks swell gradient; legacy solver and sculpted normal preservation',()=>{
  const src=harbourFixture05()
  const legacy=structuredClone(src)
  legacy.objects.find(o=>o.id===ctl05)!.metadata.solver='harbour05.1'
  const t=1.16
  for(const s of [src,legacy]){
    const bay=applyPhysics05({...s},t).meshes.find(m=>m.id==='mesh.'+names05.bay)!
    const {rmsDegrees}=waveError(bay.positions,bay.normals,t,5)
    if(s===src)expect(rmsDegrees).toBeLessThan(.001)
    else expect(rmsDegrees).toBeGreaterThan(6)
  }
  const m=src.meshes.find(m=>m.id==='mesh.'+names05.bay)!
  m.positions[7]+=.035
  const n=surface(m,m.positions).normals!,copy=n.slice()
  waterNormals05(m.positions,n,t,5)
  expect(n).toEqual(copy)
},60000)
test('two impacts are solved: exact contact keys, energy loss, changed mass and no impulse',()=>{
  const r=benchMotion(),{half,buffer,bufferHalf}=apparatus
  expect(r.contacts.length).toBe(2)
  expect(r.contacts.map(h=>h.a+'/'+h.b)).toEqual(['amber/blue','blue/fender'])
  for(const h of r.contacts)expect(h.kineticAfter).toBeLessThan(h.kineticBefore)
  const at=(i:number,j:number)=>sampleTrack(r.tracks[i],r.contacts[j].seconds)[0]
  expect(at(1,0)-at(0,0)).toBeCloseTo(2*half[0],9)
  expect(at(1,1)+half[0]).toBeCloseTo(buffer[0]-bufferHalf[0],9)
  expect(r.minGap).toBeGreaterThan(-1e-8)
  expect(r.maxDrift).toBe(0)
  expect(r.minHeight).toBeGreaterThan(-1e-8)
  expect(r.final.map(q=>q.velocity[0])).toEqual([0,0])
  expect(benchMotion({loadKg:4}).contacts[1].seconds).toBeGreaterThan(r.contacts[1].seconds)
  expect(benchMotion({speed:0}).contacts.length).toBe(0)
  expect(()=>benchMotion({speed:Infinity})).toThrow()
})
test('new signaler: independent costume, expressive one-shot and exact feet',()=>{
  const {actor,clip}=signalPlan()
  expect(clip.loop).toBe(false)
  expect(actor.rig.skins.length).toBe(58)
  expect(actor.joints.length).toBe(69)
  expect(actor.rig.skins.some(s=>s.target==='riva.geo.peaked')).toBe(true)
  expect(clip.tracks.some(t=>t.target==='riva.lidL')).toBe(true)
  expect(clip.tracks.every(t=>t.interpolation==='linear')).toBe(true)
  const arm=clip.tracks.find(t=>t.target==='riva.armR')!
  expect(sampleTrack(arm,.81)[2]).toBeLessThan(-1.7)
  expect(sampleTrack(arm,4)[2]).toBeCloseTo(-.105,5)
  expect(clip.tracks.reduce((n,t)=>n+t.keys.length,0)).toBeLessThan(24000)
},30000)
