import {expect,test} from 'bun:test'
import {setCommands,surfacePlan,throughLens,studyCamera,posedSet,project,shotAt,shutterTimes,motionResolve} from './index'
import type {Vec3 as V} from '../../viewport/contracts'
test('00:01:06 at 30 and 60 transitions identically, deterministic poses, two frames of reference',()=>{
  for(let frame=0;frame<240;frame++){
    const t=frame/30
    for(const aspect of [9/16,16/9]){
      const cam=studyCamera(t,aspect)
      expect(studyCamera(frame*2/60,aspect)).toEqual(cam)
      expect(studyCamera((frame*2+1)/60,aspect)).not.toEqual(cam)
      expect(cam.id).toBe(shotAt(t).id)
    }
  }
  expect([0,36,90,165,210].map(x=>shotAt(x/30).id)).toEqual(['wide','portrait','grip','reaction','widen'])
  expect(()=>studyCamera(-1,1)).toThrow()
  expect(()=>studyCamera(0,1,{zoom:0})).toThrow()
  expect(()=>studyCamera(0,1,{camera:'bad'})).toThrow()
})
test('safe extremal framing and axis at every frame with lens projection independent of renderer',()=>{
  for(const aspect of [9/16,16/9]){
    for(let i=0;i<240;i++){
      const cam=studyCamera(i/30,aspect),pts:V[]=[]
      expect(cam.position[2]>0&&cam.position[0]>cam.target[0]).toBe(true)
      if(cam.id==='wide'||cam.id==='widen'){
        pts.push([-.11,0,.125],[.11,0,.07],[.021,1.794,.1],[-.38,.82,.43])
      }else if(cam.id==='portrait'){
        pts.push([.101,1.645,.072],[-.131,1.47,.134],[.02,1.776,.099])
      }else if(cam.id==='grip'){
        pts.push([-.085,1.47,.163],[-.375,1.05,.43],[-.246,1.022,.43])
        if(i>155)pts.push([-.429,1.469,.449])
      }else{
        pts.push([.094,1.605,.069],[-.429,1.469,.449],[-.29,1.449,.449],[.014,1.773,.071])
      }
      for(const p of pts){
        const {x,y,depth}=project(cam,aspect,p)
        if(Math.min(x,y,1-x,1-y)<.018||depth<=cam.near)throw Error(JSON.stringify({aspect,i,cam:cam.id,p,x,y,depth}))
      }
    }
  }
})
test('fixture deck: 84 mm section, y=0 tread, deterministic, without a monotone slab',()=>{
  const p={id:'stand',origin:[0,0,0] as V,columns:12,width:.225,length:5.4,span:2.4,depth:.084,gap:.006,roll:.004,seed:41,style:'plank' as const}
  const face=surfacePlan(p)
  expect(JSON.stringify(face)).toBe(JSON.stringify(surfacePlan(p)))
  expect(JSON.stringify(face)).not.toBe(JSON.stringify(surfacePlan({...p,seed:3})))
  expect(()=>surfacePlan({...p,roll:.045})).toThrow()
  for(const o of face.filter(o=>o.op==='create_mesh'&&String(o.args.id).includes('run'))){
    const y=(o.args.vertices as V[]).map(v=>v[1])
    expect(Math.max(...y)).toBe(0);expect(Math.min(...y)).toBe(-.084)
  }
  const ids=setCommands().map(c=>c.args.id)
  expect(ids.length).toBe(new Set(ids).size)
})
test('holdouts, optional depth, motion without crossing cuts, straight alpha',()=>{
  const cam=studyCamera(1.33,1),w=40,h=40
  const white=new Uint8Array(w*h*4).fill(255),transparent=new Uint8Array(w*h*4)
  const composite=motionResolve([white,transparent])
  expect(Array.from(composite.subarray(0,4))).toEqual([255,255,255,128])
  const times=shutterTimes(1.2,30,180,3,1.2,3)
  expect(times[0]>=1.2&&times[2]<3&&times[0]<times[1]).toBe(true)
  const changed=throughLens(white,w,h,cam,new Float32Array(w*h).fill(Infinity))
  expect(changed).not.toEqual(white)
  expect(changed[3]).toBe(255)
  expect(throughLens(transparent,w,h,cam)).toEqual(transparent)
  expect(()=>throughLens(white,w,h,cam,new Float32Array(1))).toThrow()
  expect(()=>posedSet({id:'test',name:'test',revision:1,objects:[],meshes:[],materials:[]},0,1)).toThrow()
})
