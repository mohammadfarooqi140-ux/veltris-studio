import type {Vector as V} from '../app/contracts';
import {round,type Body,type Part,type Side} from './anatomy';
export type Row=[number,number,number,number?,number?]; // y, radii x/z, offsets x/z
export const add=(a:V,b:V):V=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]];
export const sub=(a:V,b:V):V=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
export const mul=(a:V,v:number):V=>[a[0]*v,a[1]*v,a[2]*v];
export const dot=(a:V,b:V)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
export const cross=(a:V,b:V):V=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit=(v:V)=>mul(v,1/Math.hypot(...v));
export const mix=(a:number,b:number,w:number)=>a+(b-a)*w;
export const bump=(distance:number,radius:number)=>Math.exp(-((distance/radius)**2));
export const tau=2*Math.PI;
/** Closed native edit cages with consistent winding. All vertices share the same rig-space.
 * Compound components can contain separate shells (e.g. several buttons in a row).
 * UVs are normalized component coordinates, not an atlas; they intentionally repeat. */
export class Surface{
  v:V[]=[]; faces:number[][]=[]; uv:number[]=[];
  constructor(public body:Body,public key:string,public material:string,public region:string,public side?:Side){}
  private ringSet(count:number,n:number,sample:(j:number,a:number)=>V){
    const b=this.v.length, start=this.faces.length;
    for(let j=0;j<count;j++)for(let i=0;i<n;i++){
      const p=sample(j,tau*i/n);
      this.v.push(this.body.point(p,this.region));
      // A straight boundary flattens both fans onto UV lines. Bow the
      // chart ends outwards while leaving the midline and U intact. This
      // is a repeating paint chart, not a unique lightmap unwrap.
      const u=i/n, v=j/(count-1);
      this.uv.push(round(u),round(.5+(v-.5)*(1-.14*(2*u-1)**2)));
      if(j>0){
        const a=b+(j-1)*n+i,c=b+(j-1)*n+(i+1)%n;
        this.faces.push([a,a+n,c+n],[a,c+n,c]);
      }
    }
    const c=b+(count-1)*n;
    for(let i=1;i<n-1;i++)this.faces.push([b,b+i,b+i+1],[c,c+i+1,c+i]);
    let vol=0;
    for(let i=start;i<this.faces.length;i++){
      const [a,c,d]=this.faces[i];
      vol+=dot(sub(this.v[a],this.v[b]),cross(sub(this.v[c],this.v[b]),sub(this.v[d],this.v[b])));
    }
    if(!Number.isFinite(vol)||Math.abs(vol)<1e-12)throw Error('Empty surface: '+this.key);
    if(vol<0)for(let i=start;i<this.faces.length;i++)this.faces[i].reverse();
    return this;
  }
  loft(rows:Row[],n=16,warp?:(p:V,a:number,j:number)=>V){
    return this.ringSet(rows.length,n,(j,a)=>{
      const [y,rx,rz,x=0,z=0]=rows[j],p:V=[x+rx*Math.cos(a),y,z+rz*Math.sin(a)];
      return warp?warp(p,a,j):p;
    });
  }
  oval([x,y,z]:V,[rx,ry,rz]:V,n=10,rows=6,warp?:(p:V,a:number,j:number)=>V){
    return this.loft(Array.from({length:rows},(_,j)=>{
      const t=(j/(rows-1)-.5)*2.92;
      return [y+ry*Math.sin(t),rx*Math.cos(t),rz*Math.cos(t),x,z] as Row;
    }),n,warp);
  }
  /** Parallel-transported cross-sections for swept hair, welts, fingers, etc. */
  sweep(path:V[],radii:number[],aspect=1,n=8,hint:V=[0,0,1]){
    let normal=hint;
    const frames=path.map((p,i)=>{
      const tangent=unit(sub(path[Math.min(path.length-1,i+1)],path[Math.max(0,i-1)]));
      if(Math.abs(dot(tangent,normal))>.99)normal=Math.abs(tangent[1])<.9?[0,1,0]:[1,0,0];
      const across=unit(cross(tangent,normal));
      normal=unit(cross(across,tangent));
      return {across,normal};
    });
    return this.ringSet(path.length,n,(i,a)=>{
      const {across,normal}=frames[i],r=radii[i];
      return add(path[i],add(mul(across,r*Math.cos(a)),mul(normal,r*aspect*Math.sin(a))));
    });
  }
  finish():Part{
    const id=this.body.id+'.'+(this.key==='tail'?'':'geo.')+this.key;
    return {id,mesh_id:id+'.mesh',material_id:this.body.id+'.cloth.'+this.material,
      region:this.region,...(this.side?{side:this.side}:{}),positions:this.v.flat(),faces:this.faces,uvs:this.uv};
  }
}
export type Factory=(key:string,material:string,region:string,side?:Side)=>Surface;
