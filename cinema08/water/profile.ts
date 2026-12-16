/** Waterline half breadth for caller-selected, indexed triangle panels.
 * Metres, Y up, Z forward. Pass already transformed positions relative to
 * the keel centerline. Only faces crossing Y=0 count; a deck in the plane
 * is not a wetted face. No interpolation across gaps or hidden scene access. */
type Panel = {id:string;positions:ArrayLike<number>;indices:ArrayLike<number>}
export function measureWaterline(panels:readonly Panel[],selected:readonly string[],
                                 length:number,stations=121) {
 if(!Number.isFinite(length)||length<=0||!Number.isSafeInteger(stations)||stations<3||stations>481)
  throw RangeError('Expected positive finite length and 3 to 481 stations')
 const requested=new Set(selected)
 if(!requested.size||requested.size!==selected.length)throw Error('Select distinct panel IDs')
 const samples=Array<number>(stations).fill(0)
 const scale=(stations-1)/length,half=length/2
 if(!Number.isFinite(scale))throw RangeError('Invalid scale')
 const usedIds=new Set<string>()
 for(const {id,positions:p,indices:q} of panels){
  if(!requested.has(id))continue
  if(usedIds.has(id))throw Error('Ambiguous panel ID')
  usedIds.add(id)
  if(!q.length||q.length%3||!p.length||p.length%3)throw Error('Malformed triangle mesh')
  for(let k=0;k<q.length;k+=3){
   const edge:number[][]=[]
   for(let u=0;u<3;u++){
    const i=q[k+u],j=q[k+(u+1)%3]
    if(![i,j].every(v=>Number.isSafeInteger(v)&&v>=0&&v<p.length/3))
     throw RangeError('Index out of range')
    const a=i*3,b=j*3
    if(![p[a],p[a+1],p[a+2]].every(Number.isFinite))throw Error('Invalid vertex')
    if((p[a+1]>0)===(p[b+1]>0))continue
    const t=-p[a+1]/(p[b+1]-p[a+1])
    edge.push([p[a]+(p[b]-p[a])*t,p[a+2]+(p[b+2]-p[a+2])*t])
   }
   if(edge.length!==2)continue
   const [[x,z],[X,Z]]=edge.sort((a,b)=>a[1]-b[1])
   if(![x,z,X,Z].every(Number.isFinite))throw Error('Invalid intersection')
   if(Z<=z)continue
   const start=Math.max(0,Math.ceil((z+half)*scale-1e-10))
   const end=Math.min(stations-1,Math.floor((Z+half)*scale+1e-10))
   for(let s=start;s<=end;s++){
    const ratio=Math.max(0,Math.min(1,(s/scale-half-z)/(Z-z)))
    const width=Math.abs(x*(1-ratio)+X*ratio)
    if(!Number.isFinite(width))throw Error('Invalid width')
    samples[s]=Math.max(samples[s],width)
   }
  }
 }
 if(usedIds.size!==requested.size)throw Error('Panel not found')
 const used=samples.filter(v=>v>0).length
 if(!used)throw Error('No nonzero waterline found')
 return {samples,used,stations}
}
