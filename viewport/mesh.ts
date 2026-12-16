import * as T from 'three'
import type { MeshData, Transform, Vec3, ViewObject } from './contracts'

export function applyTransform(n:T.Object3D,t:Transform) {
  n.position.fromArray(t.position)
  n.scale.fromArray(t.scale)
  n.rotation.set(t.rotation[0],t.rotation[1],t.rotation[2],'XYZ')
}
export function readTransform(n:T.Object3D):Transform {
  return { position:n.position.toArray() as Vec3, rotation:[n.rotation.x,n.rotation.y,n.rotation.z], scale:n.scale.toArray() as Vec3 }
}
export function hierarchy(items:ViewObject[]) {
  const nodes=new Map<string,T.Object3D>(), root=new T.Group()
  for(const o of items) {
    if(nodes.has(o.id)) throw new Error('Duplicate scene object '+o.id)
    const n=new T.Object3D()
    n.name=o.name;n.visible=o.visible!==false;n.userData.id=o.id
    applyTransform(n,o.transform)
    nodes.set(o.id,n)
  }
  const placed=new Set<string>()
  for(const o of items) {
    const n=nodes.get(o.id)!
    if(o.parent_id) {
      const parent=nodes.get(o.parent_id)
      if(!parent||parent===n)throw new Error('Invalid parent of '+o.id)
      parent.add(n)
    } else root.add(n)
  }
  root.traverse(n=>{if(n!==root)placed.add(n.userData.id)})
  if(placed.size!==items.length)throw new Error('Hierarchy contains a cycle')
  root.updateMatrixWorld(true)
  return {root,nodes}
}

