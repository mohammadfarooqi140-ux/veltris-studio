import {Box3,Vector3,Frustum} from 'three';
import {hierarchy} from '../viewport/mesh';
import type {Scene,Entity,Vector} from '../app/contracts';
import type {Animation} from './motion';

type Mesh=Scene['meshes'][number];
type Instance={id:string;box:Box3;triangles:number};
type Branch={box:Box3;entries:Instance[]}|{box:Box3;children:[Branch,Branch]};
function partition(entries:Instance[]):Branch{
  const box=new Box3();
  for(const e of entries)box.union(e.box);
  if(entries.length<=8)return {box,entries};
  const size=box.getSize(new Vector3()).toArray(),axis=size.indexOf(Math.max(...size));
  const centre=(e:Instance)=>e.box.min.getComponent(axis)+e.box.max.getComponent(axis);
  entries.sort((a,b)=>centre(a)-centre(b)||(a.id<b.id?-1:1));
  const middle=entries.length>>1;
  return {box,children:[partition(entries.slice(0,middle)),partition(entries.slice(middle))]};
}

const proxy=(id:string,box:Box3):Mesh=>{
  const {min:a,max:b}=box;
  return {id,normals:[],uvs:[],face_count:12,metadata:{representation:'bounds'},
    positions:[a.x,a.y,a.z,b.x,a.y,a.z,b.x,b.y,a.z,a.x,b.y,a.z,
               a.x,a.y,b.z,b.x,a.y,b.z,b.x,b.y,b.z,a.x,b.y,b.z],
    indices:[0,2,1,0,3,2,4,5,6,4,6,7,0,1,5,0,5,4,2,3,7,2,7,6,3,0,4,3,4,7,1,2,6,1,6,5]};
};

/** Immutable per-revision acceleration over effective world bounds.
 * No source mesh, collection, user lock or object is modified by the preview.
 * Build a fresh index when the evaluated assembly or revision changes.
 */
export class SpatialIndex{
  private readonly tree:Branch;
  private readonly local=new Map<string,Box3>();
  private readonly source=new Map<string,Entity>();
  private readonly geometry=new Map<string,Mesh>();
  readonly draws:number;
  readonly triangles:number;
  constructor(private readonly scene:Scene){
    if(scene.objects.length>50000)throw Error('Instance budget exceeded');
    const {root,nodes}=hierarchy(scene.objects);
    const visible=new Set<string>();
    root.traverseVisible(o=>{if(o!==root)visible.add(o.userData.id);});
    for(const m of scene.meshes)this.geometry.set(m.id,m);
    const entries:Instance[]=[];
    let budget=0,triangles=0;
    for(const o of scene.objects){
      this.source.set(o.id,o);
      if(!o.mesh_id||!visible.has(o.id))continue;
      const m=this.geometry.get(o.mesh_id);
      if(!m)throw Error('Missing geometry: '+o.mesh_id);
      let box=this.local.get(m.id);
      if(!box){
        budget+=m.positions.length;
        if(budget>12e6||m.positions.length<9||m.positions.length%3)throw Error('Bounds geometry budget exceeded');
        box=new Box3().setFromArray(m.positions);
        this.local.set(m.id,box);
      }
      const world=box.clone().applyMatrix4(nodes.get(o.id)!.matrixWorld);
      if(!world.min.toArray().concat(world.max.toArray()).every(Number.isFinite))throw Error('Invalid world bounds: '+o.id);
      entries.push({id:o.id,box:world,triangles:m.indices.length/3});
      triangles+=m.indices.length/3;
    }
    this.draws=entries.length;this.triangles=triangles;
    this.tree=partition(entries);
  }
  private visit(test:(box:Box3)=>boolean){
    const hits:Instance[]=[];let visited=0,tested=0;
    const walk=(node:Branch)=>{
      visited++;if(!test(node.box))return;
      if('entries' in node){
        for(const e of node.entries){tested++;if(test(e.box))hits.push(e);}
      }else{walk(node.children[0]);walk(node.children[1]);}
    };
    if(this.draws)walk(this.tree);
    return {hits,visited,tested};
  }
  query(volume:Box3|Frustum){
    const {hits,visited,tested}=this.visit(b=>volume.intersectsBox(b));
    return {ids:hits.map(h=>h.id),visited,tested};
  }
  /** Static local representation for blocking, reviewing or delivery.
   * detail==radius keeps exact source meshes within the region.
   * Derived copy strips project-only metadata and animation on purpose:
   * a rig outside this snapshot may drive geometry across this boundary.
   */
  region(centre:Vector,radius:number,detail=radius){
    if(!Array.isArray(centre)||centre.length!==3||!centre.every(Number.isFinite)||!(radius>0&&radius<=1e5&&Number.isFinite(detail)&&detail>=0&&detail<=radius))
      throw Error('Expected finite centre and 0 <= detail <= radius (0,100000] metres');
    const p=new Vector3().fromArray(centre);
    const {hits,visited,tested}=this.visit(box=>box.distanceToPoint(p)<=radius);
    const original=new Set<string>(),included=new Set<string>(),proxyIds=new Set<string>();
    const keep=(id:string)=>{
      for(let o=this.source.get(id);o&&!included.has(o.id);o=o.parent_id?this.source.get(o.parent_id):undefined)included.add(o.id);
    };
    const animation=this.scene.metadata.animation as Animation|undefined;
    const skinned=new Set((animation?.rigs??[]).flatMap(r=>r.skins.map(s=>s.target)));
    for(const e of hits){
      keep(e.id);original.add(e.id);
      const m=this.geometry.get(this.source.get(e.id)!.mesh_id!)!;
      const dims=this.local.get(m.id)!.getSize(new Vector3());
      if(e.triangles>96&&Math.min(dims.x,dims.y,dims.z)>1e-5&&e.box.distanceToPoint(p)>detail&&!skinned.has(e.id))proxyIds.add(e.id);
    }
    const rigOnly=new Set(['camera','light']);
    for(const o of this.scene.objects)if(rigOnly.has(o.kind))keep(o.id);
    const meshes=new Map<string,Mesh>(),used=new Set<string>();
    let triangles=0;
    const objects=this.scene.objects.filter(o=>included.has(o.id)).map(o=>{
      if(!o.mesh_id)return o;
      if(!original.has(o.id))return {...o,kind:'group',mesh_id:null,material_id:null};
      const isProxy=proxyIds.has(o.id);
      const id=isProxy?'preview.bounds.'+o.mesh_id:o.mesh_id;
      if(isProxy&&this.geometry.has(id))throw Error('Reserved representation ID already used');
      if(!meshes.has(id))meshes.set(id,isProxy?proxy(id,this.local.get(o.mesh_id)!):this.geometry.get(o.mesh_id)!);
      if(o.material_id)used.add(o.material_id);
      triangles+=meshes.get(id)!.indices.length/3;
      return isProxy?{...o,mesh_id:id}:o;
    });
    const stats={sourceRevision:this.scene.revision,totalDraws:this.draws,sourceTriangles:this.triangles,
      visited,tested,draws:hits.length,proxies:proxyIds.size,triangles,uniqueMeshes:meshes.size};
    const scene:Scene={...this.scene,objects,meshes:[...meshes.values()],materials:this.scene.materials.filter(m=>used.has(m.id)),
      metadata:{derived:'static-region',centre:[...centre],radius,detail}};
    return {scene,stats};
  }
}
