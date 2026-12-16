import * as T from 'three'
import {GeometryStore,hierarchy,proxyIds,applyTransform} from './mesh'
import type {ScenePacket,Surface,ViewObject,AxisView,Vec3} from './contracts'

export const vec=(a?:number[])=>new T.Vector3().fromArray(a??[0,0,0])
export function viewDirection(view:AxisView){
  switch(view){
    case 'top':return vec([0,1,.00001])
    case 'bottom':return vec([0,-1,.00001])
    case 'front':return vec([0,0,1])
    case 'back':return vec([0,0,-1])
    case 'right':return vec([1,0,0])
    case 'left':return vec([-1,0,0])
    default:return vec([.65,.51,1]).normalize()
  }
}
export function anchoredCamera(camera:T.PerspectiveCamera,node:T.Object3D,source:ViewObject,distance:number){
  const data=source.metadata??{}
  camera.fov=T.MathUtils.clamp(Number(data.fov)||50,5,150)
  camera.near=T.MathUtils.clamp(Number(data.near)||.03,.0001,1e5)
  camera.far=Math.max(camera.near*2,Number(data.far)||5000)
  node.getWorldPosition(camera.position)
  node.getWorldQuaternion(camera.quaternion)
  let target=camera.getWorldDirection(new T.Vector3()).multiplyScalar(Math.max(.1,distance)).add(camera.position)
  if(Array.isArray(data.target)) target=vec(data.target)
  camera.zoom=1; camera.lookAt(target);camera.updateProjectionMatrix();camera.updateMatrixWorld(true)
  return target
}
export function fitPose(bounds:T.Box3,fov:number,aspect:number){
  const sphere=bounds.isEmpty()?new T.Sphere(new T.Vector3(),2):bounds.getBoundingSphere(new T.Sphere())
  const limit=Math.atan(Math.tan(fov*Math.PI/360)*Math.min(1,aspect))
  return {center:sphere.center,distance:Math.max(.01,sphere.radius)*1.07/Math.sin(limit)}
}
export type Sun={direction:T.Vector3,intensity:number,color:T.Color}
export class Stage {
  packet?:ScenePacket
  store=new GeometryStore()
  root=new T.Group()
  nodes=new Map<string,T.Object3D>()
  objects=new Map<string,ViewObject>()
  surfaces=new Map<string,Surface>()
  drawn:T.Object3D[]=[]
  camera?:string
  lights:ViewObject[]=[]
  extents=new T.Box3()
  proxies=new Set<string>()
  sceneTriangles=0
  set(packet:ScenePacket){
    const {root,nodes}=hierarchy(packet.objects)
    this.store.update(packet.meshes)
    this.packet=packet; this.root=root;this.nodes=nodes
    this.objects=new Map(packet.objects.map(o=>[o.id,o]))
    this.surfaces=new Map(packet.materials.map(s=>[s.id,s]))
    this.drawn=[];this.lights=[];this.camera=undefined
    this.root.traverseVisible(n=>{
      const o=this.objects.get(n.userData.id)
      if(!o)return
      const kind=o.kind.toLowerCase()
      if(kind==='camera'&&(!this.camera||packet.metadata?.active_camera_id===o.id||o.metadata?.active===true))this.camera=o.id
      if(kind==='light')this.lights.push(o)
      if(o.mesh_id&&this.store.get(o.mesh_id)){
        n.userData.mesh_id=o.mesh_id;n.userData.material_id=o.material_id
        this.drawn.push(n)
      }
    })
    this.extents=this.bounds()
    this.proxies.clear()
  }
  pose(packet:ScenePacket){
    const before=this.packet
    if(!before||before.id!==packet.id||before.revision!==packet.revision||
       before.materials!==packet.materials||before.objects.length!==packet.objects.length||this.proxies.size)return false
    for(let i=0;i<packet.objects.length;i++){
      const p=before.objects[i],o=packet.objects[i]
      if(o.id!==p.id||o.mesh_id!==p.mesh_id||o.parent_id!==p.parent_id||
         o.kind!==p.kind||o.visible!==p.visible||o.material_id!==p.material_id)return false
    }
    if(!this.store.pose(before.meshes,packet.meshes))return false
    for(let i=0;i<packet.objects.length;i++){
      const o=packet.objects[i]
      if(o===before.objects[i])continue
      this.objects.set(o.id,o);applyTransform(this.nodes.get(o.id)!,o.transform)
    }
    this.packet=packet
    this.root.updateMatrixWorld(true)
    this.lights=this.lights.map(x=>this.objects.get(x.id)??x)
    return true
  }
  updateLOD(eye:T.Vector3,limit:number,selection?:string|null) {
    const {ids,original}=proxyIds(this.drawn,this.store,eye,limit,selection)
    this.sceneTriangles=original
    const changed=this.proxies.size!==ids.size||[...ids].some(id=>!this.proxies.has(id))
    this.proxies=ids;return changed
  }
  geometry(n:T.Object3D){
    return this.proxies.has(n.userData.id)?this.store.box(n.userData.mesh_id):this.store.get(n.userData.mesh_id)!
  }
  bounds(id?:string|null){
    const bounds=new T.Box3()
    const subtree=id?this.nodes.get(id):this.root
    const tmp=new T.Box3()
    subtree?.traverseVisible(n=>{
      const b=this.store.get(n.userData.mesh_id)?.boundingBox
      if(b)bounds.union(tmp.copy(b).applyMatrix4(n.matrixWorld))
    })
    return bounds
  }
  sun():Sun{
    const key=this.lights.find(l=>(l.metadata?.type||'directional').toLowerCase()==='directional')
    const data=key?.metadata
    const color=new T.Color()
    if(data?.color)color.fromArray(data.color)
    const direction=key?this.nodes.get(key.id)!.getWorldPosition(new T.Vector3()).sub(vec(data?.target)):
        vec([.52,.9,.38])
    if(direction.lengthSq()<1e-8)direction.set(.5,1,.3)
    direction.normalize()
    const intensity=T.MathUtils.clamp(data?.intensity??2.35,0,100)
    return {color,direction,intensity}
  }
  clear(){this.store.clear();this.root.clear();this.nodes.clear();this.objects.clear();this.drawn.length=0;this.lights.length=0;this.surfaces.clear();this.packet=undefined}
}
export function makeCamera(stage:Stage,width:number,height:number,view?:AxisView,cameraId?:string){
  const c=new T.PerspectiveCamera(46,width/height,.02,5000)
  const id=cameraId||((!view||view==='camera')?stage.camera:undefined)
  const {center,distance}=fitPose(stage.extents,c.fov,c.aspect)
  if(cameraId&&(!stage.nodes.has(cameraId)||stage.objects.get(cameraId)?.kind.toLowerCase()!=='camera'))throw new Error('Unknown camera '+cameraId)
  if(id){
    const target=anchoredCamera(c,stage.nodes.get(id)!,stage.objects.get(id)!,distance)
    return {camera:c,target}
  }
  c.position.copy(viewDirection(view||'perspective')).multiplyScalar(distance).add(center)
  c.near=Math.max(.0001,distance/4000)
  c.far=Math.max(distance*100,c.near*10)
  c.lookAt(center);c.updateProjectionMatrix();c.updateMatrixWorld(true)
  return {camera:c,target:center}
}
