import {test,expect} from 'bun:test'
import assert from 'node:assert/strict'
import {Vector3} from 'three'
import {
  area, impactAt, impactFromPlan, isolatedImpactAt, impactSceneAt,
  planImpact, pose, substances, cues, type ImpactEdit
} from './index'
import type {FXContext} from '../execution/contract'
import {Stage,makeCamera} from '../../viewport/stage'
import {createHash} from 'node:crypto'

const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
const close=(a:number,b:number)=>assert(Math.abs(a-b)<1e-9,a+' differs from '+b)
const ctx=(frame:number,fps=30):FXContext=>({
  frame,fps,seconds:frame/fps,width:320,height:180,seed:80114,quality:'preview',
  variant:'after',revision:1,camera:'grip',wind:[.23,0,1.75],event:4.3
})
const materials=Object.keys(substances) as (keyof typeof substances)[]
test('seeded insert partitions preserve panel area, mass, stub ends and mounting clearance',()=>{
  for(const material of materials)for(const variant of ['before','after'] as const)for(let seed=0;seed<32;seed++){
    const p=planImpact({material,variant,seed}),s=p.spec
    close(p.fixed.reduce((sum,a)=>sum+area(a.polygon),0)+p.area,s.span*s.height)
    close(p.cells.reduce((sum,c)=>sum+c.mass,0),p.area*s.depth*substances[material].density)
    assert(p.cells.some(c=>c.fine)&&p.cells.some(c=>!c.fine))
    for(const c of p.cells)for(const [x] of c.polygon)assert(Math.abs(x)<s.span*.39)
  }
  const left=planImpact({region:{offset:-.19,width:.41}})
  assert(left.cells.every(c=>c.pivot[0]<-1.92))
  expect(()=>planImpact({region:{offset:.59,width:.40}})).toThrow()
  expect(()=>planImpact({height:NaN})).toThrow()
  expect(()=>planImpact({event:-1})).toThrow()
  expect(()=>planImpact({seed:1.5})).toThrow()
},60000)
test('every emitted prism has finite normals, nonzero triangles, oriented closed edges and volume',()=>{
  for(const material of materials){
    const p=planImpact({material}),scene=impactFromPlan(4.5,p)
    const ids=[...scene.meshes,...scene.materials,...scene.objects].map(a=>a.id)
    assert(ids.every(id=>id.startsWith('impact08.'))&&new Set(ids).size===ids.length)
    for(const m of scene.meshes){
      const pos=m.positions, edges=new Map<string,number>()
      let volume=0
      assert(pos.length===m.normals?.length&&m.uvs?.length===pos.length*2/3)
      for(let i=0;i<m.indices.length;i+=3){
        const [a,b,c]=m.indices.slice(i,i+3).map(k=>new Vector3().fromArray(pos,k*3))
        const cross=b.clone().sub(a).cross(c.clone().sub(a))
        assert(cross.length()>1e-9)
        close(cross.clone().normalize().dot(new Vector3().fromArray(m.normals!,m.indices[i]*3)),1)
        volume+=a.dot(b.clone().cross(c))/6
        for(const [from,to] of [[a,b],[b,c],[c,a]]){
          const k=from.toArray().join(','),j=to.toArray().join(',')
          const id=[k,j].sort().join(':')
          edges.set(id,(edges.get(id)??0)+(k<j?1:-1))
        }
      }
      assert([...edges.values()].every(v=>v===0))
      assert(volume>0)
      const cell=p.cells.find(c=>m.id==='impact08.'+c.id+'.mesh')
      if(cell)close(volume,cell.area*p.spec.depth)
    }
  }
},60000)
test('rigid flight, exact surface contacts, damped rebounds, actor clearance and settling',()=>{
  for(const material of materials)for(const variant of ['before','after'] as const)for(const seed of [8131,80114]){
    const p=planImpact({material,variant,seed}),s=p.spec
    for(const cell of p.cells){
      const {release,hit,rest,bounces,pivot,v}=cell
      assert(release>=s.event&&hit>release&&rest>hit&&rest<8&&bounces[0]>bounces[1])
      close(pose(s,cell,release).position[1],pivot[1])
      const dt=(hit-release)*.5
      close(pose(s,cell,release+dt).position[1],pivot[1]+v[1]*dt-.5*9.80665*dt*dt)
      for(const t of [hit,hit+bounces[0],rest])close(pose(s,cell,t).position[1],s.floor+s.depth/2)
      assert.deepEqual(pose(s,cell,rest),pose(s,cell,8))
      for(let k=0;k<=160;k++){
        const t=release+(rest-release)*k/160, tr=pose(s,cell,t)
        const a=tr.rotation[0]
        for(const [x,y] of cell.polygon){
          const twist=tr.rotation[2],u=x+s.center[0]-pivot[0],v=y+s.center[1]-pivot[1]
          const bottom=tr.position[1]+(u*Math.sin(twist)+v*Math.cos(twist))*Math.cos(a)-Math.abs(Math.sin(a))*s.depth/2
          assert(bottom>=s.floor-1e-8)
          assert(tr.position[0]+u*Math.cos(twist)-v*Math.sin(twist)<-1.2)
        }
      }
    }
    const dust=cues(p)
    assert(dust.length===4&&dust[0].time===4.3)
    for(const e of dust.slice(1))assert(e.position[1]===0&&p.cells.some(c=>c.hit===e.time))
  }
},60000)
test('global 8 s seeks, retries, subframes, chunk boundaries and editable timing are deterministic',()=>{
  const seq=Array.from({length:240},(_,frame)=>digest(impactAt(ctx(frame))))
  for(const frame of [239,0,145,128,129,130,229,126,127,128,129,130,131,132,133,134,135,140,147,159]){
    expect(digest(impactAt(ctx(frame*2,60)))).toBe(seq[frame])
    expect(digest(impactAt({...ctx(frame),quality:'premium'}))).toBe(seq[frame])
  }
  expect(digest(impactAt(ctx(269,60)))).not.toBe(seq[134])
  expect(()=>impactAt({...ctx(130),seconds:4.4})).toThrow()
  const old=impactAt(ctx(136)).additions
  const altered=impactAt(ctx(136),{event:5.2}).additions
  assert(old.objects.some(o=>o.metadata?.phase==='flight')&&altered.objects.some(o=>o.id.endsWith('whole.0')))
  const other=impactAt(ctx(136),{seed:55}).additions
  assert(digest(other.meshes)!==digest(old.meshes))
  assert(digest(impactSceneAt(4.29,{variant:'before'}).objects)===digest(impactSceneAt(4.29,{variant:'after'}).objects))
  assert(digest(impactSceneAt(4.29,{variant:'before'}).meshes)===digest(impactSceneAt(4.29,{variant:'after'}).meshes))
  const unchanged=(edit:ImpactEdit)=>impactSceneAt(4.6,edit).objects.filter(o=>/impact08\.(left|right)\./.test(o.id))
  assert.deepEqual(unchanged({variant:'after'}),unchanged({variant:'before'}))
},60000)
test('isolated exact contact and plume fit both locked native cameras',()=>{
  for(const [w,h] of [[1920,1080],[1080,1920]])for(const t of [4.29,4.3,4.53,4.64,4.87,5.41]){
    const stage=new Stage()
    const source=isolatedImpactAt(t,{seed:80114},w/h)
    stage.set(source)
    const {camera}=makeCamera(stage,w,h,'camera','impact08.isolated')
    for(const obj of source.objects.filter(o=>o.kind==='mesh'&&!/slab|joint/.test(o.id))){
      const pos=source.meshes.find(m=>m.id===obj.mesh_id)!.positions
      for(let i=0;i<pos.length;i+=3){
        const pt=new Vector3().fromArray(pos,i).applyMatrix4(stage.nodes.get(obj.id)!.matrixWorld).project(camera)
        assert(Math.max(Math.abs(pt.x),Math.abs(pt.y),Math.abs(pt.z))<=1,'off camera: '+obj.id+' '+t+' '+pt.toArray())
      }
    }
    stage.clear()
  }
},60000)

