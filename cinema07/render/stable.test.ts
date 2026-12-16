import {test,expect} from 'bun:test'
import {Vector3} from 'three'
import type {Tile} from '../../materials/index.mjs'
import {MipSampler,footprint} from './mipmap'
import {clipVolume} from './stable'
import {compositeFilaments,type Tube} from './filaments'
test('07.5 | mip colour filtering is linear light; moving 8:1 checkerboard minification has constant energy',()=>{
 const data=new Uint8Array(16*16*4)
 for(let i=0;i<256;i++)data.set((i%16+(i>>4))%2?[255,255,255,255]:[0,0,0,255],i*4)
 const source={width:16,height:16,data} as Tile
 const out=new Vector3(),s=new MipSampler()
 const g={du:.5,dv:0,eu:0,ev:.5}
 for(let i=0;i<20;i++)expect(s.sample(source,i/21-.3,i/7,g,out).x).toBeCloseTo(.5,6)
 expect(s.minified).toBe(20)
 const f=footprint({du:.5,dv:.5,eu:0,ev:.001},16,16)
 expect(f.taps).toBe(4)
 expect(f.dx).toBeCloseTo(f.dy,4)
})
test('07.5 | contiguous subpixel tubes, no history, foreground holdout',()=>{
 const row=(offset:number,depth:number)=>{
   const v=new Uint8Array(80*20*4).fill(255)
   const t:Tube={id:'diagonal',rgb:[0,0,0],a:{x:2,y:4+offset,radius:.11,depth:8},b:{x:78,y:14+offset,radius:.11,depth:8}}
   const c=compositeFilaments(v,new Float32Array(80*20).fill(depth),80,20,[t],1)
   const col=Array.from({length:68},(_,x)=>{
     let m=255
     for(let y=0;y<20;y++)m=Math.min(m,v[(80*y+x+6)*4])
     return m
   })
   return {covered:c.covered,max:Math.max(...col),min:Math.min(...col)}
 }
 for(const f of [0,.11,.32,.63,.91])expect(row(f,Infinity).max).toBeLessThan(240)
 expect(row(.3,4).covered).toBe(0)
 expect(row(.123,Infinity)).toEqual(row(.123,Infinity))
})
test('07.5 | depth range preserves camera cuts, improves local far-subject precision',()=>{
 const c=clipVolume(.075,990,36,79)
 expect(c.near).toBeLessThan(36);expect(c.far).toBeGreaterThan(79)
 expect(c.stepM).toBeLessThan(c.sourceStepM/100)
 expect(clipVolume(.075,990,-1,22).near).toBe(.075)
})
