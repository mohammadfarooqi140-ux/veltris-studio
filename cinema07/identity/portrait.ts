/** Veltris 07 — Remy. Independent adult portrait for the harbour studies.
 * All dimensions in metres, prior to the continuous body map. +Z faces lens.
 * No head scan, external images, network asset or non-native geometry. */
import type { Vector as V } from '../../app/contracts'
import { sides, type Body } from '../../character05/anatomy'
import { bump as g, mix, type Row, type Factory, type Surface } from '../../character05/surfaces'

export interface Sculpt {
  jawWidth: number; tipProjection: number; cheekDepth: number
  hair: 'wave'|'crop'|'sweep'
}
const clamp=(x:number)=>Math.min(1,Math.max(0,x))
const ease=(lo:number,hi:number,p:number)=>{const a=clamp((p-lo)/(hi-lo));return a*a*(3-2*a)}
const steps=(n:number)=>Array.from({length:n},(_,i)=>[i,1,1] as Row)
function undercut(y:number,x:number){
  return g(y-1.559,.007)*g(x,.021)
}
/** Continuous mandibular, cheek and forehead surface. Higher sampling density
 * beside nose/eyes, tapered to ordinary scalp resolution at back of head.
 * Jaw and modiolus influence follow the bind surface, no sliding chin shell. */
