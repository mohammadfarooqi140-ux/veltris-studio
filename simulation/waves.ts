import type {MeshData} from '../viewport/contracts'
const TAU=2*Math.PI
/**
 * Derive a moving height field from the original authored two-layer 52 x 43 grid.
 * Keep the depth and the sculpted residual, never substitute a new master.
 * Precompute trig coefficients once; four time coefficients suffice per draw.
 */
export class Basin {
  readonly count=52*43
  private readonly coefficients=new Float32Array(this.count*5)
  constructor(mesh:MeshData,wind:number){
    const p=mesh.positions
    if(p.length!==this.count*6)throw Error('Expected paired 52 x 43 basin')
    const q=.55+Math.min(1.30,wind*.09)
    for(let i=0;i<this.count;i++){
      const x=p[3*i],z=p[3*i+2]
      const a=.58*x+.46*z,b=-.34*x+.89*z
      const u=i%52/51,v=Math.floor(i/52)/42
      const k=i*5,c=this.coefficients
      c[k]=.105*q*Math.sin(a);c[k+1]=.105*q*Math.cos(a)
      c[k+2]=.051*q*Math.sin(b);c[k+3]=.051*q*Math.cos(b)
      c[k+4]=-.064*Math.sin(79*u+53*v)-.043*Math.sin(129*v-34*u)
    }
  }
  get bytes(){return this.coefficients.byteLength}
  displacement(t:number) {
    const c=this.coefficients
    const a=TAU*t*2/8,b=TAU*t*3/8
    const ca=Math.cos(a),sa=Math.sin(a),cb=Math.cos(b),sb=Math.sin(b)
    return (j:number)=>{const k=j*5;return c[k]*ca-c[k+1]*sa+c[k+2]*cb+c[k+3]*sb+c[k+4]}
  }
  /** Exact piecewise linear interpolation on the original two triangles per cell. */
  sample(mesh:MeshData,x:number,z:number,t:number) {
    const u=Math.max(0,Math.min(50.999,(46+x)/92*51))
    const v=Math.max(0,Math.min(41.999,(z+6.55)/41*42))
    const j=Math.floor(v)*52+Math.floor(u),du=u%1,dv=v%1
    const d=this.displacement(t)
    const y=(index:number)=>mesh.positions[3*index+1]+d(index)
    const a=y(j),b=y(j+1),c=y(j+53),e=y(j+52)
    const dx=du>dv?b-a:c-e,dz=du>dv?c-b:e-a
    return {height:a+du*dx+dv*dz,dx:dx*51/92,dz:dz*42/41}
  }
  frame(src:MeshData,t:number){
    const delta=this.displacement(t),p=src.positions.slice()
    for(let j=0;j<this.count;j++){
      const dy=delta(j)
      p[3*j+1]+=dy;p[3*(j+this.count)+1]+=dy
    }
    return p
  }
}

/** Fresh indexed normals, no CPU crease expansion and no stale authored normals. */
export function surface(mesh:MeshData,positions:number[]):MeshData {
  const n=new Array<number>(positions.length).fill(0),indices=mesh.indices,p=positions
  for(let i=0;i<indices.length;i+=3){
    const a=3*indices[i],b=3*indices[i+1],c=3*indices[i+2]
    const x=p[b]-p[a],y=p[b+1]-p[a+1],z=p[b+2]-p[a+2]
    const xx=p[c]-p[a],yy=p[c+1]-p[a+1],zz=p[c+2]-p[a+2]
    const nx=y*zz-z*yy,ny=z*xx-x*zz,nz=x*yy-y*xx
    n[a]+=nx;n[a+1]+=ny;n[a+2]+=nz
    n[b]+=nx;n[b+1]+=ny;n[b+2]+=nz
    n[c]+=nx;n[c+1]+=ny;n[c+2]+=nz
  }
  for(let i=0;i<n.length;i+=3){
    const d=Math.sqrt(n[i]*n[i]+n[i+1]*n[i+1]+n[i+2]*n[i+2])
    if(d<1e-14){n[i]=0;n[i+1]=1;n[i+2]=0}
    else {n[i]/=d;n[i+1]/=d;n[i+2]/=d}
  }
  return {...mesh,positions,normals:n,metadata:{...mesh.metadata,dynamic_surface:true}}
}
