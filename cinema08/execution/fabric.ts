/** Portable geometric wind control. Rest meshes in metres, Y up. Instances
 * sample the ORIGINAL rest cage at absolute time; never integrate posed vertices.
 * Evaluating frame 0 with zero wind returns the bind shape exactly. */
import {integer,requireThat as assert} from '../../cinema07/editorial/clock'
import type {ScenePacket,MeshData,Vec3 as V} from '../../viewport/contracts'
import {random01,noise3} from './noise'
import {clamp01} from './shader'
export type Panel={id:string;kind:'canvas'|'flag';cols:number;rows:number;axis:V;travel:number;sewn?:{id:string;sides:number}[]}
export type Line={id:string;sides:number;pieces:number;sag:number}
export type Rig={schema:'veltris.wind/1';panels:Panel[];lines:Line[]}
const names=['fore','main','mizzen','jib','spanker']
export const merchantRig:Rig={
 schema:'veltris.wind/1',
 panels:[...names.map((key,i):Panel=>({
   id:'rig_flex_'+key+'_canvas',kind:'canvas',cols:[33,33,25,17,21][i],rows:i===3?27:17,
   axis:i<3?[.18,.044,1]:[1,.025,.105],travel:[.38,.43,.28,.25,.23][i],
   sewn:[{id:'rig_flex_'+key+'_boltrope',sides:5},{id:'rig_flex_'+key+'_stitch_broad',sides:4}]
 })),...['main','mizzen'].map((key,i):Panel=>({
   id:'rig_flex_'+key+'_flag_fly',kind:'flag',cols:19,rows:i?8:4,
   axis:[.936,0,-.34],travel:i?.205:.235
 }))],
 lines:names.slice(0,3).flatMap(key=>[
  {id:'rig_flex_'+key+'_lifts_lower',sides:5,pieces:2,sag:.048},
  {id:'rig_flex_'+key+'_braces_running',sides:5,pieces:2,sag:.082}
 ])
}
const {PI,sin,cos,hypot}=Math
const norm=(a:number,b:number,c:number)=>1/Math.max(hypot(a,b,c),1e-14)
const phaseFor=(seed:number,id:string)=>{
 let h=0
 for(let i=0;i<id.length;i++)h=Math.imul(h,31)+id.charCodeAt(i)|0
 return random01(seed,h,7)*2*PI
}
function update(g:MeshData,p:number[]):MeshData{
 const n=new Array<number>(p.length).fill(0),tri=g.indices,face=new Float64Array(tri.length)
 for(let t=0;t<tri.length;t+=3){
   const i=3*tri[t],j=3*tri[t+1],k=3*tri[t+2]
   const x=p[j]-p[i],y=p[j+1]-p[i+1],z=p[j+2]-p[i+2],a=p[k]-p[i],b=p[k+1]-p[i+1],c=p[k+2]-p[i+2]
   const u=y*c-z*b,v=z*a-x*c,w=x*b-y*a,d=norm(u,v,w)
   assert(d<1e12,'collapsed deformed face: '+g.id)
   face[t]=u*d;face[t+1]=v*d;face[t+2]=w*d
   for(let h=0;h<3;h++){const m=3*tri[t+h];n[m]+=u;n[m+1]+=v;n[m+2]+=w}
 }
 const normalize=(i:number)=>{
   const d=norm(n[i],n[i+1],n[i+2])
   n[i]*=d;n[i+1]*=d;n[i+2]*=d
 }
 for(let i=0;i<n.length;i+=3)normalize(i)
 // Closed canvas hems share both side and panel normals. Constrain the
 // average to face forward on these small returns too, without unsewing UVs.
 for(let pass=0;pass<8;pass++){
  let edits=0
  for(let t=0;t<tri.length;t+=3){
   const i=3*tri[t],j=3*tri[t+1],k=3*tri[t+2],x=face[t],y=face[t+1],z=face[t+2]
   const d=(x*(n[i]+n[j]+n[k])+y*(n[i+1]+n[j+1]+n[k+1])+z*(n[i+2]+n[j+2]+n[k+2]))/3
   if(d<.012){
     edits++
     for(let h=0;h<3;h++){
      const m=3*tri[t+h],c=.028-d
      n[m]+=x*c;n[m+1]+=y*c;n[m+2]+=z*c;normalize(m)
     }
   }
  }
  if(!edits)break
 }
 return {...g,positions:p,normals:n}
}
/** Every sewn ring has its own batch of rest points, centered on a specific
 * cage knot. Explicit distance guard rejects incompatible meshes, not silently
 * pinning to a random nearest location. Immutable rest geometry required. */
