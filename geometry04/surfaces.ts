import {allowed,ensure,integer,scalar,vector,type Vec,type Pair,type Mesh,dot,at,unit,sub,scale,length} from '../modeling/basis';
import {shadeMesh,type Shaded,type ShadeOptions} from './shade';

type Curve = {degree?:number; knots?:number[]};
export type Control = [number,number,number,number] | Vec;
export type Patch = {shape:'nurbs'; net:Control[][];u?:Curve;v?:Curve;steps?:Pair;chordError?:number;shade?:ShadeOptions};
export type Turning = {shape:'turn';profile:Pair[];corners?:Corner[];sides?:number;closed?:boolean;chordError?:number;shade?:ShadeOptions;flutes?:{count:number;depth:number;twist?:number}};
/** Positive rational weights, normalized clamped knots. Endpoint basis is explicit. */
function spline(n:number,{degree=Math.min(3,n-1),knots}:Curve){
  const p=integer(degree,1,Math.min(7,n-1),'degree');
  const K=knots??Array.from({length:n+p+1},(_,i)=>Math.max(0,Math.min(1,(i-p)/(n-p))));
  ensure(Array.isArray(K)&&K.length===n+p+1,'Knot count must equal controls + degree + 1');
  for(let i=0;i<K.length;i++){
    scalar(K[i],0,1,'knot');ensure(!i||K[i]>=K[i-1],'Descending knots');
    if(i<=p||i>=n)ensure(K[i]===(i<=p?0:1),'Expected normalized clamped knots');
    else ensure(K[i]>0&&K[i]<1&&K[i]>K[i-p],'Internal knot multiplicity exceeds degree');
  }
  return {K,basis:(s:number)=>{
    scalar(s,0,1,'spline parameter');
    const values=new Float64Array(n+p+1);
    if(s===1){values[n-1]=1;return values}
    for(let i=0;i<n;i++)if(K[i]<=s&&s<K[i+1])values[i]=1;
    for(let d=1;d<=p;d++)for(let i=0;i<n;i++){
      const l=K[i+d]-K[i],r=K[i+d+1]-K[i+1];
      values[i]=(l?values[i]*(s-K[i])/l:0)+(r?values[i+1]*(K[i+d+1]-s)/r:0);
    }
    return values;
  }};
}
export function surfaceAt(r:Patch){
  allowed(r,'shape net u v steps chordError shade');
  const net=r.net;ensure(Array.isArray(net)&&net.length>=2&&net.length<=32&&Array.isArray(net[0]),'Expected 2..32 spline rows');
  const h=net.length,w=integer(net[0].length,2,32,'net width');
  for(const row of net){
    ensure(Array.isArray(row)&&row.length===w,'Ragged control net');
    for(const point of row){
      ensure(Array.isArray(point)&&(point.length===3||point.length===4),'Expected [x,y,z,w?]');vector(point,point.length);
      if(point.length===4)scalar(point[3],1e-5,1e5,'rational weight');
    }
  }
  if(r.u!==undefined)allowed(r.u,'degree knots');if(r.v!==undefined)allowed(r.v,'degree knots');
  const U=spline(w,r.u??{}),V=spline(h,r.v??{});
  const evaluate=(u:number,v:number):Vec=>{
    const a=U.basis(u),b=V.basis(v);
    let x=0,y=0,z=0,sum=0;
    for(let j=0;j<h;j++)if(b[j])for(let i=0;i<w;i++)if(a[i]){
      const c=net[j][i],t=b[j]*a[i]*(c[3]??1);x+=c[0]*t;y+=c[1]*t;z+=c[2]*t;sum+=t
    }
    ensure(sum>0,'Invalid homogeneous divisor');return [x/sum,y/sum,z/sum];
  };
  return {evaluate,U:U.K,V:V.K};
}
export function nurbs(r:Patch){return buildPatch(r,false)}
/** @internal Only for pre-v2 rebuild identity checks. Never use for new assets. */
export function priorNurbs(r:Patch){return buildPatch(r,true)}
function buildPatch(r:Patch,legacy:boolean){
  const {evaluate,U,V}=surfaceAt(r);
  const steps=r.steps??[12,12];vector(steps,2);
  const grid=(K:number[],count:number)=>Array.from(new Set([...K,...Array.from({length:integer(count,1,128,'steps')+1},(_,i)=>i/count)])).sort((a,b)=>a-b);
  let u=grid(U,steps[0]),v=grid(V,steps[1]);
  if(r.chordError!==undefined){
    const tolerance=scalar(r.chordError,1e-8,1e5,'chordError');
    // Split entire strips together so a flat neighbour cannot acquire a T-junction.
    // Version 1 is kept solely for identifying unedited assets from older projects.
    // Version 2 checks the *emitted triangles*, not just the outer isoparametric edges:
    // linear edges can still enclose a bump or twist. This is a sampled criterion,
    // not a guarantee for arbitrary degree / weights. Retain the five-pass ceiling.
    const fractions=legacy?[.5]:[.5,.25,.75];
    const mark=(ts:number[],qs:number[],fn:(a:number,b:number)=>Vec)=>{
      const cuts=new Set<number>();
      for(let i=1;i<ts.length;i++){
        const a=ts[i-1],b=ts[i];
        if(qs.some(q=>{
          const l=fn(a,q),h=fn(b,q);
          return fractions.some(f=>{
            const p=fn(f===.5?(a+b)/2:a+(b-a)*f,q);
            return length(sub(sub(p,scale(l,1-f)),scale(h,f)))>tolerance;
          });
        }))cuts.add(i);
      }
      return cuts;
    };
    const insert=(ts:number[],cuts:Set<number>)=>ts.flatMap((t,i)=>cuts.has(i)?[(ts[i-1]+t)/2,t]:[t]);
    const probes:Pair[]=[[.5,.5],[.25,.25],[.75,.75],[.25,.75],[.75,.25]];
    for(let n=0;n<5;n++){
      ensure(u.length*v.length<=24000,'Adaptive patch exceeds vertex budget');
      const us=mark(u,v,evaluate),vs=mark(v,u,(b,a)=>evaluate(a,b));
      if(!legacy){
        const bendU=new Set<number>(),bendV=new Set<number>();
        for(let j=1;j<v.length;j++)for(let i=1;i<u.length;i++){
          // A known axis cut takes precedence, avoiding spurious cross cuts on
          // an extrusion. Revisit that strip after the edge has been refined.
          if(us.has(i)||vs.has(j))continue;
          const x=u[i-1],y=v[j-1],a=evaluate(x,y),b=evaluate(u[i],y),c=evaluate(x,v[j]),d=evaluate(u[i],v[j]);
          for(const [s,t] of probes){
            const actual=evaluate(x+s*(u[i]-x),y+t*(v[j]-y));
            // Barycentric interpolation across the A--D diagonal below.
            const lo=Math.min(s,t),hi=Math.max(s,t),mid=s>=t?b:c;
            const diff=(k:number)=>actual[k]-((1-hi)*a[k]+(hi-lo)*mid[k]+lo*d[k]);
            if(Math.hypot(diff(0),diff(1),diff(2))>tolerance){
              bendU.add(i);bendV.add(j);break;
            }
          }
        }
        bendU.forEach(i=>us.add(i));bendV.forEach(j=>vs.add(j));
      }
      ensure((u.length+us.size)*(v.length+vs.size)<=24000,'Adaptive patch exceeds vertex budget');
      if(!us.size&&!vs.size)break;
      u=insert(u,us);v=insert(v,vs);
    }

  }
  const positions:number[]=[],indices:number[]=[],uvs:number[]=[];
  for(let j=0;j<v.length;j++)for(let i=0;i<u.length;i++){
    positions.push(...evaluate(u[i],v[j]));uvs.push(u[i],v[j]);
    if(i&&j){const d=j*u.length+i,a=d-u.length-1;indices.push(a,a+1,d,a,d,d-1)}
  }
  return shadeMesh({positions,indices,uvs},r.shade);
}
function verifyContour(profile:Pair[]){
  const orient=(a:Pair,b:Pair,c:Pair)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
  let area=0;const n=profile.length;
  for(let i=0;i<n;i++){
    const a=profile[i],b=profile[(i+1)%n],prev=profile[(i+n-1)%n];
    ensure(Math.hypot(a[0]-b[0],a[1]-b[1])>1e-9,'Duplicate profile point');
    ensure(orient(prev,a,b)!==0||(prev[0]-a[0])*(b[0]-a[0])+(prev[1]-a[1])*(b[1]-a[1])<=0,'Folded profile');
    area+=a[0]*b[1]-b[0]*a[1];
    for(let j=i+2;j<n;j++){
      if(i===0&&j===n-1)continue;
      const c=profile[j],d=profile[(j+1)%n];
      if([0,1].some(k=>Math.max(a[k],b[k])<Math.min(c[k],d[k])||Math.max(c[k],d[k])<Math.min(a[k],b[k])))continue;
      ensure(orient(a,b,c)*orient(a,b,d)>0||orient(c,d,a)*orient(c,d,b)>0,'Profile self-intersection');
    }
  }
  ensure(area>1e-14,'Profile must run CCW in [radius,z] plane');
}
/** Analytic circular fillet or straight cut at each chosen profile vertex.
 * Distances are in the [r,z] plane. The two tangent points are exact.
 * Never guess what to do for an overlapping chain: reject before meshing.
 */
