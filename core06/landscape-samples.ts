import {landscapeCommands,type TerrainOptions,type LandscapeEdit} from './landscape';
import type {Vector} from '../app/contracts';
type View={at:Vector;to:Vector;fov:number;sun:Vector;color:Vector};
export const terrainExamples:[TerrainOptions,View][]=[
  [{id:'cap',shape:'coastal',seed:20476,width:52,depth:47,relief:10.3,roughness:.73,tolerance:.079,density:22,spacing:2.64,
    avoid:[{x:2,z:3,r:2.2},{x:1,z:-1,r:2.1}]},
  {at:[16.12,8.75,22.5],to:[-4.56,3.34,-7.79],fov:47,sun:[-20,24,8],color:[1,.839,.66]}],
  [{id:'basin',shape:'upland',seed:77483,width:49,depth:47,relief:13.2,roughness:.91,tolerance:.086,density:29,spacing:2.47,
    avoid:[{x:-3,z:3,r:2.4},{x:0,z:-1,r:2.5}]},
  {at:[-15.23,8.95,21.9],to:[2.8,4.05,-9.2],fov:43,sun:[-16,21,4],color:[.92,.87,.72]}],
];
export function sceneLandscape(o:TerrainOptions,v:View,old=false){
  const result=landscapeCommands(o,old);
  const add=(op:string,args:LandscapeEdit['args'])=>result.commands.push({op,args});
  add('create_light',{id:o.id+'_sun',name:'Directional afternoon sun',position:v.sun,
    metadata:{type:'directional',target:[0,0,0],intensity:2.45,color:v.color}});
  add('create_camera',{id:o.id+'_view',name:'Locked overview',position:v.at,
    metadata:{target:v.to,fov:v.fov,near:.12,far:132,active:true}});
  return result;
}
