// Snapshot-only inspection. Stage owns derived Three caches; no document mutation.
import * as T from 'three'
import { Stage,makeCamera } from '../viewport/stage'
import type { ScenePacket } from '../viewport/contracts'

export const VIEW_NAMES=['front','rear','back','left','right','top','bottom','perspective','orthographic','isometric','camera','detail']
export const MODE_NAMES=['beauty','silhouette','wireframe','normals','depth','material-id','object-id','face-id','uv','shadow','contact']
export type InspectOptions={
  views?:string[]; modes?:string[]; width?:number; height?:number
  lighting?:'studio'|'environment'; quality?:'draft'|'final'; transparent?:boolean
  objectIds?:string[]; focusIds?:string[]; descendants?:boolean; cameraId?:string
  turntable?:number; azimuth?:number; elevation?:number; orbit?:boolean
  margin?:number; fov?:number; orientationId?:string
  frameBounds?:{min:number[];max:number[]}
  projection?:'perspective'|'orthographic'
}
export type InspectionImage={name:string;view:string;mode:string;bytes:Buffer;width:number;height:number}
export type Issue={id:string;code:string;view?:string;count?:number;faces?:number[]}
export type Hooks={cancelled?:()=>boolean; progress?:(done:number,total:number,view:string)=>void}
export function check(hooks:Hooks){if(hooks.cancelled?.())throw Error('Inspection cancelled')}
function requireThat(cond:unknown,reason:string):asserts cond {if(!cond)throw Error('Inspection: '+reason)}
const valid=(x:number,a:number,b:number)=> Number.isFinite(x)&&x>=a&&x<=b
const axisNames=['front','rear','back','left','right','top','bottom']
const allowed=['views','modes','width','height','quality','lighting','transparent','objectIds','focusIds','turntable','cameraId','descendants','margin','fov','projection','azimuth','elevation','orbit','orientationId','frameBounds']
export function settings(o:InspectOptions){
  requireThat(!!o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(x=>allowed.includes(x)),'unexpected options')
  const {quality='draft',lighting='studio',transparent=false,descendants=true,orbit=false,
    width=quality==='final'?896:384,height=width,margin=.08,fov=38,turntable=0,azimuth=turntable?0:31,elevation=22,
    views=turntable?[]:[o.cameraId?'camera':'isometric'],modes=['beauty']}=o
  requireThat(['draft','final'].includes(quality)&&['studio','environment'].includes(lighting),'choose quality draft/final and lighting studio/environment')
  requireThat([transparent,descendants,orbit].every(x=>typeof x==='boolean'),'boolean options required')
  requireThat(Number.isInteger(width)&&Number.isInteger(height)&&valid(width,32,4096)&&valid(height,32,4096)&&width*height<=8388608,'dimensions 32..4096, max 8388608 pixels')
  requireThat(valid(margin,.005,.42)&&valid(fov,5,130)&&valid(azimuth,-3600,3600)&&valid(elevation,-89.9,89.9),'invalid view angle or margin')
  requireThat(!('projection'in o)||o.projection===undefined||['orthographic','perspective'].includes(o.projection),'invalid projection')
  requireThat(Number.isInteger(turntable)&&(turntable===0||valid(turntable,2,72)),'turntable range 2..72')
  requireThat(Array.isArray(views)&&views.length<=12&&new Set(views).size===views.length&&views.every(x=>VIEW_NAMES.includes(x)),'invalid or duplicate views')
  requireThat(Array.isArray(modes)&&modes.length>0&&modes.length<=MODE_NAMES.length&&new Set(modes).size===modes.length&&modes.every(x=>MODE_NAMES.includes(x)),'invalid or duplicate modes')
  requireThat((views.length+turntable)>0&&(views.length+turntable)*modes.length<=96&&width*height*(views.length+turntable)*modes.length<=16777216,'request 1..96 images, max 16777216 output pixels across all passes; split larger jobs')
  for(const ids of [o.objectIds,o.focusIds])if(ids!==undefined)
    requireThat(Array.isArray(ids)&&ids.length>0&&ids.length<=4096&&ids.every(id=>typeof id==='string'&&id.length>0),'expected nonempty object ID array')
  for(const id of [o.cameraId,o.orientationId])if(id!==undefined)requireThat(typeof id==='string'&&id.length>0,'expected object ID')
  requireThat(o.cameraId===undefined||views.includes('camera'),'cameraId requires camera view')
  const jobs=views.map(name=>({name,azimuth,orbit}))
  for(let i=0;i<turntable;i++)jobs.push({name:'turn-'+String(i).padStart(3,'0'),azimuth:azimuth+360*i/turntable,orbit:true})
  return {...o,width,height,quality,lighting,descendants,transparent,margin,fov,elevation,jobs,modes}
}
export type Config=ReturnType<typeof settings>
export const rgb=(key:number)=>[(key>>16)&255,(key>>8)&255,key&255]
export const encode=(i:number)=>(Math.imul(i,0x9e3779)&0xffffff)
export function decode(rgb:number){return Math.imul(rgb,0xb382c9)&0xffffff} // inverse, tested below
export const bounds=(b:T.Box3)=>({min:b.min.toArray(),max:b.max.toArray()})
export type Item={id:string;node:T.Object3D;g:T.BufferGeometry;box:T.Box3;material:string|null;code:number;matCode:number;firstFace:number;triangles:number}
export function collect(stage:Stage,scene:ScenePacket,cfg:Config,issues:Issue[]) {
  requireThat(new Set(scene.meshes.map(m=>m.id)).size===scene.meshes.length&&stage.surfaces.size===scene.materials.length,'duplicate mesh or material ID')
  const selected=(ids?:string[])=>{
    const set=new Set<string>()
    for(const id of ids??[]){
      const n=stage.nodes.get(id);requireThat(n,'unknown object '+id)
      if(cfg.descendants)n.traverse(x=>set.add(x.userData.id));else set.add(id)
    }
    return set
  }
  if(cfg.orientationId)requireThat(stage.nodes.has(cfg.orientationId),'unknown orientation object')
  const keep=selected(cfg.objectIds),focus=selected(cfg.focusIds)
  const mats=[...stage.surfaces.keys()].sort(),colors=new Map(mats.map((id,i)=>[id,encode(i+1)]))
  const codes=new Map([...stage.nodes.keys()].sort().map((id,i)=>[id,encode(i+1)]))
  const all=new T.Box3(),detail=new T.Box3(),items:Item[]=[]
  let triangles=0,vertices=0
  const byMesh=new Map<string,Issue[]>(),a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3(),n=new T.Vector3(),s=new T.Vector3()
  for(const node of stage.drawn) {
    const {id,mesh_id,material_id}=node.userData
    if(cfg.objectIds&&!keep.has(id))continue
    const g=stage.geometry(node),box=g.boundingBox!.clone().applyMatrix4(node.matrixWorld)
    const pos=g.attributes.position,ind=g.index!,uv=g.attributes.uv,norm=g.attributes.normal
    const tris=ind.count/3
    requireThat([...box.min.toArray(),...box.max.toArray()].every(Number.isFinite),'non-finite bounds: '+id)
    requireThat(items.length<8192&&triangles+tris<=3000000,'max 8192 visible mesh instances and 3M triangles; isolate components')
    items.push({id,node,g,box,material:material_id??null,code:codes.get(id)!,matCode:colors.get(material_id)??0,firstFace:triangles+1,triangles:tris})
    triangles+=tris;vertices+=pos.count;all.union(box)
    if(!cfg.focusIds||focus.has(id))detail.union(box)
    if(!colors.has(material_id))issues.push({id,code:'missing-material'})
    if(!uv)issues.push({id,code:'missing-uv'})
    if(Math.abs(node.matrixWorld.determinant())===0)issues.push({id,code:'singular-transform'})
    let checks=byMesh.get(mesh_id)
    if(!checks) {
      const report=new Map<string,Issue>()
      function flag(code:string,i:number){
        let issue=report.get(code)
        if(!issue){issue={id,code,faces:[],count:0};report.set(code,issue)}
        issue.count!++;if(issue.faces!.length<8)issue.faces!.push(i)
      }
      const d=g.boundingBox!.getSize(s).lengthSq()
      for(let i=0;i<ind.count;i+=3){
        const x=ind.array[i],y=ind.array[i+1],z=ind.array[i+2]
        a.fromBufferAttribute(pos,x);b.fromBufferAttribute(pos,y);c.fromBufferAttribute(pos,z)
        n.crossVectors(b.sub(a),c.sub(a))
        if(n.lengthSq()<=d*d*1e-24)flag('degenerate-face',i/3)
        else if(norm){
          s.fromBufferAttribute(norm,x).add(a.fromBufferAttribute(norm,y)).add(b.fromBufferAttribute(norm,z))
          if(n.dot(s)<-.5*n.length())flag('opposed-normal',i/3)
        }
        if(uv&&Math.abs((uv.getX(x)-uv.getX(z))*(uv.getY(y)-uv.getY(z))-(uv.getY(x)-uv.getY(z))*(uv.getX(y)-uv.getX(z)))<1e-12)flag('collapsed-uv',i/3)
      }
      checks=[...report.values()];byMesh.set(mesh_id,checks)
    }
    for(const q of checks)issues.push({...q,id})
  }
  requireThat(items.length,'no visible drawable geometry in selection')
  requireThat(!detail.isEmpty(),'no visible focus geometry in selection')
  requireThat(items.length*cfg.jobs.length<=65536&&triangles*cfg.jobs.length<=12000000,'scope too broad; split into smaller inspection calls')
  const frame=all.clone()
  if(cfg.frameBounds!==undefined){
    const b=cfg.frameBounds
    requireThat(b&&[b.min,b.max].every(v=>Array.isArray(v)&&v.length===3&&v.every(x=>valid(x,-1e12,1e12))),'invalid frameBounds')
    detail.min.fromArray(b.min);detail.max.fromArray(b.max)
    requireThat(!detail.isEmpty()&&detail.getSize(s).length()>0,'frameBounds must have a nonzero extent')
    frame.union(detail)
  }
  return {items,all,detail,frame,triangles,vertices}
}
export type Selection=ReturnType<typeof collect>
const rad=(d:number)=>d*Math.PI/180
export const spherical=(yaw:number,elevation:number)=>new T.Vector3(Math.sin(rad(yaw))*Math.cos(rad(elevation)),Math.sin(rad(elevation)),Math.cos(rad(yaw))*Math.cos(rad(elevation)))
export type Lens=T.PerspectiveCamera|T.OrthographicCamera
export function fit(box:T.Box3,sceneBox:T.Box3,direction:T.Vector3,up:T.Vector3,orthographic:boolean,aspect:number,margin:number,fov:number,orbit=false) {
  // Fit all eight corners in camera coordinates, accounting for perspective divide.
  const axes=new T.Matrix4().lookAt(direction,new T.Vector3(),up)
  const x=new T.Vector3(),y=new T.Vector3(),z=new T.Vector3();axes.extractBasis(x,y,z)
  const target=box.getCenter(new T.Vector3()),radius=Math.max(1e-7,box.getSize(new T.Vector3()).length()/2)
  const padding=1-2*margin,tan=Math.tan(rad(fov)/2)
  let extent=radius*.001,distance=radius*.01
  const p=new T.Vector3()
  for(let i=0;i<8;i++){
    p.set(i&1?box.max.x:box.min.x,i&2?box.max.y:box.min.y,i&4?box.max.z:box.min.z).sub(target)
    const h=Math.max(Math.abs(p.dot(x))/aspect,Math.abs(p.dot(y)))/padding
    extent=Math.max(extent,h);distance=Math.max(distance,h/tan+p.dot(z))
  }
  if(orbit){
    extent=radius/(padding*Math.min(1,aspect))
    distance=radius/Math.sin(Math.atan(tan*padding*Math.min(1,aspect)))
  }
  const sceneRadius=sceneBox.getSize(p).length()/2, delta=sceneBox.getCenter(p).distanceTo(target)
  distance=orthographic?(sceneRadius+delta)*1.25+radius:Math.max(distance,radius*1.015)
  const near=Math.max(distance*.0001,distance-(sceneRadius+delta)*1.05),far=distance+(sceneRadius+delta+radius*.01)*1.05
  const camera:Lens=orthographic?new T.OrthographicCamera(-extent*aspect,extent*aspect,extent,-extent,near,far):new T.PerspectiveCamera(fov,aspect,near,far)
  camera.position.copy(z).multiplyScalar(distance).add(target)
  camera.up.copy(y);camera.lookAt(target);camera.updateProjectionMatrix();camera.updateMatrixWorld(true)
  return {camera,target}
}
export function lens(stage:Stage,s:Selection,cfg:Config,job:Config['jobs'][number]){
  const {name}=job
  if(name==='camera'){
    requireThat(cfg.cameraId||stage.camera,'no scene camera')
    return makeCamera(stage,cfg.width,cfg.height,'camera',cfg.cameraId)
  }
  const direction= name==='front'?new T.Vector3(0,0,1):name==='rear'||name==='back'?new T.Vector3(0,0,-1):
    name==='left'?new T.Vector3(-1,0,0):name==='right'?new T.Vector3(1,0,0):
    name==='top'?new T.Vector3(0,1,0):name==='bottom'?new T.Vector3(0,-1,0):name==='isometric'?new T.Vector3(1,1,1).normalize():
    spherical(job.azimuth,cfg.elevation)
  const up=name==='top'?new T.Vector3(0,0,-1):name==='bottom'?new T.Vector3(0,0,1):new T.Vector3(0,1,0)
  if(cfg.orientationId){
    const q=stage.nodes.get(cfg.orientationId)!.getWorldQuaternion(new T.Quaternion())
    direction.applyQuaternion(q);up.applyQuaternion(q)
  }
  const ortho=cfg.projection?cfg.projection==='orthographic':axisNames.includes(name)||name==='isometric'||name==='orthographic'
  return fit(s.detail,s.frame,direction,up,ortho,cfg.width/cfg.height,cfg.margin,cfg.fov,job.orbit)
}