const maps=new WeakMap<MeshData,WeakMap<MeshData,Uint32Array>>()
function ringLinks(cage:MeshData,trim:MeshData,sides:number){
 let map=maps.get(cage)
 if(!map){map=new WeakMap();maps.set(cage,map)}
 const found=map.get(trim)
 if(found)return found
 const p=cage.positions,q=trim.positions,count=p.length/2,step=3*sides
 assert(q.length%step===0,'invalid seam rings: '+trim.id)
 const links=new Uint32Array(q.length/step)
 for(let i=0;i<q.length;i+=step){
   let x=0,y=0,z=0
   for(let j=i;j<i+step;j+=3){x+=q[j]/sides;y+=q[j+1]/sides;z+=q[j+2]/sides}
   let best=Infinity,k=-1
   for(let j=0;j<count;j+=3){
    const a=(p[j]+p[j+count])*.5-x,b=(p[j+1]+p[j+1+count])*.5-y,c=(p[j+2]+p[j+2+count])*.5-z
    const d=a*a+b*b+c*c
    if(d<best){best=d;k=j}
   }
   assert(best<.000001,'unmatched seam anchor on '+trim.id+': '+Math.sqrt(best)+' m')
   links[i/step]=k
 }
 map.set(trim,links);return links
}
function panel(g:MeshData,b:Panel,t:number,wind:V,seed:number){
 const p=g.positions,out=p.slice(),phase=phaseFor(seed,g.id),n=b.rows*b.cols*3,flag=b.kind==='flag'
 assert(n*2===p.length&&b.cols>1&&b.rows>1,'unexpected closed sheet layout: '+b.id)
 const speed=hypot(...wind),strength=clamp01(speed/5),theta=Math.atan2(wind[0],wind[2])
 const freq=(flag?5.95:2.35)*(.75+.25*strength)
 const [X,Y,Z]=b.axis
 const pressure=clamp01(.35+.65*Math.abs((X*wind[0]+Y*wind[1]+Z*wind[2])/Math.max(.001,speed)))
 const amplitude=b.travel*strength*(flag?1:pressure)
 for(let j=0;j<n;j+=3){
   const u=(j/3%b.cols)/(b.cols-1),v=Math.floor(j/3/b.cols)/(b.rows-1)
   if(u===0&&flag||!flag&&(v===0||v===1&&(u===0||u===1)))continue
   const x=p[j],y=p[j+1],z=p[j+2]
   // Advection in a shared moving field plus each panel's independent
   // phase. Not a deformation of the whole ship about a single pivot.
   const time=freq*t+phase-.08*z-.04*x
   const gust=2*noise3(.25*x-.14*wind[0]*t,.12*y,.24*z-.14*wind[2]*t,seed)-1
   const envelope=flag?u**1.12:sin(PI*v)*(.2+.8*sin(PI*u))+.19*v*v*sin(PI*u)
   const wave=flag?
    .81*sin(time-8.8*u+1.04*v)+.21*sin(1.41*time-13*u-1.7*v)+.38*gust:
    .68*sin(time-3.3*v-.99*u)+.24*sin(1.64*time-6.45*u+2.5*v)+.38*gust+.18*cos(theta)
   const lateral=amplitude*envelope*wave
   const sag=amplitude*envelope*(flag?.28:.08)*sin(time-5.3*u+v)
   for(let i=j;i<p.length;i+=n){
    out[i]+=X*lateral+wind[0]*sag*.037
    out[i+1]+=Y*lateral+sag
    out[i+2]+=Z*lateral+.08*wind[2]*sag
   }
 }
 // The unconstrained tip wave stretched the flag diagonals by >45% at a
 // particular phase. Relax warp, weft and bias edges while keeping both
 // sides at their original thickness. Hoist (u=0) is an infinite-mass pin.
 if(flag){
  const pull=(a:number,b0:number)=>{
   const i=3*a,j=3*b0,ia=+(a%b.cols!==0),ib=+(b0%b.cols!==0)
   if(!ia&&!ib)return
   const x=out[j]-out[i],y=out[j+1]-out[i+1],z=out[j+2]-out[i+2]
   const l=Math.max(1e-8,Math.sqrt(x*x+y*y+z*z))
   const A=p[j]-p[i],B=p[j+1]-p[i+1],C=p[j+2]-p[i+2]
   const shrink=(1-Math.sqrt(A*A+B*B+C*C)/l)/(ia+ib)
   out[i]+=ia*x*shrink;out[i+1]+=ia*y*shrink;out[i+2]+=ia*z*shrink
   out[j]-=ib*x*shrink;out[j+1]-=ib*y*shrink;out[j+2]-=ib*z*shrink
  }
  const K=b.rows*b.cols
  for(let pass=0;pass<18;pass++)for(let k=0;k<K;k++){
   const i=pass%2?K-1-k:k,w=b.cols
   if(i%w)pull(i-1,i)
   if(i>=w){
     pull(i-w,i)
     if(i%w){pull(i-w-1,i);pull(i-1,i-w)}
   }
  }
  for(let j=0;j<n;j++)out[j+n]=p[j+n]+(out[j]-p[j])
 }
 return update(g,out)
}
function line(g:MeshData,b:Line,t:number,wind:V,seed:number){
 const p=g.positions,q=p.slice(),step=b.sides*3,len=p.length/b.pieces
 assert(len%step===0&&len>=step*3,'bad tube layout '+g.id)
 const phase=phaseFor(seed,g.id),strength=clamp01(hypot(...wind)/5)
 for(let j=0;j<q.length;j+=step){
  const u=(j%len)/(len-step)
  if(u===0||u===1)continue
  const oscillate=2.8*t+phase+(j>=len?.8:0)-1.2*u
  const gust=.5+.5*sin(oscillate),lift=b.sag*strength*4*u*(1-u)
  // Stronger loads take up existing sag; free lengths drift across wind.
  for(let k=j;k<j+step;k+=3){
    q[k]+=lift*(.34*sin(oscillate)+wind[0]*.058)
    q[k+1]+=lift*(.43+.52*gust)
    q[k+2]+=lift*(.17*cos(oscillate)+wind[2]*.047)
  }
 }
 return update(g,q)
}
export function deformRig(scene:ScenePacket,t:number,wind:V,seed:number,rig:Rig=merchantRig):ScenePacket{
 assert(rig.schema==='veltris.wind/1'&&Number.isFinite(t)&&t>=0&&wind.every(Number.isFinite)&&hypot(...wind)<=64,'bad wind input')
 integer(seed,'seed',-2147483648,4294967295)
 if(!hypot(...wind))return {...scene}
 const src=new Map(scene.meshes.map(m=>[m.id,m])),changed=new Map<string,MeshData>()
 for(const b of rig.panels){
   const g=src.get(b.id)
   if(!g)continue
   const moved=panel(g,b,t,wind,seed)
   changed.set(g.id,moved)
   for(const s of b.sewn??[]){
     const trim=src.get(s.id)
     if(!trim)continue
     const links=ringLinks(g,trim,s.sides),q=trim.positions.slice()
     for(let j=0;j<q.length;j+=3){
       const k=links[Math.floor(j/(3*s.sides))]
       for(let i=0;i<3;i++)q[j+i]+=moved.positions[k+i]-g.positions[k+i]
     }
     changed.set(s.id,update(trim,q))
   }
 }
 for(const b of rig.lines){
  const g=src.get(b.id)
  if(g)changed.set(b.id,line(g,b,t,wind,seed))
 }
 return {...scene,meshes:scene.meshes.map(g=>changed.get(g.id)??g)}
}
