/** Bounded, CPU-only dynamic topology for oriented, indexed triangle meshes.
 * A private copy makes an entire recipe atomic. Handles are stable across
 * splits, tombstoned on collapse, and remapped only in finish(). */
import {
  allowed, at, add, bounds, checkMesh, cross, dim, dot, ensure, integer, length,
  MAX_VERTICES, normals, scale, scalar, sub, unit, vector, type Axis,
  type Mesh, type Packed, type Vec
} from '../modeling/basis';

export type Brush = 'clay'|'grab'|'inflate'|'crease'|'pinch'|'smooth'|'flatten'|'wrinkle';
type Region = {center:Vec, radius:number};
export type Stroke = Region & {
  op:'stroke', brush:Brush, strength:number, delta?:Vec, normal?:Vec,
  symmetry?:Axis, falloff?:'smooth'|'linear'|'sharp', cycles?:number,
  direction?:Vec, phase?:number, frontOnly?:boolean
};
export type Adapt = Region & {op:'adapt', target:number, maxSplits?:number};
export type Reduce = Region & {op:'reduce', target:number, maxCollapses?:number};
export type Step = Stroke|Adapt|Reduce;
export type Recipe = {steps:Step[], protect?:number[], weights?:number[]};
type Tri = [number,number,number];
const E = (i:number,j:number)=>Math.min(i,j)*MAX_VERTICES+Math.max(i,j);
const decode=(e:number)=>[Math.floor(e/MAX_VERTICES), e%MAX_VERTICES] as const;
const midpoint=(a:Vec,b:Vec)=>scale(add(a,b),.5);
const sq=(v:Vec)=>dot(v,v);
const lift=(p:Vec,n:Vec)=>sub(p,scale(n,dot(n,p)));
const within=(p:Vec,q:Vec,r:number)=>sq(sub(p,q))<r*r;
const nrm=(v:Vec)=>length(v)>1e-14?unit(v):[0,0,0] as Vec;
const reflect=(p:Vec,axis:number):Vec=>{const v:Vec=[...p]; if(axis>=0)v[axis]*=-1; return v;};
const maxValence=256;
const maxSteps=128;
const maxWork=3_000_000;

