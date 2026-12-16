import {strict as assert} from 'node:assert'
import type {Scene,Args} from '../app/contracts'
import {type Edit,type Turning,attributes,compileGeometry} from '../geometry04'
import {material,type Surface} from '../materials04'
import {auditUV,tileCharts} from './surface'
import type {Pair} from '../modeling/basis'

/** Optical crown profile in metres. Spherical sag, flat rear and a seated edge. */
export function crown(diameter=35.16,radius=32):Turning {
  assert(radius>diameter/2&&diameter>2)
  const edge=diameter/2-.19
  const profile:Pair[]=[[edge,0],[diameter/2,.19],[diameter/2,.48]]
  for(let j=0;j<18;j++){
    const r=edge*(1-j/18)
    profile.push([r,.68+Math.sqrt(radius**2-r**2)-Math.sqrt(radius**2-edge**2)])
  }
  return {shape:'turn',sides:96,profile:profile.map(([r,h])=>[r*.001,h*.001]),shade:{creaseAngle:.58}}
}
function thumbwheel(R:number,count:number):Turning {
  const local:Pair[]=[[R-.7,-2.50],[R-.2,-2.37],[R,-2],[R,2],[R-.2,2.37],[R-.7,2.50]]
  return {shape:'turn',sides:count*6,profile:local.map(([r,h])=>[r*.001,h*.001]),shade:{creaseAngle:.78},
    flutes:{count,depth:.00038}}
}

export function refine(scene:Scene):Edit[]{
  assert.equal(scene.meshes.length,239)
  const list:Edit[]=[]
  const add=(op:string,args:Args)=>list.push({op,args})
  function finish(s:Surface){
    add('upsert_material',material({dust:0,scratches:0,relief:0,wear:0,normal_strength:0,...s}) as unknown as Args)
  }
  finish({id:'glass.front',name:'Clear optical crown',kind:'lens',color:'#edfaff',ior:1.52,roughness:.025,
    optics:{transmission:1,clearcoat:0,attenuationColor:[.35,.63,1],attenuationDistance:.012,thickness:.0058}})
  finish({id:'iris.slate',name:'Nitrided blades',kind:'steel',color:'#4e687e',metallic:.44,roughness:.43,optics:{anisotropy:.12}})
  finish({id:'iris.pupil',name:'Optical black',kind:'rubber',color:'#090d18',ior:1.12,roughness:.68})
  finish({id:'dial.satin',name:'Rolled satin nickel',kind:'steel',color:'#b8c2ca',roughness:.44,metallic:.82,
    normal_strength:.12,relief:.075,optics:{anisotropy:.14}})
  finish({id:'chrome',name:'Polished nickel',kind:'chrome',color:'#cad4d8',roughness:.288,normal_strength:.12,relief:.06})
  finish({id:'gold',name:'Brushed champagne',kind:'brass',color:'#e9b655',roughness:.307,normal_strength:.11,relief:.075})
  finish({id:'black',name:'Barrel steel',kind:'steel',color:'#303b48',roughness:.38,metallic:.68,normal_strength:.10,relief:.1,optics:{anisotropy:.12}})
  finish({id:'enamel',name:'Marine pebbled hide',kind:'leather',color:'#127577',roughness:.42,normal_strength:.48,
    relief:.50,repeat:[1.4,1.4],optics:{clearcoat:.19,clearcoatRoughness:.32}})
  const wheels=[13,14,8]
  let missing=0,collapsed=0
  for(const o of scene.objects){
    if(!o.mesh_id)continue
    const m=scene.meshes.find(mesh=>mesh.id===o.mesh_id)!
    const issue=auditUV(m)
    missing+=Number(issue.missing);collapsed+=issue.collapsed
    const wheel=/^dial\.teeth\.([0-2])$/.exec(o.id)
    if(wheel||o.id==='optic.crown'){
      const j=Number(wheel?.[1])
      const recipe=wheel?thumbwheel(wheels[j],j===2?14:22):crown()
      add('upsert_mesh',{id:m.id,...attributes(compileGeometry(recipe))})
      add('update_object',{id:o.id,metadata:{...o.metadata,geometry04:recipe}})
      if(wheel)add('assign_material',{id:o.id,material_id:'dial.satin'})
    }else if(issue.missing||issue.collapsed){
      assert(!m.modifiers?.length&&!o.metadata.geometry04&&!o.locked,'Protect live recipes')
      add('upsert_mesh',{id:m.id,...tileCharts(m,o.id==='case.wrap'?.032:.025)})
    }
    if(o.id==='inner.stop')add('assign_material',{id:o.id,material_id:'iris.pupil'})
    if(o.id.startsWith('diaphragm.')&&Number(o.id.split('.')[1])%2===0)add('assign_material',{id:o.id,material_id:'iris.slate'})
  }
  assert.equal(missing,214)
  assert.equal(collapsed,2828)
  return list
}
