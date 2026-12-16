import {test,expect} from 'bun:test'
import {brine,renderOrbit,coordinates,impactFront,occultation,localLighting,type Orbit} from './orbit'
import {coastFrame,replayCoast,coast,planetFX,skyCube,skyRadiance,stormLight,withHorizon,removeDistant} from './horizon'
import {type V,dot,sub,unit} from './common'
import {lens} from '../../cinema07/camera/lens'
import type {FXContext} from '../execution/contract'
import {validateLayer} from '../qa/composite'
import type {ScenePacket} from '../../viewport/contracts'
const context=():FXContext=>({frame:129,fps:30,seconds:4.3,width:20,height:12,quality:'preview',seed:344,
 variant:'after',revision:0,camera:'dock',event:4.3,wind:[.23,0,1],depth:new Float32Array(240).fill(Infinity),
 ray:(x,y)=>unit([(x-10)/20,(6-y)/20,-1]),cameraPosition:[1,1,3]})
test('08.4 | translated orbit retains numerical scale, silhouette and shading',()=>{
 const a=brine('approach',2),b=brine('approach',2,[1.5e11,4.33e10,-1e11])
 expect(Math.hypot(...sub(coordinates(b.eye,b.center),a.eye))).toBeLessThan(.00005)
 expect(renderOrbit(a,28,18).rgba).toEqual(renderOrbit(b,28,18).rgba)
})
test('08.4 | stable directional astronomy, temporary camera keys and globe travel',()=>{
 let old=Infinity
 for(let k=0;k<=180;k++){
  const o=brine('approach',k/30),eye=sub(o.eye,o.center),local=localLighting(eye,o.towardSun)
  const height=Math.hypot(...eye)-o.radius
  expect(height).toBeLessThanOrEqual(old+1e-7);old=height
  expect(height).toBeGreaterThan(130000)
  expect(Math.abs(dot(local.north,local.up))).toBeLessThan(1e-8)
  expect(Math.abs(dot(local.east,local.up))).toBeLessThan(1e-8)
  expect(Math.sin(local.elevation)).toBeCloseTo(dot(local.up,o.towardSun),10)
 }
 const pole=localLighting([0,1,0],[1,1,0])
 expect(pole.north).toEqual([0,0,-1])
 const high=renderOrbit(brine('approach',0),32,20)
 const low=renderOrbit(brine('approach',6),32,20)
 const visible=(d:Float32Array)=>d.filter(Number.isFinite).length
 expect(visible(low.depth)).toBeGreaterThan(visible(high.depth))
 expect(visible(low.depth)).toBeLessThan(640)
})
test('08.4 | apparent discs cover umbra, annularity, penumbra and no overlap',()=>{
 expect(occultation(1,.5,0)).toBeCloseTo(.25,12)
 expect(occultation(1,1.1,.02)).toBe(1)
 expect(occultation(1,.999,2)).toBe(0)
 expect(occultation(1,1,1)).toBeCloseTo(.391002,5)
 let a=1
 for(let j=0;j<=100;j++){const b=occultation(1,1.07,j*.025);expect(b).toBeLessThanOrEqual(a+1e-10);a=b}
})
test('08.4 | eclipse mask dims the planet in a matched foreground pixel',()=>{
 const o=brine('eclipse',2),a=renderOrbit(o,48,32),b=renderOrbit({...o,moon:undefined},48,32)
 let darker=0
 for(let i=0;i<48*32;i++)if(a.depth[i]===b.depth[i]&&a.rgb[3*i+1]+.049<b.rgb[3*i+1])darker++
 expect(darker).toBeGreaterThan(1)
})
test('08.4 | expanding front never contracts; age tied to global time',()=>{
 let r=0
 for(let k=0;k<230;k++){
  const a=impactFront(brine('impact',k/30))!
  expect(a.radians).toBeGreaterThanOrEqual(r);r=a.radians
  if(k<45)expect(a.energy).toBe(0)
 }
 expect(impactFront(brine('impact',45/30))).toEqual(impactFront(brine('impact',90/60)))
})
test('08.4 | JSON companion replays exact HDR pixel data and camera depth',()=>{
 const o=brine('impact',1.77),a=renderOrbit(o,48,32,'premium')
 const b=renderOrbit(JSON.parse(JSON.stringify(o)) as Orbit,48,32,'premium')
 expect(a.rgb).toEqual(b.rgb);expect(a.depth).toEqual(b.depth)
 expect(a.rgb.every(Number.isFinite)).toBeTrue()
 expect(Math.max(...a.rgb)).toBeGreaterThan(1)
 expect(()=>renderOrbit({...o,eye:o.center},20,10)).toThrow()
 expect(()=>renderOrbit(o,20,10,'preview',-1)).toThrow()
})
test('08.4 | storm lead, rise, fade; sky misses only, no camera-pinned magic',()=>{
 const c=context(),q=c.depth!
 q[5]=1;q[110]=4
 const a=validateLayer(c,planetFX(c))
 expect(a.rgba![23]).toBe(0);expect(a.rgba![443]).toBe(0)
 expect(a.rgba![3]).toBe(255)
 expect(a.depth![110]).toBe(Infinity)
 expect(stormLight(3).windStrength).toBeGreaterThan(stormLight(0).windStrength)
 expect(stormLight(4.5).swellStrength).toBeGreaterThan(stormLight(2).swellStrength)
 expect(stormLight(8).transmission).toBeGreaterThan(stormLight(4.3).transmission)
 expect(a.rgba).toEqual(planetFX({...c,fps:60,frame:258}).rgba)
 expect(()=>planetFX({...c,seconds:4.301})).toThrow()
 expect(()=>planetFX({...c,cameraPosition:[500,0,0]})).toThrow()
})
test('08.4 | cubemap seams, periodic finite banks; shot-independent sky',()=>{
 const s=skyCube(2,8)
 for(let j=0;j<8;j++){
  expect(s.px.rgba.slice(32*j,32*j+4)).toEqual(s.pz.rgba.slice(32*j+28,32*j+32))
  expect(s.nx.rgba.slice(32*j+28,32*j+32)).toEqual(s.pz.rgba.slice(32*j,32*j+4))
 }
 for(const b of coast())expect(b.ridge[0]).toBe(b.ridge[b.n])
 expect(skyRadiance([1,2,3],0)).toEqual(skyRadiance([4,8,12],0))
})
test('08.4 | water/actor holdout untouched; finite coast parallax not screen paint',()=>{
 const f=new Uint8Array(48*30*4).fill(9),d=new Float32Array(48*30).fill(Infinity);d[13]=2
 const render=(x:number)=>withHorizon(lens('coast',0,[x,1,0],[x,1,-1],38),48,30,f,d,2)
 const a=render(0),b=render(35)
 expect(a.rgba.slice(52,56)).toEqual(f.slice(52,56));expect(a.depth[13]).toBe(2)
 expect(f.every(v=>v===9)).toBeTrue()
 expect(a.rgba.slice(0,48*4)).toEqual(b.rgba.slice(0,48*4))
 expect(a.rgba).not.toEqual(b.rgba)
 const saved=coastFrame(lens('coast',0,[0,1,0],[0,1,-1],38),48,30,2)
 const restored=replayCoast(JSON.parse(JSON.stringify(saved)),f,d)
 expect(restored).toEqual(a)
 expect(()=>replayCoast({...saved,version:'wrong'} as any,f,d)).toThrow()
})
test('08.4 | derived packet preserves original geometry and locked destinations',()=>{
 const obj={id:'island',kind:'mesh',name:'Island',mesh_id:'island-m',transform:{position:[0,0,0] as V,
   rotation:[0,0,0] as V,scale:[1,1,1] as V}}
 const scene:ScenePacket={id:'test',name:'test',revision:0,objects:[obj,{...obj,id:'locked',locked:true}],meshes:[],materials:[]}
 const result=removeDistant(scene,['island'])
 expect(result.objects[0].mesh_id).toBeNull()
 expect(obj.mesh_id).toBe('island-m')
 expect(()=>removeDistant(scene,['unknown'])).toThrow()
 expect(()=>removeDistant(scene,['locked'])).toThrow()
})
