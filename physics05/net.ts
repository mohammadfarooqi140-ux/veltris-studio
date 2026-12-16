/** Bounded XPBD distance graph. Unit particle masses; stationary nodes weigh zero.
 * A compliance is scaled once by 1/h²; XPBD lambda resets once per substep. */
import {finite,vector} from '../simulation/mechanics'
import {corners,local,type V,wind05} from './fields'
type Edge={a:number;b:number;rest:number;compliance:number;lambda:number}
export class Net05 {
  readonly point:Float64Array
  readonly last:Float64Array
  readonly w:Uint8Array
  readonly links:Edge[]=[]
  constructor(p:V[],fixed:number[]){
    if(!p.length||p.length>512)throw RangeError('1..512 nodes')
    this.point=Float64Array.from(p.map(v=>vector(v)).flat())
    this.last=this.point.slice()
    this.w=new Uint8Array(p.length).fill(1)
    for(const i of fixed){this.index(i);this.w[i]=0}
  }
  private index(i:number){if(!Number.isInteger(i)||i<0||i>=this.w.length)throw RangeError('node ID')}
  join(i:number,j:number,compliance=1e-6,scale=1){
    this.index(i);this.index(j)
    if(this.links.length>=3072)throw RangeError('edge budget')
    const a=i*3,b=j*3,p=this.point
    const rest=Math.hypot(p[a]-p[b],p[a+1]-p[b+1],p[a+2]-p[b+2])*finite(scale,.2,2)
    if(rest<1e-6)throw RangeError('coincident endpoints')
    if(this.w[i]||this.w[j])this.links.push({a,b,rest,lambda:0,compliance:finite(compliance,0,2)})
  }
  pin(i:number,v:V){
    this.index(i)
    if(this.w[i])throw Error('not anchored')
    this.point.set(vector(v),i*3);this.last.set(v,3*i)
  }
  step(h:number,t:number,it:number,wind:number,kind:'sail'|'cord'|'sash'|'hair'|'soft',floor=-100){
    finite(h,1/360,1/30);finite(t,-120,120);finite(it,1,20);finite(wind,0,14);finite(floor,-1e3,1e3)
    const p=this.point,q=this.last,w=this.w,edges=this.links
    const drag=Math.exp(-h*(kind==='sail'?4.5:kind==='soft'?1.9:4))
    const a=kind==='sail'?.65:kind==='sash'?.21:kind==='cord'?.062:kind==='hair'?.28:0
    for(let i=0;i<w.length;i++)if(w[i]){
      const j=i*3,[x,y,z]=wind05(t,p[j],p[j+1],p[j+2],wind)
      for(let k=j;k<j+3;k++){
        const now=p[k]
        p[k]+=drag*(now-q[k]);q[k]=now
      }
      p[j]+=a*x*Math.abs(x)*h*h
      p[j+1]+=(a*y-9.81)*h*h
      p[j+2]+=(z*Math.abs(z)*a+(kind==='sash'?1.8:0))*h*h
    }
    for(let i=0;i<edges.length;i++)edges[i].lambda=0
    for(let pass=0;pass<it;pass++){
      for(let i=0;i<edges.length;i++){
        const e=edges[pass%2?edges.length-1-i:i],{a,b}=e
        const x=p[b]-p[a],y=p[b+1]-p[a+1],z=p[b+2]-p[a+2]
        const length=Math.sqrt(x*x+y*y+z*z);if(length<1e-10)continue
        const alpha=e.compliance/(h*h),u=w[a/3],v=w[b/3]
        const delta=(e.rest-length-alpha*e.lambda)/(u+v+alpha)
        e.lambda+=delta
        const s=u*delta/length,r=v*delta/length
        p[a]-=x*s;p[b]+=x*r;p[a+1]-=y*s;p[b+1]+=y*r;p[a+2]-=z*s;p[b+2]+=z*r
      }
      for(let i=0;i<w.length;i++)if(w[i]){
        const j=i*3
        if(p[j+1]<floor){
          p[j+1]=floor;q[j+1]=floor
          q[j]+=.32*(p[j]-q[j]);q[j+2]+=.32*(p[j+2]-q[j+2])
        }
        // Mattress constraint: do not intersect the mast centre plane.
        if(kind==='sail'&&p[j]<.072)p[j]=.072
        if(kind==='sash'&&p[j+2]<0)p[j+2]=0
      }
    }
  }
  maxError(){
    const p=this.point;let d=0
    for(const {a,b,rest} of this.links)d=Math.max(d,Math.abs(Math.hypot(p[a]-p[b],p[a+1]-p[b+1],p[a+2]-p[b+2])-rest))
    return d
  }
}
export function strand05(a:V,b:V,n=16,slack=.06,freeTip=false){
  if(!Number.isInteger(n)||n<2||n>100)throw RangeError('2..100 segments')
  finite(slack,0,.5)
  const points=Array.from({length:n+1},(_,i)=>{
    const s=i/n
    return [a[0]+s*(b[0]-a[0]),a[1]+s*(b[1]-a[1])-slack*4*s*(1-s),a[2]+s*(b[2]-a[2])] as V
  })
  const line=new Net05(points,freeTip?[0]:[0,n])
  for(let j=1;j<=n;j++){
    line.join(j-1,j,2e-7)
    if(j>1)line.join(j-2,j,3e-5)
  }
  return line
}
export function sail05(n=12){
  if(!Number.isInteger(n)||n<3||n>20)throw RangeError('sail tessellation')
  const [a,b,c]=corners.map(local),points:V[]=[],fixed:number[]=[],faces:number[][]=[],uvs:number[][]=[]
  const index=(u:number,v:number)=>v*(n+1)-(v-1)*v/2+u
  for(let v=0;v<=n;v++)for(let u=0;u+v<=n;u++){
    const i=index(u,v),m=u/n,r=v/n,l=1-m-r
    // Sheet remains slightly to starboard of the yard, clear of the mast.
    points.push([.10+4.3*l*m*r,l*a[1]+m*b[1]+r*c[1],l*a[2]+m*b[2]+r*c[2]])
    uvs.push([m,r])
    if(!v||!u||u+v===n)fixed.push(i)
    if(u+v<n){
      faces.push([i,i+1,index(u,v+1)])
      if(u+v<n-1)faces.push([i+1,index(u+1,v+1),index(u,v+1)])
    }
  }
  const fabric=new Net05(points,fixed)
  for(let v=0;v<=n;v++)for(let u=0;u+v<=n;u++){
    for(const [du,dv,c] of [[1,0,1e-5],[0,1,1e-5],[-1,1,1e-5],[2,0,1.2e-4],[0,2,1.2e-4],[-2,2,1.2e-4]]){
      if(u+du>=0&&u+v+du+dv<=n)fabric.join(index(u,v),index(u+du,v+dv),c)
    }
  }
  return {fabric,faces,uvs}
}
