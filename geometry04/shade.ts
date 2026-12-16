/** Corner graph shading; preserve isolated fans, sharp creases and UV reflections. */
import {allowed,at,checkMesh,cross,dot,ensure,integer,length,scalar,scale,sub,unit,type Vec,type Mesh,type Packed} from '../modeling/basis';
export type ShadeOptions={creaseAngle?:number;areaPower?:number;hardEdges?:[number,number][]};
export type Shaded=Packed & {tangents:number[];source:number[];stats:{sharpEdges:number;boundaryEdges:number;uvFallbacks:number;splitCount:number}};
const next=(c:number)=>c%3===2?c-2:c+1;
const key=(a:number,b:number)=>Math.min(a,b)*100000+Math.max(a,b);
class Forest {
  p:Int32Array;
  constructor(n:number){this.p=Int32Array.from({length:n},(_,i)=>i)}
  root(i:number){while(this.p[i]!==i){this.p[i]=this.p[this.p[i]];i=this.p[i]}return i}
  join(a:number,b:number){a=this.root(a);b=this.root(b);if(a!==b)this.p[b]=a}
}
function accum(sum:Float64Array,k:number,v:Vec,w:number){for(let i=0;i<3;i++)sum[3*k+i]+=v[i]*w}
function val(sum:Float64Array,k:number):Vec{return [sum[k*3],sum[k*3+1],sum[k*3+2]]}
/** A shading vertex can split without changing the geometry; source[] maps splits to the original. */
export function shadeMesh(m:Mesh,o:ShadeOptions={}):Shaded{
  allowed(o,'creaseAngle areaPower hardEdges');checkMesh(m,32000);
  const p=m.positions,ix=m.indices,n=p.length/3,count=ix.length;
  const cutoff=Math.cos(scalar(o.creaseAngle??Math.PI/3,0,Math.PI,'creaseAngle')),exponent=scalar(o.areaPower??0,0,1,'areaPower');
  const u=m.uvs?.length?m.uvs:null;
  if(u)ensure(Array.isArray(u)&&u.length===2*n&&u.every(x=>Number.isFinite(x)&&Math.abs(x)<=1e6),'Bad UV array');
  const forced=new Set<number>();
  if(o.hardEdges!==undefined){
    ensure(Array.isArray(o.hardEdges)&&o.hardEdges.length<=count,'Bad hard-edge set');
    for(const pair of o.hardEdges){
      ensure(Array.isArray(pair)&&pair.length===2&&pair[0]!==pair[1],'Invalid hard edge');
      forced.add(key(integer(pair[0],0,n-1,'edge'),integer(pair[1],0,n-1,'edge')));
    }
  }
  const edges=new Map<number,number>(),fans=new Forest(count),smooth=new Forest(count);
  const faces:Vec[]=[],faceT:Vec[]=[],sign:number[]=[],weights=new Float64Array(count);
  let sharpEdges=0,boundaryEdges=0,uvFallbacks=0;
  for(let j=0;j<count;j+=3){
    const a=ix[j],b=ix[j+1],c=ix[j+2],e=sub(at(p,b),at(p,a)),f=sub(at(p,c),at(p,a)),g=sub(f,e);
    const normal=cross(e,f),area=length(normal);
    ensure(area>Math.max(1e-15,dot(e,e)*1e-12,dot(f,f)*1e-12,dot(g,g)*1e-12),'Degenerate face '+j/3);
    const s=area**exponent;
    weights[j]=s*Math.atan2(area,dot(e,f));weights[j+1]=s*Math.atan2(area,-dot(e,g));weights[j+2]=s*Math.atan2(area,dot(f,g));
    faces.push(scale(normal,1/area));
    const du=u?u[2*b]-u[2*a]:0,dv=u?u[2*b+1]-u[2*a+1]:0,eu=u?u[2*c]-u[2*a]:0,ev=u?u[2*c+1]-u[2*a+1]:0,det=du*ev-eu*dv;
    if(Math.abs(det)>1e-14){
      faceT.push(unit(scale(sub(scale(e,ev),scale(f,dv)),1/det)));sign.push(Math.sign(det));
    }else{faceT.push([0,0,0]);sign.push(1);uvFallbacks++}
    for(let k=j;k<j+3;k++){
      const h=next(k),edge=key(ix[k],ix[h]),other=edges.get(edge);
      if(other===undefined){edges.set(edge,k);boundaryEdges++;continue}
      ensure(other>=0,'Nonmanifold edge '+ix[k]+'/'+ix[h]);ensure(ix[k]===ix[next(other)],'Inconsistent edge winding '+ix[k]+'/'+ix[h]);
      edges.set(edge,-1);boundaryEdges--;fans.join(k,next(other));fans.join(h,other);
      if(!forced.has(edge)&&dot(faces[j/3],faces[(other/3)|0])>=cutoff-1e-12){
        smooth.join(k,next(other));smooth.join(h,other);
      }else sharpEdges++;
    }
  }
  for(const k of forced)ensure(edges.has(k),'Hard edge is not in the mesh');
  const seen=new Map<number,number>(),ns=new Float64Array(3*count),ts=new Float64Array(3*count),ids=new Map<number,number>();
  const out:Shaded={positions:[],indices:[],normals:[],uvs:[],tangents:[],source:[],stats:{boundaryEdges,sharpEdges,uvFallbacks,splitCount:0}};
  for(let i=0;i<count;i++){
    const a=ix[i],fan=fans.root(i),prior=seen.get(a);
    ensure(prior===undefined||prior===fan,'Disconnected fans at vertex '+a);seen.set(a,fan);
    const f=(i/3)|0,r=smooth.root(i);accum(ns,r,faces[f],weights[i]);
    const k=2*r+(sign[f]<0?1:0);let idx=ids.get(k);
    if(idx===undefined){
      idx=ids.size;ids.set(k,idx);out.positions.push(...at(p,a));out.source.push(a);
      out.uvs.push(u?u[2*a]:0,u?u[2*a+1]:0);
    }
    out.indices.push(idx);accum(ts,idx,faceT[f],weights[i]);
  }
  ensure(seen.size===n,'Unused vertices must be removed before shading');
  for(const [k,idx] of ids){
    const N=unit(val(ns,Math.floor(k/2))),t=val(ts,idx);let T=sub(t,scale(N,dot(t,N)));
    if(length(T)<1e-14)T=cross(Math.abs(N[0])<.8?[1,0,0]:[0,1,0],N);
    out.normals.push(...N);out.tangents.push(...unit(T),k%2?-1:1);
  }
  out.stats.splitCount=ids.size-n;
  return out;
}
/** Analyze geometric seams after exact position weld. Never weld editable master buffers implicitly. */
export function seamAudit(m:Mesh){
  checkMesh(m,80000);const ids=new Map<string,number>(),map:number[]=[],edges=new Map<number,[number,number]>();
  for(let j=0;j<m.positions.length;j+=3){const k=m.positions.slice(j,j+3).join(',');if(!ids.has(k))ids.set(k,ids.size);map.push(ids.get(k)!)}
  let collapsed=0;const faces=new Set<string>();let duplicate=0;
  for(let j=0;j<m.indices.length;j+=3){
    const tri=m.indices.slice(j,j+3).map(x=>map[x]);if(new Set(tri).size!==3){collapsed++;continue}
    for(let c=0;c<3;c++){
      const a=tri[c],b=tri[(c+1)%3],k=key(a,b),hit=edges.get(k)??[0,0];
      hit[0]++;hit[1]+=Math.sign(a-b);edges.set(k,hit);
    }
    const id=tri.sort((a,b)=>a-b).join('/');if(faces.has(id))duplicate++;faces.add(id);
  }
  let boundary=0,nonmanifold=0,reversed=0;
  for(const [n,w] of edges.values()){if(n===1)boundary++;else if(n>2)nonmanifold++;else if(w!==0)reversed++}
  return {unique:ids.size,extra:map.length-ids.size,boundary,nonmanifold,reversed,collapsed,duplicate,euler:ids.size-edges.size+faces.size};
}