type Buffer=T.BufferGeometry
function equal(a:ArrayLike<number>|undefined,b:ArrayLike<number>|undefined,ints=false){
  if(!a||!b)return !a&&!b
  if(a.length!==b.length)return false
  for(let i=0;i<a.length;i++) if(a[i] !== (ints?b[i]:Math.fround(b[i])))return false
  return true
}
// Reuse is based on exact transport values reduced to the target attribute
// precision, not just mesh ID: modifier results may change under the same ID.
function same(g:Buffer,m:MeshData){
  return !!g.userData.dynamicSurface===(m.metadata?.dynamic_surface===true)&&equal(g.index?.array,m.indices,true)&&equal(g.attributes.position.array,m.positions)
    &&equal(g.attributes.normal?.array,m.normals?.length?m.normals:undefined)
    &&equal(g.attributes.uv?.array,m.uvs?.length?m.uvs:undefined)
}
function build(m:MeshData){
  const p=m.positions,i=m.indices,n=m.normals,u=m.uvs
  if (!p?.length||p.length%3||!i?.length||i.length%3||p.some(x=>!Number.isFinite(Math.fround(x)))
     ||i.some(x=>!Number.isInteger(x)||x<0||x>=p.length/3)) throw new Error('Bad preview triangles in '+m.id)
  const g=new T.BufferGeometry()
  g.userData.dynamicSurface=m.metadata?.dynamic_surface===true
  g.setAttribute('position',new T.Float32BufferAttribute(p,3))
  g.setIndex(i)
  if(n?.length) {
    if(n.length!==p.length||n.some(x=>!Number.isFinite(x)))throw new Error('Invalid normals for '+m.id)
    g.setAttribute('normal',new T.Float32BufferAttribute(n,3))
  }
  if(u?.length) {
    if(u.length*3!==p.length*2||u.some(x=>!Number.isFinite(x)))throw new Error('Invalid UVs for '+m.id)
    g.setAttribute('uv',new T.Float32BufferAttribute(u,2))
  }
  g.computeBoundingBox();g.computeBoundingSphere()
  return g
}
export function meshBytes(g:T.BufferGeometry) {
  let n=g.index?.array.byteLength||0
  for(const attr of Object.values(g.attributes))n+=attr.array.byteLength
  return n
}
export class GeometryStore {
  private cache=new Map<string,Buffer>()
  private boxes=new Map<string,Buffer>()
  hits=0
  update(meshes:MeshData[]) {
    const kept=new Map<string,Buffer>()
    this.hits=0
    try {
      for(const m of meshes) {
        if(!m.positions?.length||!m.indices?.length)continue
        const prev=this.cache.get(m.id)
        if(prev&&same(prev,m)){kept.set(m.id,prev);this.hits++}
        else kept.set(m.id,build(m))
      }
    } catch(e) {
      for (const [id,g] of kept)if(this.cache.get(id)!==g)g.dispose()
      throw e
    }
    for(const [id,g] of this.cache)if(kept.get(id)!==g){
      g.dispose();this.boxes.get(id)?.dispose();this.boxes.delete(id)
    }
    this.cache=kept
  }
  /** Refresh a previously verified derived topology, never authoring arrays. */
  pose(before:MeshData[],after:MeshData[]){
    if(before===after)return true
    if(before.length!==after.length)return false
    const changes:{g:Buffer;m:MeshData}[]=[]
    for(let i=0;i<after.length;i++){
      const p=before[i],m=after[i]
      if(m===p)continue
      const g=this.cache.get(m.id)
      if(!g||p.id!==m.id||m.metadata?.dynamic_surface!==true||g.userData.dynamicSurface!==true||
        g.attributes.position.array.length!==m.positions.length||!equal(g.index?.array,m.indices,true)||
        !equal(g.attributes.uv?.array,m.uvs?.length?m.uvs:undefined)||
        g.attributes.normal?.array.length!==m.normals?.length||
        m.positions.some(x=>!Number.isFinite(Math.fround(x)))||m.normals?.some(x=>!Number.isFinite(x)))return false
      changes.push({g,m})
    }
    for(const {g,m} of changes){
      const p=g.attributes.position,n=g.attributes.normal
      p.array.set(m.positions);p.needsUpdate=true
      if(n&&m.normals){n.array.set(m.normals);n.needsUpdate=true}
      g.computeBoundingBox();g.computeBoundingSphere()
      this.boxes.get(m.id)?.dispose();this.boxes.delete(m.id)
    }
    return true
  }
  get(id:string){return this.cache.get(id)}
  box(id:string){
    if(!this.boxes.has(id)){
      const original=this.cache.get(id)!, min=.0001
      const size=original.boundingBox!.getSize(new T.Vector3()), c=original.boundingBox!.getCenter(new T.Vector3())
      const proxy=new T.BoxGeometry(Math.max(min,size.x),Math.max(min,size.y),Math.max(min,size.z))
      proxy.translate(c.x,c.y,c.z)
      proxy.computeBoundingBox();proxy.computeBoundingSphere()
      this.boxes.set(id,proxy)
    }
    return this.boxes.get(id)!
  }
  bytes(){
    let bytes=0
    for (const table of [this.cache,this.boxes]) for (const g of table.values())bytes+=meshBytes(g)
    return bytes
  }
  clear(){this.update([])}
}

// Keep tiny inexpensive pieces and prioritize high projected area per extra
// triangle. Very large distant detail uses a reversible local-space box.
export function proxyIds(nodes:T.Object3D[],store:GeometryStore,eye:T.Vector3,limit:number,selected?:string|null) {
  const candidates:{id:string,score:number,cost:number}[]=[]
  let total=0
  const sphere=new T.Sphere()
  for(const node of nodes){
    const g=store.get(node.userData.mesh_id)!
    const count=g.index!.count/3
    total+=count
    if(count<=12||node.userData.id===selected)continue
    sphere.copy(g.boundingSphere!).applyMatrix4(node.matrixWorld)
    const score=sphere.radius**2/(.01+eye.distanceToSquared(sphere.center))/count
    candidates.push({id:node.userData.id,score,cost:count-12})
  }
  const ids=new Set<string>()
  const original=total
  if(total>limit) {
    candidates.sort((a,b)=>a.score-b.score)
    for(const c of candidates){
      ids.add(c.id);total-=c.cost
      if(total<=limit)break
    }
  }
  return {ids,original,total}
}
