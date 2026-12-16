/** Analytic AA for registered, opaque, thin tubular meshes only.
 * Decode connected rings; project the transformed centre and radius. Stable sample positions,
 * no random dither, scene order or previous-frame dependence. No persistent scene mutation.
 */
import {Vector3,Matrix4,PerspectiveCamera} from 'three'
import type {Item} from '../../inspection/setup'
import type {Stage} from '../../viewport/stage'
import {check} from './contract'
type P={x:number;y:number;depth:number;radius:number}
export type Tube={id:string;a:P;b:P;rgb:number[]}
export type Filaments={objectIds:string[],floorPx?:number;maxPx?:number}
const linear=Array.from({length:256},(_,x)=>x<=10?x/3294.6:((x/255+.055)/1.055)**2.4)
function srgb(y:number){return Math.round(255*Math.max(0,Math.min(1,y<=.0031308?y*12.92:1.055*y**(1/2.4)-.055)))}
function sections(item:Item,camera:PerspectiveCamera,width:number,height:number,maxPx:number,rgb:number[]){
 const {g,node,id}=item, pos=g.attributes.position,tri=g.index!.array
 const view=new Matrix4().multiplyMatrices(camera.matrixWorldInverse,node.matrixWorld)
 const projected=camera.projectionMatrix.elements[5]*height*.5
 const scale=view.getMaxScaleOnAxis()
 function ring(start:number,n:number):P|null{
   const v=new Vector3(),p=new Vector3()
   for(let k=0;k<n;k++)v.add(p.fromBufferAttribute(pos,start+k))
   v.multiplyScalar(1/n)
   let r=0
   for(let k=0;k<n;k++)r+=v.distanceTo(p.fromBufferAttribute(pos,start+k))
   v.applyMatrix4(view)
   const depth=-v.z
   if(depth<=camera.near||depth>=camera.far)return null
   return {x:width/2+projected*v.x/depth,y:height/2-projected*v.y/depth,depth,radius:r*scale*projected/(depth*n)}
 }
 const tubes:Tube[]=[]
 let bodies=0
 for(let i=0,part=0;i+5<tri.length;){
   const first=tri[i],n=tri[i+5]-first
   if(n<3||n>32||tri[i+1]!==first+1||tri[i+2]!==first+n+1||i+n*6>tri.length||first+2*n>pos.count){i+=3;continue}
   let intact=true
   for(let j=0;j<n;j++){
     const b=i+6*j,k=first+j,l=first+(j+1)%n
     if(tri[b]!==k||tri[b+1]!==l||tri[b+2]!==l+n||tri[b+3]!==k||tri[b+4]!==l+n||tri[b+5]!==k+n){intact=false;break}
   }
   if(!intact){i+=3;continue}
   const a=ring(first,n),b=ring(first+n,n)
   if(!a||!b||2*Math.max(a.radius,b.radius)>maxPx)return []
   tubes.push({id:id+':'+part++,a,b,rgb})
   i+=6*n;bodies+=6*n
 }
 // Reject arbitrary polygon soups; two end caps per isolated cylinder are allowed.
 return bodies>=tri.length*.5?tubes:[]
}
export function prepareFilaments(stage:Stage,items:Item[],camera:PerspectiveCamera,width:number,height:number,opt:Filaments){
 const ids=new Set(opt.objectIds)
 const floor=opt.floorPx??.85,maxPx=opt.maxPx??2.5
 check(ids.size<=4096&&Number.isFinite(floor)&&floor>0&&floor<=1.5&&maxPx>=floor&&maxPx<=4,'bad filament style')
 const mask=new Set<number>(),tubes:Tube[]=[]
 const sun=stage.sun()
 for(const [i,item] of items.entries()){
   if(!ids.has(item.id))continue
   const m=stage.surfaces.get(item.material??'')
   if(!m||(m.base_color[3]??1)!==1)continue
   const colour=m.base_color.slice(0,3).map((v,c)=>v*(.32+.22*sun.intensity*sun.color.toArray()[c])+(m.emissive?.[c]??0))
   const lines=sections(item,camera,width,height,maxPx,colour)
   if(lines.length){mask.add(i);tubes.push(...lines)}
 }
 return {mask,tubes,floor}
}
/** 8 deterministic taps across the horizontal or vertical pixel, linear-light edge blending.
 * Frontmost sample wins at crossings. Visibility uses the underlying opaque depth map. */
