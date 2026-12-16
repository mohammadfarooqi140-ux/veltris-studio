import {add,allowed,at,checkMesh,dot,ensure,integer,MAX_VERTICES,normals,scale,scalar,sub,vector,type Packed,type Vec} from './basis';
export type Refinement={op:'refine',faces:number[]}|{op:'refine',center:Vec,radius:number};
/**
 * Split only requested faces. Mark each selected edge once; a neighboring face
 * with 1 or 2 marks is re-triangulated around the same midpoint IDs, so a
 * closed input stays closed. Old vertices keep both their values and indices.
 */
export function refine(src:Packed,rule:Refinement):Packed {
  checkMesh(src,MAX_VERTICES);
  const positions=src.positions.slice(),uvs=src.uvs.slice(),indices:number[]=[],n=positions.length/3;
  ensure(uvs.length===n*2||uvs.length===0,'Malformed UV array');
  const cuts=new Map<number,number>();
  function key(a:number,b:number){return Math.min(a,b)*n+Math.max(a,b);}
  function cut(a:number,b:number){
    const k=key(a,b);if(cuts.has(k))return;
    ensure(positions.length/3<MAX_VERTICES,'Local refinement would exceed the vertex budget');
    cuts.set(k,positions.length/3);positions.push(...scale(add(at(positions,a),at(positions,b)),.5));
    if(uvs.length)uvs.push((uvs[a*2]+uvs[b*2])/2,(uvs[a*2+1]+uvs[b*2+1])/2);
  }
  function face(id:number){
    const a=src.indices[id*3],b=src.indices[id*3+1],c=src.indices[id*3+2];cut(a,b);cut(b,c);cut(c,a);
  }
  if('faces' in rule){
    allowed(rule,'op faces');ensure(Array.isArray(rule.faces)&&rule.faces.length<=src.indices.length/3,'Expected indexed face list');
    for(const id of rule.faces)face(integer(id,0,src.indices.length/3-1,'face'));
  }else{
    allowed(rule,'op center radius');vector(rule.center);scalar(rule.radius,.00001,1e4,'refine radius');
    for(let j=0;j<src.indices.length;j+=3) {
      const [a,b,c]=src.indices.slice(j,j+3).map(i=>at(positions,i));
      const d=sub(scale(add(add(a,b),c),1/3),rule.center);
      if(dot(d,d)<=rule.radius*rule.radius)face(j/3);
    }
  }
  ensure(cuts.size>0,'Refinement selected no faces');
  for(let j=0;j<src.indices.length;j+=3) {
    const f=src.indices.slice(j,j+3),m=f.map((a,i)=>cuts.get(key(a,f[(i+1)%3]))??-1);
    const count=m.filter(i=>i!==-1).length;
    if(!count){indices.push(...f);continue;}
    const k=count===1?m.findIndex(i=>i!==-1):count===2?(m.indexOf(-1)+1)%3:0;
    const a=f[k],b=f[(k+1)%3],c=f[(k+2)%3],ab=m[k],bc=m[(k+1)%3],ca=m[(k+2)%3];
    if(count===1)indices.push(a,ab,c, ab,b,c);
    else if(count===2)indices.push(b,bc,ab, a,ab,c, ab,bc,c);
    else indices.push(a,ab,ca, b,bc,ab, c,ca,bc, ab,bc,ca);
  }
  checkMesh({positions,indices},MAX_VERTICES);
  return {positions,indices,uvs,normals:normals({positions,indices})};
}
