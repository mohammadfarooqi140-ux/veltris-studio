import {createHash} from 'node:crypto'
import {checkFX,type FXContext,type FXLayer,type V3} from '../execution/contract'
import {type Field,clamp,ease,seaState} from './field'
const {min,max,sin,cos,abs,sqrt,round}=Math
const schema='veltris.coastal-surface/1'
const stride=9
export type Tile={key:string;cols:number;rows:number;data:Float32Array}
function keyFor(f:Field){return createHash('sha256').update(JSON.stringify([schema,f])).digest('hex')}
/** Continuous near patch and a geometrically spaced far skirt share edge vertices. */
function axis(center:number,radius:number,steps:number,tail:number){
 const result:number[]=[]
 for(let j=1;j<=steps;j++)result.push(radius*j/steps)
 let d=radius/steps
 while(result[result.length-1]<tail)result.push(result[result.length-1]+(d*=1.24))
 return [...result.map(v=>center-v).reverse(),center,...result.map(v=>center+v)]
}
export function bake(f:Field):Tile{
 const state=seaState(f),{shore:s,vessel:v,premium:p}=f
 const xs=s?axis(s.x,2,p?38:20,950):axis(state.ox,v?v.beam:9,p?60:32,950)
 const zs=s?axis(s.z-1.65,3.17,p?49:28,950).filter(z=>z<s.z+2.1):
   axis(state.oz-(v?v.length*.18:0),v?v.length*.83:19,p?124:64,950)
 const cols=xs.length,rows=zs.length,data=new Float32Array(cols*rows*stride)
 const at=(i:number,j:number)=>(i+j*cols)*stride
 const space=(a:number[],i:number)=>Math.max(a[Math.min(a.length-1,i+1)]-a[i],a[i]-a[Math.max(0,i-1)])
 for(let j=0;j<rows;j++)for(let i=0;i<cols;i++){
   const x=xs[i],z=zs[j],k=at(i,j),q=state.sample(x,z,max(space(xs,i),space(zs,j)))
   data[k]=x;data[k+1]=q.y;data[k+2]=z;data[k+3]=q.foam
   data[k+4]=q.contact;data[k+5]=q.wet;data[k+6]=q.opacity
 }
 for(let j=0;j<rows;j++)for(let i=0;i<cols;i++){
   const k=at(i,j)
   const a=at(max(0,i-1),j),b=at(min(cols-1,i+1),j),c=at(i,max(j-1,0)),d=at(i,min(rows-1,j+1))
   data[k+7]=(data[a+1]-data[b+1])/(data[b]-data[a])
   data[k+8]=(data[c+1]-data[d+1])/(data[d+2]-data[c+2])
 }
 return {key:keyFor(f),cols,rows,data}
}
/** Camera-independent, bounded edit cache. No simulation history, no JPEG round trip.
 * Consumers receive copies so edits or accidental mutation cannot corrupt later renders. */
export class WaterCache{
 private rows=new Map<string,Tile>()
 constructor(readonly maxTiles=3){if(!Number.isInteger(maxTiles)||maxTiles<1||maxTiles>8)throw Error('Water cache limit')}
 get(f:Field){
   const key=keyFor(f),old=this.rows.get(key),tile=old??bake(f)
   if(f.premium){
     if(old)this.rows.delete(key)
     this.rows.set(key,tile)
     if(this.rows.size>this.maxTiles)this.rows.delete(this.rows.keys().next().value!)
   }
   return {tile:{...tile,data:tile.data.slice()},reused:!!old,bytes:tile.data.byteLength}
 }
 clear(){this.rows.clear()}
}
const shared=new WaterCache(2)
export interface Reflection {rgba:Uint8Array;depth:Float32Array}
const byte=(x:number)=>round(max(0,min(255,x)))
/** Perspective-correct interpolation of all quantities including smooth normals.
 * Contact darkening, approximate Fresnel plus optional screen-space hull reflection.
 * Straight sRGB and linear positive view depth, per-pixel foam matte. */