class Surface {
  private p:number[];
  private uv:number[];
  private faces:(Tri|null)[]=[];
  private rings:Set<number>[]=[];
  private weights:number[];
  private grid=new Map<string,Set<number>>();
  private pitch:number;
  private work=0;
  private remeshed=false;
  private cage:number[];
  private parents:number[]=[]; // append-only midpoint lineage, two parent handles per new vertex
  private charge(cost:number) {
    this.work+=cost;
    ensure(this.work<=maxWork,'Sculpt work budget exceeded; use a smaller region or fewer steps');
  }
  constructor(source:Mesh, recipe:Recipe) {
    checkMesh(source,MAX_VERTICES);
    allowed(recipe,'steps protect weights');
    ensure(Array.isArray(recipe.steps)&&recipe.steps.length>0&&recipe.steps.length<=maxSteps,'Expected 1..128 sculpt steps');
    this.p=source.positions.slice();
    this.cage=this.p.slice();
    const n=this.p.length/3;
    ensure(source.uvs===undefined||Array.isArray(source.uvs)&&(!source.uvs.length||source.uvs.length===n*2),'Malformed UV stride');
    this.uv=source.uvs?.slice()??[];
    for(const u of this.uv)scalar(u,-1e6,1e6,'UV');
    ensure(recipe.weights===undefined||Array.isArray(recipe.weights)&&recipe.weights.length===n,'Expected one weight per vertex');
    this.weights=Array.from({length:n},(_,i)=>recipe.weights===undefined?1:scalar(recipe.weights[i],0,1,'weight'));
    ensure(recipe.protect===undefined||Array.isArray(recipe.protect)&&recipe.protect.length<=n,'Invalid protection mask');
    for (const i of recipe.protect??[]) this.weights[integer(i,0,n-1,'protected index')]=0;
    const [lo,hi]=bounds(this.p);
    this.pitch=Math.max(length(sub(hi,lo))/Math.max(4,Math.sqrt(n)/3),1e-6);
    for(let i=0;i<n;i++){this.rings.push(new Set());this.index(i,true);}
    const directed=new Set<number>(), triangleSet=new Set<string>();
    for(let i=0;i<source.indices.length;i+=3){
      const f=source.indices.slice(i,i+3) as Tri;
      const key=f.slice().sort((a,b)=>a-b).join(':');
      ensure(!triangleSet.has(key),'Duplicate triangle');
      triangleSet.add(key);
      ensure(length(this.area(f))>1e-15,'Degenerate triangle');
      for(let k=0;k<3;k++){
        const e=f[k]*MAX_VERTICES+f[(k+1)%3];
        ensure(!directed.has(e),'Nonmanifold or misoriented edge');
        directed.add(e);
      }
      this.addFace(f);
    }
    // A bow-tie vertex can pass a mere edge-incidence test. Check the link.
    for(let i=0;i<n;i++) {
      const fan=this.rings[i];
      ensure(fan.size>0,'Unused vertex');
      const links=new Map<number,number>(),heads=new Set<number>();
      for(const j of fan){const t=this.faces[j]!, k=t.indexOf(i); links.set(t[(k+1)%3],t[(k+2)%3]);heads.add(t[(k+2)%3]);}
      const starts=[...links.keys()].filter(id=>!heads.has(id));
      ensure(starts.length<=1,'Disconnected vertex fan');
      let k=starts[0]??links.keys().next().value!;
      while(links.has(k)){const t=links.get(k)!;links.delete(k);k=t;}
      ensure(!links.size,'Nonmanifold vertex link');
    }
  }
  private addFace(tri:Tri){
    const id=this.faces.length;this.faces.push(tri);
    for(const i of tri){this.rings[i].add(id);ensure(this.rings[i].size<=maxValence,'Valence exceeds 256');}
  }
  private dropFace(id:number) {
    for(const i of this.faces[id]!) this.rings[i].delete(id);
    this.faces[id]=null;
  }
  private area(tri:Tri, edits?:Map<number,Vec>):Vec{
    const get=(i:number)=>edits?.get(i)??at(this.p,i);
    const a=get(tri[0]);
    return cross(sub(get(tri[1]),a),sub(get(tri[2]),a));
  }
  private normal(i:number){
    let sum:Vec=[0,0,0];
    for(const t of this.rings[i])sum=add(sum,this.area(this.faces[t]!));
    return unit(sum);
  }
  private index(i:number,insert:boolean){
    const key=at(this.p,i).map(x=>Math.floor(x/this.pitch)).join(',');
    if(insert){
      let bucket=this.grid.get(key);
      if(!bucket){bucket=new Set();this.grid.set(key,bucket);}
      bucket.add(i);
    } else {
      const bucket=this.grid.get(key)!;bucket.delete(i);if(!bucket.size)this.grid.delete(key);
    }
  }
  private query(c:Vec,r:number){
    const h=this.pitch;
    const lo=c.map(x=>Math.floor((x-r)/h)),hi=c.map(x=>Math.floor((x+r)/h));
    const out:number[]=[];
    const test=(bucket?:Set<number>)=>{
      if(!bucket)return;
      this.charge(bucket.size);
      for(const i of bucket)if(within(at(this.p,i),c,r))out.push(i);
    };
    if(hi.reduce((size,x,k)=>size*(x-lo[k]+1),1)>this.grid.size*1.5){
      for(const bucket of this.grid.values())test(bucket);
    }else{
      for(let x=lo[0];x<=hi[0];x++)for(let y=lo[1];y<=hi[1];y++)for(let z=lo[2];z<=hi[2];z++)test(this.grid.get([x,y,z].join(',')));
    }
    return out;
  }
  private neighbors(i:number) {
    const out=new Set<number>();
    for(const t of this.rings[i])for(const x of this.faces[t]!) if(x!==i)out.add(x);
    return out;
  }
  private incident(a:number,b:number){
    return [...this.rings[a]].filter(t=>this.rings[b].has(t));
  }
  private checkChange(before:Vec,after:Vec) {
    return sq(after)>Math.max(1e-30,sq(before)*.0004)&&dot(before,after)>.1*length(before)*length(after);
  }

