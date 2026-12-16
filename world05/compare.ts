/** Independent Three.js playback of our own embedded-only GLB.
 * Compare scene and imported world coordinates; a moving tree alone is not proof. */
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js'
import {LoadingManager,AnimationMixer,Vector3,Mesh,Camera,LoopOnce,type Object3D} from 'three'
import assert from 'node:assert/strict'
import {hierarchy} from '../viewport/mesh'
import type {Scene} from '../app/contracts'
import {sampleHarbour05,harbour05 as h} from './index'
export async function compareImported(scene:Scene,bytes:Uint8Array){
  const loader=new GLTFLoader(new LoadingManager().setURLModifier(()=>{throw Error('No external resources')}))
  const {scene:model,animations}=await loader.parseAsync(Uint8Array.from(bytes).buffer,'')
  const clip=animations.find(c=>c.name==='Harbour / delivery')
  assert(clip&&clip.duration===8,'Eight-second clip not found')
  const mixer=new AnimationMixer(model)
  const act=mixer.clipAction(clip)
  act.setLoop(LoopOnce,1);act.clampWhenFinished=true;act.play()
  const objects=new Map<string,Object3D>()
  model.traverse(o=>{if(o.userData.veltrisId)objects.set(o.userData.veltrisId,o)})
  const samples=[]
  const ids=['sailor.geo.soleL','sailor.geo.soleR','sailor.geo.palmR','sailor.geo.palmL','sailor.geo.lidL','p05_lateen','p05_moor','p05_stay','p05_basin']
  const maxima:Record<string,number>={}
  // Matched 3 Hz morph keys on an archive; this is NOT an error bound between keys.
  for(const time of [0,1,2,10/3,4,5,6,7,8]){
    mixer.setTime(time);model.updateMatrixWorld(true)
    const pose=sampleHarbour05(scene,time)
    const {nodes}=hierarchy(pose.objects)
    const camera=objects.get(h.action.camera)
    assert(camera instanceof Camera)
    const chest=objects.get('sailor.chest')!.getWorldPosition(new Vector3()).project(camera)
    const errors:Record<string,number>={}
    for(const id of [h.action.camera,h.boat.id,h.cargo.id,'sailor.head','sailor.gripL','sailor.gripR',...ids]){
      const a=nodes.get(id),b=objects.get(id)
      assert(a&&b,'Missing imported '+id)
      let dist=0
      if(ids.includes(id)){
        assert(b instanceof Mesh)
        const raw=pose.objects.find(o=>o.id===id)!
        const pos=pose.meshes.find(m=>m.id===raw.mesh_id)!.positions
        const n=pos.length/3
        assert.equal(b.geometry.attributes.position.count,n)
        for(let j=0;j<17;j++){
          const k=Math.floor((n-1)*j/16)
          const expected=new Vector3().fromArray(pos,3*k).applyMatrix4(a.matrixWorld)
          const actual=b.getVertexPosition(k,new Vector3()).applyMatrix4(b.matrixWorld)
          dist=Math.max(dist,expected.distanceTo(actual))
        }
      }else dist=a.getWorldPosition(new Vector3()).distanceTo(b.getWorldPosition(new Vector3()))
      assert(Number.isFinite(dist))
      errors[id]=+dist.toFixed(7)
      maxima[id]=Math.max(maxima[id]??0,errors[id])
    }
    samples.push({time,chestNDC:chest.toArray().map(v=>+v.toFixed(4)),errors})
  }
  mixer.stopAllAction()
  return {maxima,samples,probeVerticesPerMesh:17,scope:'World-space metres at 9 matched archive keys only; not a guarantee of between-key motion fidelity or occlusion.'}
}
