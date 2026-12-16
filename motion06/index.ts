/** Project 06 | Signal at the receiving bench
 * Reusable actor costume, skeletal cues and a swept-contact cargo demonstration.
 * Native commands only. Meters, seconds, Y up. No renderer required. */
import {makeSailor,bindNormals,resolveBody,type SailorOptions} from '../character05'
import {Surface} from '../character05/surfaces'
import {bindSailor,enhanceClip,face,tracks,fingers,type Actor,type Pose,type Face} from '../rig05'
import {bakeMotion,boardMesh} from '../motion05'
import {body,sweep05} from '../physics05/contact'
import {sampleTrack,type Animation,type Clip,type Track,type V} from '../animation/runtime'
import type {Args} from '../app/contracts'
type Edit={op:string;args:Args}
const zero:V=[0,0,0]
export const apparatus={start:1,duration:4,hz:120,rail:.84,z:.35,half:[.17,.15,.14] as V,
  dispatch:[-1.06,.99,.35] as V,receiving:[.11,.99,.35] as V,buffer:[1.30,1.02,.35] as V,bufferHalf:[.062,.18,.205] as V}
const brass:V=[.78,.47,.125]
export function makeSignaler(options:SailorOptions={}){
  const spec:SailorOptions={id:'riva',origin:[0,0,-.52],height:1.82,identity:-.55,build:.43,legRatio:1.02,
    shoulderWidth:1.055,hipWidth:1.025,facialHair:'none',muscles:{deltoid:.38,calf:.18},...options}
  if(spec.footwear==='bare')throw RangeError('Inspector requires leather shoes and matching visor')
  const person=makeSailor(spec),b=resolveBody(spec),{id}=person
  const strip=new Set(['tail','hoop','band','berretto','knot'])
  const remove=new Set(person.parts.filter(p=>strip.has(p.id.split('.').at(-1)!)).map(p=>p.id))
  const color:Record<string,[string,V]>={
    indigo:['Bottle green serge',[.025,.139,.126]],sash:['Oilskin belt',[.079,.035,.019]],
    neckcloth:['Ochre silk', [.73,.262,.04]], canvas:['Navy twill',[.038,.051,.08]],
    turnup:['Serge cuffs',[.06,.095,.137]],leather:['Cap visor and shoes',[.025,.016,.011]],
    piping:['Gold braid',brass], linen:['Ivory linen',[.87,.79,.61]],hair:['Dark auburn',[.091,.033,.017]]
  }
  const parts=person.parts.filter(p=>!remove.has(p.id))
  const commands:Edit[]=person.commands.filter(c=>!remove.has(c.args.id as string)).map(c=>{
    const key=String(c.args.id).split('.').at(-1)!
    const a={...c.args}
    if(c.op==='upsert_material'&&color[key]){
      a.name=color[key][0];a.base_color=[...color[key][1],1]
    }
    if(c.op==='create_mesh')a.name='Riva / '+key
    if(a.id===id){
      a.name='Alessio Riva / dock inspector'
      a.metadata={...(a.metadata as Args),identity:'Alessio Riva',generator:'motion06/signaler-1'}
    }
    return {op:c.op,args:a}
  })
  const crown=new Surface(b,'peaked','indigo','head').loft([
    [1.663,.089,.113,0,-.004],[1.686,.096,.122,0,-.004],[1.695,.103,.129,0,.003],
    [1.723,.115,.138,0,.008],[1.745,.116,.139,0,.009],[1.754,.11,.132,0,.009],
    [1.76,.083,.103,0,.006],[1.764,.042,.063,0,.004]
  ],32,([x,y,z])=>[x,y+.082*z,z])
  const visor=new Surface(b,'peak','leather','head').loft([
    [1.654,.081,.077,0,.089],[1.659,.094,.083,0,.089],[1.665,.094,.082,0,.089],[1.67,.084,.072,0,.087]
  ],28,([x,y,z])=>[x,y-.4*x*x-.065*(z-.09),z])
  const band=new Surface(b,'peakTrim','piping','head').loft([
    [1.673,.097,.123,0,-.003],[1.675,.0975,.124,0,-.003],[1.68,.098,.124,0,-.003],
    [1.682,.097,.123,0,-.003]
  ],32,([x,y,z])=>[x,y+.04*z,z])
  band.oval([0,1.719,.141],[.017,.017,.005],14)
  // Split button emblazoned with a raised rail symbol.
  const seal=new Surface(b,'crest','leather','head').sweep([
    [-.011,1.715,.144],[-.003,1.712,.146],[.011,1.726,.144]
  ],[.002,.0028,.002],.85,7)
  for(const g of [crown,visor,band,seal]){
    const p=g.finish()
    parts.push(p)
    commands.push({op:'create_mesh',args:{id:p.id,name:'Riva / '+g.key,parent_id:id,
      mesh_id:p.mesh_id,material_id:p.material_id,vertices:g.v,faces:p.faces,uvs:p.uvs,normals:bindNormals(p),metadata:{region:p.region,recipe:g.key}}})
  }
  return bindSailor({...person,parts,commands})
}
export type BenchParams={speed?:number,loadKg?:number,restitution?:number,friction?:number}
/** Driven once by a specified external impulse. The bodies stay on an
 * unrotated surface; CCD determines the collisions, not editorial poses.
 * Contact-time keys prevent interpolation across a velocity discontinuity. */
