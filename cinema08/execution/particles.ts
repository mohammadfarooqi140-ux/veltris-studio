import {checkFX,type FXContext,type FXLayer,type V3} from './contract'
import {clamp01,coverage,filteredNoise,lin,over,smooth} from './shader'
import {requireThat} from '../../cinema07/editorial/clock'
export {noise3,random01} from './noise'

/** Shared soft billboard kernel, one center/radius/color record per instance.
 * Supply stable nonnegative numeric IDs; radius in metres, RGB in sRGB bytes.
 * No persistent per-camera quad, material, mesh or engine entity allocation. */
export type Particle={id:number;position:V3;radius:number;opacity:number;velocity?:V3;color:V3}
export type ParticleStats={instances:number;culled:number;visible:number;fine:number;
 testedPixels:number;held:number;shaded:number}
type Projected={p:Particle;x:number;y:number;z:number;r:number;vx:number;vy:number;span:number;opacity:number}
function derivative(project:NonNullable<FXContext['project']>,p:V3,at:V3,r:number){
 // Perspective scale from local projection Jacobian. Median singular scale of
 // world basis handles roll, tilt and unusual aspect ratios.
 let xx=0,yy=0,xy=0
 for(let i=0;i<3;i++){
  const d:V3=[...p];d[i]+=r*.0625
  const b=project(d)
  if(!b)continue
  const x=16*(b[0]-at[0]),y=16*(b[1]-at[1]);xx+=x*x;yy+=y*y;xy+=x*y
 }
 return Math.sqrt(Math.max(0,(xx+yy-Math.hypot(xx-yy,2*xy))*.5))
}
function prepare(c:FXContext,p:Particle):Projected|undefined{
 const project=c.project!,b=project(p.position)
 if(!b||!b.every(Number.isFinite)||b[2]<=0||p.opacity<=0||p.radius<=0)return
 const [x,y,z]=b,r=derivative(project,p.position,b,p.radius)
 // Stable distance LOD. No random thinning or frame-number reseeding.
 const fade=smooth((r-.024)/.09),opacity=clamp01(p.opacity)*fade
 if(!opacity||!Number.isFinite(r))return
 let vx=0,vy=0
 if(p.velocity){
  const dt=.24/c.fps,v=p.velocity,[X,Y,Z]=p.position
  const a=project([X+v[0]*dt,Y+v[1]*dt,Z+v[2]*dt])
  if(a&&a.every(Number.isFinite)){
    const dx=a[0]-x,dy=a[1]-y,m=Math.min(1,(r*2+.8)/Math.max(1e-9,Math.hypot(dx,dy)))
    vx=dx*m;vy=dy*m
  }
 }
 const span=Math.max(.76,r)+.55+Math.hypot(vx,vy)
 if(x+span<0||y+span<0||x-span>=c.width||y-span>=c.height)return
 return {p,x,y,z,r,vx,vy,span,opacity}
}
const validV=(v:V3)=>v.length===3&&v.every(Number.isFinite)
export function particleLayer(c:FXContext,instances:readonly Particle[],id='spray',stats?:Partial<ParticleStats>):FXLayer{
 checkFX(c)
 requireThat(c.project&&instances.length<=65536,'projection required; at most 65,536 sprite instances')
 const n=c.width*c.height,s:ParticleStats={instances:instances.length,culled:0,visible:0,fine:0,testedPixels:0,held:0,shaded:0}
 const list:Projected[]=[],seen=new Set<number>()
 for(const p of instances){
  requireThat(Number.isSafeInteger(p.id)&&p.id>=0&&!seen.has(p.id)&&validV(p.position)&&validV(p.color)&&
   (!p.velocity||validV(p.velocity))&&Number.isFinite(p.opacity)&&Number.isFinite(p.radius),'invalid or duplicate sprite')
  seen.add(p.id)
  const b=prepare(c,p);if(b)list.push(b)
 }
 list.sort((a,b)=>b.z-a.z||a.p.id-b.p.id)
 s.visible=list.length;s.culled=instances.length-list.length
 const rgba=new Uint8Array(4*n),depth=new Float32Array(n).fill(Infinity),matte=new Uint8Array(n)
 for(const {p,x,y,z,r,vx,vy,span,opacity} of list){
  const left=Math.max(0,Math.floor(x-span)),right=Math.min(c.width,Math.ceil(x+span))
  const top=Math.max(0,Math.floor(y-span)),bottom=Math.min(c.height,Math.ceil(y+span))
  const premium=c.quality==='premium',detail=premium?smooth((r-.8)/2):0
  const len=Math.hypot(vx,vy),r0=Math.max(.76,r),weight=opacity/(1+1.24*len/r0)
  const [red,green,blue]=p.color.map(lin)
  if(detail>0)s.fine++
  for(let Y=top;Y<bottom;Y++)for(let X=left;X<right;X++){
   const k=Y*c.width+X;s.testedPixels++
   const gap=c.depth?c.depth[k]-z:Infinity
   if(!(gap>0)){s.held++;continue}
   const dx=X+.5-x,dy=Y+.5-y
   const along=Math.max(-1,Math.min(1,(dx*vx+dy*vy)/(len*len+1e-10)))
   const u=dx-vx*along,v=dy-vy*along,d=Math.sqrt(u*u+v*v)
   let a=weight*coverage(d,r)*smooth(gap/Math.max(.0005,p.radius*.45))
   if(a<.5/255)continue
   let light=1
   if(detail){
    const noise=filteredNoise(u/r,v/r,c.seconds*.5,c.seed^p.id,.55/r,3)
    light+=detail*(.2*noise-.16-.17*v/r-.1*u/r)
    a*=1+detail*(.16*noise-.1)
   }
   over(rgba,4*k,red*light,green*light,blue*light,clamp01(a))
   matte[k]=rgba[4*k+3];depth[k]=z;s.shaded++
  }
 }
 if(stats)Object.assign(stats,s)
 return {id,rgba,matte,depth}
}
