/** V1: bound a fracture to one board insert. World Y up, metres and seconds.
 * Randomness addressed by seed + feature, never by frame or output quality.
 * This is art-directable rigid motion against one deck, not a fracture solver. */
import type { Vec3, Transform } from '../../viewport/contracts'

export const substances = {
  timber:  { rows:4, cols:2, chip:.145, lift:1.95, restitution:.205, density:565,  delay:.058, dust:.65, rgb:[.405,.151,.041] },
  masonry: { rows:2, cols:4, chip:.270, lift:1.12, restitution:.125, density:2160, delay:.032, dust:.95, rgb:[.33,.286,.238] },
  firedClay:{rows:3, cols:5, chip:.320, lift:1.58, restitution:.285, density:1740, delay:.024, dust:.44, rgb:[.531,.129,.068] }
} as const

export type ImpactEdit = {
  variant?:'before'|'after', event?:number, seed?:number, material?:keyof typeof substances,
  /** Center of panel, optional physical deck and insert edits relative to panel. */
  center?:Vec3, floor?:number, span?:number, height?:number, depth?:number,
  region?:{offset:number,width:number}, energy?:number
}
export type XY = [number,number]
export type Cell = {id:string, row:number, col:number, fine:boolean, polygon:XY[], area:number,
                    pivot:Vec3, release:number, hit:number, rest:number, mass:number,
                    v:Vec3, bounces:[number,number], xRot:number, twist:number, slide:number}
export type DustCue = {id:string,time:number,position:Vec3,strength:number,kind:'fracture'|'contact'}
export type FracturePlan = {spec:Required<ImpactEdit>, fixed: {id:string,row:number,polygon:XY[]}[], cells:Cell[], area:number}
const g=9.80665
function check(ok:boolean,reason:string) { if (!ok) throw Error('impact08: '+reason) }
const between=(n:number,min:number,max:number)=>Number.isFinite(n)&&min<=n&&n<=max
const noise=(seed:number,key:number)=>{
  let i=(seed^Math.imul(0x9e3779b9,key+1))>>>0
  i=Math.imul(i^(i>>>16),0x7feb352d)
  i=Math.imul(i^(i>>>15),0x846ca68b)
  return ((i^(i>>>16))>>>0)/4294967296
}
export const mix=(a:number,b:number,k:number)=>a+(b-a)*k
export function area(poly:XY[]) {
  return .5*poly.reduce((sum,[x,y],i)=>{const q=poly[(i+1)%poly.length];return sum+x*q[1]-q[0]*y},0)
}
export function settings(edit:ImpactEdit={}): Required<ImpactEdit> {
  const variant=edit.variant??'after'
  const span=edit.span??1.46, height=edit.height??.32, depth=edit.depth??.08
  const region={...(edit.region??{offset:0,width:span*(variant==='before'?.31:.54)})}
  const center:Vec3=edit.center?[...edit.center]:[-2,.35,.6]
  const floor=edit.floor??0, seed=edit.seed??8131, event=edit.event??4.3
  const material=edit.material??'timber',energy=edit.energy??(variant==='before'?.61:1)
  check(['before','after'].includes(variant)&&Object.hasOwn(substances,material),'unknown variant or material')
  check(center.length===3&&center.every(Number.isFinite)&&Number.isFinite(floor),'invalid coordinates')
  check(between(span,.65,5)&&between(height,.12,.65)&&between(depth,.02,.14),'invalid insert dimensions')
  check(between(region.width,.15,.6*span)&&Math.abs(region.offset)+region.width*.56<=.39*span,'break too close to supports')
  check(between(center[1]-floor-height/2,.08,4),'panel must clear deck')
  check(between(energy,.3,1.6)&&Number.isInteger(seed)&&between(seed,-2147483648,4294967295)&&between(event,0,86400),'invalid motion inputs')
  return {variant,span,height,depth,region,center,floor,material,seed,event,energy}
}

/** Partition the *actual* panel. Coarse chips and fine corners tile it exactly;
 * static stubs remain attached outside the seeded jagged fracture. */
