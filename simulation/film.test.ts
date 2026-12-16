import {test,expect} from 'bun:test'
import {renderStudy} from '../viewport/p2-effects'
import type {ScenePacket,Vec3} from '../viewport/contracts'

const pose:{rotation:Vec3;scale:Vec3}={rotation:[0,0,0],scale:[1,1,1]}
const scene:ScenePacket={
  id:'cpu',name:'CPU',revision:1,objects:[
    {id:'cam',name:'Lens',kind:'camera',metadata:{target:[0,0,0]},transform:{...pose,position:[0,1,3]}},
    {id:'face',name:'Face',kind:'mesh',mesh_id:'triangle',transform:{...pose,position:[0,0,0]}}
  ],meshes:[{id:'triangle',positions:[-1,0,0,1,0,0,0,1,0],indices:[0,1,2]}],materials:[]
}

test('Progressive CPU film: finite local budget, camera, deterministic preview, cancellation',async()=>{
  const options={width:96,height:64,samples:2,cameraId:'cam',shadows:false}
  const progress:number[]=[]
  const film=await renderStudy(scene,0,{...options,onSample:f=>progress.push(f.sample)})
  expect(progress).toEqual([1,2])
  expect(film.triangles).toBe(1)
  expect(film.pixels).toEqual((await renderStudy(scene,0,options)).pixels)
  const ctl=new AbortController()
  await expect(renderStudy(scene,0,{...options,signal:ctl.signal,onSample:()=>ctl.abort()})).rejects.toThrow()
  await expect(renderStudy(scene,0,{...options,width:1920,height:1080,samples:16})).rejects.toThrow()
  await expect(renderStudy(scene,0,{...options,cameraId:'unknown'})).rejects.toThrow()
  await expect(renderStudy(scene,0,{...options,fog:NaN})).rejects.toThrow()
},15000)
