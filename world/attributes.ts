import type {Material,Scene} from '../app/contracts';
import type {Binding,Morph} from './motion';
import {valid,Writer} from './binary';
import {isCraft} from '../craft/surface';
import {isSurface} from '../materials04/index';
import {BufferGeometry,BufferAttribute} from 'three';

/** Use the registered UV stream and exact exported normals for the tangent
 * basis. Degenerate UVs get a stable perpendicular, not NaN or a zero vector.
 * This is indexed tangent averaging, not a MikkTSpace implementation. */
function tangentFrame(w:Writer,mesh:MeshData,pos:Float32Array,uv:Float32Array,a:Record<string,number>){
  const g=new BufferGeometry();
  g.setAttribute('position',new BufferAttribute(pos,3));
  g.setAttribute('uv',new BufferAttribute(uv,2));g.setIndex(mesh.indices);
  if(mesh.normals?.length)g.setAttribute('normal',new BufferAttribute(Float32Array.from(mesh.normals),3));
  else g.computeVertexNormals();
  const N=g.getAttribute('normal');
  for(let i=0;i<N.count;i++){
    const x=N.getX(i),y=N.getY(i),z=N.getZ(i),n=Math.hypot(x,y,z);
    if(n<1e-12)N.setXYZ(i,0,1,0);else N.setXYZ(i,x/n,y/n,z/n);
  }
  g.computeTangents();
  const T=g.getAttribute('tangent');
  for(let i=0;i<T.count;i++){
    const x=N.getX(i),y=N.getY(i),z=N.getZ(i);
    if(!(Math.hypot(T.getX(i),T.getY(i),T.getZ(i))>.99)){
      const d=Math.hypot(x,y);
      if(d>.001)T.setXYZW(i,-y/d,x/d,0,1);
      else {const q=Math.hypot(y,z);T.setXYZW(i,0,z/q,-y/q,1);}
    }
  }
  if(!mesh.normals?.length)a.NORMAL=w.accessor(N.array as Float32Array,3,34962);
  a.TANGENT=w.accessor(T.array as Float32Array,4,34962);
  g.dispose();
}

export type MeshData=Scene['meshes'][number];
export function attributes(w:Writer,mesh:MeshData,material?:Material,binding?:Binding,morph?:Morph){
  const {positions:p,uvs,indices, normals}=mesh;
  const vcount=p.length/3;
  valid(vcount>0&&Number.isInteger(vcount)&&vcount<=1_000_000&&indices.length>0&&indices.length<=4_000_000&&indices.length%3===0,'Invalid mesh dimensions '+mesh.id);
  valid(indices.every(i=>Number.isInteger(i)&&i>=0&&i<vcount),'Index out of bounds: '+mesh.id);
  valid(!uvs?.length||uvs.length===2*vcount,'UV cardinality mismatch');
  valid(!normals?.length||normals.length===3*vcount,'Normal cardinality mismatch');
  const pos=new Float32Array(p),a:Record<string,number>={POSITION:w.accessor(pos,3,34962,true)};
  const index=w.accessor(vcount<=65535?Uint16Array.from(indices):Uint32Array.from(indices),1,34963);
  const repeat=(material as (Material&{texture_scale?:number[]})|undefined)?.texture_scale??[1,1];
  if(uvs?.length||material?.embedded_base||material?.preset){
    const uv=new Float32Array(vcount*2);
    for(let i=0;i<vcount;i++){
      uv[i*2]=repeat[0]*(uvs?.length?uvs[2*i]:p[3*i]+.47*p[3*i+2]);
      uv[i*2+1]=1-repeat[1]*(uvs?.length?uvs[2*i+1]:p[3*i+1]+.31*p[3*i+2]);
    }
    a.TEXCOORD_0=w.accessor(uv,2,34962);
    if(isCraft(material)||isSurface(material))tangentFrame(w,mesh,pos,uv,a);
  }
  // Missing normals request glTF flat normals. Never average across edited hard
  // corners. Leave them to the importer except when morphs require deformation.
  if(normals?.length){
    const normal=new Float32Array(normals);
    for(let i=0;i<normal.length;i+=3){
      const len=Math.hypot(normal[i],normal[i+1],normal[i+2]);
      valid(len>1e-10&&Number.isFinite(len),'Degenerate normal');
      for(let j=0;j<3;j++)normal[i+j]/=len;
    }
    a.NORMAL=w.accessor(normal,3,34962);
  }
  if(binding){
    const {joints,weights}=binding.skin;
    valid(joints.length===vcount*4&&weights.length===vcount*4,'Skin/vertex cardinality mismatch');
    const ids=new Uint8Array(joints.length),f=new Float32Array(weights.length);
    for(let i=0;i<ids.length;i+=4){
      const used=new Set<number>();
      let total=0;
      for(let j=0;j<4;j++){
        const bone=joints[i+j],wt=weights[i+j];
        valid(Number.isFinite(wt)&&wt>=0&&wt<=1&&Number.isInteger(bone)&&bone>=0&&bone<binding.jointCount,'Invalid influence');
        if(wt===0)continue;
        valid(!used.has(bone),'Duplicate joint influence');
        used.add(bone);ids[i+j]=bone;total+=wt;
      }
      valid(Math.abs(total-1)<.002,'Vertex weights must sum to one');
      for(let j=0;j<4;j++)f[i+j]=weights[i+j]/total;
    }
    a.JOINTS_0=w.accessor(ids,4,34962);
    a.WEIGHTS_0=w.accessor(f,4,34962);
  }
  const targets=morph?.deltas.map(d=>{
    valid(d.length===p.length,'Morph/vertex cardinality mismatch');
    return {POSITION:w.accessor(Float32Array.from(d),3,34962,true)};
  });
  return {attributes:a,indices:index,...(targets?{targets}:{})};
}
