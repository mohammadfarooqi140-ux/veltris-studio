import {test,expect} from 'bun:test'
import {lens,studyCamera} from './lens'
import {setCommands} from './set'
import {cubeUV,platesKey,parallax,shotLod,type Wall,type PlatePixels,type Sky} from './plates'
import {weatherEdits,pierFinish,patina,windowMask,cabinLook} from './weather'
import type {ScenePacket,Surface} from '../../viewport/contracts'

const camera=(x:number)=>lens('test',0,[x,1,0],[x,1,-1],24)
const matte=(r:number,g:number,b:number,a=255):PlatePixels=>({width:1,height:1,rgba:new Uint8Array([r,g,b,a])})
const panel=(z:number,width:number,image:PlatePixels):Wall=>({id:'cloud',origin:[0,1,z],right:[width,0,0],up:[0,1,0],image})
const sky:Sky={px:matte(250,0,0),nx:matte(200,0,0),py:matte(0,250,0),ny:matte(0,200,0),pz:matte(0,0,250),nz:matte(0,0,200)}
test('cubemap directions and coherent depth-ordered parallax',()=>{
  expect(cubeUV([0,0,-1])).toEqual(['nz',.5,.5])
  expect(cubeUV([.1,1,.4])[0]).toBe('py')
  const w=100,h=24,d=new Float32Array(w*h).fill(Infinity),fg=new Uint8Array(d.length*4)
  const near=panel(-2,.52,matte(255,0,0)),far=panel(-4,1.04,matte(0,255,0))
  const edge=(x:number,plate:Wall,channel:number)=>{
    const {rgba}=parallax(camera(x),w,h,fg,d,[plate],sky)
    for(let i=0;i<w;i++)if(rgba[(12*w+i)*4+channel]===255)return i
    throw Error('Invisible card')
  }
  expect(edge(0,near,0)-edge(.5,near,0)).toBe(6)
  expect(edge(0,far,1)-edge(.5,far,1)).toBe(3)
  const front=parallax(camera(0),w,h,fg,d,[near,far],sky)
  const swapped=parallax(camera(0),w,h,fg,d,[far,near],sky)
  expect(front.rgba).toEqual(swapped.rgba)
  expect(front.rgba[(12*w+50)*4]).toBe(255)
  const pixel=(x:number,y:number)=>Array.from(front.rgba.subarray((y*w+x)*4,(y*w+x)*4+4))
  // 24 px focal length here: at the top corners |x|/24 = 49.5/24 > 1,
  // so the +/-X faces win. The clear top centre samples -Z instead.
  expect(pixel(0,0)).toEqual([200,0,0,255])
  expect(pixel(w-1,0)).toEqual([250,0,0,255])
  expect(pixel(w/2,0)).toEqual([0,0,200,255])
  d[12*w+50]=1;fg[(12*w+50)*4+3]=255
  expect(parallax(camera(0),w,h,fg,d,[near],sky).rgba[(12*w+50)*4]).toBe(0)
  expect(platesKey('v1',[near],sky,'sun')).not.toEqual(platesKey('v1',[near],sky,'rain'))
  expect(platesKey('v1',[near],sky,'sun')).not.toEqual(platesKey('v1',[far],sky,'sun'))
})
test('only stable distant and irrelevant objects reduced across all camera samples',()=>{
  const views=[camera(0),camera(.5)]
  const choices=shotLod(views,320,180,[
    {id:'handle',centre:[0,1,-11],radius:.05,interaction:true,hasReduced:true},
    {id:'far',centre:[0,1,-12],radius:.28,impostor:{anchor:[0,1,0],maxAngle:.08}},
    {id:'near',centre:[0,1,-2],radius:.49,hasReduced:true},
    {id:'outside',centre:[-8,1,-1],radius:.31},
    {id:'angle',centre:[0,1,-6],radius:.05,impostor:{anchor:[0,1,0],maxAngle:.02},hasReduced:true},
  ])
  expect(choices.map(x=>x.route)).toEqual(['full','impostor','full','outside','low'])
  const samples=Array.from({length:36},(_,i)=>studyCamera(i/30,16/9))
  expect(shotLod(samples,320,180,[{id:'lamp',centre:[-.236,1.03,.43],radius:.12,interaction:true}])[0].route).toBe('full')
})
test('exact divided-light mask, filtered wear and native fixture material coverage',()=>{
  const bank=cabinLook.port!
  expect(windowMask([0,3.64,-14.45],bank)).toBe(0)
  expect(windowMask([.14,3.64,-14.45],bank)).toBe(1)
  expect(windowMask([.14+.305,3.64-.453,-14.45+1],bank)).toBeCloseTo(1)
  expect(windowMask([.14,4.17,-14.45],bank)).toBe(0)
  expect(patina('wood',1,.04,.44,.002)).not.toBe(patina('wood',1,.04,.44,.25))
  const materials=setCommands().filter(c=>c.op==='create_material').map(c=>c.args as unknown as Surface)
  const s:ScenePacket={id:'set',name:'rig',revision:0,objects:[],meshes:[],materials}
  expect(weatherEdits(s,pierFinish).length).toBeGreaterThanOrEqual(8)
  expect(weatherEdits(s,pierFinish,0)).toEqual([])
  expect(()=>weatherEdits(s,pierFinish,1.05)).toThrow()
})
