/** Recoverable analytic companion using a synthetic vessel. Run prepare once to generate a new fixture. */
import {readFileSync,writeFileSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {strict as assert} from 'node:assert'
import {createHash} from 'node:crypto'
import {lens} from '../../cinema07/camera/lens'
import {demoVessel} from './field'
const hash=(text:string)=>createHash('sha256').update(text).digest('hex')
const wind:[number,number,number]=[1.2,0,4.8],seed=1709
const lensAt=(view:'hull'|'rig')=>view==='hull'?
 lens('demo_camera',0,[16,5,25],[0,1.5,7],35):
 lens('demo_camera',0,[18,20,-14],[0,19,-3],27)
function maritimeReplay(){
 // Elliptic synthetic hull sampled in metres. This is an analytic test, not a scene or production-derived geometry.
 const stations=121
 const samples=Array.from({length:stations},(_,i)=>demoVessel.beam/2*Math.sqrt(1-((i-60)/60)**2))
 return {recipe:{version:'veltris.maritime/1',measurement:{samples,stations,used:samples.filter(x=>x>0).length},
    vessel:{...demoVessel,sections:samples},wind,seed,camera:{hull:lensAt('hull'),rig:lensAt('rig')},
    horizon:{seed}},dispose(){}}
}
import {seaState,westPier,type Vessel} from './field'
import {merchantRig} from '../execution/fabric'
const companion=join(import.meta.dir,'maritime-replay.json')
const source=['field.ts','index.ts','surface.ts','portable.ts','../../cinema07/camera/lens.ts','rig-holdout.ts','../execution/fabric.ts','../planet/horizon.ts']
const digests=()=>Object.fromEntries(source.map(path=>[path,hash(readFileSync(join(import.meta.dir,path),'utf8').replace(/^\uFEFF/,'').replace(/\r\n/g,'\n'))]))
function probes(vessel:Vessel){
 return [0,30,45,59,129,239].map(frame=>{
   const t=frame/30,state=seaState({time:t,wind,event:4.3,seed,premium:true,vessel,revision:1})
   const x=state.ox+state.beam(12)+.22,z=state.oz+12
   const location=state.buoyancy()
   return {frame,seconds:t,pose:frame===0?{position:[0,0,0],rotation:[0,0,0]}:location,
    shoulder:[x,z],sample:state.sample(x,z),wake:state.sample(state.ox+5,state.oz-26)}
 })
}
export function prepare(){
 const m=maritimeReplay()
 try{
  const data={...m.recipe,source:digests(),rigControls:merchantRig,stationary:{start:30,endExclusive:60,rate:[30,1],
    camera:'rig',locked:'ship root at rest; full rigid hierarchy and sky time 0',active:'5 panels, 10 trims, 2 flags, 6 running lines'},
   horizon:{...m.recipe.horizon,version:'veltris.coast/1',camera:'choose actual lens for view',seconds:'0 for rig or frame / 30 for hull',width:400,height:224},
   flood:{shore:westPier,event:[43,10],clock:'integer frame at activity FPS',coordinate:'Y up, wash +Z'},
   probes:probes(m.recipe.vessel)}
  const saved=JSON.stringify(data,null,2)+'\n'
  if(existsSync(companion))assert.equal(readFileSync(companion,'utf8'),saved,'companion exists but differs; preserve prior version and reauthor explicitly')
  else writeFileSync(companion,saved,{flag:'wx'})
 }finally{m.dispose()}
 return validate()
}
export function validate(){
 const text=readFileSync(companion,'utf8').replace(/\r\n/g,'\n'),d=JSON.parse(text)
 assert.equal(d.version,'veltris.maritime/1')
 assert.deepEqual(d.vessel,maritimeReplay().recipe.vessel)
 assert.deepEqual(d.source,digests())
 assert.deepEqual(d.camera.hull,lensAt('hull'));assert.deepEqual(d.camera.rig,lensAt('rig'))
 assert.equal(d.stationary.endExclusive-d.stationary.start,30)
 assert.deepEqual(d.rigControls,JSON.parse(JSON.stringify(merchantRig)))
 assert.equal(d.measurement.used,119)
 assert.equal(d.measurement.stations,121)
 assert.deepEqual(d.measurement.samples,d.vessel.sections)
 assert.equal(d.vessel.length,30);assert.equal(d.vessel.speed,1.65)
 assert.equal(d.seed,seed);assert.deepEqual(d.wind,wind)
 assert.deepEqual(d.flood.shore,westPier)
 // Scale-check the numerical reconstruction, not the host math library's final ULP.
 function compare(a:any,b:any){
  if(typeof a==='number'){assert(typeof b==='number'&&Math.abs(a-b)<1e-8);return}
  assert.deepEqual(Object.keys(a),Object.keys(b));for(const k of Object.keys(a))compare(a[k],b[k])
 }
 compare(d.probes,probes(d.vessel))
 return {companion,sha256:hash(text),probes:d.probes.length,charts:d.rigControls.panels.length,lines:d.rigControls.lines.length}
}
if(import.meta.main)console.log(Bun.argv[2]==='prepare'?prepare():validate())
