import {refine,type Refinement} from './refine';
import {add,allowed,at,bounds,checkMesh,dim,dot,ensure,integer,MAX_VERTICES,normals,scale,scalar,sub,vector,type Axis,type Packed,type Vec} from './basis';
export type Modifier=Refinement
  | {op:'twist'|'bend',axis?:Axis,angle:number}
  | {op:'taper',axis?:Axis,factor:number}
  | {op:'ripple',axis?:Axis,waves:number,amplitude:number,phase?:number}
  | {op:'brush',center:Vec,radius:number,delta:Vec,symmetry?:Axis,mask?:number[]}
  | {op:'displace',amount:number,frequency:Vec,phase?:number}
  | {op:'lattice',offsets:Vec[]};
function sculpt(src:Packed,m:Extract<Modifier,{op:'brush'}>){
  allowed(m,'op center radius delta symmetry mask');vector(m.center);vector(m.delta);
  const r=scalar(m.radius,1e-6,1e4,'radius'),s=m.symmetry===undefined?-1:dim(m.symmetry);
  ensure(dot(m.delta,m.delta)<=r*r*4,'Brush delta exceeds two radii');
  if(m.mask!==undefined)ensure(Array.isArray(m.mask)&&m.mask.length<=4096,'Invalid vertex mask');
  const mask=new Set((m.mask??[]).map(j=>integer(j,0,src.positions.length/3-1,'vertex')));
  const v=src.positions.slice();
  for(let i=0;i<v.length/3;i++){
    if(mask.has(i))continue;
    const p=at(v,i),mirror=s>=0&&p[s]*m.center[s]<0;
    if(mirror)p[s]=-p[s];
    const d=sub(p,m.center),r2=dot(d,d)/(r*r);if(r2>=1)continue;
    const w=(1-r2)**3;
    for(let k=0;k<3;k++){
      if(k===s&&Math.abs(p[s])<1e-10) continue;
      const off=m.delta[k]*w*(mirror&&k===s?-1:1);
      ensure(k!==s||v[i*3+k]*(v[i*3+k]+off)>0,'Brush crosses symmetry plane');v[i*3+k]+=off;
    }
  }
  return v;
}
/** Tensor-product Bernstein free-form deformation, 2^3 or 3^3 controls in x-fast order. */
function lattice(src:Packed,m:Extract<Modifier,{op:'lattice'}>){
  allowed(m,'op offsets');
  ensure(Array.isArray(m.offsets)&&[8,27].includes(m.offsets.length),'Lattice needs 8 or 27 offsets');
  for(const d of m.offsets)vector(d);
  const n=m.offsets.length===8?2:3,[lo,hi]=bounds(src.positions),ext=sub(hi,lo);
  const weights=(t:number)=>n===2?[1-t,t]:[(1-t)**2,2*t*(1-t),t*t];
  const v=src.positions.slice();
  for(let i=0;i<v.length/3;i++){
    const p=at(v,i),w=p.map((x,j)=>weights(ext[j]?(x-lo[j])/ext[j]:.5));
    for(let k=0;k<n;k++)for(let j=0;j<n;j++)for(let l=0;l<n;l++){
      const q=m.offsets[k*n*n+j*n+l], s=w[0][l]*w[1][j]*w[2][k];
      for(let c=0;c<3;c++)v[3*i+c]+=q[c]*s;
    }
  }
  return v;
}
function changed(src:Packed,m:Exclude<Modifier,Refinement>):number[]{
  ensure(m&&typeof m.op==='string','Expected modifier object');
  if(m.op==='brush')return sculpt(src,m);
  if(m.op==='lattice')return lattice(src,m);
  if(m.op==='displace'){
    allowed(m,'op amount frequency phase');vector(m.frequency);
    const phase=scalar(m.phase===undefined?0:m.phase,-1e4,1e4,'phase'),amp=scalar(m.amount,-1e3,1e3,'amount');
    const out:number[]=[];
    for(let i=0;i<src.positions.length/3;i++){
      const p=at(src.positions,i);
      out.push(...add(p,scale(at(src.normals,i),amp*Math.sin(dot(m.frequency,p)+phase))));
    }return out;
  }
  const [lo,hi]=bounds(src.positions),c=scale(add(lo,hi),.5);
  const ax=dim(m.axis),u=(ax+1)%3,v=(ax+2)%3,h=hi[ax]-lo[ax];
  ensure(h>1e-7,'Axial deformation needs nonzero extent');
  if(m.op==='bend'||m.op==='twist'){
    allowed(m,'op angle axis');scalar(m.angle,-Math.PI*(m.op==='bend'?1.98:16),Math.PI*(m.op==='bend'?1.98:16),'angle');
    if(m.op==='bend')ensure(Math.abs(m.angle)*(hi[u]-lo[u])<2*h,'Bend radius crosses the mesh centerline');
  }else if(m.op==='taper'){
    allowed(m,'op factor axis');scalar(m.factor,.001,100,'factor');
  }else {
    ensure(m.op==='ripple','Unknown modifier op');
    allowed(m,'op waves amplitude phase axis');integer(m.waves,1,128,'waves');scalar(m.amplitude,-.95,.95,'amplitude');
    if(m.phase!==undefined)scalar(m.phase,-1e4,1e4,'phase');
  }
  const out:number[]=[];
  for(let i=0;i<src.positions.length/3;i++){
    const p=sub(at(src.positions,i),c),t=p[ax]/h+.5,a=p[u],b=p[v];
    if(m.op==='bend'&&Math.abs(m.angle)>1e-9){
      const r=h/m.angle,theta=t*m.angle;
      p[u]=a*Math.cos(theta)+2*r*Math.sin(theta/2)**2;
      p[ax]=(r-a)*Math.sin(theta)-h/2;
    }else if(m.op==='twist'){
      const z=t*m.angle;
      p[u]=a*Math.cos(z)-b*Math.sin(z);p[v]=a*Math.sin(z)+b*Math.cos(z);
    }else if(m.op==='taper'||m.op==='ripple'){
      const k=m.op==='taper'?1+t*(m.factor-1):1+m.amplitude*Math.cos(Math.atan2(b,a)*m.waves+(m.phase??0));
      p[u]*=k;p[v]*=k;
    }
    out.push(...add(p,c));
  }
  return out;
}
export function apply(src:Packed,operations:Modifier[]):Packed {
  ensure(Array.isArray(operations)&&operations.length<=20,'Maximum 20 procedural modifiers');
  checkMesh(src,MAX_VERTICES);
  let mesh=src;
  for(const op of operations){
    if(op?.op==='refine'){mesh=refine(mesh,op);continue;}
    const positions=changed(mesh,op);
    checkMesh({positions,indices:mesh.indices},MAX_VERTICES);
    mesh={positions,indices:mesh.indices,uvs:mesh.uvs,normals:normals({positions,indices:mesh.indices})};
  }
  return mesh;
}
