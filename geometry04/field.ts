/** Bounded sampled CSG. One scalar per lattice node, one vertex per crossing edge. */
import {allowed,ensure,integer,scalar,vector,add,sub,scale,cross,dot,length,at,type Vec} from '../modeling/basis';
import {shadeMesh,type ShadeOptions} from './shade';
export type FieldNode=
 | {kind:'sphere';center:Vec;radius:number}
 | {kind:'box';center:Vec;half:Vec;round?:number}
 | {kind:'cylinder';center:Vec;radius:number;halfHeight:number}
 | {kind:'union'|'intersection'|'difference';a:FieldNode;b:FieldNode;blend?:number};
export type Field={shape:'field';center:Vec;size:number;cells:number;root:FieldNode;shade?:ShadeOptions};
type Fn=(x:number,y:number,z:number)=>number;
function min(a:number,b:number,k:number){const h=Math.max(k-Math.abs(a-b),0);return k===0?Math.min(a,b):Math.min(a,b)-h*h/(4*k)}
function fn(node:FieldNode,depth:number,counter:{nodes:number}):Fn{
  ensure(depth<9&&++counter.nodes<=48,'Field expression limit');
  ensure(node&&typeof node==='object','Missing field node');
  if(node.kind==='sphere'||node.kind==='box'||node.kind==='cylinder'){
    vector(node.center);const [u,v,w]=node.center;
    if(node.kind==='box'){
      allowed(node,'kind center half round');vector(node.half);
      const [a,b,c]=node.half;for(const h of node.half)scalar(h,1e-6,1e4,'half extent');
      const r=scalar(node.round??0,0,Math.min(a,b,c),'round');
      return (x,y,z)=>{
        const dx=Math.abs(x-u)-a+r,dy=Math.abs(y-v)-b+r,dz=Math.abs(z-w)-c+r;
        return Math.hypot(Math.max(0,dx),Math.max(0,dy),Math.max(0,dz))+Math.min(0,Math.max(dx,dy,dz))-r;
      };
    }
    const R=scalar(node.radius,1e-6,1e4,'radius');
    if(node.kind==='sphere'){allowed(node,'kind center radius');return (x,y,z)=>Math.hypot(x-u,y-v,z-w)-R}
    allowed(node,'kind center radius halfHeight');const H=scalar(node.halfHeight,1e-6,1e4,'halfHeight');
    return (x,y,z)=>{const d=Math.hypot(x-u,y-v)-R,h=Math.abs(z-w)-H;return Math.min(0,Math.max(d,h))+Math.hypot(Math.max(d,0),Math.max(h,0))};
  }
  allowed(node,'kind a b blend');ensure(['union','difference','intersection'].includes(node.kind),'Unknown field operation');
  const f=fn(node.a,depth+1,counter),g=fn(node.b,depth+1,counter),k=scalar(node.blend??0,0,1e4,'blend');
  if(node.kind==='union')return (x,y,z)=>min(f(x,y,z),g(x,y,z),k);
  const sign=node.kind==='difference'?1:-1;
  return (x,y,z)=>-min(-f(x,y,z),sign*g(x,y,z),k);
}
export function field(r:Field){
  allowed(r,'shape center size cells root shade');vector(r.center);
  const cells=integer(r.cells,4,48,'cells'),N=cells+1,K=N*N,span=K*N,h=scalar(r.size,1e-3,1e4,'size')/cells;
  const F=fn(r.root,0,{nodes:0}),D=new Float64Array(span),o=sub(r.center,[r.size/2,r.size/2,r.size/2]);
  const point=(k:number):Vec=>[o[0]+h*(k%N),o[1]+h*((k%K/N)|0),o[2]+h*((k/K)|0)];
  for(let i=0;i<span;i++){
    const x=i%N,y=(i%K/N)|0,z=(i/K)|0;
    const d=F(...point(i));
    if(!x||!y||!z||x===cells||y===cells||z===cells)ensure(d>0,'Field touches grid boundary; enlarge volume');
    // Offset ties deterministically so no interpolated edges collapse onto nodes.
    D[i]=Math.abs(d)<.0005*h?(d<0?-1:1)*.0005*h:d;
  }
  const positions:number[]=[],indices:number[]=[],uvs:number[]=[],cache=new Map<number,number>();
  function crossing(a:number,b:number){
    const k=Math.min(a,b)*span+Math.max(a,b),seen=cache.get(k);
    if(seen!==undefined)return seen;
    ensure(cache.size<23998,'Field exceeds output budget; reduce cells');
    const p=add(point(a),scale(sub(point(b),point(a)),D[a]/(D[a]-D[b]))),idx=cache.size;
    positions.push(...p);uvs.push((p[0]-o[0])/r.size,(p[1]-o[1])/r.size);cache.set(k,idx);return idx;
  }
  function face(a:number,b:number,c:number,dir:Vec){
    const s=at(positions,a),n=cross(sub(at(positions,b),s),sub(at(positions,c),s));
    ensure(length(n)>1e-15,'Below minimum feature size; scale field up');
    if(dot(n,dir)<0)indices.push(a,c,b);else indices.push(a,b,c);
  }
  const planes=[1,N,K];
  // The six orderings of xyz define a conforming body-diagonal lattice.
  for(let z=0;z<cells;z++)for(let y=0;y<cells;y++)for(let x=0;x<cells;x++){
    const a=x+y*N+z*K,d=a+1+N+K;
    const sign=D[a]<0;
    if((D[d]<0)===sign&&planes.every(b=>(D[a+b]<0)===sign&&(D[d-b]<0)===sign))continue;
    for(const i of planes)for(const j of planes)if(i!==j){
      const inside:number[]=[],outside:number[]=[];
      for(const p of [a,a+i,d-j,d])(D[p]<0?inside:outside).push(p);
      if(!inside.length||!outside.length)continue;
      const dir=sub(point(outside[0]),point(inside[0]));
      if(inside.length===2){
        const [l,r]=inside,[m,n]=outside;
        const u=crossing(l,m),v=crossing(l,n),w=crossing(r,n),t=crossing(r,m);
        face(u,v,w,dir);face(u,w,t,dir);
      }else{
        const [p]=inside.length===1?inside:outside,[l,m,n]=inside.length===1?outside:inside;
        face(crossing(p,l),crossing(p,m),crossing(p,n),dir);
      }
    }
  }
  ensure(indices.length>0,'Empty field or no samples; refine grid');
  // Only a projection, not a unique atlas. Unwrap on demand before tangent-space baking.
  const m=shadeMesh({positions,indices,uvs},{creaseAngle:1.35,...r.shade});
  ensure(!m.stats.boundaryEdges,'Field topology is open');return m;
}