  private stroke(s:Stroke) {
    allowed(s,'op brush center radius strength delta normal symmetry falloff cycles direction phase frontOnly');
    ensure(['clay','grab','inflate','crease','pinch','smooth','flatten','wrinkle'].includes(s.brush),'Unsupported sculpt brush');
    const {center:c,radius:r,brush}=s;
    const g=scalar(s.strength,-1,1,'strength');
    ensure(g!==0 && (g>0||!['smooth','flatten','pinch','grab'].includes(brush)),'Invalid brush pressure');
    const axis=s.symmetry===undefined?-1:dim(s.symmetry);
    const fall=s.falloff===undefined?'smooth':s.falloff;
    ensure(['smooth','linear','sharp'].includes(fall),'Unexpected falloff');
    ensure(s.frontOnly===undefined||typeof s.frontOnly==='boolean','frontOnly must be boolean');
    if(brush==='grab'){vector(s.delta);ensure(sq(s.delta!)>0&&sq(s.delta!)<=4*r*r,'Delta must be nonzero and at most two radii');}
    else ensure(s.delta===undefined,'Only grab takes delta');
    if(s.normal!==undefined){vector(s.normal);unit(s.normal);}
    if(brush==='wrinkle'){vector(s.direction);unit(s.direction!);}
    else ensure(s.direction===undefined&&s.cycles===undefined&&s.phase===undefined,'Direction, phase and cycles are for wrinkle only');
    const cycles=s.cycles===undefined?2:scalar(s.cycles,.1,24,'cycles');
    const phase=s.phase===undefined?0:scalar(s.phase,-1e4,1e4,'phase');
    const c2=reflect(c,axis), hits=new Set(this.query(c,r));
    if(axis>=0)for(const i of this.query(c2,r))hits.add(i);
    ensure(hits.size>0,'Stroke missed the indexed vertices; refine or widen radius');
    let nearest=-1,dist=Infinity;
    for(const i of hits){
      const p=at(this.p,i),d=sq(sub(p,c));
      if(d<dist){nearest=i;dist=d;}
    }
    const reference=s.normal?unit(s.normal):dist<=r*r?this.normal(nearest):reflect(this.normal(nearest),axis);
    const edits=new Map<number,Vec>(), touched=new Set<number>();
    for(const i of hits){
      if(!this.weights[i])continue;
      const p=at(this.p,i), reverse=axis>=0 && sq(sub(p,c2))<sq(sub(p,c)), origin=reverse?c2:c;
      const mirror=(v:Vec)=>reverse?reflect(v,axis):v;
      const n=this.normal(i), plane=mirror(reference),d=sub(p,origin),u=length(d)/r;
      if(s.frontOnly && dot(plane,n)<=0) continue;
      const w=fall==='linear'?(1-u):fall==='sharp'?(1-u)**3:(1-u)**2*(1+2*u);
      let delta:Vec;
      const tangent=lift(d,n);
      switch(brush){
        case 'grab': delta=mirror(s.delta!);break;
        case 'inflate': delta=scale(n,.16*r);break;
        case 'smooth':{
          const around=[...this.neighbors(i)];
          delta=sub(scale(around.map(j=>at(this.p,j)).reduce(add),1/around.length),p);break;
        }
        case 'clay':{
          // A bounded build plane avoids pulling an already raised ridge through its neighbours.
          const slab=.125*r-Math.sign(g)*dot(d,plane);
          delta=scale(plane,Math.max(0,Math.min(.17*r,slab)));break;
        }
        case 'pinch':delta=scale(tangent,-.55);break;
        case 'crease':delta=add(scale(n,-.10*r),scale(tangent,-.42*Math.sign(g)));break;
        case 'flatten':delta=scale(plane,-dot(d,plane));break;
        case 'wrinkle':{
          const dir=unit(lift(mirror(s.direction!),plane));
          const sine=Math.sin(dot(d,dir)*Math.PI*cycles/r+phase);
          delta=scale(n,.048*r*(sine-.24*(1-2*sine*sine)));break;
        }
      }
      const q=add(p,scale(delta,w*g*this.weights[i]));
      if(axis>=0) {
        if(Math.abs(p[axis])<1e-10)q[axis]=p[axis];
        else ensure(q[axis]*p[axis]>0,'Stroke crosses symmetry plane');
      }
      if(sq(sub(p,q))<1e-27)continue;
      edits.set(i,q);
      for(const id of this.rings[i])touched.add(id);
    }
    ensure(edits.size,'No movable points under the brush');
    this.charge(touched.size);
    for(const id of touched){const t=this.faces[id]!;ensure(this.checkChange(this.area(t),this.area(t,edits)),'Stroke would fold a face; reduce pressure or refine the patch');}
    for(const [i,q] of edits){
      this.index(i,false);
      for(let k=0;k<3;k++)this.p[i*3+k]=q[k];
      this.index(i,true);
    }
    return {op:s.op,brush,candidates:hits.size,changedVertices:edits.size,checkedFaces:touched.size};
  }

