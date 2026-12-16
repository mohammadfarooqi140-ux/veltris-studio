/** Bounded deterministic CPU kernels. SI units, +Y up. No ambient I/O. */
import type {Vec3} from '../viewport/contracts'

export function finite(x:unknown,lo:number,hi:number,name='value'):number {
  if(typeof x!=='number'||!Number.isFinite(x)||x<lo||x>hi)throw new RangeError(name+' out of range')
  return x
}
export function vector(v:Vec3,limit=10000):Vec3 {
  if(!Array.isArray(v)||v.length!==3)throw new TypeError('Expected xyz')
  return [finite(v[0],-limit,limit),finite(v[1],-limit,limit),finite(v[2],-limit,limit)]
}
export interface Body {
  id:string
  center:Vec3
  velocity:Vec3
  half:Vec3
  inverseMass:number
  restitution:number
  friction:number
}
export interface Joint {a:string;b:string;length:number}
export interface Contact {a:string;b:string;normal:Vec3;impulse:number;depth:number}
export function body(id:string,center:Vec3,half:Vec3,mass=1,velocity:Vec3=[0,0,0]):Body{
  if(!id||id.length>128)throw new TypeError('Require a body ID')
  if(vector(half).some(x=>x<=0))throw new RangeError('Invalid extent')
  if(mass!==0)finite(mass,1e-3,1e6,'mass')
  return {id,center:vector(center),half:vector(half),velocity:vector(velocity,100),
    inverseMass:mass===0?0:1/mass,restitution:.18,friction:.51}
}
function collide(a:Body,b:Body):Contact|undefined {
  const w=a.inverseMass+b.inverseMass
  if(!w)return
  let axis=0,depth=Infinity
  for(let k=0;k<3;k++){
    const d=a.half[k]+b.half[k]-Math.abs(b.center[k]-a.center[k])
    if(d<0)return
    if(d<depth){axis=k;depth=d}
  }
  const s=b.center[axis]>=a.center[axis]?1:-1
  const normal:Vec3=[0,0,0]; normal[axis]=s
  a.center[axis]-=s*depth*a.inverseMass/w; b.center[axis]+=s*depth*b.inverseMass/w
  const speed=(b.velocity[axis]-a.velocity[axis])*s
  const impulse=speed<0?-(1+(speed<-.45?Math.min(a.restitution,b.restitution):0))*speed/w:0
  a.velocity[axis]-=s*impulse*a.inverseMass; b.velocity[axis]+=s*impulse*b.inverseMass
  // Friction opposes the tangential relative velocity, capped by Coulomb friction.
  const m=(axis+1)%3,n=(axis+2)%3
  const vt=Math.hypot(b.velocity[m]-a.velocity[m],b.velocity[n]-a.velocity[n])
  if(vt>1e-9){
    const f=Math.min(vt/w,impulse*Math.sqrt(a.friction*b.friction))/vt
    for(const k of [m,n]){
      const j=(b.velocity[k]-a.velocity[k])*f
      a.velocity[k]+=a.inverseMass*j;b.velocity[k]-=b.inverseMass*j
    }
  }
  return {a:a.id,b:b.id,normal,impulse,depth}
}

/** Translational box solver for small scenes. Mass 0 is static; no angular DOF or CCD. */
export function stepBoxes(bodies:Body[],dt:number,gravity=9.81,joints:Joint[]=[]):Contact[] {
  if(bodies.length>48||joints.length>96)throw new RangeError('Physics budget exceeded')
  finite(dt,1/1000,1/30,'step');finite(gravity,0,40,'gravity')
  const ids=new Map<string,Body>()
  for(const b of bodies){
    if(ids.has(b.id))throw new Error('Duplicate body')
    ids.set(b.id,b)
    vector(b.center);vector(b.velocity,1000)
    if(vector(b.half).some(n=>n<=0))throw new RangeError('Invalid box')
    finite(b.inverseMass,0,1000); finite(b.restitution,0,1);finite(b.friction,0,4)
  }
  const links=joints.map(j=>{
    const a=ids.get(j.a),b=ids.get(j.b)
    if(!a||!b||a===b||!(a.inverseMass+b.inverseMass))throw new Error('Invalid distance joint')
    return {a,b,rest:finite(j.length,.001,1000)}
  })
  for(const b of bodies)if(b.inverseMass){
    b.velocity[1]-=gravity*dt
    for(let k=0;k<3;k++)b.center[k]+=b.velocity[k]*dt
  }
  const contacts=new Map<string,Contact>()
  for(let i=0;i<4;i++){
    for(const {a,b,rest} of links){
      const axis:Vec3=[b.center[0]-a.center[0],b.center[1]-a.center[1],b.center[2]-a.center[2]]
      const d=Math.hypot(...axis),w=a.inverseMass+b.inverseMass
      if(d<1e-10){axis[0]=1;axis[1]=0;axis[2]=0}
      else for(let j=0;j<3;j++)axis[j]/=d
      const dv=axis.reduce((v,u,j)=>v+(b.velocity[j]-a.velocity[j])*u,0)
      for(let j=0;j<3;j++){
        a.center[j]+=axis[j]*(d-rest)*a.inverseMass/w
        b.center[j]-=axis[j]*(d-rest)*b.inverseMass/w
        a.velocity[j]+=axis[j]*dv*a.inverseMass/w
        b.velocity[j]-=axis[j]*dv*b.inverseMass/w
      }
    }
    for(let a=0;a<bodies.length;a++)for(let b=a+1;b<bodies.length;b++){
      const c=collide(bodies[a],bodies[b]);if(!c)continue
      const key=a+':'+b,prior=contacts.get(key)
      if(!prior||c.impulse>prior.impulse)contacts.set(key,c)
    }
  }
  return [...contacts.values()]
}

