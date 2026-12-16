/** Stateless indexed samples: neither draw order nor worker assignment changes a particle. */
export function random01(seed:number,id:number,lane=0){
 let n=(seed^Math.imul(id,0x9e3779b1)^Math.imul(lane,0x85ebca77)^0x47c128b3)>>>0
 n=Math.imul(n^(n>>>16),0x7feb352d)
 n=Math.imul(n^(n>>>15),0x846ca68b)
 return ((n^(n>>>16))>>>0)/4294967296
}
const fade=(a:number)=>a*a*a*(10+a*(6*a-15))
const mix=(a:number,b:number,x:number)=>a+(b-a)*x
/** Quintic C2 value noise in [0,1]; use metres and continuous elapsed time, not a frame seed. */
export function noise3(x:number,y:number,z:number,seed=0){
 const X=Math.floor(x),Y=Math.floor(y),Z=Math.floor(z)
 const u=fade(x-X),v=fade(y-Y),w=fade(z-Z)
 const slice=(k:number)=>{
  const s=seed^Math.imul(k,0x27d4eb2d)
  return mix(mix(random01(s,X,Y),random01(s,X+1,Y),u),mix(random01(s,X,Y+1),random01(s,X+1,Y+1),u),v)
 }
 return mix(slice(Z),slice(Z+1),w)
}
