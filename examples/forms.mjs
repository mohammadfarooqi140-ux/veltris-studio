// Closed, indexed construction surfaces. Units: metres, Y up. A Forms object
// groups disconnected solid parts of *one editable component* into a draw mesh.
export const TAU=Math.PI*2;
export const f=x=>Math.round(x*1e5)/1e5;
export const add=(a,b)=>a.map((x,i)=>x+b[i]);
export const delta=(a,b)=>a.map((x,i)=>x-b[i]);
export const mul=(a,n)=>a.map(x=>x*n);
const cross=([x,y,z],[a,b,c])=>[y*c-z*b,z*a-x*c,x*b-y*a];
const dot=([x,y,z],[a,b,c])=>x*a+y*b+z*c;
const unit=v=>{const n=Math.hypot(...v);if(n<1e-7) throw RangeError('Zero length sweep');return mul(v,1/n)};
const seq=(n,fn)=>Array.from({length:n},(_,i)=>fn(i));
export class Forms {
  vertices=[];faces=[];uvs=[];
  part(points,polys,uv) {
    const start=this.vertices.length,origin=points[0];
    // Correct handedness even for left/right mirrored construction.
    let vol=0;
    for(const face of polys) {
      const a=delta(points[face[0]],origin);
      for(let i=2;i<face.length;i++) vol+=dot(a,cross(delta(points[face[i-1]],origin),delta(points[face[i]],origin)));
    }
    if(!Number.isFinite(vol)||Math.abs(vol)<1e-11) throw RangeError('Empty surface');
    for(let i=0;i<points.length;i++) {
      this.vertices.push(points[i].map(f));this.uvs.push((uv?uv[i]:[points[i][0],points[i][1]]).map(f));
    }
    for(const poly of polys) {
      const face=poly.map(j=>start+j);
      this.faces.push(vol<0?face.reverse():face);
    }
    return this;
  }
  // Ring orientation must stay consistent. Cap with convex n-gons; max count
  // small enough that grips, rib rails and planks remain individually editable.
  loft(rings,project) {
    const n=rings[0].length,last=(rings.length-1)*n;
    const faces=[seq(n,i=>n-i-1),seq(n,i=>i+last)],uv=[];
    for(let j=0;j<rings.length;j++) for(let i=0;i<n;i++) {
      const a=j*n+i,b=j*n+(i+1)%n;
      if(j>0) faces.push([a-n,b-n,b,a]);
      const [x,y,z]=rings[j][i];
      uv.push(project?project(rings[j][i],i,j):[x+z*.45,y+z*.85]);
    }
    return this.part(rings.flat(),faces,uv);
  }
  // Horizontal rectangular prism with a clipped footprint and optional edge rolls.
  box(center,size,bevel=0) {
    const [x,y,z]=center,[a,b,c]=mul(size,.5),e=Math.min(a*.45,b*.45,c*.45,bevel);
    if(Math.min(a,b,c)<=0) throw RangeError('Invalid box dimensions');
    const ring=(h,k)=>{
      const A=a-k,C=c-k,m=Math.max(0,e-.4*k);
      const pts=e ? [[-A+m,-C],[A-m,-C],[A,-C+m],[A,C-m],[A-m,C],[-A+m,C],[-A,C-m],[-A,-C+m]]
       : [[-A,-C],[A,-C],[A,C],[-A,C]];
      return pts.map(([u,v])=>[x+u,y+h,z+v]);
    };
    const rings=e?[ring(-b,e),ring(e-b,0),ring(b-e,0),ring(b,e)]:[ring(-b,0),ring(b,0)];
    return this.loft(rings,([u,v,w])=>[(u-x)/size[0]+.5+(w-z)*.22,(v-y)/size[1]+.5+(w-z)*.36]);
  }
  beam(a,b,r,segments=8,endRadius=r) {return this.sweep([a,b],[r,endRadius],segments)}
  // Parallel-transport frames for tapered ropes and lathed profiles.
  sweep(points,radii,sides=7) {
    let spine; const lengths=[0];
    const rings=points.map((point,k)=>{
      const tangent=unit(delta(points[Math.min(k+1,points.length-1)],points[Math.max(0,k-1)]));
      if(!spine) spine=Math.abs(tangent[0])>.85?[0,1,0]:[1,0,0];
      const axis=unit(cross(tangent,spine));spine=cross(axis,tangent);
      if(k) lengths.push(lengths[k-1]+Math.hypot(...delta(point,points[k-1])));
      const r=typeof radii==='number'?radii:radii[k];
      if(!(r>0)) throw RangeError('Invalid radius');
      return seq(sides,i=>{
        const a=i*TAU/sides;
        return add(point,add(mul(spine,r*Math.cos(a)),mul(axis,r*Math.sin(a))));
      });
    });
    return this.loft(rings,(_,i,j)=>[i/sides,lengths[j]/Math.max(.25,lengths.at(-1))]);
  }
  // Thin two-sided, edge-closed patch. Offsets stay nonzero at the perimeter so
  // any baking/export is based on real solids rather than double-sided flags.
  sheet(nx,ny,at,offset) {
    const n=(nx+1)*(ny+1),v=[],uv=[],faces=[];
    for(let side=0;side<=1;side++) for(let j=0;j<=ny;j++) for(let i=0;i<=nx;i++) {
      const u=i/nx,w=j/ny,p=at(u,w);
      v.push(side?add(p,offset):p);uv.push([u,w]);
      if(side||!i||!j) continue;
      const c=j*(nx+1)+i,b=c-nx-1,a=b-1,d=c-1;
      faces.push([a,b,c],[a,c,d],[a+n,c+n,b+n],[a+n,d+n,c+n]);
      for(const [l,r,edge] of [[a,b,j===1],[b,c,i===nx],[c,d,j===ny],[d,a,i===1]]) {
        if(edge) faces.push([r,l,l+n,r+n]);
      }
    }
    return this.part(v,faces,uv);
  }
  arch(x,y,z,w,h,depth,count=12) {
    const r=w/2;
    const path=[[x-r,y],[x+r,y], ...seq(count+1,i=>[x+r*Math.cos(i*Math.PI/count),y+h-r+r*Math.sin(i*Math.PI/count)])];
    return this.loft([z,z+depth].map(v=>path.map(([u,j])=>[u,j,v])),([u,j])=>[(u-x)/w,(j-y)/h]);
  }
}
export function rand(seed=141) {
  return ()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
}
export const series=seq;
