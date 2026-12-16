import {add,allowed,at,basis,checkMesh,cross,dim,dot,ensure,integer,length,MAX_VERTICES,normals,scale,scalar,sub,unit,vector,type Axis,type Pair,type Packed,type Vec} from './basis';
export type Radius=number|Pair;
export type Section={center:Vec,radius:Radius,roll?:number,exponent?:number,profile?:Pair[]};
export type LoftOptions={axis?:Axis,follow?:boolean,sides?:number,steps?:number,profile?:Pair[],reference?:Vec,chordError?:number,wall?:number};
export type Base= {shape:'loft',sections:Section[],options?:LoftOptions} | {shape:'sweep',path:Vec[],radius:Radius,options?:LoftOptions};
type Ring={center:Vec,r:Pair,angle:number,n:number,profile?:Pair[]};
const TAU=Math.PI*2;
function checkedProfile(p:Pair[],count:number){
  ensure(Array.isArray(p)&&p.length===count,'Profiles must have a common vertex count');
  let turn=0;
  for(let i=0;i<count;i++){
    const a=p[i],b=p[(i+1)%count];vector(a,2);vector(b,2);
    const d=a[0]*b[1]-a[1]*b[0];
    ensure(d>1e-12,'Profile must wind counterclockwise around the origin and be strictly star shaped');
    turn+=Math.atan2(d,a[0]*b[0]+a[1]*b[1]);
  }
  ensure(Math.abs(turn-TAU)<1e-5,'Profile winding must be one');return p;
}
/** Cubic Hermite with local harmonic slopes. Extrema are flat, so control radii never overshoot below zero. */
function interpolate(a:number,b:number,c:number,d:number,t:number,first:boolean,last:boolean){
  const m=(u:number,v:number)=>u*v>0?2*u*v/(u+v):0;
  return b+(c-b)*t*t*(3-2*t)+t*(1-t)*((1-t)*(first?c-b:m(b-a,c-b))-t*(last?c-b:m(c-b,d-c)));
}
function ringAt(rings:Ring[],i:number,t:number):Ring {
  if(t===0)return rings[i]; if(t===1)return rings[i+1];
  const n=rings.length, b=rings[i], c=rings[i+1];
  const sample=(fn:(x:Ring)=>number)=>interpolate(fn(rings[Math.max(0,i-1)]),fn(b),fn(c),fn(rings[Math.min(i+2,n-1)]),t,i===0,i===n-2);
  return {center:[sample(r=>r.center[0]),sample(r=>r.center[1]),sample(r=>r.center[2])],
    r:[sample(r=>r.r[0]),sample(r=>r.r[1])],angle:sample(r=>r.angle),n:sample(r=>r.n),
    profile:b.profile?.map(([x,y],j)=>[x+(c.profile![j][0]-x)*t,y+(c.profile![j][1]-y)*t] as Pair)};
}
function samples(source:Ring[],steps:number,count:number,error?:number):Ring[]{
  const result=[source[0]];
  function interval(i:number,from:number,to:number,a:Ring,b:Ring,level:number){
    if(error!==undefined){
      const t=(from+to)/2,mid=ringAt(source,i,t),d=length(sub(mid.center,scale(add(a.center,b.center),.5)));
      const dr=Math.max(...mid.r.map((r,j)=>Math.abs(r-(a.r[j]+b.r[j])/2)));
      if(d+dr>error){
        ensure(level<6,'Chord tolerance requires too many samples');
        interval(i,from,t,a,mid,level+1); interval(i,t,to,mid,b,level+1);return;
      }
    }
    ensure((result.length+1)*count+2<=MAX_VERTICES,'Loft vertex budget exceeded');result.push(b);
  }
  for(let i=0;i<source.length-1;i++)for(let j=0;j<steps;j++){
    const b=ringAt(source,i,(j+1)/steps);
    interval(i,j/steps,(j+1)/steps,result[result.length-1],b,0);
  }
  return result;
}
/** Filleted 2D profile, unit half-width/height. n=1 is a four-corner chamfer. */
export function roundedRect(corners:number|[number,number,number,number],n=4):Pair[] {
  integer(n,1,31,'corner segments');
  const radii=typeof corners==='number'?Array(4).fill(corners):corners;
  ensure(Array.isArray(radii)&&radii.length===4,'Expected four corners starting at upper right');
  const points:Pair[]=[];
  for(let k=0;k<4;k++) {
    const r=scalar(radii[k],.0001,.99999,'fillet ratio'),x=(k===0||k===3?1:-1)*(1-r),y=(k<2?1:-1)*(1-r);
    for(let i=0;i<=n;i++) {const a=(k+i/n)*Math.PI/2;points.push([x+r*Math.cos(a),y+r*Math.sin(a)]);}
  }
  return points;
}
export function buildBase(base:Base):Packed{
  const sweep=base.shape==='sweep',opt=base.options===undefined?{}:base.options;
  allowed(opt,'axis follow sides steps profile reference chordError wall');
  if(sweep)ensure(Array.isArray(base.path)&&base.path.length>=2&&base.path.length<=512,'Expected 2..512 path points');
  const wall=opt.wall===undefined?0:scalar(opt.wall,1e-5,1e4,'wall');
  const sections:Section[]=sweep?base.path.map(center=>({center,radius:base.radius})):base.sections;
  ensure(Array.isArray(sections)&&sections.length>=2&&sections.length<=512,'Expected 2..512 sections');
  const ax=dim(opt.axis),follow=opt.follow===undefined?sweep:opt.follow;
  ensure(typeof follow==='boolean','follow must be boolean');
  const count=integer(opt.sides===undefined?(opt.profile?.length??sections[0]?.profile?.length??32):opt.sides,3,192,'sides');
  const steps=integer(opt.steps===undefined?(sweep?4:1):opt.steps,1,48,'steps');
  if(opt.chordError!==undefined)scalar(opt.chordError,1e-7,10,'chordError');
  if(opt.reference!==undefined)vector(opt.reference);
  if(opt.profile!==undefined)checkedProfile(opt.profile,count);
  ensure(((sections.length-1)*steps+1)*count+2<=MAX_VERTICES,'Loft vertex budget exceeded');
  const source:Ring[]=sections.map(s=>{
    allowed(s,'center radius roll exponent profile'); vector(s.center);
    const r:Pair=typeof s.radius==='number'?[s.radius,s.radius]:s.radius;vector(r,2);
    for(const v of r)scalar(v,1e-5,1e4,'radius');
    const angle=scalar(s.roll===undefined?0:s.roll,-128,128,'roll');
    const n=scalar(s.exponent===undefined?2:s.exponent,1,24,'exponent');
    const profile=s.profile===undefined?opt.profile:checkedProfile(s.profile,count);
    ensure(!profile||s.exponent===undefined,'Custom profiles override exponents; remove exponent');
    return {center:s.center,r,angle,n,profile};
  });
  ensure(source.every(s=>!!s.profile===!!source[0].profile),'Supply a common profile or a profile on every section');
  const rings=samples(source,steps,count,opt.chordError), last=rings.length-1;
  const sign=Math.sign(rings[last].center[ax]-rings[0].center[ax]);
  const distance=[0],segments:Vec[]=[];
  for(let i=1;i<=last;i++){
    const d=sub(rings[i].center,rings[i-1].center);
    ensure(length(d)>1e-8&&(follow||d[ax]*sign>1e-8),'Sections must advance along axis or use follow:true');
    segments.push(unit(d));distance.push(distance[i-1]+length(d));
  }
  const positions:number[]=[],indices:number[]=[],uvs:number[]=[],inner:number[]=[],innerUV:number[]=[];
  ensure(!wall||2*rings.length*count<=MAX_VERTICES,'Hollow loft would exceed the vertex budget');
  let prev:Vec|undefined, x:Vec=[1,0,0];
  const split=Math.floor(count/2);
  for(let i=0;i<=last;i++) {
    const {center,r,angle,n,profile}=rings[i];
    ensure(!wall||Math.min(...r)>wall+1e-6,'Wall thickness must leave a noncollapsed inner section');
    if(profile)checkedProfile(profile,count);
    const t=follow?(i===0?segments[0]:i===last?segments[last-1]:unit(add(segments[i-1],segments[i]))):scale(basis(ax),sign);
    if(!prev){
      const ref=opt.reference??basis(Math.abs(t[0])>.90?1:0);
      x=unit(sub(ref,scale(t,dot(ref,t))));
    }else{
      // Shortest proper rotation between neighboring tangents (discrete parallel transport).
      const v=cross(prev,t),d=dot(prev,t);
      ensure(d>-.999999,'Tangent reversal: round the path corner');
      x=add(add(x,cross(v,x)),scale(cross(v,cross(v,x)),1/(1+d)));
      x=unit(sub(x,scale(t,dot(x,t))));
    }
    prev=t;
    const y=cross(t,x),co=Math.cos(angle),si=Math.sin(angle);
    const u=scale(add(scale(x,co),scale(y,si)),r[0]),v=scale(sub(scale(y,co),scale(x,si)),r[1]);
    for(let j=0;j<count;j++){
      let a:number,b:number;
      if(profile){[a,b]=profile[j];}else{
        const th=TAU*j/count; a=Math.cos(th);b=Math.sin(th);
        const weight=Math.pow(Math.pow(Math.abs(a),n)+Math.pow(Math.abs(b),n),-1/n);a*=weight;b*=weight;
      }
      positions.push(...add(center,add(scale(u,a),scale(v,b))));
      // Opposite sides share mirrored U. Keeps watertight vertex identity without a wrapping interpolation jump.
      uvs.push(j<=split?j/split:(count-j)/(count-split),.05+.90*distance[i]/distance[last]);
      if(wall){
        inner.push(...add(center,add(scale(u,a*(1-wall/r[0])),scale(v,b*(1-wall/r[1])))));
        innerUV.push(uvs[uvs.length-2],distance[i]/distance[last]);
      }
      if(i!==0) {
        const p=(i-1)*count+j,q=(i-1)*count+(j+1)%count;
        indices.push(p,q,q+count,p,q+count,p+count);
      }
    }
  }
  const innerStart=positions.length/3;
  if(wall){
    for(const c of inner)positions.push(c);
    for(const c of innerUV)uvs.push(c);
    const end=indices.length;
    for(let j=0;j<end;j+=3)indices.push(indices[j]+innerStart,indices[j+2]+innerStart,indices[j+1]+innerStart);
    for(let j=0;j<count;j++){
      const k=(j+1)%count,p=last*count+j,q=last*count+k;
      indices.push(j,j+innerStart,k+innerStart, j,k+innerStart,k,
        p,q,q+innerStart, p,q+innerStart,p+innerStart);
    }
  }else{
    positions.push(...rings[0].center,...rings[last].center);uvs.push(.5,0,.5,1);
    for(let j=0;j<count;j++){
      const k=(j+1)%count;
      indices.push(innerStart,k,j,innerStart+1,last*count+j,last*count+k);
    }
  }
  checkMesh({positions,indices},MAX_VERTICES);
  return {positions,indices,uvs,normals:normals({positions,indices})};
}
