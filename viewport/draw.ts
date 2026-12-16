import * as T from 'three'
import {toCreasedNormals} from 'three/addons/utils/BufferGeometryUtils.js'
import type {Stage} from './stage'
import type {Limits,Mode} from './contracts'
import {gradient,SurfacePool} from './materials'
import {meshBytes} from './mesh'
import {projectUV} from '../materials/index.mjs'

type Batch={mesh:T.InstancedMesh|T.Mesh;nodes:T.Object3D[]}
class CreaseCache{
  private map=new Map<T.BufferGeometry,{g:T.BufferGeometry;used:boolean}>()
  bytes=0
  begin(){for(const item of this.map.values())item.used=false}
  finish(){
    this.bytes=0
    for(const [key,item] of this.map){
      if(!item.used){item.g.dispose();this.map.delete(key)}
      else this.bytes+=meshBytes(item.g)
    }
  }
  shading(g:T.BufferGeometry,mode:Mode) {
    // Display conversion only. Ignore authored smoothing on welded primitive
    // corners, not on a deliberately unindexed or high-density baked mesh.
    if(!g.index||g.userData.dynamicSurface||mode==='wireframe'||g.index.count>90000||g.index.count===g.attributes.position.count)return g
    const prior=this.map.get(g)
    if(prior){prior.used=true;return prior.g}
    const crease=toCreasedNormals(g,Math.PI/4)
    // Projection belongs to the preview: hard edges may need two distinct UV
    // directions at the very same master vertex. Never write it into the packet.
    if(!crease.attributes.uv&&crease.attributes.normal){
      const pos=crease.attributes.position,normal=crease.attributes.normal
      const uv=new Float32Array(pos.count*2)
      for(let i=0;i<pos.count;i++){
        const [u,v]=projectUV([pos.getX(i),pos.getY(i),pos.getZ(i)],[normal.getX(i),normal.getY(i),normal.getZ(i)],'box',1)
        uv[i*2]=u;uv[i*2+1]=v
      }
      crease.setAttribute('uv',new T.BufferAttribute(uv,2))
    }
    crease.computeBoundingSphere();crease.computeBoundingBox()
    this.map.set(g,{g:crease,used:true})
    return crease
  }
}
export class DrawList {
  world=new T.Scene()
  private dark=gradient(false)
  private sky=gradient(true)
  private materials=new SurfacePool()
  private creases=new CreaseCache()
  private data:T.Group=new T.Group()
  private grid=new T.GridHelper(64,64,0x607389,0x435469)
  private key=new T.DirectionalLight()
  private ambient=new T.HemisphereLight(0xe0f1ff,0xc0a58e,1.6)
  private fill=new T.DirectionalLight(0xc4defb,.55)
  private batches:Batch[]=[]
  private renderer?:T.WebGLRenderer
  private shadows=false
  private instances=0

