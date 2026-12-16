/** CPU plate maths. All radiance operations are scene-linear until the final
 * display transform. Directions are right-handed, +Y up, metres throughout. */
import type {Vec3} from '../../viewport/contracts'
export type V=Vec3
export const tau=Math.PI*2,sat=(t:number)=>Math.max(0,Math.min(1,t))
export const mix=(a:number,b:number,t:number)=>a+(b-a)*t
export const ease=(lo:number,hi:number,t:number)=>{const u=sat((t-lo)/(hi-lo));return u*u*(3-2*u)}
export const blend=(a:V,b:V,t:number):V=>[mix(a[0],b[0],t),mix(a[1],b[1],t),mix(a[2],b[2],t)]
export const dot=([x,y,z]:V,[a,b,c]:V)=>x*a+y*b+z*c
export const scale=([x,y,z]:V,d:number):V=>[x*d,y*d,z*d]
export const sub=([x,y,z]:V,[a,b,c]:V):V=>[x-a,y-b,z-c]
export const add=([x,y,z]:V,[a,b,c]:V):V=>[x+a,y+b,z+c]
export const cross=([x,y,z]:V,[a,b,c]:V):V=>[y*c-z*b,z*a-x*c,x*b-y*a]
export function unit(v:V):V{
 const d=Math.sqrt(dot(v,v))
 if(!(d>1e-14&&Number.isFinite(d)))throw RangeError('Zero or invalid direction')
 return scale(v,1/d)
}
export function basis(direction:V,up:V=[0,1,0]){
 const forward=unit(direction),right=unit(cross(forward,up))
 return {right,up:cross(right,forward),forward}
}
export function dimensions(w:number,h:number){
 if(!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<=0||h<=0||w*h>8388608)throw RangeError('Invalid plate dimensions')
}
const lut=Uint8ClampedArray.from({length:16385},(_,i)=>255*(i<52?12.92*i/16384:1.055*(i/16384)**(1/2.4)-.055))
export const encode=(c:number)=>lut[Math.round(sat(c)*16384)]
export function writeRGB(a:Uint8Array,i:number,[r,g,b]:V){
 a[i]=encode(r);a[i+1]=encode(g);a[i+2]=encode(b);a[i+3]=255
}
function hash(h:number){
 h=Math.imul(h^(h>>>16),0x7feb352d);h=Math.imul(h^(h>>>15),0x846ca68b)
 return ((h^(h>>>16))>>>0)/4294967296
}
const H=0x521fabc1,K=0x31b876eb,M=0x2f317d95
function slice(i:number,u:number,v:number){
 return mix(mix(hash(i),hash(i+H),u),mix(hash(i+K),hash(i+K+H),u),v)
}
const curve=(d:number)=>d*d*(3-2*d)
export function noise(x:number,y:number,seed:number){
 const a=Math.floor(x),b=Math.floor(y)
 return slice(Math.imul(a,H)+Math.imul(b,K)+seed,curve(x-a),curve(y-b))
}
export function field(x:number,y:number,z:number,seed:number){
 const a=Math.floor(x),b=Math.floor(y),c=Math.floor(z)
 const i=Math.imul(a,H)+Math.imul(b,K)+Math.imul(c,M)+seed
 const u=curve(x-a),v=curve(y-b)
 return mix(slice(i,u,v),slice(i+M,u,v),curve(z-c))
}
