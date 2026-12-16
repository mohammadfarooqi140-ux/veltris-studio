import {tailor, type Command} from './marin';
import {harbourClips,pickupClip,stairClip} from './actions';
import type { V, Animation,Clip } from './runtime';
export * from './runtime';
export * from './authoring';
export {solveTwoLink,stairClip,pickupClip,harbourClips} from './actions';
export type {Command} from './marin';
export const quay:V=[-4.6,1.348,-9.8];
/** Build on an empty timeline. Additional tracks must be explicitly merged by caller. */
export function characterCommands(origin:V=[...quay],yaw=0):Command[] {
  return actor(origin,yaw,harbourClips());
}
function actor(origin:V,yaw:number,clips:Clip[]){
  const {commands,rig}=tailor(origin,yaw);
  const animation:Animation={version:1,active:clips[0].id,rigs:[rig],clips};
  commands.push({op:'set_animation',args:{animation}});
  return commands;
}
/** Interactive animation exercises with matching contact geometry in a new project. */
export function exerciseCommands(which:'stairs'|'pickup'|'walk'='walk'):Command[]{
  const clips=which==='stairs'?[stairClip()]:which==='pickup'?[pickupClip()]:harbourClips();
  const commands=actor([0,0,0],0,clips);
  const insert=(op:string,args:Command['args'])=>commands.splice(commands.length-1,0,{op,args});
  function box(id:string,position:V,size:V,material_id:string){
    insert('create_primitive',{id,primitive:'box',position,size,material_id});
  }
  insert('upsert_material',{id:'quay.stone',name:'Quay limestone',base_color:[.51,.42,.31,1],roughness:.86});
  box('practice.quay',[3,-.08,0],[12,.16,6],'quay.stone');
  if(which==='stairs'){
    for(let i=0;i<4;i++)box('riser.'+i,[.44+i*.4,.075*(i+1),0],[.4,.15*(i+1),1.5],'quay.stone');
  }
  if(which==='pickup'){
    box('counter',[.55,.471,.205],[.43,.942,.64],'fabric.pants');
    box('marin.parcel',[.421,1.017,.202],[.15,.15,.15],'fabric.sash');
    function handle(id:string,position:V,size:V){
      insert('create_primitive',{id:'parcel.'+id,parent_id:'marin.parcel',primitive:'box',position,size,material_id:'fabric.brass'});
    }
    handle('left',[.006,.113,-.052],[.012,.076,.012]);
    handle('right',[.006,.113,.052],[.012,.076,.012]);
    handle('grip',[.006,.152,0],[.018,.016,.116]);
  }
  const x=which==='stairs'?.8:which==='pickup'?.25:1.5;
  insert('create_camera',{id:'portrait',name:'Quay - action',position:[x+(which==='stairs'?-.79:1.6),1.44,which==='walk'?4.3:which==='stairs'?3.9:2.8],target:[x,which==='stairs'?1.14:1,0],fov:48});
  insert('create_light',{id:'key',name:'Daylight',type:'directional',position:[3,4,4],target:[0,0,0],intensity:2.1,color:[1,.91,.8]});
  return commands;
}