export function planImpact(edit:ImpactEdit={}):FracturePlan {
  const spec=settings(edit), {seed,material,event,span,height,depth,region,energy,floor,center}=spec
  const m=substances[material], {rows,cols}=m
  const fixed:FracturePlan['fixed']=[],cells:Cell[]=[]
  const half=span/2, cut=region.width/cols, rise=height/rows
  function node(i:number,j:number):XY {
    const x=region.offset-region.width/2+cut*i
    const wiggle=(noise(seed,16*j+i)-.5)*(i===0||i===cols?.18:.36)*cut
    return [x+wiggle,-height/2+j*rise]
  }
  for(let row=0;row<rows;row++){
    const a=node(0,row),b=node(0,row+1),c=node(cols,row),d=node(cols,row+1)
    fixed.push({id:'stubL'+row,row,polygon:[[-half,a[1]],a,b,[-half,b[1]]]},
               {id:'stubR'+row,row,polygon:[c,[half,c[1]],[half,d[1]],d]})
    for(let col=0;col<cols;col++){
      const ll=node(col,row), lr=node(col+1,row), ur=node(col+1,row+1), ul=node(col,row+1)
      const kk=120+(16*row+col)*16, r=(key:number)=>noise(seed,key+kk)
      const amount=m.chip*(.8+.4*r(0))
      const p:XY=[mix(ur[0],lr[0],amount*1.5),mix(ur[1],lr[1],amount*1.5)]
      const q:XY=[mix(ur[0],ul[0],amount),ur[1]]
      const shape:XY[][]=[[ll,lr,p,q,ul],[p,ur,q]]
      for(let k=0;k<2;k++){
        const fine=k===1, polygon=shape[k], areaM=area(polygon)
        check(areaM>1e-7,'invalid cell partition')
        const xs=polygon.map(v=>v[0]),ys=polygon.map(v=>v[1])
        const x=(Math.max(...xs)+Math.min(...xs))/2,y=(Math.max(...ys)+Math.min(...ys))/2
        const pivot:Vec3=[center[0]+x,center[1]+y,center[2]]
        const release=event+m.delay*(Math.abs((col+.5)/cols-.5)*1.7+.4*Math.abs((row+.5)/rows-.5)+.08*r(1))
        const vy=m.lift*Math.sqrt(energy)*(.77+.40*r(2+k)+(fine?.57:0))
        const fallSpeed=Math.sqrt(vy*vy+2*g*(pivot[1]-floor-depth*.5))
        const flight=(vy+fallSpeed)/g
        const bounces:[number,number]=[2*m.restitution*fallSpeed/g,2*m.restitution*m.restitution*fallSpeed/g]
        // Stagger the rows and fan chips across the deck. This is a directed launch,
        // not an inter-body impulse model. Friction decays over two rebounds.
        const arm=(col+.5)/cols-.5
        const xDistance=(fine?(.13*(r(4)-.5)+.095*arm):(.32*arm+.02*(r(5)-.5)))*Math.sqrt(energy)
        const zDistance=(.38+row*Math.max(.22,1.6*rise)+.057*r(6+k)+(fine?.85:.125*arm))*Math.sqrt(energy)
        const slide=.19+.08*r(8)
        const hit=release+flight, rest=hit+bounces[0]+bounces[1]
        cells.push({id:(fine?'splinter.':'block.')+row+'.'+col,row,col,fine,polygon,area:areaM,pivot,
          mass:areaM*depth*m.density,release,hit,rest,bounces,
          v:[xDistance/flight,vy,zDistance/flight],slide,
          twist:(2*r(10+k)-1)*(fine?1.39:Math.min(.216,.082/(cut+rise))),xRot:(fine?1:-1)*Math.PI/2})
      }
    }
  }
  return {spec,cells,fixed,area:cells.reduce((s,c)=>s+c.area,0)}
}

/** First impact is at the physical surface (not the centre of a shard). The
 * profile finishes tipping before touchdown. Deck rebounds are analytic. */
export function pose(spec:Required<ImpactEdit>,cell:Cell,t:number):Transform {
  const {pivot,v,bounces,slide,release,hit,rest}=cell
  const elapsed=Math.max(0,t-release),flight=hit-release
  const progress=Math.min(1,elapsed/(flight*.81))
  const ease=progress*progress*(3-2*progress)
  const spin=Math.min(1,Math.max(0,(elapsed/flight-.31)/.82))
  let distanceTime=Math.min(flight,elapsed)
  let y=pivot[1]+v[1]*elapsed-.5*g*elapsed*elapsed
  if(t>=hit) {
    const elapsedBounce=Math.min(t,rest)-hit
    const age=elapsedBounce<=bounces[0]?elapsedBounce:elapsedBounce-bounces[0]
    const duration=elapsedBounce<=bounces[0]?bounces[0]:bounces[1]
    y=spec.floor+spec.depth/2+(t>=rest?0:Math.max(0,.5*g*age*(duration-age)))
    distanceTime+=slide*elapsedBounce*(1-.5*elapsedBounce/(bounces[0]+bounces[1]))
  }
  return {position:[pivot[0]+v[0]*distanceTime,y,pivot[2]+v[2]*distanceTime],
          rotation:[cell.xRot*ease,0,cell.twist*spin*spin*(3-2*spin)],scale:[1,1,1]}
}
export function cues(plan:FracturePlan):DustCue[] {
  const {center,region,event,material,depth,floor,energy}=plan.spec
  const p=substances[material], strength=Math.min(1,p.dust*Math.sqrt(energy))
  const original:DustCue={id:'impact08.fracture',time:event,kind:'fracture',strength,
    position:[center[0]+region.offset,center[1],center[2]+depth/2+.01]}
  const contacts=plan.cells.filter(c=>!c.fine).sort((a,b)=>(b.mass*b.v[1])-(a.mass*a.v[1])).slice(0,3)
  return [original,...contacts.sort((a,b)=>a.hit-b.hit).map(c=>{
    const pos=pose(plan.spec,c,c.hit).position
    return {id:'impact08.contact.'+c.id,time:c.hit,kind:'contact' as const,
            strength:strength*.34,position:[pos[0],floor,pos[2]] as Vec3}
  })]
}
export const dustEvents=(edit:ImpactEdit={})=>cues(planImpact(edit))
