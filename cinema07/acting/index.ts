import type {Actor} from '../../rig05'
import type {Animation} from '../../animation/runtime'
import {act07,defaultBlocking,type Blocking07} from './motion'
import {buildLamp} from './prop'
export * from './motion'
export * from './prop'
/** Pass an unposed, rig05-compatible actor from bindSailor(makeActor07()).
 * Attach commands after actor.commands, then add camera/lighting tracks
 * and issue set_animation once. */
export function actingPlan(actor:Actor,edit:Partial<Blocking07>={}){
  const b={...defaultBlocking,...edit}
  const clip=act07(actor,b)
  const animation:Animation={version:1,active:clip.id,rigs:[actor.rig],clips:[clip]}
  return {commands:buildLamp(b),clip,animation}
}