export function sculpt(b:Body,make:Factory,o:Sculpt) {
  const {identity:i}=b.measures
  const skull=make('face','skin','head')
  const stations:Row[]=[
    [1.509,.012,.021,0,.054],[1.511,.024,.033,0,.051],
    [1.515,.033,.045,0,.047],[1.521,.043,.055,0,.042],
    [1.53,.053,.067,0,.032],[1.538,.06,.072,0,.025],
    [1.546,.061,.077,0,.019],[1.55,.062,.079,0,.018],
    [1.554,.063,.081,0,.017],[1.559,.064,.083,0,.016],
    [1.564,.065,.085,0,.015],[1.569,.066,.086,0,.014],
    [1.576,.068,.089,0,.012],[1.58,.069,.091,0,.011],
    [1.585,.071,.093,0,.01],[1.59,.073,.095,0,.009],
    [1.596,.075,.097,0,.008],[1.601,.076,.099,0,.007],
    [1.606,.077,.101,0,.005],[1.612,.077,.103,0,.004],
    [1.617,.077,.104,0,.003],[1.621,.076,.105,0,.002],
    [1.624,.076,.106,0,.001],[1.627,.076,.107],
    [1.631,.076,.107],[1.634,.076,.1075],
    [1.638,.077,.108],[1.643,.078,.109],
    [1.647,.079,.11],[1.654,.08,.11,0,-.001],
    [1.666,.081,.108,0,-.002],[1.678,.081,.107,0,-.004],
    [1.692,.079,.104,0,-.006],[1.707,.073,.097,0,-.008],
    [1.721,.064,.086,0,-.01],[1.733,.054,.073,0,-.011],
    [1.742,.038,.054,0,-.012],[1.748,.021,.032,0,-.013],
    [1.75,.006,.01,0,-.013]]
  skull.loft(stations,68,(_,alpha,j)=>{
    const a=alpha+.53*Math.cos(alpha)
    const [y,rx,rz,,z0=0]=stations[j]
    const q=Math.sin(a), f=ease(.16,.81,q)
    const x=rx*Math.cos(a)*(1+(.07*i+.065*o.jawWidth-.096)*g(y-1.539,.032))
    const u=Math.abs(x)
    let z=z0+rz*q
    // Slightly squared mandibular angle and chin, shallow mental crease.
    z+=f*(.004*g(y-1.528,.012)*g(x,.027)-.002*g(y-1.545,.004)*g(x,.023)
      +.005*g(u-.033,.018)*g(y-1.55,.037)-.0054*undercut(y,x))
    // Cheek pad, orbital rims and brow ridge. Sculpt a shallow almond socket,
    // easing into the temple instead of a full eyeball perched on top.
    const socket=g(u-.033,.018)*g(y-1.627,.012)
    z+=f*((.012+.003*o.cheekDepth+.002*i)*g(u-.047,.021)*g(y-1.605,.019)
      +.007*g(u-.048,.014)*g(y-1.628,.019)
      +.006*g(u-.035,.019)*g(y-1.644,.008)
      -.001*g(u-.034,.016)*g(y-1.616,.004))
    // Build up the socket along both lids so the sliding shells show only
    // their margins in front view instead of two entire spherical bulges.
    const orbitalDepth=.10005+.0045*g(Math.abs(y-1.627)-.0065,.0048)
      -.0043*((u-.033)/.014)**2+.002*g(y-1.616,.003)
    z=mix(z,orbitalDepth,f*ease(.12,.46,socket))
    // Dorsum, alar groove and philtrum. Short separate nose tip below
    // grows out of this plane to permit a genuine underside to the nostril.
    z+=f*(.009*g(x,.011)*g(y-1.614,.024)+.012*g(x,.011)*g(y-1.596,.014)
      -.0015*g(u-.019-.52*(1.589-y),.005)*g(y-1.576,.016)
      +.0024*g(u-.004,.003)*g(y-1.573,.008))
    return [x,y,z]
  })
  const nose=make('bridge','skin','head')
  const noseDepth=.005*i+.006*o.tipProjection
  nose.loft([[1.579,.003,.003,0,.112],[1.582,.007,.008,0,.113],
    [1.585,.012,.014,0,.112],[1.589,.014,.017,0,.112],
    [1.593,.013,.018,0,.112],[1.599,.011,.017,0,.111],
    [1.606,.01,.015,0,.108],[1.616,.009,.012,0,.105],
    [1.627,.008,.01,0,.102],[1.64,.007,.007,0,.1]],20,
    ([x,y,z])=>[x*(1-.09*i),y,z+noseDepth*g(y-1.594,.013)])
  const recess=make('features','shadow','head')
  const ear=make('auricle','ear','head')
  for(const side of sides){
    const d=side==='L'?1:-1
    const tip=noseDepth*.6
    nose.oval([.011*d,1.587,.11+tip],[.0072,.006,.009],12,7)
    recess.oval([.010*d,1.583,.116+tip],[.004,.0016,.0032],10,5,([x,y,z])=>[x,y+.24*(z-.116),z])
    ear.oval([d*.078,1.607,-.001],[.013,.032,.018],16,10,([x,y,z])=>[x+d*.095*(y-1.602),y,z-(y-1.607)*.24])
    recess.oval([d*.087,1.606,.0065],[.0031,.012,.0062],12,7)
    skull.sweep([[d*.084,1.586,.010],[d*.091,1.597,.011],[d*.093,1.609,.011],
      [d*.094,1.622,.006],[d*.091,1.633,-.003],[d*.083,1.637,-.007],
      [d*.078,1.631,-.01],[d*.075,1.623,-.006]],
      [.0018,.0025,.0032,.0034,.0035,.0036,.003,.002],1,8)
    ear.sweep([[d*.089,1.597,.01],[d*.091,1.607,.006],[d*.09,1.618,.006],
      [d*.087,1.622,.001]],[.0015,.0027,.0024,.0013],1,8)
    const globe=make('sclera'+side,'ivory','eye',side)
    globe.oval([d*.033,1.627,.09],[.014,.014,.014],24,14)
    // Thin spherical corneal patches follow eye rotation instead of flat disks.
    const lens=(p:Surface,r:number,h:number)=>p.loft(steps(6),24,(_,a,j)=>{
      const w=r*[1,.98,.91,.7,.38,.08][j]
      return [.033*d+w*Math.cos(a),1.627+w*Math.sin(a),.09+Math.sqrt(.014**2-w*w)+h*(j===0?-.2:1)]
    })
    lens(make('limbus'+side,'rim','eye',side),.00652,.00028)
    lens(make('iris'+side,'iris','eye',side),.00596,.00049)
    lens(make('pupil'+side,'pupil','eye',side),.00345,.00072)
    make('glint'+side,'glint','eye',side).oval([.033*d-.0024,1.6292,.10436],[.001,.001,.00052],9,5)
    // Different radial offsets avoid upper and lower lids z-fighting on blink.
    // Arc length comfortably closes past the lower lid under rig05's .77 rad blink.
    for(const upper of [true,false]){
      const lid=upper?make('lid'+side,'skin','lid',side):skull
      lid.loft(steps(19),16,(_,a,j)=>{
        const t=(j-9)/9, u=t*1.34, h=1-t*t
        const r=(upper?.01586:.0151)+.00054*Math.sin(a)
        const edge=(upper?.31:.245)*h+.016
        const l=(upper?1:-1)*mix(edge,upper?1.88:1.46,(1+Math.cos(a))/2)
        return [d*(.033+r*Math.sin(u)),1.627+r*Math.cos(u)*Math.sin(l)+.0007*t,
          .09+r*Math.cos(u)*Math.cos(l)]
      })
    }
    const lash=make('lash'+side,'rim','lid',side)
    const arc:V[]=Array.from({length:13},(_,j)=>{
      const t=(j-6)/6,u=t*.91,l=.31*(1-(u/1.34)**2)+.016
      return [d*(.033+.01613*Math.sin(u)),1.627+.01613*Math.cos(u)*Math.sin(l)+.00048*t,
        .09+.01613*Math.cos(u)*Math.cos(l)]
    })
    lash.sweep(arc,arc.map((_,i)=>.00022+.00055*Math.sin(Math.PI*i/12)),1.15,7)
    const lift=d>0?.001:0
    make('brow'+side,'hair','brow',side).sweep([[d*.012,1.644,.108],
      [d*.02,1.646,.108],[d*.032,1.649+lift,.104],[d*.043,1.650+lift,.096],
      [d*.051,1.647,.087],[d*.058,1.642,.076]],
      [.0018,.004,.0045,.0038,.0029,.0009],1,10)
  }
  // Three nested ribbons share corner falloff; the dark interior has a
  // moving lower edge, so opening the jaw reveals depth rather than a seam.
  function mouth(key:string,region:string,row:number) {
    const obj=make(key,row?'lip':'mouth',region)
    obj.loft(steps(25),12,(_,a,j)=>{
      const t=(j-12)/12,h=1-t*t,u=Math.abs(t)
      const line=1.559+.0006*u-.0003*t+.0002*g(u-.45,.28)
      const dz=.0987-.0043*t*t
      const lipW=row===1?.00248+.00094*g(u-.32,.20)-.00043*g(u,.15):.0031
      const r=row?lipW*h+.0006:.0031*h+.00043
      const x=t*.026
      return [x,line+(row?row*(r-.00057):0)+r*Math.sin(a),
        dz+((row?.0056:.0034)*h+.00152)*Math.cos(a)]
    })
    return obj
  }
  mouth('cupid','upperLip',1); mouth('lower','lowerLip',-1)
  // The rig's mixed 'lip' zone attaches upper/lower rows to their own bone.
  mouth('mouth','lip',0)
  if(b.measures.facialHair==='moustache'){
    const m=make('moustache','hair','upperLip')
    for(const d of [-1,1])m.sweep([[0,1.573,.106],[d*.01,1.574,.104],[d*.019,1.57,.102],
      [d*.028,1.561,.097],[d*.034,1.55,.09]],[.003,.006,.007,.005,.001],.83,9)
  }
  hair(make,o.hair)
}
function hair(make:Factory,style:Sculpt['hair']){
  const cap=make('curls','hair','head')
  const sheen=make('sunlocks','hairlight','head')
  const size=style==='crop'?.22:style==='sweep'?1.24:1,dir=style==='sweep'?-1:1
  // Fitted scalp; ports sit clear of the pinna. The lower ring is inside
  // the skull so the closing surface cannot slice the upper forehead.
  cap.loft(steps(17),40,(_,a,j)=>{
    const t=j/16,front=Math.sin(a),side=dir*Math.cos(a)
    const floor=1.632+.051*front+.005*Math.sin(a*6+.3)*size
    const y=mix(floor,1.756+.009*size,Math.sin(t*1.535))
    const wave=.005*size*Math.sin(9*a+5*t)*Math.sin(Math.PI*t)
    const k=Math.sqrt(Math.max(.002,1-((y-1.65)/(.106+.009*size))**2))
    const radius=j===0?.87:1
    return [dir*(side*(.089+wave)*k*radius-.009*size*t),
      y,.002-.018*t+front*(.117+wave)*k*radius-.014*Math.max(0,-front)]
  })
  for(const d of [-1,1]){
    cap.sweep([[d*.074,1.655,.036],[d*.077,1.632,.033],[d*.076,1.617,.03],
      [d*.073,1.604,.031]],[.013,.01,.008,.0035],.9,9)
    for(let j=0;j<4;j++){
      const z=.037-.031*j
      const tuft=j===1?sheen:cap
      const x=.073-.003*j
      tuft.sweep([[d*(x-.007),1.692,z+.008],[d*(x+.003),1.666,z],
        [d*(x+.0035),1.645,z-.014],[d*(x-.001),1.624-.009*j,z-.028]],
        [.009,.014,.013,.004].map(r=>r*(.72+.28*size)),1.2,9)
    }
  }
  // Hand-placed variations in the lee of the crown and nape.
  for(let j=0;j<7;j++){
    const a=(j-3)*.348, q=Math.sin(a),c=Math.cos(a)
    const m=j===1||j===4?sheen:cap
    const tuft:V[]=[[.041*q,1.745,-.067*c],[.067*q-.006,1.717,-.094*c-.013],
      [.076*q,1.673,-.113*c-.007],[.078*q+.004,1.637,-.123*c-.005],
      [.072*q,1.6+.021*Math.abs(q),-.119*c-.006],[.06*q-.009,1.574+.019*Math.abs(q)+.004*Math.sin(j*2),-.105*c]]
    m.sweep(tuft,[.008,.016,.018,.019,.016,.005].map(r=>r*(.61+.39*size)),.8,10)
  }
  // Offset part, compressing waves, two longer locks curling over one temple.
  for(let j=0;j<8;j++){
    const v=j/7,z=.079-.021*j,r=(.65+.35*size)*(1+.135*Math.sin(j*2.7))
    const points:V[]=[
      [.051,1.682+.025*v,z-.01],[.037,1.702+.027*v+.012*size,z+.013],
      [.014,1.711+.022*v+.016*size,z+.02],[-.015,1.707+.022*v+.019*size,z+.022],
      [-.039,1.692+.022*v+.012*size,z+.012],[-.057,1.679+.02*v,z-.007],
      [-.07,1.655+.018*v,z-.025]]
    const lock=j===0||j===3?sheen:cap
    lock.sweep(points.map(([x,y,z],k)=>[dir*(x+.005*Math.sin(j+2*k)),y+.004*Math.sin(2*j+k*.6),z+.005*Math.cos(k*1.2+j)]),[.009,.016,.019,.021,.019,.012,.002].map(x=>x*r),1.18,12)
  }
  if(style!=='crop'){
    sheen.sweep([[dir*.055,1.679,.07],[dir*.021,1.709,.101],
      [dir*-.014,1.701,.108],[dir*-.042,1.681,.095],[dir*-.05,1.66,.085]],
      [.01,.012,.013,.008,.0015],.9,10)
  }
}