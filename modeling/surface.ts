import {add,allowed,at,basis,checkMesh,cross,dim,dot,ensure,integer,length,MAX_VERTICES,normals,scale,scalar,sub,unit,vector,type Axis,type Mesh,type Vec} from './basis';
import {tree,type Tree,type Face} from './diagnose';
import type {Args} from '../app/contracts';
type Placement={position:Vec,rotation:Vec,scale:Vec,face?:number};
export type Pattern=
  |{kind:'radial',count:number,radius:number,center?:Vec,start?:number,axis?:Axis,arc?:number}
  |{kind:'linear',count:number,first?:Vec,step:Vec}
  |{kind:'scatter',count:number,seed:number,offset?:number,size?:number,jitter?:number};
/** Distributes loose instances over the physical area, not the triangle count. Placement coordinates are local to the mesh. */
export function placements(pattern:Pattern,target?:Mesh):Placement[]{
  ensure(pattern&&typeof pattern==='object','Expected pattern');
  const n=integer(pattern.count,1,512,'count'),one:Vec=[1,1,1];
  if(pattern.kind==='radial'){
    allowed(pattern,'kind count radius center start axis arc');
    const k=dim(pattern.axis),i=(k+2)%3,j=(k+1)%3;
    const center=pattern.center===undefined?[0,0,0] as Vec:pattern.center;vector(center);
    const start=scalar(pattern.start===undefined?0:pattern.start,-64,64,'start');
    const arc=scalar(pattern.arc===undefined?Math.PI*2:pattern.arc,-Math.PI*2,Math.PI*2,'arc');
    ensure(Math.abs(arc)>1e-8,'A radial arc must be nonzero');
    const radius=scalar(pattern.radius,.00001,1e4,'radius');
    return Array.from({length:n},(_,l)=>{
      const angle=start+arc*l/n,position:Vec=[...center];
      position[i]+=radius*Math.cos(angle);position[j]-=radius*Math.sin(angle);
      return {position,rotation:scale(basis(k),angle),scale:[...one] as Vec};
    });
  }
  if(pattern.kind==='linear'){
    allowed(pattern,'kind count first step');
    const first=pattern.first===undefined?[0,0,0] as Vec:pattern.first;
    vector(first);vector(pattern.step);ensure(length(pattern.step)>1e-8,'Expected nonzero array step');
    return Array.from({length:n},(_,l)=>({position:add(first,scale(pattern.step,l)),rotation:[0,0,0],scale:[...one]}));
  }
  ensure(pattern.kind==='scatter'&&target,'Scatter requires a target mesh');
  allowed(pattern,'kind count seed offset size jitter');checkMesh(target);
  const offset=scalar(pattern.offset===undefined?0:pattern.offset,-1e4,1e4,'offset'),size=scalar(pattern.size===undefined?1:pattern.size,.001,1e3,'size');
  const jitter=scalar(pattern.jitter===undefined?0:pattern.jitter,0,.95,'jitter');
  let seed=integer(pattern.seed,0,0xffffffff,'seed');
  function random(){seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296;}
  const {positions:p,indices:i}=target,weights:number[]=[];
  let sum=0;
  for(let j=0;j<i.length;j+=3){
    const a=at(p,i[j]),b=at(p,i[j+1]),c=at(p,i[j+2]);
    sum+=length(cross(sub(b,a),sub(c,a)));weights.push(sum);
  }
  ensure(sum>1e-12,'Target has no surface area');
  return Array.from({length:n},()=>{
    const w=random()*sum;let lo=0,hi=weights.length-1;
    while(lo<hi){const m=(lo+hi)>>1;if(w<weights[m])hi=m;else lo=m+1;}
    const a=at(p,i[lo*3]),b=at(p,i[lo*3+1]),c=at(p,i[lo*3+2]),normal=unit(cross(sub(b,a),sub(c,a)));
    const u=Math.sqrt(random()),v=random(),s=size*(1+jitter*(2*random()-1));
    const point=add(scale(a,1-u),add(scale(b,u*(1-v)),scale(c,u*v)));
    // XYZ Euler solution rotating +Y into the sampled face normal.
    const rotation:Vec=[Math.atan2(normal[2],normal[1]),0,Math.asin(Math.max(-1,Math.min(1,-normal[0])))];
    return {position:add(point,scale(normal,offset)),rotation,scale:[s,s,s],face:lo};
  });
}
export function instanceEdits(source:string,prefix:string,pattern:Pattern,target?:Mesh):{op:string,args:Args}[]{
  ensure(typeof source==='string'&&typeof prefix==='string'&&prefix.length<=80,'Expected short instance prefix');
  return placements(pattern,target).map(({position,rotation,scale,face},index)=>({
    op:'create_instance',args:{id:source,new_id:prefix+'.'+index,name:prefix+' '+(index+1),visible:true,
      position,rotation,scale,metadata:{pattern:{source,index,parameters:structuredClone(pattern),...(face===undefined?{}:{face})}}}
  }));
}
function closest(p:Vec,a:Vec,b:Vec,c:Vec):Vec {
  const u=sub(b,a),v=sub(c,a),w=sub(p,a),n=cross(u,v);
  const inv=1/dot(n,n),fu=dot(cross(w,v),n)*inv,fv=dot(cross(u,w),n)*inv;
  if(fu>=0&&fv>=0&&fu+fv<=1)return add(a,add(scale(u,fu),scale(v,fv)));
  let d=Infinity,best=a;
  for(const [start,end] of [[a,b],[b,c],[c,a]]){
    const e=sub(end,start),t=Math.min(1,Math.max(0,dot(sub(p,start),e)/dot(e,e)));
    const q=add(start,scale(e,t)),delta=sub(p,q),distance=dot(delta,delta);
    if(distance<d){d=distance;best=q;}
  }
  return best;
}
function distanceSquared(node:Tree,point:Vec){
  let d=0;
  for(let k=0;k<3;k++){const r=Math.max(node.lo[k]-point[k],0,point[k]-node.hi[k]);d+=r*r;}
  return d;
}
export type Wrap={vertices?:number[],offset?:number,distance?:number,strength?:number};
export function shrinkwrap(source:Mesh,target:Mesh,options:Wrap={}){
  checkMesh(source,MAX_VERTICES);checkMesh(target);allowed(options,'vertices offset distance strength');
  const offset=scalar(options.offset===undefined?0:options.offset,-100,100,'offset');
  const max=scalar(options.distance===undefined?1e7:options.distance,1e-9,1e7,'distance');
  const strength=scalar(options.strength===undefined?1:options.strength,0,1,'strength');
  const {positions:p,indices:i}=target,faces:Face[]=[];
  for(let j=0;j<i.length;j+=3){
    const a=i[j],b=i[j+1],c=i[j+2],A=at(p,a),B=at(p,b),C=at(p,c),lo:Vec=[0,0,0],hi:Vec=[0,0,0];
    if(length(cross(sub(B,A),sub(C,A)))<1e-14)continue;
    for(let k=0;k<3;k++){lo[k]=Math.min(A[k],B[k],C[k]);hi[k]=Math.max(A[k],B[k],C[k]);}
    faces.push({a,b,c,id:j/3,lo,hi});
  }
  ensure(faces.length>0,'No valid target faces');const top=tree(faces);
  const positions=source.positions.slice(),indices=source.indices.slice(),uvs=source.uvs?.slice()??[];
  const subset=options.vertices===undefined?Array.from({length:positions.length/3},(_,i)=>i):options.vertices;
  ensure(Array.isArray(subset)&&subset.length<=positions.length/3,'Expected bounded vertex indices');
  const hits:number[]=[];let tests=0;
  for(const j of new Set(subset)){
    integer(j,0,positions.length/3-1,'vertex index');
    const point=at(source.positions,j);
    let best=max*max,hit:Vec|undefined,bestFace=Infinity;
    function visit(node:Tree):void{
      if(distanceSquared(node,point)>best)return;
      if('items' in node){
        for(const f of node.items){
          ensure(++tests<=2000000,'Shrinkwrap budget exceeded; reduce affected vertices or crop target');
          const a=at(p,f.a),b=at(p,f.b),c=at(p,f.c),q=closest(point,a,b,c),delta=sub(q,point),d=dot(delta,delta);
          if(d<best||(d===best&&f.id<bestFace)){
            best=d;bestFace=f.id;
            hit=add(q,scale(unit(cross(sub(b,a),sub(c,a))),offset));
          }
        }
      }else {
        const first=distanceSquared(node.left,point)<distanceSquared(node.right,point);
        visit(first?node.left:node.right);visit(first?node.right:node.left);
      }
    }
    visit(top);
    if(hit){hits.push(j);for(let k=0;k<3;k++)positions[j*3+k]=point[k]+strength*(hit[k]-point[k]);}
  }
  return {positions,indices,uvs,normals:normals({positions,indices}),hits,tests};
}
