import {add,allowed,at,bounds,checkMesh,cross,dot,ensure,integer,length,normals,scale,sub,type Mesh,type Pair,type Vec} from './basis';
type Box={lo:Vec,hi:Vec};
export type Face=Box&{id:number,a:number,b:number,c:number};
export type Tree=Box&({items:Face[]}|{left:Tree,right:Tree});
function widest(b:Box){const e=sub(b.hi,b.lo);return e.indexOf(Math.max(...e));}
export function tree(items:Face[]):Tree {
  const lo:Vec=[Infinity,Infinity,Infinity],hi:Vec=[-Infinity,-Infinity,-Infinity];
  for(const f of items)for(let k=0;k<3;k++) {lo[k]=Math.min(lo[k],f.lo[k]);hi[k]=Math.max(hi[k],f.hi[k]);}
  if(items.length<=6)return {lo,hi,items};
  const k=widest({lo,hi}),mid=items.length>>1;
  items.sort((a,b)=>(a.lo[k]+a.hi[k])-(b.lo[k]+b.hi[k])||a.id-b.id);
  return {lo,hi,left:tree(items.slice(0,mid)),right:tree(items.slice(mid))};
}
function overlaps(a:Box,b:Box,tol:number){
  for(let k=0;k<3;k++)if(a.hi[k]+tol<b.lo[k]||b.hi[k]+tol<a.lo[k])return false;return true;
}
function near(a:Face,b:Face){
  return a.a===b.a||a.a===b.b||a.a===b.c||a.b===b.a||a.b===b.b||a.b===b.c||a.c===b.a||a.c===b.b||a.c===b.c;
}
/** Triangle separating-axis test. The in-plane edge normals are essential for coplanar triangles. */
function meet(a:Face,b:Face,p:number[],tol:number):boolean {
  const A=at(p,a.a),B=at(p,a.b),C=at(p,a.c),D=at(p,b.a),E=at(p,b.b),F=at(p,b.c);
  const u=[sub(B,A),sub(C,B),sub(A,C)],v=[sub(E,D),sub(F,E),sub(D,F)];
  const n=cross(u[0],u[1]),m=cross(v[0],v[1]);
  function separate(axis:Vec){
    const d=length(axis);if(d<1e-30)return false;
    const h=dot(axis,A),i=dot(axis,B),j=dot(axis,C),k=dot(axis,D),l=dot(axis,E),r=dot(axis,F);
    return Math.max(h,i,j)+tol*d<Math.min(k,l,r)||Math.max(k,l,r)+tol*d<Math.min(h,i,j);
  }
  if(separate(n)||separate(m))return false;
  for(const i of u){
    if(separate(cross(i,n)))return false;
    for(const j of v)if(separate(cross(i,j)))return false;
  }
  for(const j of v)if(separate(cross(j,m)))return false;
  return true;
}
function intersections(faces:Face[],p:number[],tol:number,maxPairs:number){
  let candidatePairs=0,exactPairs=0,truncated=false,selfIntersections=0;
  const intersectionSamples:Pair[]=[];
  function visit(a:Tree,b:Tree):void{
    if(truncated||!overlaps(a,b,tol))return;
    if('items' in a&&'items' in b){
      for(const x of a.items)for(const y of b.items){
        if(a===b&&x.id>=y.id)continue;
        if(candidatePairs>=Math.min(8000000,4096+16*maxPairs)){truncated=true;return;}candidatePairs++;
        if(near(x,y)||!overlaps(x,y,tol))continue;
        if(exactPairs>=maxPairs){truncated=true;return;}exactPairs++;
        if(meet(x,y,p,tol)){selfIntersections++;if(intersectionSamples.length<16)intersectionSamples.push([x.id,y.id]);}
      }
    }else if(a===b&&'left' in a){
      visit(a.left,a.left);visit(a.left,a.right);visit(a.right,a.right);
    }else if('left' in a&&('items' in b||length(sub(a.hi,a.lo))>=length(sub(b.hi,b.lo)))){
      visit(a.left,b);visit(a.right,b);
    }else if('left' in b){visit(a,b.left);visit(a,b.right);}
  }
  if(maxPairs===0)truncated=true;
  else if(faces.length>1){const top=tree(faces);visit(top,top);}
  return {candidatePairs,exactPairs,selfIntersections,intersectionSamples,truncated};
}
type QualityOptions={maxPairs?:number};
type Edge={count:number,balance:number,faceNormal:Vec};
/** Reports mesh-local evidence, not a global guarantee of artistic or physical validity. */
export function diagnose(mesh:Mesh,options:QualityOptions={}){
  allowed(options,'maxPairs');checkMesh(mesh);
  const maxPairs=integer(options.maxPairs===undefined?600000:options.maxPairs,0,4000000,'maxPairs');
  const {positions:p,indices:idx,uvs:uv,normals:n}=mesh,vertices=p.length/3,triangles=idx.length/3;
  const [lo,hi]=bounds(p),extent=sub(hi,lo),span=length(extent),origin=scale(add(lo,hi),.5);
  const validNormals=Array.isArray(n)&&n.length===p.length&&n.every(Number.isFinite);
  const validUV=Array.isArray(uv)&&uv.length===2*vertices&&uv.every(Number.isFinite);
  const parents=Int32Array.from({length:vertices},(_,k)=>k),used=new Uint8Array(vertices),edges=new Map<number,Edge>();
  const faces:Face[]=[],dup=new Set<string>(),normalSum=new Float64Array(p.length),normalCount=new Uint32Array(vertices);
  const degenerateSamples:number[]=[],duplicateSamples:number[]=[],edgeSamples:Pair[]=[],reverseSamples:number[]=[];
  let windingErrors=0,degenerateFaces=0,skinnyFaces=0,duplicateFaces=0,boundaryEdges=0,nonManifoldEdges=0,sharpEdges=0,degenerateUVs=0;
  let invalidNormals=0,reversedNormals=0,signedVolume=0,surfaceArea=0;
  const root=(x:number):number=>{while(parents[x]!==x){parents[x]=parents[parents[x]];x=parents[x];}return x;};
  function join(a:number,b:number){let i=root(a),j=root(b);if(i!==j)parents[Math.max(i,j)]=Math.min(i,j);}
  for(let id=0;id<triangles;id++){
    const a=idx[3*id],b=idx[3*id+1],c=idx[3*id+2],A=at(p,a),B=at(p,b),C=at(p,c);
    const e=sub(B,A),f=sub(C,A),g=sub(C,B),area=cross(e,f),weight=length(area),maxSide=Math.max(dot(e,e),dot(f,f),dot(g,g));
    if(weight<=Math.max(1e-15,maxSide*1e-12)){
      degenerateFaces++;if(degenerateSamples.length<16)degenerateSamples.push(id);continue;
    }
    const hash=[a,b,c].sort((a,b)=>a-b).join(':');
    if(dup.has(hash)){duplicateFaces++;if(duplicateSamples.length<16)duplicateSamples.push(id);}dup.add(hash);
    if(weight<maxSide*.002)skinnyFaces++;
    signedVolume+=dot(sub(A,origin),area)/6;surfaceArea+=weight/2;
    for(const j of [a,b,c]){used[j]=1;normalCount[j]++;for(let k=0;k<3;k++)normalSum[j*3+k]+=area[k]/weight;}
    if(validUV&&Math.abs((uv[2*b]-uv[2*a])*(uv[2*c+1]-uv[2*a+1])-(uv[2*c]-uv[2*a])*(uv[2*b+1]-uv[2*a+1]))<1e-12)degenerateUVs++;
    join(a,b);join(a,c);
    const faceNormal=scale(area,1/weight);
    for(const [s,t] of [[a,b],[b,c],[c,a]]){
      const key=Math.min(s,t)*vertices+Math.max(s,t),edge=edges.get(key),balance=s<t?1:-1;
      if(edge){edge.count++;edge.balance+=balance;if(edge.count===2&&dot(edge.faceNormal,faceNormal)<.5)sharpEdges++;}
      else edges.set(key,{count:1,balance,faceNormal});
    }
    if(maxPairs){
      const lo:Vec=[0,0,0],hi:Vec=[0,0,0];
      for(let k=0;k<3;k++){lo[k]=Math.min(A[k],B[k],C[k]);hi[k]=Math.max(A[k],B[k],C[k]);}
      faces.push({a,b,c,id,lo,hi});
    }
  }
  for(const [key,e] of edges){
    if(e.count===1)boundaryEdges++;
    else if(e.count>2)nonManifoldEdges++;
    else if(e.balance!==0)windingErrors++;else continue;
    if(edgeSamples.length<16)edgeSamples.push([Math.floor(key/vertices),key%vertices]);
  }
  const componentsByID=new Map<number,Box>();let isolatedVertices=0;
  for(let j=0;j<vertices;j++){
    if(!used[j]){isolatedVertices++;continue;}
    const k=root(j),point=at(p,j);
    let box=componentsByID.get(k);if(!box){box={lo:[...point],hi:[...point]};componentsByID.set(k,box);}
    for(let t=0;t<3;t++){box.lo[t]=Math.min(box.lo[t],point[t]);box.hi[t]=Math.max(box.hi[t],point[t]);}
    if(validNormals) {
      const normal=at(n,j),agree=normal[0]*normalSum[3*j]+normal[1]*normalSum[3*j+1]+normal[2]*normalSum[3*j+2];
      if(Math.abs(length(normal)-1)>.01)invalidNormals++;
      if(agree<-.001*normalCount[j]){reversedNormals++;if(reverseSamples.length<16)reverseSamples.push(j);}
    }
  }
  const components=componentsByID.size,nestedBounds:Pair[]=[];
  if(components<=128)for(const [i,a] of componentsByID)for(const [j,b] of componentsByID){
    if(i!==j&&nestedBounds.length<16&&a.lo.every((v,k)=>v>b.lo[k]&&a.hi[k]<b.hi[k]))nestedBounds.push([i,j]);
  }
  const result=intersections(faces,p,Math.max(1e-12,span*1e-10),maxPairs);
  return {vertices,triangles,bounds:{lo,hi,extent},surfaceArea,signedVolume,trianglesPerSquareMeter:surfaceArea?triangles/surfaceArea:null,
    components,isolatedVertices,nestedBounds,nestedBoundsSkipped:components>128,boundaryEdges,nonManifoldEdges,windingErrors,sharpEdges,edgeSamples,
    degenerateFaces,degenerateSamples,duplicateFaces,duplicateSamples,skinnyFaces,validNormals,invalidNormals,reversedNormals,reverseSamples,validUV,degenerateUVs,
    indexedClosed:!boundaryEdges&&!nonManifoldEdges&&!windingErrors&&!duplicateFaces&&!degenerateFaces&&!isolatedVertices,
    ...result};
}
/** Non-mutating selective removal. A repaired result may have holes; callers must inspect it again. */
export function repair(mesh:Mesh,options:{dropFaces?:number[],flipFaces?:number[],dropDegenerate?:boolean,dropDuplicates?:boolean}={}) {
  allowed(options,'dropFaces flipFaces dropDegenerate dropDuplicates');checkMesh(mesh);
  const {positions:p,indices:idx}=mesh;
  for(const k of ['dropDegenerate','dropDuplicates'] as const)ensure(options[k]===undefined||typeof options[k]==='boolean','Expected '+k+' flag');
  const accepted=new Set<string>(),remap=new Map<number,number>(),positions:number[]=[],indices:number[]=[],uvs:number[]=[];
  function list(names:number[]|undefined){
    if(names===undefined)return new Set<number>();
    ensure(Array.isArray(names)&&names.length<=idx.length/3,'Expected a bounded face list');
    return new Set(names.map(i=>integer(i,0,idx.length/3-1,'face index')));
  }
  const skip=list(options.dropFaces),flip=list(options.flipFaces);
  for(let i=0;i<idx.length/3;i++){
    if(skip.has(i))continue;
    const ids=idx.slice(3*i,3*i+3),key=ids.slice().sort((a,b)=>a-b).join(':');
    if(options.dropDuplicates&&accepted.has(key))continue;
    if(options.dropDegenerate){
      const [a,b,c]=ids.map(j=>at(p,j)),e=sub(b,a),f=sub(c,a),g=sub(c,b);
      if(length(cross(e,f))<=Math.max(1e-15,Math.max(dot(e,e),dot(f,f),dot(g,g))*1e-12))continue;
    }
    accepted.add(key);
    if(flip.has(i))ids.reverse();
    for(const j of ids){
      if(!remap.has(j)){
        remap.set(j,positions.length/3);positions.push(...at(p,j));
        if(mesh.uvs?.length===p.length/3*2)uvs.push(mesh.uvs[2*j],mesh.uvs[2*j+1]);
      }
      indices.push(remap.get(j)!);
    }
  }
  checkMesh({positions,indices});
  return {positions,indices,uvs,normals:normals({positions,indices}),newToOld:[...remap.keys()]};
}
