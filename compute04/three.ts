/**
 * Strict Three r160 -> editable native polygon commands, not a renderer or
 * scene evaluator. Families outside this small static subset fail loudly.
 */
import {Group,Mesh,MeshStandardMaterial,Matrix4,Euler,BufferGeometry,Object3D} from 'three';
import {check} from '../compute/profiles';
import type {Args} from '../app/contracts';
type Edit={op:string;args:Args};
export function compileThree(root:Object3D,prefix='hybrid'){
  check(/^[a-z][a-z0-9]{0,20}$/.test(prefix),'Expected a simple identifier prefix');
  const edits:Edit[]=[],messages:string[]=[];
  const materials=new Map<MeshStandardMaterial,string>(),seen=new Set<Object3D>();
  let triangles=0,vertices=0;
  function add(op:string,args:Args){edits.push({op,args});}
  function material(m:MeshStandardMaterial){
    check(m instanceof MeshStandardMaterial&&m.type==='MeshStandardMaterial','Use one standard material per mesh');
    const previous=materials.get(m);if(previous)return previous;
    check(!m.map&&!m.normalMap&&!m.displacementMap&&!m.aoMap&&!m.alphaMap&&!m.bumpMap&&!m.emissiveMap&&
      !m.metalnessMap&&!m.roughnessMap&&!m.envMap&&!m.lightMap&&!m.vertexColors&&!m.wireframe&&
      !m.flatShading&&m.side===0&&!m.transparent&&m.opacity===1&&m.visible&&m.emissive.getHex()===0,
      'Only untextured opaque metallic-roughness supported by this adapter');
    const id=prefix+'-mat-'+materials.size;
    const base_color=[...m.color.toArray(),m.opacity];
    check([...base_color,m.metalness,m.roughness].every(n=>Number.isFinite(n)&&n>=0&&n<=1),'Material channels must be in [0,1]');
    materials.set(m,id);
    add('create_material',{id,name:m.name||id,base_color,metallic:m.metalness,roughness:m.roughness});
    return id;
  }
  function mesh(g:BufferGeometry){
    const p=g.attributes.position,uv=g.attributes.uv,norm=g.attributes.normal;
    check(p?.itemSize===3&&(!uv||(uv.itemSize===2&&uv.count===p.count))&&
      (!norm||(norm.itemSize===3&&norm.count===p.count)),'Incompatible vertex buffer');
    check(g.drawRange.start===0&&g.drawRange.count===Infinity&&Object.keys(g.morphAttributes).length===0&&
      Object.keys(g.attributes).every(k=>['position','uv','normal'].includes(k)),'Only static position/uv/normal attributes implemented');
    vertices+=p.count;
    const length=g.index?.count??p.count;
    check(length>0&&length%3===0&&vertices<=50000&&(triangles+=length/3)<=75000,'Use bounded triangle lists');
    const positions:number[]=[],indices:number[]=[],uvs:number[][]=[],normals:number[][]=[];
    for(let i=0;i<p.count;i++){
      const point=[p.getX(i),p.getY(i),p.getZ(i)];
      const tex=uv?[uv.getX(i),uv.getY(i)]:[];
      const n=norm?[norm.getX(i),norm.getY(i),norm.getZ(i)]:[];
      check([...point,...tex,...n].every(Number.isFinite),'Nonfinite vertex');
      positions.push(...point);if(uv)uvs.push(tex);if(norm)normals.push(n);
    }
    for(let i=0;i<length;i++){
      const idx=g.index?g.index.getX(i):i;
      check(Number.isInteger(idx)&&idx>=0&&idx<p.count,'Index outside position buffer');indices.push(idx);
    }
    return {positions,indices,...(uv?{uvs}:{}),...(norm?{normals}:{})};
  }
  function visit(o:Object3D,parent_id:string|null,depth:number) {
    check(!seen.has(o)&&depth<24&&seen.size<128,'Too many, too deep or cyclic nodes');
    check(o.animations.length===0,'Motion clips must use the animation pipeline');
    const id=prefix+'-node-'+seen.size;
    seen.add(o);
    const name=o.name||id;
    const rotation=new Euler().setFromQuaternion(o.quaternion,'XYZ');
    const transform={position:o.position.toArray(),rotation:[rotation.x,rotation.y,rotation.z],scale:o.scale.toArray()};
    check([...transform.position,...transform.rotation,...transform.scale].every(Number.isFinite)&&
      transform.scale.every(x=>x>0),'Use finite positive TRS');
    if(!o.matrixAutoUpdate){
      const m=new Matrix4().compose(o.position,o.quaternion,o.scale);
      check(m.elements.every((x,i)=>Math.abs(x-o.matrix.elements[i])<1e-8),'Unsupported decomposed shear or matrix override');
    }
    const common={id,name,parent_id,visible:o.visible,...transform};
    if(o instanceof Mesh&&o.type==='Mesh'&&!('isInstancedMesh'in o)&&!('isSkinnedMesh'in o)){
      add('create_mesh',{...common,material_id:material(o.material),...mesh(o.geometry)});
    }else{
      check(o instanceof Group||o.type==='Object3D','Only Group, Object3D or static Mesh');
      add('create_object',{...common,kind:'group'});
    }
    for(const c of o.children)visit(c,id,depth+1);
  }
  visit(root,null,0);
  check(triangles>0,'Empty mesh hierarchy');
  check(Buffer.byteLength(JSON.stringify(edits))<=4*1024*1024,'Keep native command transaction below 4 MiB');
  messages.push('Static triangles, local transforms and linear PBR only. Mesh instances become distinct editable meshes. UV seams stay split.');
  return {commands:edits,triangles,vertices,nodes:seen.size,materials:materials.size,messages};
}
