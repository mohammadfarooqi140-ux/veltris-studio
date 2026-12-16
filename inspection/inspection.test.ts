import {describe,expect,test} from 'bun:test'
import * as T from 'three'
import {fixture} from '../viewport/fixture'
import {png} from '../app/render'
import {encode,decode} from './setup'
import {inspectScene,prepareOrbit,MODE_NAMES,decodePng,identifyPixel,compareImages,compareInspections} from './index'
import type {ScenePacket,ViewObject,Vec3} from '../viewport/contracts'

function node(id:string,kind:string,position:Vec3):ViewObject {
  return {id,name:id,kind,transform:{position,rotation:[0,0,0],scale:[1,1,1]}}
}
function addFloor(scene:ScenePacket){
  const g=new T.BoxGeometry(2,.02,2)
  scene.meshes.push({id:'platform',positions:Array.from(g.attributes.position.array),indices:Array.from(g.index!.array)})
  scene.objects.push({...node('table','mesh',[0,-.449,0]),mesh_id:'platform',material_id:'jade'})
  return scene
}
describe('Headless inspection',()=>{
  test('all views frame visible geometry with no auto crop, background alpha and finite cameras',()=>{
    const s=fixture(2),source=JSON.stringify(s),progress:number[]=[]
    const opts={width:112,height:153,views:['front','rear','top','bottom','left','right','isometric','perspective','orthographic','detail'],transparent:true}
    const result=inspectScene(s,opts,{progress:n=>{progress.push(n)}})
    expect(result.images).toHaveLength(10)
    expect(progress).toEqual([1,2,3,4,5,6,7,8,9,10])
    expect(result.metadata.views[0].camera.projection).toBe('OrthographicCamera')
    expect(result.metadata.views[7].camera.projection).toBe('PerspectiveCamera')
    for(const [i,image] of result.images.entries()){
      const v=result.metadata.views[i],{width,height,pixels}=decodePng(image.bytes)
      expect(v.camera.viewProjection.every(Number.isFinite)).toBeTrue()
      expect(v.coverage.some(c=>c.touchesBorder)).toBeFalse()
      expect([width,height]).toEqual([112,153])
      const area=pixels.reduce((n,x,k)=>n+Number(k%4===3&&x>0),0)
      expect(pixels[3]).toBe(0)
      expect(area).toBeGreaterThan(150)
      expect(v.coverage.reduce((n,c)=>n+c.pixels,0)).toBe(area)
    }
    expect(JSON.stringify(s)).toBe(source)
  },90000)
  test('one visibility pass for every diagnostic; exactly decodable identity and depth, normals, UV signs',()=>{
    const r=inspectScene(addFloor(fixture()),{width:128,views:['front'],modes:MODE_NAMES})
    expect(r.images).toHaveLength(MODE_NAMES.length)
    expect(r.metadata.issues).toContainEqual({id:'table',code:'missing-uv'})
    expect(r.metadata.views[0].depthRange![0]).toBeLessThan(r.metadata.views[0].depthRange![1])
    const byMode=(s:string)=>r.images.find(x=>x.mode===s)!.bytes
    for(const id of [1,2,3,7,19,8192,241576,3000000,0xffffff])expect(decode(encode(id))).toBe(id)
    const face=identifyPixel(r.metadata,byMode('face-id'),64,64)!
    expect(face.id).toBe('orb0_0');expect(face.meshId).toBe('sphere')
    expect(face.materialId).toBe('clay');expect(face.face!).toBeGreaterThanOrEqual(0)
    expect(face.face!).toBeLessThan(r.metadata.objects[0].faces)
    expect(identifyPixel(r.metadata,byMode('object-id'),64,64)!.id).toBe(face.id)
    expect(identifyPixel(r.metadata,byMode('material-id'),64,64)!.materialId).toBe(face.materialId)
    expect(identifyPixel(r.metadata,byMode('face-id'),0,0)).toBeNull()
    expect(()=>identifyPixel(r.metadata,byMode('beauty'),64,64)).toThrow()
    expect(decodePng(byMode('normals')).pixels[(64*128+64)*4+2]).toBeGreaterThan(250)
    expect(new Set(r.metadata.images.map(i=>i.sha256)).size).toBeGreaterThanOrEqual(MODE_NAMES.length-1)
  },90000)
  test('uses depth in a directional shadow map and visible proximity in contact pass',()=>{
    const r=inspectScene(addFloor(fixture()),{width:192,views:['perspective'],modes:['contact','shadow','silhouette']})
    const [c,d,s]=r.images.map(x=>decodePng(x.bytes).pixels)
    let darkContact=0,shadow=0
    for(let i=0;i<c.length;i+=4)if(s[i]){darkContact+=+(c[i]<245);shadow+=+(d[i]<90)}
    expect(darkContact).toBeGreaterThan(5)
    expect(shadow).toBeGreaterThan(5)
  },90000)
  test('nested component isolation preserves parent transform; focus selection retains context',()=>{
    const s=fixture(2)
    s.objects.push(node('subtree','group',[3,1,0]))
    s.objects[0].parent_id='subtree'
    const r=inspectScene(s,{width:80,objectIds:['subtree'],orientationId:'subtree',views:['front']})
    expect(r.metadata.stats.selectedObjects).toBe(1);expect(r.metadata.objects[0].id).toBe('orb0_0')
    expect(r.metadata.views[0].camera.target[0]).toBeCloseTo(2.5)
    const focus=inspectScene(s,{width:80,focusIds:['subtree'],views:['front']})
    expect(focus.metadata.stats.selectedObjects).toBe(4)
    expect(focus.metadata.views[0].camera.target).toEqual(r.metadata.views[0].camera.target)
    expect(()=>inspectScene(s,{objectIds:['subtree'],descendants:false})).toThrow()
  },90000)
  test('smooth orbit reuse; repeatability and metadata registration',()=>{
    const s=fixture(2)
    const opt={width:93,height:121,transparent:true}
    const o=prepareOrbit(s,opt),a=o(0)
    expect(a.equals(o(360))).toBeTrue()
    const four=inspectScene(s,{...opt,turntable:4})
    for(let i=0;i<4;i++)expect(four.images[i].bytes.equals(o(i*90))).toBeTrue()
    const v=four.metadata.views
    const radius=v.map(q=>new T.Vector3().fromArray(q.camera.position).distanceTo(new T.Vector3().fromArray(q.camera.target)))
    expect(Math.max(...radius)-Math.min(...radius)).toBeLessThan(1e-6)
    expect(a.equals(o(90))).toBeFalse()
    o.dispose();expect(()=>o(12)).toThrow()
  },90000)
  test('literal alpha, texture-aware final and subpixel resolving; environment directional light',()=>{
    const s=fixture()
    s.materials[0].base_color[3]=.5
    s.objects.push({...node('sun','light',[1,-1,0]),metadata:{color:[.9,.2,.5]}})
    const opts={quality:'final' as const,width:90,transparent:true}
    const r=inspectScene(s,opts),b=inspectScene(s,{...opts,lighting:'environment'})
    expect(r.metadata.samplesPerPixel).toBe(4)
    const {pixels:p}=decodePng(r.images[0].bytes)
    expect(p[3]).toBe(0);expect(p[(45*90+45)*4+3]).toBe(128)
    expect(p.some((v,i)=>i%4===3&&v>0&&v<127)).toBeTrue()
    expect(b.images[0].bytes.equals(r.images[0].bytes)).toBeFalse()
  },90000)
  test('measure defects, target silhouettes, colour change, camera alignment and before/after IDs',()=>{
    const s=fixture(2),opt={width:128,views:['front'],modes:['silhouette','beauty'],transparent:true}
    const a=inspectScene(s,opt),same=compareImages(a.images[0].bytes,a.images[0].bytes)
    expect(a.metadata.issues).toContainEqual({id:'orb0_0',view:'front',code:'not-visible'})
    expect(same.silhouetteIoU).toBe(1);expect(same.rmse).toBe(0)
    s.objects[0].transform.position[0]-=1
    s.materials[0].roughness=.3;s.revision++
    const b=inspectScene(s,opt),stats=compareImages(a.images[0].bytes,b.images[0].bytes)
    expect(b.metadata.issues.some(i=>i.id==='orb0_0')).toBeFalse()
    expect(stats.silhouetteIoU!).toBeLessThan(.91)
    const changes=compareInspections(a.metadata,b.metadata)
    expect(changes.objects[0].centerShift).toBeCloseTo(1)
    expect(changes.views[0].camera.translation).toBeGreaterThan(.35)
    expect(changes.materials[0].roughnessDelta).toBeCloseTo(-.6)
    const opaque=png(2,2,new Uint8Array(16).fill(175).map((v,i)=>i%4===3?255:v))
    expect(compareImages(opaque,opaque).silhouetteIoU).toBeNull()
    expect(()=>compareImages(a.images[0].bytes,opaque)).toThrow()
  },90000)
  test('near clipping, locked frame bounds, and geometry diagnostics are real not inferred from pixels',()=>{
    const s=fixture()
    s.meshes[0]={id:'sphere',positions:[-.15,-.12,0,.15,-.12,0,0,.08,.95],indices:[0,1,2,0,0,1]}
    s.objects.push({...node('cam','camera',[0,0,1]),metadata:{near:.12,far:5,target:[0,0,0]}})
    const a=inspectScene(s,{views:['camera'],width:96,modes:['silhouette']})
    expect(a.metadata.views[0].coverage[0].pixels).toBeGreaterThan(50)
    expect(a.metadata.issues.some(i=>i.code==='degenerate-face'&&i.faces?.[0]===1)).toBeTrue()
    const fixed={width:72,views:['perspective'],frameBounds:{min:[-2,-2,-2],max:[2,2,2]}}
    const before=inspectScene(s,fixed)
    s.objects[0].transform.position[1]=.5
    const after=inspectScene(s,fixed)
    expect(before.metadata.views[0].camera).toEqual(after.metadata.views[0].camera)
    expect(before.images[0].bytes.equals(after.images[0].bytes)).toBeFalse()
  },90000)
  test('rejects broken input, duplicate views, excessive budgets, incomplete image, invalid ID and cancellation',()=>{
    const s=fixture()
    for(const opt of [{width:6000},{turntable:1},{views:['top','top']},{modes:['../escape']},{views:['camera']},{objectIds:['no']},{turntable:40,width:2048},{width:0},{bad:true}]){
      expect(()=>inspectScene(s,opt as any)).toThrow()
    }
    expect(()=>inspectScene(s,{},{cancelled:()=>true})).toThrow('cancelled')
    const r=inspectScene(s,{width:32,modes:['object-id']})
    expect(()=>identifyPixel(r.metadata,r.images[0].bytes,-1,32)).toThrow()
    const bad=r.images[0].bytes.slice();bad[21]^=1
    expect(()=>decodePng(bad)).toThrow()
  },90000)
})
