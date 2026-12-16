import {ensure,Fault} from '../app/guard';
import type {Scene} from '../app/contracts';
import type {Edit} from './context';
import {barrelCommands} from './cooperage';

export type Recipe = {commands:Edit[],steps:string[],corrections?:string[],focus?:string,view?:'camera'};
const countOf=(s:string)=>({one:1,a:1,an:1,two:2,three:3,four:4,five:5,six:6,several:3} as Record<string,number>)[s]??Number(s);
export const recipeExamples=[
  'Add a historical building beside the harbour',
  'Replace the building plaster with weathered limestone',
  'Change the building to four windows',
  'Place three wooden barrels with metal hoops',
  'Increase wind to 9 m/s',
  'Animate a character walking across the harbour',
  'Reframe the harbour camera',
  'Move ship.main by 0 0.3 0',
  'Paint shutters #187c81',
];
// Finite English command patterns, never advertised as neural language understanding.
export async function procedural(scene:Scene,intent:string,iterations:number):Promise<Recipe>{
  const s=intent.toLowerCase().replace(/[’']/g,'').replace(/\s+/g,' ').trim().replace(/[.!]$/,'');
  let m=s.match(/^(?:create|make|add|place|position) (?:(one|a|two|three|four|five|six|several|[0-9]+) )?(?:wooden |wood |oak )?barrels?(?: with (?:iron|metal|steel) hoops)?(?: (?:on|beside) the (?:quay|harbou?r))?(?: without intersections)?$/);
  if(m){
    const p=barrelCommands(scene,countOf(m[1]??'one'),iterations);
    return {commands:p.commands,corrections:p.corrections,focus:p.group,
      steps:['Check native scene bounds and the cargo walkway.','Build chestnut staves, forged iron hoops and oak lids.','Place '+p.origins.length+' barrel(s) with separate transforms and shared geometry.']};
  }
  if(/^(?:create|add|build|place) (?:a |an )?(?:historical |historically appropriate |mediterranean |procedural |historic )?(?:building|guildhall|guild house|warehouse)(?: (?:beside|by|along|on|at) (?:the )?(?:quay|harbou?r|waterfront))?$/.test(s)){
    const {buildingCommands}=await import('../world/harbour');
    return {commands:buildingCommands(scene),focus:'living.guild',steps:['Inspect the existing quayside.','Fit a seeded guild house with editable architectural components.']};
  }
  if(/^(?:replace|change) (?:the )?(?:(?:building|buildings|guild|guildhall) )?(?:plaster|wall|facade) (?:with|to) (?:weathered )?limestone$/.test(s)){
    const {limestoneCommands}=await import('../world/harbour');
    return {commands:limestoneCommands(scene),focus:'living.guild',steps:['Resolve the generated guild wall, not other plaster users.','Assign a separate weathered limestone surface.']};
  }
  m=s.match(/^(?:set|change|give) (?:the number of windows (?:on |in )?)?(?:the )?(?:(?:building|guild|guildhall|facade) (?:to )?)?(two|three|four|[0-9]+) windows(?: per floor)?$/);
  if(m){
    const {windowCommands}=await import('../world/harbour');
    return {commands:windowCommands(scene,countOf(m[1])),focus:'living.guild',steps:['Read the guild construction record.','Respace the generated bays while retaining unrelated objects and edits.']};
  }
  m=s.match(/^(?:set|increase|raise|decrease|reduce) (?:the )?wind(?: strength)?(?: to ([0-9]+(?:\.[0-9]+)?)(?: ?m\/s| metres per second| meters per second)?)?(?: and update (?:affected )?sails)?$/);
  if(m){
    const w=scene.objects.find(o=>o.id==='weather.harbour');
    ensure(w,'Open the Living Harbour rig before changing its wind.','ai_missing');
    const wind=m[1]===undefined?Number(w.metadata.wind_mps??5)+(/^(?:decrease|reduce)/.test(s)?-2:2):Number(m[1]);
    ensure(wind>=0&&wind<=20,'Choose a wind speed from 0 to 20 metres per second.');
    return {commands:[{op:'update_object',args:{id:w.id,metadata:{wind_mps:wind}}}],steps:['Resolve the shared weather driver.','Set wind to '+wind+' m/s for its animated dependants.']};
  }
  if(/^(?:animate|make|add|create) (?:a |the )?(?:character|dockworker|sailor|man|marin)(?: walk(?:ing)?| to walk)(?: across (?:the )?(?:harbou?r|quay|dock))?$/.test(s)){
    const exists=scene.objects.some(o=>o.id==='marin');
    if(exists)return {commands:[{op:'set_animation_clip',args:{clip_id:'walk'}}],focus:'marin',steps:['Select Marin’s saved walking action.']};
    ensure(!scene.metadata?.animation,'An existing animation must be reconciled before adding a new rig.');
    const {characterCommands}=await import('../animation/index');
    return {commands:characterCommands(),focus:'marin',steps:['Fit a reusable articulated dockworker to the quay.','Bind and store the walking action in the native scene.']};
  }
  if(/^(?:reframe|adjust|change|modify) (?:the )?(?:harbou?r )?camera(?: composition)?$/.test(s)){
    const o=scene.objects.find(o=>o.id==='camera.1.harbour');
    ensure(o?.kind==='camera','Open a harbour with camera.1.harbour first.');
    return {commands:[{op:'update_object',args:{id:o.id,position:[15,10.9,28.5],target:[.5,6.1,-3.7],fov:38}}],
      view:'camera',steps:['Keep the current harbour camera identity.','Widen the field and lower its sightline toward the rigging and quay.']};
  }
  const move=intent.trim().match(/^move ([\w.:-]+) by ([+-]?[\d.]+)[ ,]+([+-]?[\d.]+)[ ,]+([+-]?[\d.]+)$/i);
  if(move){
    const o=scene.objects.find(o=>o.id===move[1]);
    ensure(o,'No scene object matches that stable ID.','ai_missing');
    const v=move.slice(2).map(Number);
    ensure(v.every(n=>Number.isFinite(n)&&Math.abs(n)<=1000),'Use finite metre offsets of at most 1000 per axis.');
    const position=o.transform.position.map((x,i)=>x+v[i]);
    return {commands:[{op:'transform_object',args:{id:o.id,position}}],focus:o.id,steps:['Apply local XYZ offsets to '+o.id+' in metres.']};
  }
  const tint=intent.trim().match(/^paint ([\w.:-]+) #(........|......)$/i);
  if(tint){
    const mat=scene.materials.find(m=>m.id===tint[1]);
    ensure(mat&&/^[a-f0-9]{6}(?:[a-f0-9]{2})?$/i.test(tint[2]),'Use a material ID and #RRGGBB color.');
    const c=tint[2].match(/../g)!.map((pair,i)=>{
      const v=parseInt(pair,16)/255;
      return i===3?v:v<=.04045?v/12.92:((v+.055)/1.055)**2.4;
    });
    if(c.length===3)c.push(mat.base_color[3]);
    return {commands:[{op:'modify_material',args:{id:mat.id,base_color:c}}],steps:['Change the shared '+mat.id+' tint for all its users.']};
  }
  throw new Fault('ai_unsupported','No offline rule matched. Use an example or submit bounded structured commands for review.');
}
