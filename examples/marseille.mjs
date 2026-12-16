import {Composer,pose,palette} from './builder.mjs';
import {merchant} from './brig.mjs';
import {waterfront} from './waterfront.mjs';
import {housing,windows,houseHeight,floorKeys} from './houses.mjs';
import {toLinear} from '../materials/index.mjs';
import {f} from './forms.mjs';
export const marseilleManifest=Object.freeze({
  shutterMaterial:'shutters',shutter:'house.3.r2.shutters',building:'house.3.wall',
  addedWindows:'house.3.r4.glass',mast:'ship.main',crate:'crate.1.planks',
  camera:'camera.1.harbour',light:'sun',sentinel:'ship.hull'
});
export function marseilleCommands(){
  const b=new Composer();
  palette(b);merchant(b);waterfront(b);housing(b);
  for(const [id,name,eye,target,fov] of [
    ['camera.1.harbour','01 • Inner harbour',[19.8,9.6,30.8],[.35,6.55,-3],32],
    ['camera.2.quay','02 • Chandlery',[19.5,4.12,-6.74],[6,3.7,-10.45],51],
    ['camera.3.stern','03 • Stern & rigging',[-18.5,9.8,18.9],[-.8,6.6,-1.45],45],
    ['camera.4.facade','04 • Merchants’ quarter',[-5.1,7.85,-4.35],[-6.76,8,-13.21],75]
  ]) b.object('create_camera',id,name,null,pose(eye),{metadata:{fov,near:.07,far:200,target,active:id===marseilleManifest.camera}});
  b.object('create_light','sun','Sun • golden afternoon',null,pose([-21,31,22]),
    {metadata:{type:'directional',color:[1,.898,.77],intensity:2.48,target:[0,0,-3]}});
  return b.commands;
}
// Apply once to the unmodified fixture, inside a single core transaction. The
// glazed fourth storey reuses drawings from the first three; no mesh is copied.
export function marseilleEdits(){
  const b=new Composer(floorKeys),m=marseilleManifest;
  const move=(id,transform)=>b.command('transform_object',{id,transform});
  b.command('modify_material',{id:m.shutterMaterial,base_color:[...toLinear('#C34D34').map(f),1]});
  move(m.building,{scale:[1,houseHeight(4),1]});
  move('house.3.roof',{position:[0,houseHeight(4),0]});
  windows(b,3,4,'shutters');
  move(m.mast,{scale:[1,1.16,1]});
  b.command('assign_material',{id:m.crate,material_id:'strake'});
  move(m.camera,{position:[11.7,11.7,32.25]});
  move(m.light,{position:[28,18,13]});
  return b.commands;
}