/** Gravity-wind Verlet chain with pinned endpoints, elastic edge projection and tapering drag. */
export class Cable {
  readonly x:Float64Array; private readonly old:Float64Array
  private readonly rest:Float64Array
  constructor(centers:ArrayLike<number>){
    if(centers.length<9||centers.length>3*128||centers.length%3)throw new RangeError('Cable resolution')
    this.x=Float64Array.from(centers,v=>finite(v,-1e4,1e4));this.old=this.x.slice()
    this.rest=new Float64Array(centers.length/3-1)
    for(let j=0;j<this.rest.length;j++){
      const i=j*3
      this.rest[j]=finite(Math.hypot(this.x[i]-this.x[i+3],this.x[i+1]-this.x[i+4],this.x[i+2]-this.x[i+5]),.0001,1000,'Cable edge')
    }
  }
  step(dt:number,wind:number,passes=6,gravity=9.81) {
    finite(dt,.001,1/24); finite(wind,-25,25); finite(passes,1,24); finite(gravity,0,40);if(!Number.isInteger(passes))throw RangeError('Integer passes required')
    const {x,old,rest}=this,n=x.length-3
    const drag=Math.exp(-2.9*dt)
    for(let i=3;i<n;i+=3)for(let k=0;k<3;k++){
      const here=x[i+k]
      x[i+k]+=(here-old[i+k])*drag+(k===1?-gravity:k===2?wind*.38:wind*.18)*dt*dt
      old[i+k]=here
    }
    for(let pass=0;pass<passes;pass++)for(let j=0;j<rest.length;j++){
      const e=pass%2?rest.length-j-1:j,i=e*3
      const dx=x[i+3]-x[i],dy=x[i+4]-x[i+1],dz=x[i+5]-x[i+2]
      const factor=(1-rest[e]/Math.sqrt(dx*dx+dy*dy+dz*dz+1e-20))*(i===0||i+3===n?1:.5)
      if(i>0){x[i]+=factor*dx;x[i+1]+=factor*dy;x[i+2]+=factor*dz}
      if(i+3<n){x[i+3]-=factor*dx;x[i+4]-=factor*dy;x[i+5]-=factor*dz}
    }
  }
}

/** Damped membrane: scalar offsets along a local normal, coupling N/S/E/W neighbours.
 * Not general 3D cloth. Perimeter pins keep attached trim and yards aligned. */
export class Membrane {
  readonly offset:Float64Array;private velocity:Float64Array
  private phase:Float64Array;private amplitude:Float64Array
  constructor(readonly cols:number,readonly rows:number,readonly flag:boolean) {
    if(!Number.isInteger(cols)||!Number.isInteger(rows)||cols<3||rows<3||cols*rows>1024)throw new RangeError('Membrane size')
    const n=cols*rows
    this.offset=new Float64Array(n);this.velocity=new Float64Array(n)
    this.phase=new Float64Array(n);this.amplitude=new Float64Array(n)
    for(let i=0;i<n;i++){
      const u=(i%cols)/(cols-1),v=Math.floor(i/cols)/(rows-1)
      this.phase[i]=(flag?8*u+1.7*v:4*u-2.5*v)
      this.amplitude[i]=flag?Math.pow(u,1.24):i%cols===0||i%cols===cols-1||v===0||v===1?0:Math.sin(Math.PI*u)*Math.sin(Math.PI*v)
    }
  }
  step(dt:number,t:number,wind:number,phase=0){
    finite(dt,.001,1/40);finite(t,-1000,1000);finite(wind,0,20);finite(phase,-1000,1000)
    const {offset:o,cols:w,rows:h,velocity:v,flag}=this
    const a=t*Math.PI*.25,p=a*(flag?13:4)+phase
    const strength=Math.tanh(wind*.14),k=flag?115:23,drag=Math.exp(-(flag?5.5:3.6)*dt)
    for(let i=0;i<o.length;i++){
      const amp=this.amplitude[i]; if(amp===0) continue
      const side=(o[i-1]+(i%w<w-1?o[i+1]:o[i])+(i>=w?o[i-w]:o[i])+(i<w*(h-1)?o[i+w]:o[i])-4*o[i])
      const gust=Math.sin(p-this.phase[i])+.25*Math.sin(2*p-2*this.phase[i]+a)
      const force=amp*strength*(flag?23*gust:6.9+9.2*gust)
      v[i]=drag*(v[i]+(force-k*o[i]+(flag?32:16)*side)*dt)
    }
    for(let i=0;i<o.length;i++)o[i]+=v[i]*dt
  }
}
