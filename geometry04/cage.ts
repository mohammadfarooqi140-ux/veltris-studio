/** Triangle cage refinement and reversible component-wise winding repair. */
import {allowed,at,checkMesh,cross,dot,ensure,integer,sub,type Mesh} from '../modeling/basis';
import {shadeMesh,type ShadeOptions} from './shade';
export type Cage={
  shape:'cage';positions:number[];indices:number[];uvs?:number[];
  levels?:number;orient?:'consistent'|'outward';shade?:ShadeOptions;
};
type Link={face:number,opposite:number,sense:number};
type Edge={a:number,b:number,links:Link[],mid:number};
const key=(a:number,b:number)=>Math.min(a,b)*100000+Math.max(a,b);
function edges(ix:number[]){
  const table=new Map<number,Edge>();
  for(let i=0;i<ix.length;i+=3)for(let k=0;k<3;k++){
    const a=ix[i+k],b=ix[i+(k+1)%3],opposite=ix[i+(k+2)%3],id=key(a,b);
    ensure(a!==b,'Repeated triangle index');
    const e=table.get(id)??{a,b,links:[] as Link[],mid:-1};
    ensure(e.links.length<2,'Cannot orient nonmanifold edge '+a+','+b);
    e.links.push({face:i/3,opposite,sense:Math.sign(a-b)});table.set(id,e)
  }
  return table;
}
/** Reorient connected triangle fans by parity. Each closed shell is independent. */
export function orientTriangles(m:Mesh,mode:'consistent'|'outward'='consistent'){
  checkMesh(m,32000);ensure(['consistent','outward'].includes(mode),'Unknown orientation mode');
  const ix=m.indices.slice(),pairs=Array.from({length:ix.length/3},()=>[] as number[]),table=edges(ix);
  for(const {links} of table.values()){
    if(links.length===1){ensure(mode!=='outward','Outward requires closed components');continue}
    const [a,b]=links,s=a.sense===b.sense?-1:1;
    ensure(a.opposite!==b.opposite,'Remove duplicate faces before orientation');
    pairs[a.face].push(s*(b.face+1));pairs[b.face].push(s*(a.face+1));
  }
  const mark=new Int8Array(pairs.length),flips:number[]=[];let components=0;
  for(let j=0;j<mark.length;j++){
    if(mark[j])continue;
    components++;
    const batch=[j],o=at(m.positions,ix[3*j]);mark[j]=1;let volume=0;
    for(let n=0;n<batch.length;n++){
      const f=batch[n],i=3*f;
      if(mode==='outward'){
        const v=(k:number)=>sub(at(m.positions,ix[i+k]),o);
        volume+=mark[f]*dot(v(0),cross(v(1),v(2)));
      }
      for(const link of pairs[f]){
        const t=Math.abs(link)-1,need=mark[f]*Math.sign(link);
        if(!mark[t]){mark[t]=need;batch.push(t)}
        else ensure(mark[t]===need,'Non-orientable component')
      }
    }
    if(mode==='outward'){
      ensure(Number.isFinite(volume)&&Math.abs(volume)>1e-21,'No reliable enclosed volume');
      if(volume<0)for(const f of batch)mark[f]*=-1;
    }
  }
  for(let i=0;i<mark.length;i++)if(mark[i]<0){
    const a=3*i;[ix[a+1],ix[a+2]]=[ix[a+2],ix[a+1]];flips.push(i)
  }
  return {indices:ix,flips,components};
}

/** Loop triangle masks. Hard edge chains propagate to both child edges.
 * Input must be a welded cage, not a render mesh split at UV seams.
 */
export function cage(r:Cage){
  allowed(r,'shape positions indices uvs levels orient shade');
  checkMesh(r,32000);
  const levels=integer(r.levels??1,0,4,'levels');
  ensure(r.indices.length*4**levels<=9*32000,'Level exceeds subdivision budget');
  let p=r.positions,ix=r.orient===undefined?r.indices:orientTriangles(r,r.orient).indices,u=r.uvs;
  let hardEdges=r.shade?.hardEdges??[];
  // Validate fan connectivity, winding, creases and UV stride before allocation.
  const checked=shadeMesh({positions:p,indices:ix,uvs:u},r.shade);
  if(levels===0)return checked;
  const distinct=new Set<string>();
  for(let k=0;k<p.length;k+=3)distinct.add(p.slice(k,k+3).join(','));
  ensure(distinct.size===p.length/3,'Subdivide a welded cage before splitting render seams');
  for(let level=0;level<levels;level++){
    const table=edges(ix),n=p.length/3;
    ensure(n+table.size<=32000,'Too many vertices at subdivision level '+(level+1));
    const out=p.slice(),uv=u?.slice(),outIx:number[]=[],nextHard:[number,number][]=[];
    const rings=Array.from({length:n},()=>[] as number[]),sharp=Array.from({length:n},()=>[] as number[]);
    const held=new Set(hardEdges.map(([a,b])=>key(a,b)));
    for(const [id,e] of table){
      const {a,b,links}=e,x=links.length===1||held.has(id);
      e.mid=out.length/3;
      rings[a].push(b);rings[b].push(a);
      if(x){sharp[a].push(b);sharp[b].push(a)}
      if(held.has(id))nextHard.push([a,e.mid],[e.mid,b]);
      for(let d=0;d<3;d++){
        const sum=p[3*a+d]+p[3*b+d];
        out.push(x?sum*.5:(sum*3+p[3*links[0].opposite+d]+p[3*links[1].opposite+d])*.125);
      }
      if(u?.length)for(let d=0;d<2;d++)uv!.push(.5*(u[2*a+d]+u[2*b+d]));
    }
    for(let i=0;i<n;i++){
      const k=sharp[i].length;if(k>=3)continue;
      const ring=k===2?sharp[i]:rings[i],v=ring.length;
      const beta=k===2?1/8:(5/8-(3/8+.25*Math.cos(2*Math.PI/v))**2)/v;
      for(let d=0;d<3;d++){
        let total=0;for(const j of ring)total+=p[3*j+d];
        out[3*i+d]=(1-v*beta)*p[3*i+d]+beta*total;
      }
    }
    const mid=(a:number,b:number)=>table.get(key(a,b))!.mid;
    for(let f=0;f<ix.length;f+=3){
      const a=ix[f],b=ix[f+1],c=ix[f+2],x=mid(a,b),y=mid(b,c),z=mid(c,a);
      outIx.push(a,x,z,b,y,x,c,z,y,x,y,z)
    }
    p=out;u=uv;ix=outIx;hardEdges=nextHard;
  }
  return shadeMesh({positions:p,indices:ix,uvs:u},{...r.shade,hardEdges});
}