test('Flood Watch rested chips occupy disjoint footprints for both reviewed edits',()=>{
  for(const variant of ['before','after'] as const){
    const plan=planImpact({variant,seed:80114})
    const polys=plan.cells.map(c=>{
      const tr=pose(plan.spec,c,8),yaw=tr.rotation[2]
      return c.polygon.map(([u,v])=>{
        const a=u+plan.spec.center[0]-c.pivot[0],b=v+plan.spec.center[1]-c.pivot[1]
        return [tr.position[0]+a*Math.cos(yaw)-b*Math.sin(yaw),
                tr.position[2]+Math.sin(tr.rotation[0])*(a*Math.sin(yaw)+b*Math.cos(yaw))]
      })
    })
    for(let i=0;i<polys.length;i++)for(let j=i+1;j<polys.length;j++){
      const a=polys[i],b=polys[j]
      const separate=[a,b].some(poly=>poly.some(([x,y],k)=>{
        const [u,v]=poly[(k+1)%poly.length]
        const project=([s,t]:number[])=>s*(y-v)+t*(u-x)
        const q=a.map(project),r=b.map(project)
        return Math.max(...q)<Math.min(...r)||Math.max(...r)<Math.min(...q)
      }))
      assert(separate,'chip intersection '+variant+' '+i+' / '+j)
    }
  }
},60000)
