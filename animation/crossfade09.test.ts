/** A midpoint across the antimeridian must not turn an actor's back to the lens.
 * Authoring interpolation inside a clip may still express a full revolution. */
import {test,expect} from 'bun:test'
import {Euler,Quaternion,Vector3} from 'three'
import {animateScene,type Clip,type V} from './runtime'
import type {ScenePacket} from '../viewport/contracts'
const rad=(x:number)=>Math.PI*x/180
function fixture(start:V,end:V,duration=1) {
  const clips:Clip[]=[start,end].map((angle,i)=>({
    id:'take'+i, name:'Take '+i, loop:false, duration, tracks:[
      {target:'watch',channel:'rotation',interpolation:'linear',keys:[{time:0,value:angle},{time:duration,value:[angle[0],angle[1]+Math.PI*2,angle[2]]}]},
      {target:'watch',channel:'position',interpolation:'linear',keys:[{time:0,value:[0,0,0]},{time:duration,value:[1,0,0]}]}
    ]}))
  return {metadata:{animation:{version:1,rigs:[],active:'take0',clips}},revision:1,meshes:[],
    objects:[{id:'watch',transform:{position:[0,0,0],rotation:[0,0,0],scale:[1,1,1]}}]} as unknown as ScenePacket
}
test('crossfade across wrapped yaw takes the short arc, preserving endpoints and authored turns',()=>{
  const s=fixture([0,rad(179),0],[0,rad(-179),0])
  const r=(mix:number)=>animateScene(s,0,undefined,{next:'take1',mix}).objects[0].transform.rotation
  const facing=(v:V)=>new Vector3(0,0,1).applyEuler(new Euler(...v,'XYZ'))
  expect(facing(r(.5)).z).toBeCloseTo(-1,10)
  expect(r(0)).toEqual([0,rad(179),0])
  expect(r(1)).toEqual([0,rad(-179),0])
  expect(animateScene(s,.5).objects[0].transform.rotation[1]).toBeCloseTo(rad(359),10)
})
test('multi-axis crossfades move equal geodesic increments',()=>{
  const s=fixture([0.3,1.7,1.5],[-.7,-2.3,1.2])
  const q=(mix:number)=>new Quaternion().setFromEuler(new Euler(...animateScene(s,0,undefined,{next:'take1',mix}).objects[0].transform.rotation,'XYZ'))
  const step=q(0).angleTo(q(1))/4
  for(let i=1;i<=4;i++)expect(q((i-1)/4).angleTo(q(i/4))).toBeCloseTo(step,8)
})
test('off-grid terminal position remains exact with playback FPS quantization',()=>{
  const s=fixture([0,0,0],[0,0,0],1.014)
  for(const t of [1.014,20])expect(animateScene(s,t,undefined,{fps:30}).objects[0].transform.position[0]).toBe(1)
})