export function compositeFilaments(rgba:Uint8Array,depth:Float32Array,width:number,height:number,tubes:Tube[],floor:number){
 const coverage=new Float32Array(width*height),distance=new Float32Array(width*height).fill(Infinity)
 const ink=new Uint32Array(width*height)
 let covered=0
 const projected:{id:string;a:number[];b:number[];widthPx:number;visible:number}[]=[]
 for(let i=0;i<tubes.length;i++){
   const {id,a,b}=tubes[i],dx=b.x-a.x,dy=b.y-a.y,L2=dx*dx+dy*dy
   if(L2<1e-8)continue
   const pad=Math.max(a.radius,b.radius,floor/2)+1
   const loX=Math.max(0,Math.floor(Math.min(a.x,b.x)-pad)),hiX=Math.min(width-1,Math.ceil(Math.max(a.x,b.x)+pad))
   const loY=Math.max(0,Math.floor(Math.min(a.y,b.y)-pad)),hiY=Math.min(height-1,Math.ceil(Math.max(a.y,b.y)+pad))
   if(loX>hiX||loY>hiY)continue
   const len=Math.sqrt(L2),sx=Math.abs(dx/len),sy=Math.abs(dy/len)
   for(let y=loY;y<=hiY;y++){
     let left=loX,right=hiX
     if(Math.abs(dy)>1){
       const cx=a.x+(y+.5-a.y)*dx/dy
       left=Math.max(left,Math.floor(cx-pad/sy))
       right=Math.min(right,Math.ceil(cx+pad/sy))
     }
     for(let x=left;x<=right;x++){
       const u=x+.5-a.x,v=y+.5-a.y,t=Math.max(0,Math.min(1,(u*dx+v*dy)/L2))
       const z=1/((1-t)/a.depth+t/b.depth),k=x+y*width
       if(z>depth[k]+.01)continue
       const diameter=2*((1-t)*a.radius+t*b.radius),r=Math.max(floor,diameter)*.5
       const d=Math.hypot(u-t*dx,v-t*dy)
       if(d>r+.71)continue
       let area=0
       if(t===0||t===1)area=Math.min(1,Math.max(0,.5+r-d))
       else{
         const major=Math.max(sx,sy),minor=Math.min(sx,sy)
         for(let tap=0;tap<8;tap++){
           const h=d+((tap+.5)/8-.5)*minor
           area+=Math.max(0,Math.min(.5,(r-h)/major)-Math.max(-.5,(-r-h)/major))*.125
         }
       }
       // Preserve some attenuation under the floor to avoid turning distant yarn into bars.
       area*=Math.min(1,Math.max(.54,diameter/floor))
       if(area<=0)continue
       if(coverage[k]===0)covered++
       if(z<distance[k]-.01||area>coverage[k]&&z<=distance[k]+.01){ink[k]=i;distance[k]=z}
       coverage[k]=Math.max(area,coverage[k])
     }
   }
   if(len<11)continue
   let start=-1,best=-1,longest=0
   const n=Math.ceil(len)
   for(let j=0;j<=n;j++){
     const t=j/n,x=a.x+t*dx,y=a.y+t*dy,z=1/((1-t)/a.depth+t/b.depth)
     const ok=x>=3&&y>=3&&x<width-3&&y<height-3&&z<=depth[Math.floor(y)*width+Math.floor(x)]+.01
     if(ok&&start<0)start=j
     if(!ok||j===n){
       if(start>=0&&j-start>longest){best=start;longest=j-start}
       start=-1
     }
   }
   if(longest>=10)projected.push({id,a:[a.x+dx*best/n,a.y+dy*best/n],
     b:[a.x+dx*(best+longest)/n,a.y+dy*(best+longest)/n],widthPx:a.radius+b.radius,visible:longest})
 }
 for(let i=0;i<coverage.length;i++){
   const a=coverage[i]
   if(!a)continue
   const out=i*4,src=tubes[ink[i]].rgb,base=rgba[out+3]/255,total=a+(1-a)*base
   for(let c=0;c<3;c++)rgba[out+c]=srgb((a*src[c]+(1-a)*base*linear[rgba[out+c]])/total)
   rgba[out+3]=Math.round(total*255)
   depth[i]=Math.min(depth[i],distance[i])
 }
 return {covered,projected}
}
