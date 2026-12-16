/** THE HARBOUR \u2014 A LIVING WORLD
 * A pure plan of native edits. No filesystem, broker, private service or GUI.
 * Runtime sampling is derived from the immutable unposed native snapshot.
 */
import type {Scene,Args} from '../app/contracts'
import {animateScene,animationOf,type Animation} from '../animation/runtime'
import {makeSailor} from '../character05'
import {bindSailor,enhanceClip,expressionClip} from '../rig05'
import {harbourMotion} from '../motion05'
import {environmentCommands} from '../environment05'
import {physicsPlan05,applyPhysics05} from '../physics05'
import {harbour05 as h} from './contract'
export {harbour05} from './contract'
export type Edit05={op:string;args:Args}
export function makeHarbour05(opts:{detail?:'eco'|'full';seed?:number}={}) {
  if(!opts||Object.keys(opts).some(k=>!['detail','seed'].includes(k)))throw Error('Expected only detail and seed')
  const measurements:Record<string,number>={}
  const measured=<T>(name:string,fn:()=>T):T=>{
    const t=performance.now(),r=fn()
    measurements[name]=+(performance.now()-t).toFixed(3)
    return r
  }
  const district=measured('environmentMs',()=>environmentCommands({dynamicSea:true,detail:opts.detail??'eco',seed:opts.seed??1861}))
  const weather=measured('physicsPlanMs',()=>physicsPlan05())
  const body=measured('characterMs',()=>makeSailor())
  const actor=measured('rigMs',()=>bindSailor(body))
  const action=measured('motionBakeMs',()=>harbourMotion(actor))
  const clips=measured('secondaryMs',()=>[enhanceClip(actor,action.clip),expressionClip(actor)])
  const animation:Animation={version:1,active:clips[0].id,rigs:[actor.rig],clips}
  const cameras:Edit05[]=[
    {op:'create_camera',args:{id:'p05_establish',name:'Sainte Aube / afternoon tide',position:[-10,7,-17],target:[.8,2.72,2.0],fov:38}},
    {op:'create_camera',args:{id:'p05_hand',name:'Grip study',position:[1.51,1.52,2.3],target:[.12,1.03,.25],fov:42}},
    {op:'create_camera',args:{id:'p05_depart',name:'The handoff / across the slip',position:[-1.68,1.36,3.24],target:[.14,1.08,-.34],fov:38}},
    {op:'create_light',args:{id:'p05_sun',name:'Sun over the bay',type:'directional',position:[-11,18,13],target:[0,0,0],color:[1,.938,.831],intensity:2.55}},
  ]
  const commands:Edit05[]=[
    {op:'rename_scene',args:{name:h.title}},
    ...district,...actor.commands,...weather,...action.commands,...cameras,
    {op:'set_animation',args:{animation}}
  ].map(({op,args})=>({op,args}))
  const ids=new Set(commands.map(c=>c.args.id))
  for(const name of [h.actor.id,h.boat.id,h.cargo.id,h.cargo.table,h.action.camera])if(!ids.has(name))throw Error('Stage missing '+name)
  const bytes=Buffer.byteLength(JSON.stringify(commands))
  const animationBytes=Buffer.byteLength(JSON.stringify(animation))
  const keyCount=clips.flatMap(c=>c.tracks).reduce((s,t)=>s+t.keys.length,0)
  if(animationBytes>1572864||keyCount>24000)throw Error('Animation exceeds native budget '+JSON.stringify({animationBytes,keyCount}))
  return {commands,measurements,diagnostics:{bytes,count:commands.length,animationBytes,keyCount,bones:actor.rig.bones.length,skins:actor.rig.skins.length,clips:clips.map(c=>c.id)}}
}
/** A fresh wrapper is required: animateScene caches its last immutable pose. */
export function sampleHarbour05(source:Scene,t:number) {
  if(!Number.isFinite(t)||t<0||t>h.action.duration||!animationOf(source)?.clips.some(c=>c.id===h.action.id))
    throw RangeError('Expected integrated harbour scene and time in 0..8 seconds')
  const posed=animateScene(source,t,h.action.id)
  const sample:Scene={...posed,objects:[...posed.objects],meshes:[...posed.meshes]}
  applyPhysics05(sample,t)
  return sample
}