  constructor(private stage:Stage) {
    this.fill.position.set(-3,5,-5)
    this.grid.material.transparent=true;this.grid.material.opacity=.48;this.grid.material.depthWrite=false
    this.world.add(this.data,this.grid,this.key,this.key.target,this.ambient,this.fill)
    this.world.background=this.dark
  }
  showGrid(on:boolean){this.grid.visible=on}
  private reset(){
    for(const b of this.batches)if(b.mesh instanceof T.InstancedMesh)b.mesh.dispose()
    this.batches.length=0;this.data.clear();this.instances=0
  }
  rebuild(gl:T.WebGLRenderer|undefined,mode:Mode,p:Limits,grid?:boolean){
    if(this.renderer!==gl){this.key.shadow.map?.dispose();this.key.shadow.map=null}
    this.renderer=gl
    this.reset();this.materials.begin();this.creases.begin()
    this.shadows=!!gl&&mode==='material'&&p.renderingQuality!=='draft'
    if(gl){
      const day=!!this.stage.camera&&mode==='material'
      this.world.background=day?this.sky:this.dark
      this.grid.visible=grid??!day
      this.world.fog=day?new T.Fog(0xe0dbcf,50,180):null
      this.ambient.intensity=day?1.6:1.48
      this.key.castShadow=this.shadows
      gl.shadowMap.enabled=this.shadows
      const size=p.renderingQuality==='high'?2048:1024
      if(this.key.shadow.mapSize.x!==size||!this.shadows){
        this.key.shadow.map?.dispose();this.key.shadow.map=null
        this.key.shadow.mapSize.setScalar(size)
      }
      this.key.shadow.normalBias=.018;this.key.shadow.bias=-.00018
      const groups=new Map<string,{g:T.BufferGeometry;m:T.Material;nodes:T.Object3D[]}>()
      for(const n of this.stage.drawn) {
        const g=this.creases.shading(this.stage.geometry(n),mode)
        const m=this.materials.material(this.stage.surfaces.get(n.userData.material_id),mode,p,g)
        // Spatial bins keep distant instances independently frustum cullable.
        // Reflections and transparent surfaces require individual draws.
        const el=n.matrixWorld.elements
        const bin=m.transparent||n.matrixWorld.determinant()<0?n.uuid:
          Math.floor(el[12]/24)+','+Math.floor(el[13]/24)+','+Math.floor(el[14]/24)
        const key=g.uuid+':'+m.uuid+':'+bin
        let entry=groups.get(key)
        if(!entry){entry={g,m,nodes:[]};groups.set(key,entry)}
        entry.nodes.push(n)
      }
      for(const {g,m,nodes} of groups.values()){
        const mesh=nodes.length>1?new T.InstancedMesh(g,m,nodes.length):new T.Mesh(g,m)
        if(nodes.length>1)this.instances+=nodes.length
        mesh.matrixAutoUpdate=false;mesh.castShadow=!m.transparent;mesh.receiveShadow=true
        mesh.frustumCulled=true;this.data.add(mesh)
        this.batches.push({mesh,nodes})
      }
      this.sync()
    }
    this.materials.finish();this.creases.finish()
  }
  sync(){
    if(!this.renderer)return
    const s=this.stage.sun()
    this.key.color.copy(s.color);this.key.intensity=s.intensity
    const b=this.stage.extents.getBoundingSphere(new T.Sphere())
    const r=Math.max(2,b.radius)
    this.key.target.position.copy(b.center)
    this.key.position.copy(s.direction).multiplyScalar(r*2).add(b.center)
    const cam=this.key.shadow.camera
    cam.left=cam.bottom=-r;cam.right=cam.top=r;cam.near=.01;cam.far=r*4
    cam.updateProjectionMatrix()
    if(this.shadows)this.renderer.shadowMap.needsUpdate=true
    for(const {mesh,nodes} of this.batches){
      if(mesh instanceof T.InstancedMesh){
        for(let i=0;i<nodes.length;i++)mesh.setMatrixAt(i,nodes[i].matrixWorld)
        mesh.instanceMatrix.needsUpdate=true
        mesh.computeBoundingSphere()
      }else {
        mesh.matrix.copy(nodes[0].matrixWorld)
        mesh.matrixWorldNeedsUpdate=true
      }
    }
  }
  stats(){
    return {batches:this.batches.length,instances:this.instances,
      textureBytes:this.materials.bytes,geometryBytes:this.stage.store.bytes()+this.creases.bytes+this.instances*64}
  }
  dispose(){
    this.reset();this.materials.clear();this.creases.begin();this.creases.finish()
    this.grid.dispose();this.key.shadow.dispose();this.sky.dispose();this.dark.dispose()
    this.world.clear()
  }
}
// A single scratch Mesh avoids creating a mesh per pick. Always map to the
// stable scene ID; the index of a hardware instance is not persistent.
export class Picker {
  private material=new T.MeshBasicMaterial({side:T.DoubleSide})
  private mesh=new T.Mesh(new T.BufferGeometry(),this.material)
  private ray=new T.Raycaster()
  private sphere=new T.Sphere()
  get(stage:Stage,camera:T.PerspectiveCamera|T.OrthographicCamera,p:T.Vector2) {
    this.ray.setFromCamera(p,camera)
    this.ray.near=0;this.ray.far=Infinity
    const samples:T.Intersection[]=[]
    let id:string|null=null
    for(const node of stage.drawn){
      const g=stage.geometry(node)
      if(!this.ray.ray.intersectsSphere(this.sphere.copy(g.boundingSphere!).applyMatrix4(node.matrixWorld)))continue
      this.mesh.geometry=g;this.mesh.matrixWorld.copy(node.matrixWorld)
      samples.length=0
      this.mesh.raycast(this.ray,samples)
      for(const hit of samples) {
        if(hit.distance>=this.ray.far)continue
        const d=hit.point.project(camera).z
        if(d< -1||d>1)continue
        this.ray.far=hit.distance; id=node.userData.id
      }
    }
    return id
  }
  dispose(){this.material.dispose()}
}
