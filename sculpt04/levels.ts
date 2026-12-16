/** Two non-destructive sculpt levels. Rebuild a changed cage by replaying
 * midpoint ancestry (not by reselecting edges on the new surface). Each edit
 * starts at the unchanged master so repeated revisions accumulate no drift. */
import {at,add,checkMesh,cross,dot,ensure,length,MAX_VERTICES,normals,scale,sub,
  type Mesh,type Vec} from '../modeling/basis';
import {sculpt,type Recipe,type Stroke} from './index';

// Minimal rotation from source to destination normal. No arbitrary twist about
// the normal is introduced. Large inversions are rejected rather than guessed.
function rotate(d:Vec,from:Vec,to:Vec):Vec {
  const k=dot(from,to);
  ensure(k>.1,'Coarse edit would invert a detail frame');
  const axis=cross(from,to);
  const w=cross(axis,d);
  return add(add(d,w),scale(cross(axis,w),1/(1+k)));
}
function face(points:number[],index:number[],t:number):Vec {
  const a=at(points,index[t]);
  return cross(sub(at(points,index[t+1]),a),sub(at(points,index[t+2]),a));
}

export function levelStack(source:Mesh,recipe:Recipe){
  // Validate before copying. Private snapshots, never the returned copies, are
  // used by resolve(). A serialized stack is just the base mesh and recipe.
  const fine=sculpt(source,recipe);
  const {parents,cage}=fine;
  ensure(parents&&cage,'Multiresolution does not support collapsed vertices');
  ensure(parents.length>0,'Multiresolution needs at least one subdivision');
  const master:Mesh={positions:source.positions.slice(),indices:source.indices.slice(),uvs:source.uvs?.slice()};
  const mask=fine.weights.slice(0,master.positions.length/3);
  const indices=fine.mesh.indices;
  const frames=normals({positions:cage,indices});
  const resolve=(strokes:Stroke[])=>{
    ensure(Array.isArray(strokes)&&strokes.length>0&&strokes.length<=128&&strokes.every(s=>s&&s.op==='stroke'),'Only coarse strokes preserve correspondence');
    const low=sculpt(master,{weights:mask,steps:strokes});
    const projected=low.mesh.positions.slice();
    for(let i=0;i<parents.length;i+=2){
      const a=at(projected,parents[i]),b=at(projected,parents[i+1]);
      projected.push(...scale(add(a,b),.5));
    }
    ensure(projected.length===cage.length,'Incomplete midpoint history');
    const newFrames=normals({positions:projected,indices});
    const high=structuredClone(fine);
    const dst=high.mesh.positions;
    let changed=0;
    for(let i=0;i<dst.length/3;i++){
      if(!fine.weights[i])continue;
      const q=at(projected,i),p=at(cage,i),a=at(frames,i),b=at(newFrames,i);
      if(length(sub(q,p))===0&&length(sub(a,b))===0)continue;
      const d=rotate(sub(at(fine.mesh.positions,i),p),a,b);
      const out=add(q,d);
      for(let j=0;j<3;j++)dst[3*i+j]=out[j];
      changed++;
    }
    for(let t=0;t<indices.length;t+=3){
      const before=face(fine.mesh.positions,indices,t), after=face(dst,indices,t);
      ensure(length(after)>Math.max(1e-15,length(before)*.02)&&dot(before,after)>.1*length(before)*length(after),
        'Transferred detail would fold or flatten a face; reduce coarse displacement');
    }
    checkMesh(high.mesh,MAX_VERTICES);
    high.mesh.normals=normals(high.mesh);
    high.cage=projected;
    return {low,high,transfer:{changed,midpoints:parents.length/2,checkedFaces:indices.length/3}};
  };
  return {master:structuredClone(master),recipe:structuredClone(recipe),fine:structuredClone(fine),resolve};
}