export function benchMotion({speed=2.53,loadKg=3.2,restitution=.79,friction=.075}:BenchParams={}){
  for(const [n,lo,hi] of [[speed,0,4],[loadKg,1.2,5],[restitution,0,.9],[friction,0,.6]])
    if(!Number.isFinite(n)||n<lo||n>hi)throw RangeError('Unsafe bench input')
  const {duration,hz,start,half,dispatch,receiving,buffer,bufferHalf,rail,z}=apparatus
  const a=body('amber',dispatch,half,3,[speed,0,0]),b=body('blue',receiving,half,loadKg)
  const stop=body('fender',buffer,bufferHalf,0)
  const track=body('bench',[0,rail-.04,z],[1.47,.04,.25],0)
  a.restitution=b.restitution=restitution
  stop.restitution=.13
  a.friction=b.friction=track.friction=friction
  let bodies=[a,b,stop,track]
  const tracks:Track[]=[a,b].map(o=>({target:o.id,channel:'position',interpolation:'linear',keys:[{time:0,value:[...o.center]}]}))
  const contacts:{a:string;b:string;seconds:number;impulse:number;kineticBefore:number;kineticAfter:number}[]=[]
  let minGap=Infinity,maxDrift=0,minHeight=Infinity
  function key(t:number,points:V[]){
    for(const [i,tr] of tracks.entries()){
      const last=tr.keys.at(-1)!
      if(Math.abs(last.time-t)<1e-7){last.value=points[i];continue}
      tr.keys.push({time:t,value:points[i]})
    }
  }
  key(start,[a.center,b.center])
  const energy=(state:typeof bodies)=>state.filter(o=>o.inverseMass).reduce((e,o)=>e+.5*o.velocity[0]**2/o.inverseMass,0)
  const dt=1/hz
  for(let i=0;i<(duration-start)*hz;i++){
    const time=start+i*dt
    const step=sweep05(bodies,dt)
    for(const h of step.contacts){
      if(h.normal[0]===0)continue
      contacts.push({a:h.a,b:h.b,seconds:time+h.seconds,impulse:h.impulse,kineticBefore:energy(bodies),kineticAfter:energy(step.bodies)})
      // For x impacts inside a step, the complete remaining displacement
      // is the post-contact velocity integrated over the remaining time.
      key(time+h.seconds,step.bodies.slice(0,2).map(o=>[o.center[0]-o.velocity[0]*(dt-h.seconds),o.center[1],z]))
    }
    bodies=step.bodies
    const [p,q]=bodies.map(o=>o.center)
    minGap=Math.min(minGap,q[0]-p[0]-half[0]*2,buffer[0]-bufferHalf[0]-q[0]-half[0])
    maxDrift=Math.max(maxDrift,Math.abs(p[2]-z),Math.abs(q[2]-z))
    minHeight=Math.min(minHeight,p[1]-half[1]-rail,q[1]-half[1]-rail)
    if(p[0]-half[0]<-1.470001||q[0]+half[0]>1.470001||minHeight< -1e-6||minGap< -1e-6)
      throw RangeError('Trial escaped bounded bench; adjust parameters')
    if(i%2===1)key(time+dt,[p,q])
  }
  for(const t of tracks){
    t.keys=t.keys.filter(({value},i,all)=>i===0||i===all.length-1||value.some((x,j)=>x!==all[i-1].value[j]||x!==all[i+1].value[j]))
  }
  return {tracks,contacts,minGap,maxDrift,minHeight,final:bodies.slice(0,2),duration,hz,speed,loadKg,restitution,friction}
}
function signal(s:Actor):Clip{
  const idle=bakeMotion(s,'idle')
  // Acknowledgement, hand rises to hold, brisk release and a check to the
  // right. The two boots, pelvis counterweight and breathing use planted IK.
  const cues:[number,number,number,number,Face][]=[
    [0,0,0,-.24,{brow:.25}],[.21,.04,0,-.23,{blink:1}],
    [.37,.26,.12,-.28,{brow:.4}],[.69,.94,.14,-.33,{brow:.8,open:.26}],
    [.81,1,.18,-.29,{brow:.8,open:.27}],[.94,.98,.24,-.19,{brow:.62,open:.39}],
    [1.16,.45,.33,-.14,{open:.21}],[1.39,.24,.47,.03,{brow:-.18}],
    [1.66,.09,.5,.37,{brow:.33}],[1.87,.12,.37,.48,{blink:.93}],
    [1.98,.13,.2,.47,{brow:.6}],[2.24,.06,.13,.42,{smile:.65}],
    [2.64,.03,.05,.23,{smile:.81}],[2.97,.05,.13,.12,{smile:.72}],
    [3.17,.07,.22,.04,{smile:.55}],[3.46,.03,.07,-.13,{smile:.42}],
    [3.72,.01,.04,-.18,{blink:.9}],[4,0,0,-.24,{brow:.25}]
  ]
  const keys:[number,Pose][]=cues.map(([t,raise,down,turn,expression])=>{
    const pose:Pose={
      clavicleR:{rotation:[0,.08*raise,-.19*raise]},
      armR:{rotation:[-.08-.24*raise,-.08-.16*raise,-.105-1.71*raise]},
      elbowR:{rotation:[-.32-.24*raise,.18*raise,-.49*raise]},
      handR:{rotation:[.15*raise,.66*raise,-.05-.17*raise]},
      armL:{rotation:[.02+.1*raise,0,.114+.13*raise]},
      elbowL:{rotation:[-.21-.23*raise,0,0]},handL:{rotation:[0,0,-.025]},
      head:{rotation:[.055+.76*down,turn,.057*raise]},
      ...fingers(s,'R',.32-.3*raise),...fingers(s,'L',.26)
    }
    return [t,{...pose,...face(s,expression,pose)}]
  })
  const curves=tracks(s,keys)
  const base=idle.tracks.filter(k=>!curves.some(c=>c.target===k.target&&c.channel===k.channel)&&k.target!==s.id)
  return enhanceClip(s,{id:'signal',name:'Release and receive',duration:4,loop:false,tracks:[...base,...curves]})
}
export function signalPlan(options:BenchParams={}){
  const actor=makeSignaler(),action=signal(actor),bench=benchMotion(options)
  const commands:Edit[]=[{op:'rename_scene',args:{name:'Signal at the receiving bench'}},...actor.commands]
  const add=(op:string,args:Args)=>commands.push({op,args})
  const mat=(id:string,name:string,color:V,roughness=.6,metallic=0)=>add('upsert_material',{id,name,base_color:[...color,1],roughness,metallic})
  mat('oak','Oiled timber',[.268,.119,.044]);mat('steel','Blue steel',[.076,.12,.155],.38,.44)
  mat('sun','Signal enamel',[.9,.289,.025],.36);mat('sea','Sea blue enamel',[.014,.285,.48],.35)
  mat('cream','Ivory labels',[.95,.82,.534]);mat('trim','Antique brass',brass,.42,.65)
  mat('slate','Stone decking',[.158,.195,.22],.77)
  const box=(id:string,parent_id:string|null,position:V,size:V,material_id:string)=>{
    add('create_mesh',{id,mesh_id:id+'.mesh',...(parent_id?{parent_id}:{}),position,material_id,...boardMesh(size)})
  }
  const {dispatch,receiving,buffer,bufferHalf,rail,z}=apparatus
  for(const [id,p,paint,n] of [['amber',dispatch,'sun',1],['blue',receiving,'sea',2]] as const){
    add('create_object',{id,name:id+' transit case',kind:'group',position:p,metadata:{half:apparatus.half,massKg:n===1?3:bench.loadKg}})
    box(id+'.case',id,zero,[.34,.29,.267],paint)
    for(const d of [-1,1]){
      box(id+'.band'+d,id,[d*.124,0,0],[.026,.3,.28],'steel')
      box(id+'.stud'+d,id,[d*.124,.09,.142],[.018,.019,.004],'trim')
      box(id+'.foot'+d,id,[d*.081,-.145,0],[.038,.010,.184],'steel')
    }
    box(id+'.stamp',id,[0,.03,.135],[.125,.094,.004],'cream')
    for(let i=0;i<n;i++)box(id+'.id'+i,id,[(i-(n-1)/2)*.037,.03,.138],[.019,.056,.003],'steel')
  }
  box('bench',null,[0,rail-.04,z],[2.94,.08,.5],'oak')
  box('fender',null,buffer,bufferHalf.map(q=>2*q) as V,'steel')
  box('anvil',null,[1.397,.922,z],[.07,.164,.404],'trim')
  for(const d of [-1,1]){
    box('edge'+d,null,[0,rail-.03,z+.247*d],[2.94,.033,.016],'trim')
    box('stretcher'+d,null,[0,.69,z+.177*d],[2.51,.097,.053],'steel')
    for(const j of [-1,1])box('pier'+d+'_'+j,null,[1.217*d,.38,z+.171*j],[.094,.76,.092],'oak')
  }
  for(let j=-4;j<=3;j++)box('deck'+j,null,[0,-.04,j*.56],[8.4,.08,.56],'slate')
  add('create_camera',{id:'front06',name:'Dispatch',position:[.54,1.68,4.93],target:[0,1.00,.15],fov:29})
  add('create_camera',{id:'face06',name:'Signal',position:[-.48,1.74,1.14],target:[0,1.62,-.48],fov:20})
  add('create_camera',{id:'side06',name:'Exchange',position:[-1.2,2.24,2.68],target:[-.08,1.02,.25],fov:44})
  add('create_light',{id:'key06',name:'Workshop light',type:'directional',position:[-4,8,5],target:[0,0,0],color:[1,.93,.81],intensity:2.3})
  // Exporters resample smooth channels at their own rate (30 Hz in
  // the archive profile). Publish explicit 60 Hz controls and retain
  // director keys. Otherwise a fast signal drifts by several millimetres
  // between those samples despite perfect agreement at every key.
  const skeletal=action.tracks.map(tr=>{
    if(tr.interpolation!=='smooth')return tr
    const times=[...new Set([...tr.keys.map(k=>k.time),...Array.from({length:241},(_,i)=>i/60)])].sort((a,b)=>a-b)
    const all=times.map(time=>({time,value:sampleTrack(tr,time)}))
    return {...tr,interpolation:'linear' as const,
      keys:all.filter(({value},i)=>!i||i===all.length-1||value.some((x,j)=>x!==all[i-1].value[j]||x!==all[i+1].value[j]))}
  })
  const clip:Clip={...action,tracks:[...skeletal,...bench.tracks]}
  const animation:Animation={version:1,active:clip.id,rigs:[actor.rig],clips:[clip]}
  add('set_animation',{animation})
  return {commands,actor,clip,bench}
}
