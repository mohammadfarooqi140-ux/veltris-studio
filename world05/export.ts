/** Export moving hull, ropes, sail and sea as standard GLB channels.
 * Character skinning remains editable. The post-skin sash simulation is
 * native-only: applying world-space deltas as pre-skin morphs would be wrong. */
import assert from 'node:assert/strict'
import type {Scene} from '../app/contracts'
import {animationOf} from '../animation/runtime'
import {exportGlb,type Extra} from '../world/glb'
import {sampleHarbour05,harbour05 as h} from './index'
export function harbourExchange(source:Scene,profile:'archive'|'game'='archive'){
  const start=performance.now()
  const frames=profile==='archive'?25:13
  const times=Array.from({length:frames},(_,i)=>i*h.action.duration/(frames-1))
  const rest=new Map(source.meshes.map(m=>[m.id,m]))
  const skinned=new Set(animationOf(source)!.rigs.flatMap(r=>r.skins.map(s=>s.target)))
  const links=new Map<string,string>()
  for(const node of source.objects)if(node.mesh_id&&!skinned.has(node.id))links.set(node.mesh_id,node.id)
  const tracks=['position','rotation'].map(channel=>({target:h.boat.id,channel,keys:[] as {time:number;value:number[]}[]}))
  const morphs=new Map<string,{target:string;times:number[];deltas:number[][]}>()
  for(const [i,t] of times.entries()){
    const posed=sampleHarbour05(source,t)
    const boat=posed.objects.find(o=>o.id===h.boat.id)!
    for(const track of tracks)track.keys.push({time:t,value:boat.transform[track.channel as 'position'|'rotation']})
    for(const m of posed.meshes){
      const id=links.get(m.id),orig=rest.get(m.id)
      if(!id||!orig||orig.positions===m.positions)continue
      assert.equal(m.positions.length,orig.positions.length)
      assert.equal(m.indices.length,orig.indices.length)
      if(!morphs.has(id))morphs.set(id,{target:id,times,deltas:[]})
      const row=morphs.get(id)!
      while(row.deltas.length<i)row.deltas.push(new Array(orig.positions.length).fill(0))
      row.deltas.push(m.positions.map((n,k)=>n-orig.positions[k]))
    }
  }
  const targets=[...morphs.values()].filter(m=>m.deltas.some(d=>d.some(x=>Math.abs(x)>1e-7)))
  assert(targets.length>=3,'Expected dynamic water, rigging and sail')
  for(const m of targets)assert.equal(m.deltas.length,frames)
  const extra:Extra={tracks,morphs:targets}
  const out=exportGlb(source,profile,extra)
  return {...out,exchange:{frames,targets:targets.map(t=>t.target),timeMs:+(performance.now()-start).toFixed(3),
      omitted:'post-skin wind offset of sash; skeletal sash motion remains',nativeModified:false}}
}