export type Corner={vertex:number;radius:number;segments?:number}|{vertex:number;chamfer:number};
export function profileCuts(path:Pair[],closed:boolean,corners:Corner[]):Pair[]{
  ensure(Array.isArray(corners)&&corners.length<=path.length,'Expected one cut per selected profile vertex');
  const n=path.length,arcs=new Map<number,Pair[]>(),take=new Float64Array(n);
  const side=(a:Pair,p:Pair)=>Math.hypot(a[0]-p[0],a[1]-p[1]);
  const atSide=(a:Pair,p:Pair):Pair=>[(a[0]-p[0])/side(a,p),(a[1]-p[1])/side(a,p)];
  const step=(p:Pair,d:Pair,t:number):Pair=>[p[0]+t*d[0],p[1]+t*d[1]];
  for(const cut of corners){
    ensure(cut&&typeof cut==='object','Bad corner');
    const fillet='radius' in cut;
    allowed(cut,fillet?'vertex radius segments':'vertex chamfer');
    const j=integer(cut.vertex,closed?0:1,closed?n-1:n-2,'corner index');
    ensure(!arcs.has(j),'Duplicate corner');
    const p=path[j],left=path[(j+n-1)%n],right=path[(j+1)%n];
    ensure(side(left,p)>1e-9&&side(right,p)>1e-9,'Collapsed profile segment');
    const u=atSide(left,p),v=atSide(right,p);
    const angle=.5*Math.atan2(Math.abs(u[0]*v[1]-u[1]*v[0]),u[0]*v[0]+u[1]*v[1]);
    ensure(angle>1e-5&&angle<Math.PI*.5-1e-5,'Collinear cut');
    const trim=take[j]=fillet?scalar(cut.radius,1e-8,1e4,'radius')/Math.tan(angle):scalar(cut.chamfer,1e-8,1e4,'chamfer');
    const start=step(p,u,trim),end=step(p,v,trim),arc=[start];
    if(fillet){
      const samples=integer(cut.segments??4,2,24,'segments');
      const centre=step(p,[u[0]+v[0],u[1]+v[1]],cut.radius/Math.sin(angle*2));
      const a=Math.atan2(start[1]-centre[1],start[0]-centre[0]),b=Math.atan2(end[1]-centre[1],end[0]-centre[0]);
      const sweep=Math.atan2(Math.sin(b-a),Math.cos(b-a));
      for(let k=1;k<samples;k++){
        const t=a+sweep*k/samples;arc.push(step(centre,[Math.cos(t),Math.sin(t)],cut.radius))
      }
    }
    arc.push(end);arcs.set(j,arc);
  }
  for(let i=0;i<(closed?n:n-1);i++){
    const j=(i+1)%n;
    ensure(take[i]+take[j]+1e-9<side(path[i],path[j]),'Neighbouring cuts overlap a profile segment')
  }
  const result=path.flatMap((q,i)=>arcs.get(i)??[q]);
  ensure(result.length<=160,'Rounded profile exceeds point budget');
  return result;
}
/** Full turn around +Z. Use rotation [-pi/2,0,0] to aim +Y. */
export function turn(r:Turning):Shaded {
  allowed(r,'shape profile sides closed shade chordError flutes corners');
  let profile=r.profile;
  ensure(Array.isArray(profile)&&profile.length>1&&profile.length<=160,'Expected 2..160 profile points');
  ensure(r.closed===undefined||typeof r.closed==='boolean','closed must be boolean');
  for(const q of profile){vector(q,2);scalar(q[0],1e-6,1e4,'radius')}
  if(r.corners!==undefined){
    profile=profileCuts(profile,!!r.closed,r.corners);
    for(const q of profile)scalar(q[0],1e-6,1e4,'trim radius');
  }
  const N=profile.length,first=profile[0],last=profile[N-1];
  if(!r.closed)ensure(first[1]<last[1],'Solid turning needs ascending endpoints');
  verifyContour(r.closed?profile:[[0,first[1]],...profile,[0,last[1]]]);
  const radius=Math.max(...profile.map(x=>x[0]));
  let sides=integer(r.sides??48,3,768,'sides');
  if(r.chordError!==undefined){
    const eps=scalar(r.chordError,1e-9,1e4,'chordError');
    sides=Math.max(sides,Math.ceil(Math.PI/Math.acos(1-Math.min(1,eps/radius))));
  }
  const flute=r.flutes;
  if(flute!==undefined){
    allowed(flute,'count depth twist');integer(flute.count,1,192,'flutes');
    scalar(flute.depth,0,Math.min(...profile.map(x=>x[0]))*.45,'flute depth');scalar(flute.twist??0,-10,10,'flute twist');
    sides=flute.count*Math.max(4,Math.ceil(sides/flute.count));
  }
  ensure(sides<=768&&sides*N<=24000,'Turning tessellation exceeds budget');
  const positions:number[]=[],indices:number[]=[],uvs:number[]=[],path=[0];
  for(let j=1;j<=N;j++)path.push(path[j-1]+Math.hypot(profile[j%N][0]-profile[j-1][0],profile[j%N][1]-profile[j-1][1]));
  const loop=r.closed?N:N-1;
  for(let j=0;j<N;j++){
    const [R,z]=profile[j],v=path[j]/path[loop];
    for(let i=0;i<sides;i++){
      const u=i/sides,a=u*Math.PI*2,rad=flute?R-flute.depth*(1-Math.cos(flute.count*(a-z*(flute.twist??0))))*.5:R;
      positions.push(rad*Math.cos(a),rad*Math.sin(a),z);uvs.push(u,v);
      if(j<loop){const l=j*sides,h=((j+1)%N)*sides,k=(i+1)%sides;indices.push(l+i,l+k,h+k,l+i,h+k,h+i)}
    }
  }
  const bodyEnd=indices.length;
  if(!r.closed){
    const lo=N*sides,hi=lo+1;positions.push(0,0,first[1],0,0,last[1]);uvs.push(.5,.5,.5,.5);
    for(let i=0;i<sides;i++){const k=(i+1)%sides,b=lo-sides;indices.push(lo,k,i,hi,b+i,b+k)}
  }
  // Shade welded geometry first. Duplicate UV seams afterward with the same normals.
  const raw=shadeMesh({positions,indices},{creaseAngle:.63,...r.shade});
  const out:Shaded={positions:[],indices:[],normals:[],uvs:[],tangents:[],source:[],stats:{...raw.stats,uvFallbacks:0}};
  const seen=new Map<string,number>();
  for(let j=0;j<indices.length;j+=3){
    const cap=j>=bodyEnd?(j-bodyEnd)%6===0?-1:1:0;
    const base=indices.slice(j,j+3),wrapU=base.some(x=>x%sides===sides-1),wrapV=r.closed&&base.some(x=>Math.floor(x/sides)===N-1);
    for(let h=j;h<j+3;h++){
      const c=raw.indices[h],i=indices[h],P=at(positions,i),n=at(raw.normals,c);
      const u=cap ? .5+P[0]/(2*radius):wrapU&&i%sides===0?1:uvs[i*2];
      const v=cap ? .5+cap*P[1]/(2*radius):wrapV&&i<sides?1:uvs[i*2+1];
      const id=[c,u,v,cap].join('|');
      if(!seen.has(id)){
        const t:Vec=cap?[1,0,0]:unit([-P[1],P[0],0]),orth=unit(sub(t,scale(n,dot(n,t))));
        seen.set(id,seen.size);out.positions.push(...P);out.normals.push(...n);out.uvs.push(u,v);out.tangents.push(...orth,1);out.source.push(i);
      }
      out.indices.push(seen.get(id)!);
    }
  }
  out.stats.splitCount=seen.size-positions.length/3;return out;
}
