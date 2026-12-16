import {test,expect} from 'bun:test'
import {Vector3} from 'three'
import {studioRig,lensFor,lightsFor,decodeHDR,type StudioPreset} from './index'
import type {ScenePacket} from '../viewport/contracts'
const a={center:[0,0,0] as [number,number,number],radius:1}
test('4 rigs face center, edge lengths nonzero; panels orthogonal and scalable',()=>{
  for(const rig of ['nocturne','porcelain','gallery','north'] as StudioPreset[]){
    const x=studioRig(a,{rig,yaw:90})
    const y=studioRig({center:[5,0,0],radius:2},{rig,yaw:90})
    expect(x.lights).toHaveLength(3)
    x.lights!.forEach(({center,u,v,color},i)=>{
      const U=new Vector3(...u),V=new Vector3(...v),C=new Vector3(...center)
      expect(Math.abs(U.dot(V))).toBeLessThan(1e-10)
      expect(U.cross(V).normalize().dot(C.normalize())).toBeCloseTo(1,8)
      expect(y.lights![i].center[0]).toBeCloseTo(center[0]*2+5,7)
      expect(y.lights![i].color).toEqual(color)
    })
  }
})
test('scene remains unmodified with three-panel choices',()=>{
  const s:ScenePacket={name:'sample',id:'sample',revision:1,objects:[{name:'Plane',id:'obj',kind:'mesh',mesh_id:'m',
    transform:{position:[0,0,0],rotation:[0,0,0],scale:[1,1,1]}}],materials:[],
    meshes:[{id:'m',positions:[0,0,0,1,0,0,0,1,0],indices:[0,1,2]}]}
  const before=JSON.stringify(s)
  const opt=lightsFor(s,{transparent:true,stops:[1,0,-1]})
  expect(opt.floor).toBeFalse()
  expect(opt.lights![0].color[0]).toBeCloseTo(23.4)
  expect(JSON.stringify(s)).toEqual(before)
})
test('bounded studio controls, immutable presets',()=>{
  expect(()=>studioRig(a,{exposure:Infinity})).toThrow()
  expect(()=>studioRig(a,{softness:0})).toThrow()
  expect(()=>studioRig(a,{rig:'toString' as StudioPreset})).toThrow()
  const x=studioRig(a); x.top![0]=0
  for(const size of [.4,1.25,1.7]){
    const rig=studioRig(a,{softness:size})
    function nominal(r:typeof rig,i:number){const l=r.lights![i];return new Vector3(...l.u).cross(new Vector3(...l.v)).length()*l.color[1]}
    for(let i=0;i<3;i++)expect(nominal(rig,i)).toBeCloseTo(nominal(x,i),8)
  }
  expect(studioRig(a).top![0]).toBeCloseTo(.29)
})
test('physical thin lens: vertical sensor fit, focal plane and radius',()=>{
  expect(lensFor({focalLengthMm:50,sensorHeightMm:24}).fov).toBeCloseTo(26.99147,4)
  expect(lensFor({focalLengthMm:50,fNumber:2,focusDistance:.28}).aperture).toBeCloseTo(.0125,6)
  expect(()=>lensFor({focalLengthMm:35,fNumber:2,focusDistance:.01})).toThrow()
  expect(()=>lensFor({focalLengthMm:35,focusDistance:1})).toThrow()
})
const hdr=(w:number,p:number[])=>Buffer.concat([Buffer.from('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 1 +X '+w+'\n'),Buffer.from(p)])
test('RGBE: radiometric values, gain, panorama yaw and black',()=>{
  const x=decodeHDR(hdr(2,[128,64,32,129,0,0,0,0]),1,180)
  expect(Array.from(x.rgb)).toEqual([0,0,0,2.0078125,1.0078125,.5078125])
})
test('RGBE: RLE planar literals and repeats; reject malformed data',()=>{
  const p=[2,2,0,8,136,128,136,64,8,12,14,16,18,20,22,24,26,136,129]
  expect(decodeHDR(hdr(8,p)).rgb[23]).toBeCloseTo(26.5/128,6)
  for(const bytes of [hdr(8,p.slice(0,-1)),hdr(8,[...p,0]),hdr(8,[2,2,0,8,0]),hdr(8,[2,2,0,8,137,12]),hdr(4097,[]),hdr(2,[128,0,0,200,128,0,0,128])]){
    expect(()=>decodeHDR(bytes)).toThrow()
  }
})
