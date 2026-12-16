import type {Scene} from '../app/contracts';
import {guildBody,guild,type Edit,type GuildParams} from './building';
import {ornamentCommands} from '../materials/ornaments.mjs';
import {weatheredLimestone} from '../materials/masters.mjs';
export {windowCommands,type Edit,type GuildParams} from './building';
export function buildingCommands(scene:Scene,opts:GuildParams={}):Edit[]{
  const edits=guildBody(scene,opts);
  const crest=ornamentCommands({origin:[0,2.94,.18],parentId:guild,prefix:'living.crest'});
  return edits.concat(crest as Edit[]);
}
export function limestoneCommands(scene:Scene):Edit[]{
  const id=guild+'.wall',material_id='living.limestone';
  const shell=scene.objects.find(o=>o.id===id);
  if(!shell||shell.parent_id!==guild||shell.locked)throw Error('Missing or locked guild façade');
  if(shell.material_id===material_id)throw Error('Weathered limestone is already assigned');
  const commands:Edit[]=[];
  if(!scene.materials.some(m=>m.id===material_id))commands.push({op:'create_material',args:weatheredLimestone(material_id)});
  commands.push({op:'assign_material',args:{id,material_id}});
  return commands;
}