  private adapt(rule:Adapt){
    allowed(rule,'op center radius target maxSplits');
    const limit=integer(rule.maxSplits===undefined?2048:rule.maxSplits,1,8192,'split budget');
    const target=scalar(rule.target,1e-7,1e5,'target'),{center,radius}=rule;
    // Descending length, stable ties. Seed with one-ring edges of the hit vertices.
    const pending=new Map<number,number>();
    const offer=(v:number)=>{
      for(const j of this.neighbors(v)){
        const e=E(v,j),a=at(this.p,v),b=at(this.p,j),l=sq(sub(a,b));
        if(l>target*target&&within(midpoint(a,b),center,radius)&&(this.weights[v]||this.weights[j]))pending.set(e,l);
      }
    };
    const hits=this.query(center,radius);
    ensure(hits.length,'Adapt missed the mesh; enlarge the selection');
    for(const i of hits)offer(i);
    let splits=0,refaced=0;
    while(pending.size&&splits<limit){
      const batch=[...pending.keys()].sort((a,b)=>pending.get(b)!-pending.get(a)!||a-b);
      pending.clear();
      this.charge(batch.length);
      for(const e of batch){
        if(splits===limit){pending.set(e,Infinity);break;}
        const [a,b]=decode(e),incident=this.incident(a,b);
        if(!incident.length)continue;
        const id=this.rings.length;
        ensure(id<MAX_VERTICES,'Vertex budget reached while refining');
        this.p.push(...midpoint(at(this.p,a),at(this.p,b)));
        this.cage.push(...midpoint(at(this.cage,a),at(this.cage,b)));
        this.parents.push(a,b);
        this.rings.push(new Set());this.index(id,true);
        this.weights.push((this.weights[a]+this.weights[b])/2);
        if(this.uv.length)for(let k=0;k<2;k++)this.uv.push((this.uv[2*a+k]+this.uv[2*b+k])/2);
        for(const face of incident){
          const tri=this.faces[face]!,k=tri.indexOf(a);
          const [u,v]=tri[(k+1)%3]===b?[a,b]:[b,a];
          const w=tri.find(n=>n!==u&&n!==v)!;
          this.dropFace(face);this.addFace([u,id,w]);this.addFace([id,v,w]);refaced++;
        }
        pending.delete(e);offer(id);splits++;
      }
    }
    return {op:rule.op,candidates:hits.length,splits,refaced,budgetExhausted:pending.size>0};
  }
  private reduce(rule:Reduce){
    allowed(rule,'op center radius target maxCollapses');
    const limit=integer(rule.maxCollapses===undefined?256:rule.maxCollapses,1,4096,'collapse budget');
    const target=scalar(rule.target,1e-7,1e5,'target');
    const hits=new Set(this.query(rule.center,rule.radius));
    ensure(hits.size,'Reduce missed the mesh');
    const options=new Map<number,number>();
    for(const i of hits)for(const j of this.neighbors(i)) {
      if(j<=i||!hits.has(j)||this.weights[i]!==1||this.weights[j]!==1)continue;
      const d=sq(sub(at(this.p,i),at(this.p,j)));
      if(d<target*target)options.set(E(i,j),d);
    }
    const keys=[...options.keys()].sort((a,b)=>options.get(a)!-options.get(b)!||a-b);
    this.charge(keys.length);
    const used=new Set<number>();
    let collapses=0;
    for(const key of keys){
      if(collapses===limit)break;
      const [a,b]=decode(key);
      if(used.has(a)||used.has(b))continue;
      const edge=this.incident(a,b);
      if(edge.length!==2)continue;
      const A=this.neighbors(a),B=this.neighbors(b);
      if(A.size!==this.rings[a].size||B.size!==this.rings[b].size)continue; // preserve open boundaries, UV seams
      const link=[...A].filter(v=>B.has(v));
      if(link.length!==2)continue;
      if(this.incident(link[0],link[1]).some(f=>this.faces[f]!.includes(a)) &&
        this.incident(link[0],link[1]).some(f=>this.faces[f]!.includes(b)))continue; // tetrahedron
      const ring=new Set([...this.rings[a],...this.rings[b]]);
      this.charge(ring.size);
      const localNormals=[...ring].map(t=>unit(this.area(this.faces[t]!)));
      const avg=nrm(add(this.normal(a),this.normal(b)));
      if(localNormals.some(n=>dot(n,avg)<.6))continue; // hard features
      const dest=midpoint(at(this.p,a),at(this.p,b)), edits=new Map<number,Vec>([[a,dest],[b,dest]]);
      const uv=this.uv,uvAt=(i:number)=>[uv[2*i],uv[2*i+1]],uvMid=uv.length?uvAt(a).map((v,k)=>(v+uvAt(b)[k])/2):[];
      function determinant(t:Tri,moved=false){
        const [A,B,C]=t.map(i=>moved&&(i===a||i===b)?uvMid:uvAt(i));
        return (B[0]-A[0])*(C[1]-A[1])-(C[0]-A[0])*(B[1]-A[1]);
      }
      let ok=true;
      for (const f of ring) {
        if(edge.includes(f))continue;
        const t=this.faces[f]!;
        if(!this.checkChange(this.area(t),this.area(t,edits))||(uv.length&&determinant(t)*determinant(t,true)<=0)){ok=false;break;}
      }
      if(!ok)continue;
      for(const f of ring){
        const t=this.faces[f]!;
        this.dropFace(f);
        if(!edge.includes(f))this.addFace(t.map(i=>i===b?a:i) as Tri);
      }
      this.index(a,false);this.index(b,false);
      for(let k=0;k<3;k++)this.p[3*a+k]=dest[k];
      this.index(a,true);
      if(uv.length)for(let k=0;k<2;k++)uv[2*a+k]=uvMid[k];
      for(const v of [...A,...B])used.add(v);
      collapses++;this.remeshed=true;
    }
    return {op:rule.op,candidates:hits.size,collapses,considered:options.size};
  }
  apply(step:Step){
    ensure(step&&typeof step==='object','Invalid step');
    vector(step.center);scalar(step.radius,1e-7,1e5,'radius');
    if(step.op==='stroke')return this.stroke(step);
    if(step.op==='adapt')return this.adapt(step);
    ensure(step.op==='reduce','Unknown sculpt step');
    return this.reduce(step);
  }
  finish(){
    const positions:number[]=[],uvs:number[]=[],indices:number[]=[],weights:number[]=[],oldToNew:number[]=[];
    for(let i=0;i<this.rings.length;i++){
      if(!this.rings[i].size){oldToNew.push(-1);continue;}
      oldToNew.push(positions.length/3);positions.push(...at(this.p,i));weights.push(this.weights[i]);
      if(this.uv.length)uvs.push(this.uv[2*i],this.uv[2*i+1]);
    }
    for(const t of this.faces)if(t)indices.push(oldToNew[t[0]],oldToNew[t[1]],oldToNew[t[2]]);
    const mesh:Packed={positions,indices,uvs,normals:normals({positions,indices})};
    checkMesh(mesh,MAX_VERTICES);
    return {mesh,weights,oldToNew,cage:this.remeshed?undefined:this.cage,parents:this.remeshed?undefined:this.parents,work:this.work};
  }
}

