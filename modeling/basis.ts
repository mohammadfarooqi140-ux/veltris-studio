/** Small double-precision local-space operations. No global state. */
import {ensure,only,record} from '../app/guard';
export type Vec=[number,number,number];
export type Pair=[number,number];
export type Axis='x'|'y'|'z';
export type Mesh={positions:number[],indices:number[],uvs?:number[],normals?:number[]};
export type Packed={positions:number[],indices:number[],uvs:number[],normals:number[]};
export const MAX_VERTICES=32000;
export function allowed(o:unknown,fields:string):void {
  ensure(record(o),'Expected an object'); only(o,fields.split(' '));
}
export function scalar(x:number,lo:number,hi:number,name:string):number {
  ensure(Number.isFinite(x)&&x>=lo&&x<=hi,name+' must be in ['+lo+', '+hi+']');return x;
}
export function integer(x:number,lo:number,hi:number,name:string):number {
  ensure(Number.isInteger(x),name+' must be an integer');return scalar(x,lo,hi,name);
}
export function vector(v:unknown,n=3):void {
  ensure(Array.isArray(v)&&v.length===n,'Expected finite tuple of length '+n);
  for(let i=0;i<n;i++) scalar(v[i],-1e5,1e5,'coordinate');
}
export function dim(axis:Axis='y'):number {const k=['x','y','z'].indexOf(axis);ensure(k>=0,'Expected axis x, y or z');return k;}
export function basis(k:number):Vec {return [+(k===0),+(k===1),+(k===2)];}
export function at(a:number[],i:number):Vec {return [a[i*3],a[i*3+1],a[i*3+2]];}
export function add(a:Vec,b:Vec):Vec {return [a[0]+b[0],a[1]+b[1],a[2]+b[2]];}
export function sub(a:Vec,b:Vec):Vec {return [a[0]-b[0],a[1]-b[1],a[2]-b[2]];}
export function scale(a:Vec,n:number):Vec {return [a[0]*n,a[1]*n,a[2]*n];}
export function dot(a:Vec,b:Vec):number {return a[0]*b[0]+a[1]*b[1]+a[2]*b[2];}
export function cross(a:Vec,b:Vec):Vec {return [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];}
export function length(a:Vec):number {return Math.sqrt(dot(a,a));}
export function unit(a:Vec):Vec {const n=length(a);ensure(n>1e-15&&Number.isFinite(n),'Degenerate normal, duplicate point or reversing tangent');return scale(a,1/n);}
export function bounds(p:number[]):[Vec,Vec] {
  const lo:Vec=[Infinity,Infinity,Infinity], hi:Vec=[-Infinity,-Infinity,-Infinity];
  for(let i=0;i<p.length;i++) {let k=i%3;lo[k]=Math.min(lo[k],p[i]);hi[k]=Math.max(hi[k],p[i]);}return [lo,hi];
}
export function checkMesh(m:Mesh,n=80000):void {
  ensure(m&&Array.isArray(m.positions)&&Array.isArray(m.indices),'Mesh requires positions and indices');
  const {positions:p,indices:i}=m;
  ensure(p.length>=9&&p.length%3===0&&p.length<=3*n&&i.length>=3&&i.length%3===0&&i.length<=9*n,'Mesh size or stride invalid');
  for(const x of p)scalar(x,-1e7,1e7,'position');
  for(const j of i)integer(j,0,p.length/3-1,'index');
}
/** Angle-weighted vertex normals ignore arbitrary diagonal choices on nearly planar areas. */
export function normals({positions:p,indices:i}:Mesh):number[] {
  const out=Array(p.length).fill(0);
  for(let j=0;j<i.length;j+=3){
    const a=at(p,i[j]), b=at(p,i[j+1]), c=at(p,i[j+2]), e=sub(b,a),f=sub(c,a),g=sub(c,b);
    const n=cross(e,f),s=length(n);
    ensure(s>1e-15&&s>Math.max(dot(e,e),dot(f,f),dot(g,g))*1e-12,'Degenerate face '+j/3);
    const angle0=Math.atan2(s,dot(e,f)),angle1=Math.atan2(s,-dot(g,e));
    for(let k=0;k<3;k++){
      const weight=(k===0?angle0:k===1?angle1:Math.PI-angle0-angle1)/s, start=i[j+k]*3;
      for(let l=0;l<3;l++)out[start+l]+=n[l]*weight;
    }
  }
  for(let j=0;j<p.length/3;j++) {const v=unit(at(out,j));for(let k=0;k<3;k++)out[j*3+k]=v[k];}
  return out;
}
export {ensure};
