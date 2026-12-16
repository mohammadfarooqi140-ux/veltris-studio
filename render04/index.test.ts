import {expect,test} from 'bun:test'
import {renderPro,rayAvailable,rayFingerprint,type ProOptions} from './index'
import {stillLife} from './fixture'
import {decodePng} from '../inspection/png'
import {material} from '../materials04/index'
import {createHash} from 'node:crypto'
const base:ProOptions={width:72,height:40,spp:2,bounces:2,views:['perspective'],azimuth:0,elevation:12}
const sum=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex')
const ray=rayAvailable()?test:test.skip
ray('ray: CPU, deterministic, alpha, reflective/transparent transport, stable source',()=>{
 const scene=stillLife(),before=JSON.stringify(scene)
 expect(rayFingerprint()).toMatch(/^[a-f0-9]{64}$/)
 const a=renderPro(scene,base)
 expect(a.stats.protocol).toBe('R4.2')
 const b=renderPro(scene,base)
 expect(sum(a.bytes)).toBe(sum(b.bytes));expect(a.stats.triangles).toBe(10956)
 expect(a.stats.nodes).toBeGreaterThan(10)
 expect(a.stats.samples).toBe(72*40*2)
 const decoded=decodePng(renderPro(scene,{...base,transparent:true}).bytes)
 expect(decoded.pixels[3]).toBe(0)
 expect(decoded.pixels[(20*72+36)*4+3]).toBe(255)
 const flat=renderPro(scene,{...base,bounces:0})
 expect(sum(flat.bytes)).not.toBe(sum(a.bytes))
 expect(JSON.stringify(scene)).toBe(before)
},45000)
ray('ray: actual P04 material, HDR, sample batches, cancellation',()=>{
 const scene=stillLife(),progress:number[]=[]
 scene.materials[0]=material({id:'chrome',kind:'chrome'})
 const a=renderPro(scene,{...base,env:{width:2,height:2,rgb:new Float32Array(12).fill(.1)},batch:1,indirect:true},{
   progress:(done,total)=>{expect(total).toBe(2);progress.push(done)}
 })
 expect(progress).toEqual([1,2])
 expect(a.stats.texturePixels).toBeGreaterThan(0)
 expect(a.stats.passes).toBe(2)
 let stop=false
 expect(()=>renderPro(scene,{...base,batch:1},{progress:()=>stop=true,cancelled:()=>stop})).toThrow(/cancelled/)
},45000)
ray('ray: bounded inputs and rejection of unsupported modes',()=>{
 const scene=stillLife()
 for(const o of [{...base,width:9999},{...base,spp:0},{...base,exposure:Infinity},{...base,bounces:10},{...base,views:['top','front']},{...base,lights:Array(13).fill({})},{...base,timeLimitMs:600001},{...base,lights:[{center:[0,0,0],u:[1,1,1],v:[1,1,1],color:[1,1,1]}]}]){
  expect(()=>renderPro(scene,o as ProOptions)).toThrow()
 }
 expect(()=>renderPro(scene,base,{cancelled:()=>true})).toThrow(/cancelled/)
},30000)