export function sculpt(source:Mesh,recipe:Recipe){
  const model=new Surface(source,recipe);
  const steps=Array.from(recipe.steps,s=>model.apply(s));
  const {mesh,weights,cage,parents,oldToNew,work}=model.finish();
  const report={vertices:mesh.positions.length/3,triangles:mesh.indices.length/3,
    inputVertices:source.positions.length/3,inputTriangles:source.indices.length/3,steps,work,
    packedBytes:4*(mesh.positions.length+mesh.indices.length+mesh.normals.length+mesh.uvs.length)};
  return {mesh,weights,oldToNew,report,cage,parents};
}

/** Object-space high-to-low bake on an existing, non-overlapping UV chart.
 * Midpoints inherit exact base positions/UVs, making correspondence explicit;
 * a coarse triangle need not be searched for every sample. No guesses across
 * an edge collapse. Normals are object space, NOT glTF tangent-space maps. */
export function bakeDetail(result:ReturnType<typeof sculpt>,size=128) {
  integer(size,8,1024,'bake resolution');
  const {mesh:{positions:p,indices,uvs:uv,normals:n},cage}=result;
  ensure(cage&&cage.length===p.length,'Cannot bake after topology collapse');
  ensure(uv.length===p.length/3*2&&uv.every(v=>v>=0&&v<=1),'A normalized unwrapped UV atlas is required');
  const displacement=new Float32Array(size*size*3),normalsMap=new Float32Array(size*size*3),coverage=new Uint8Array(size*size);
  let filled=0, work=0, maxOffset=0;
  for(let ii=0;ii<indices.length;ii+=3){
    const ids=indices.slice(ii,ii+3);
    const [x0,x1,x2]=ids.map(i=>uv[2*i]*size),[y0,y1,y2]=ids.map(i=>uv[2*i+1]*size);
    const area=(x1-x0)*(y2-y0)-(y1-y0)*(x2-x0);
    ensure(Math.abs(area)>1e-12,'Degenerate UV triangle');
    const xmin=Math.ceil(Math.min(x0,x1,x2)-.5),xmax=Math.floor(Math.max(x0,x1,x2)-.5);
    const ymin=Math.ceil(Math.min(y0,y1,y2)-.5),ymax=Math.floor(Math.max(y0,y1,y2)-.5);
    work+=Math.max(0,xmax-xmin+1)*Math.max(0,ymax-ymin+1);
    ensure(work<16_000_000,'Excessive chart overlap or UV raster work');
    for(let y=ymin;y<=ymax;y++)for(let x=xmin;x<=xmax;x++){
      const a=((x+.5-x0)*(y2-y0)-(y+.5-y0)*(x2-x0))/area;
      const b=((x1-x0)*(y+.5-y0)-(y1-y0)*(x+.5-x0))/area;
      const w=[1-a-b,a,b],min=Math.min(...w);
      if(min< -1e-8)continue;
      const i=y*size+x;
      if(coverage[i]){ensure(min<1e-8,'Overlapping UV interiors');continue;}
      const offset:Vec=[0,0,0],normal:Vec=[0,0,0];
      for(let k=0;k<3;k++)for(let j=0;j<3;j++){
        const src=ids[k]*3+j;
        offset[j]+=(p[src]-cage[src])*w[k];normal[j]+=n[src]*w[k];
      }
      coverage[i]=1;filled++;maxOffset=Math.max(maxOffset,length(offset));
      normalsMap.set(unit(normal),i*3);displacement.set(offset,i*3);
    }
  }
  ensure(filled,'No UV samples captured');
  return {displacement,normalsMap,coverage,size,filled,maxOffset};
}
