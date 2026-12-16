import {Forms} from '../examples/forms.mjs'
import type {Vec3} from '../viewport/contracts'
import {finite} from './mechanics'

export type SceneCommand={op:string;args:Record<string,unknown>}
export const QUAY=1.35,TOP=5.38,HOOK=1.72
export const WIND_ID='weather.harbour'
export function simulationCommands(windMps=5):SceneCommand[]{
  finite(windMps,0,20,'Wind speed')
  const commands:SceneCommand[]=[]
  const group=(id:string,name:string,position:Vec3,metadata:Record<string,unknown>={})=>{
    commands.push({op:'create_object',args:{id,name,kind:'group',position,metadata}})
  }
  const part=(parent_id:string,id:string,name:string,mat:string,g:Forms,position:Vec3=[0,0,0])=>{
    commands.push({op:'create_mesh',args:{id,name,parent_id,mesh_id:'mesh.'+id,material_id:mat,
      position,vertices:g.vertices,faces:g.faces,uvs:g.uvs}})
  }
  const linked=(id:string,name:string,mesh_id:string,material_id:string)=>
    commands.push({op:'create_object',args:{id,name,kind:'mesh',mesh_id,material_id,parent_id:'weather.case'}})
  group(WIND_ID,'Harbour • wind and tide',[0,0,0],{wind_mps:windMps,role:'harbour-weather',simulation_version:1})
  group('weather.case','Dock hoist • suspended case',[-3,QUAY,-7.35],{mass_kg:32,hoist_m:1.78})
  linked('weather.case.wood','Lifting case • planks','mesh.case','deck')
  linked('weather.case.frame','Lifting case • braces','mesh.brace','strake')
  const sling=new Forms()
  for(const a of [-1,1])for(const b of [-1,1]){
    const corner=[a*.53,1.14,b*.53]
    sling.beam([a*.53,1.07,b*.53],corner,.025,6)
      .beam(corner,[0,HOOK,0],.025,6)
  }
  part('weather.case','weather.sling','Braided lifting slings','cord',sling)
  group('weather.davit','Quayside timber derrick',[-3,QUAY,-7.35])
  part('weather.davit','weather.derrick','Timber jib and strut','oak',new Forms()
    .box([-1.12,2,0],[.22,4,.22],.02).box([-.54,4.12,0],[1.9,.20,.21],.016)
    .beam([-1.12,2.78,0],[-.32,4,0],.09,8))
  part('weather.davit','weather.hardware','Cast sockets and pulleys','iron',new Forms()
    .box([-1.12,.16,0],[.42,.32,.42],.055).beam([0,4.03,-.16],[0,4.03,.16],.17,14)
    .beam([-1.12,2.76,-.13],[-1.12,2.76,.13],.15,12))
  // Unit vertical cable stretches between the sheave centre and the sling junction.
  part('weather.davit','weather.cable','Reeling line','cord',new Forms().beam([0,0,0],[0,-1,0],.03,7),[0,TOP-QUAY,0])
  commands[commands.length-1].args.scale=[1,TOP-QUAY-HOOK,1]
  group('weather.buoy','Entrance buoy • red spar',[8.4,0,4],{mass_kg:39,draft_m:.32})
  part('weather.buoy','weather.buoy.float','Painted wooden float','rust',
    new Forms().sweep([-.43,-.15,.09,.35].map(y=>[0,y,0]),[.16,.37,.38,.18],18))
  part('weather.buoy','weather.buoy.band','Pale identification stripe','chalk',
    new Forms().sweep([[0,.03,0],[0,.09,0],[0,.16,0]],[.383,.388,.335],18))
  part('weather.buoy','weather.buoy.spar','Buoy spindle','iron',new Forms()
    .beam([0,-.56,0],[0,1.08,0],.035,10))
  part('weather.buoy','weather.buoy.marker','Spindle topmark','rust',
    new Forms().sweep([[0,.89,0],[0,1.24,0]],[.175,.022],14))
  for(const [id,name,position,target,fov] of [
    ['camera.weather.davit','Derrick • contact study',[1.95,4.15,-10.35],[-3.4,3.43,-7.4],51],
    ['camera.weather.buoy','Buoy • passing swell',[12.5,1.35,8.6],[8.25,.65,4.21],30],
    ['camera.weather.ensign','Ensign • cloth response',[-11.75,5.85,5.2],[-11.03,5.14,-1.65],25]
  ]){
    commands.push({op:'create_camera',args:{id,name,position,metadata:{target,fov,near:.06,far:200}}})
  }
  return commands
}