export function waterSurface(c:FXContext,f:Field,reflection?:Reflection,cache=shared){
 checkFX(c)
 const {project:projector,width:w,height:h,seconds:t}=c,n=w*h
 if(!projector||f.time!==t)throw Error('Water requires matching clock and projection')
 if(reflection&&(reflection.rgba.length!==n*4||reflection.depth.length!==n))throw Error('Reflection size mismatch')
 const project=projector
 const {tile,reused,bytes}=cache.get(f),{cols,rows,data:d}=tile
 const start=performance.now(),p=new Float64Array(rows*cols*3)
 const rgba=new Uint8Array(4*n),depth=new Float32Array(n).fill(Infinity),matte=new Uint8Array(n)
 const eye=c.cameraPosition??[0,1.5,4],ship=!!f.vessel,premium=f.premium
 for(let i=0;i<rows*cols;i++){
   const k=i*stride,v=project([d[k],d[k+1],d[k+2]])
   if(v&&v[2]>0&&v.every(Number.isFinite)){p[i*3]=v[0];p[i*3+1]=v[1];p[i*3+2]=1/v[2]}
 }
 function draw(a:number,b:number,e:number){
   const i=a*3,j=b*3,k=e*3,ra=p[i+2],rb=p[j+2],rc=p[k+2]
   if(!(ra&&rb&&rc))return
   const A=a*stride,B=b*stride,C=e*stride
   if(!(d[A+6]||d[B+6]||d[C+6]))return
   const x0=p[i],y0=p[i+1],x1=p[j],y1=p[j+1],x2=p[k],y2=p[k+1]
   const xmin=max(0,Math.ceil(min(x0,x1,x2)-.5)),xmax=min(w-1,Math.floor(max(x0,x1,x2)-.5))
   const ymin=max(0,Math.ceil(min(y0,y1,y2)-.5)),ymax=min(h-1,Math.floor(max(y0,y1,y2)-.5))
   if(xmin>xmax||ymin>ymax)return
   const det=(x1-x0)*(y2-y0)-(y1-y0)*(x2-x0)
   if(abs(det)<1e-9)return
   const ux=(y2-y0)/det,uy=(x0-x2)/det,vx=(y0-y1)/det,vy=(x1-x0)/det
   for(let j0=ymin;j0<=ymax;j0++)for(let i0=xmin;i0<=xmax;i0++){
     const mx=i0+.5-x0,my=j0+.5-y0,u=mx*ux+my*uy,v=mx*vx+my*vy,l=1-u-v
     if(min(l,u,v)<-1e-7)continue
     const z=1/(l*ra+u*rb+v*rc),id=i0+w*j0
     if(z>=depth[id]||z>=(c.depth?.[id]??Infinity))continue
     const la=z*l*ra,lb=z*u*rb,lc=z*v*rc
     const at=(o:number)=>d[A+o]*la+d[B+o]*lb+d[C+o]*lc
     const alpha=byte(255*at(6))
     if(!alpha)continue
     const X=at(0),Y=at(1),Z=at(2),contact=at(4),wet=at(5),q=id*4
     const ex=eye[0]-X,ey=eye[1]-Y,ez=eye[2]-Z,L=sqrt(ex*ex+ey*ey+ez*ez)
     const ff=clamp(1-13*L/h),far=ease((L-22)/145)
     const detail=sin(10*Z+3*X-3.5*t+.22*sin(14*X+t))+.64*sin(16*X-8*Z-4*t)
     const capillary=ff*(premium?.048:.029)*(1-wet)
     const nx=at(7)+capillary*detail,nz=at(8)+capillary*cos(11*X+5*Z-3*t)
     const inv=1/sqrt(1+nx*nx+nz*nz)
     const facing=clamp((nx*ex+ey+nz*ez)*inv/max(.001,L))
     const fresnel=.034+.966*(1-facing)**5
     const foam=clamp(at(3)*(.95+.49*detail*ff+.14*sin(2.7*X+2.5*Z-t)))
     const glint=Math.pow(clamp((-.29*nx+1+.31*nz)*inv*.9216),68)*(.35+.65*ff)
     const reflectionWeight=clamp(.13+.6*fresnel+far*.53)
     const light=clamp(.58+.34*(nx*.6+nz)*inv+.1*detail*ff)
     let R=45+light*29,G=89+light*64,Blu=105+light*68
     if(ship){R=7+light*20;G=55+light*66;Blu=78+light*67}
     const contactShade=(1-.56*contact)*(1-.51*wet)
     R=(R+(170-R)*reflectionWeight)*contactShade
     G=(G+(194-G)*reflectionWeight)*contactShade
     Blu=(Blu+(205-Blu)*reflectionWeight)*contactShade
     if(reflection&&z<85&&contact+fresnel>.07){
       // Screen-space reflected ray sampled across a small roughness cone.
       const dx=2*facing*inv*nx-ex/L,dy=2*facing*inv-ey/L,dz=2*facing*inv*nz-ez/L
       for(const step of [1,2.8,5.2,8.9,13,19]){
         if(dy<.01)break
         const m=project([X+dx*step,Y+dy*step,Z+dz*step])
         if(!m||m[0]<0||m[1]<0||m[0]>=w||m[1]>=h)break
         const a0=Math.floor(m[0])+w*Math.floor(m[1]),ref=reflection.depth[a0]
         if(ref>m[2]+.31||ref<m[2]-max(.86,.39*step))continue
         const weight=(.22+.58*fresnel)*clamp(1-step/26)*reflection.rgba[a0*4+3]/255
         R+=(reflection.rgba[a0*4]-R)*weight
         G+=(reflection.rgba[a0*4+1]-G)*weight
         Blu+=(reflection.rgba[a0*4+2]-Blu)*weight
         break
       }
     }
     const spark=glint*98*(1-contact)*ff,white=clamp(foam*1.27)
     rgba[q]=byte((R+spark)*(1-white)+white*213)
     rgba[q+1]=byte((G+spark)*(1-white)+white*238)
     rgba[q+2]=byte((Blu+spark)*(1-white)+white*237)
     rgba[q+3]=alpha;depth[id]=z;matte[id]=byte(255*foam)
   }
 }
 for(let j=0;j<rows-1;j++)for(let i=0;i<cols-1;i++){
   const a=i+j*cols,b=a+1,g=a+cols,e=g+1
   draw(a,g,e);draw(a,e,b)
 }
 return {layer:{id:'water',rgba,depth,matte} satisfies FXLayer,key:tile.key,bytes,reused,triangles:2*(rows-1)*(cols-1),shadeMs:performance.now()-start}
}
