/** Deterministic editable district, not the game. No I/O or implicit global scene mutation. */
import {Port, type V,type District,type Edit,type Tint,palette} from './core';
import type {Scene} from '../app/contracts';
import {arcade,fenestration} from './buildings';
import {barque} from './vessel';
import {publicWorks} from './quay';
import {belfry,coast} from './hinterland';
export {moorings} from './vessel';
export type {District,Edit};
export function environmentCommands(options:District={}):Edit[]{
 const c=new Port(options);
 publicWorks(c);
 barque(c);
 belfry(c);
 for(let j=0;j<c.p.bays;j++)arcade(c,j,j===4?[10.52,0,-11.75]:[4.304,0,2.85-j*4.8],-Math.PI/2);
 for(let k=0;k<(c.fine?4:2);k++)arcade(c,10+k,[4.833+k*4.8,.96,14.584],Math.PI,true);
 coast(c);
 return c.commands
}
export function observationCommands(options:District={}):Edit[]{
 const c=new Port(options),p=c.p;
 const angle=Math.PI*(p.hour-6)/12,window=Math.max(0,Math.sin(angle));
 const diffuse=p.weather==='overcast'?.89:p.weather==='haze'?1.46:2.24;
 c.add('create_light',{id:'p05_port_sun',name:'Gulf daylight',position:[20*Math.cos(angle),4+19*window,-8],
  metadata:{target:[0,0,0],type:'directional',color:[1,.69+.268*window,.446+.418*window],intensity:diffuse*(.41+.59*window)}});
 function view(id:string,name:string,position:V,target:V,fov:number){
  c.add('create_camera',{id:'p05_port_'+id,name,position,metadata:{fov,target,near:.045,far:260,active:id==='hero'}})
 }
 view('hero','Arrival by sea',[-13.295,4.262,-10.8],[.33,3.177,2.338],48);
 view('square','Customs square',[-.4,1.728,2.71],[1.8,3.441,13.448],56);
 view('loft','Chandler staircase',[4.694,1.48,2.816],[7.62,1.421,2.135],74);
 view('quay','At the bollard',[-1.789,1.42,-4.211],[-.66,1.417,.495],56);
 view('roof','Roofscape',[-11.72,12.56,3.011],[3.49,2.41,1.73],49);
 return c.commands
}
/** Select only generated tint slots. Changed paint, lock, reparented object or hand-edited material
 * is not reset by a later variation. Returns edits for native preview + expected_revision.
 * Each call derives ownership from saved lot metadata, not the original random seed. */
export function repaintLot(scene:Scene,lot:number,seed:number){
 if(!Number.isSafeInteger(lot)||lot<0||lot>99||!Number.isSafeInteger(seed)||seed<0||seed>0xffffffff)
    throw Error('Bad lot or unsigned seed');
 const host='p05_lot_'+lot,bay=scene.objects.find(o=>o.id===host);
 if(!bay||bay.metadata.author!=='sainte-aube/1'||bay.locked||bay.metadata.lot!==lot)throw Error('Unknown or protected bay');
 const commands:Edit[]=[],kept:string[]=[],available=new Map(scene.materials.map(m=>[m.id,m]));
 const next=fenestration(seed,lot),p=new Port();
 const override=new Set(Array.isArray(bay.metadata.preservedTint)?bay.metadata.preservedTint:[]);
 function update(part:string,old:unknown,paint:Tint){
  const obj=scene.objects.find(o=>o.id===host+'_'+part);
  if(!obj)return;
  const prior=available.get('p05_env_'+old),target='p05_env_'+paint;
  const isDefault=(t:unknown)=>{
   if(typeof t!=='string'||!Object.hasOwn(palette,t))return false;
   const m=available.get('p05_env_'+t);
   return m&&!m.embedded_base&&!m.master_base&&Math.abs(m.roughness-.81)<.00001&&m.metallic===0&&m.base_color[3]===1&&
     palette[t as Tint].every((v,i)=>Math.abs(v-m.base_color[i])<.00001)
  };
  if(override.has(obj.id)||obj.locked||obj.parent_id!==host||!prior||!isDefault(old)||obj.material_id!==prior.id
     ||
     available.has(target)&&!isDefault(paint)){kept.push(obj.id);return}
  if(!available.has(target))p.color(paint);
  if(target!==prior.id)commands.push({op:'assign_material',args:{id:obj.id,material_id:target}})
 }
 for(const part of ['envelope','front','gable'])update(part,bay.metadata.wash,next.wall);
 for(const part of ['shutters','shade0','sign'])update(part,bay.metadata.shutter,next.shutters);
 commands.push({op:'update_object',args:{id:host,metadata:{...bay.metadata,seed,preservedTint:kept,shutter:next.shutters,wash:next.wall}}});
 return {commands:p.commands.concat(commands),kept}
}
