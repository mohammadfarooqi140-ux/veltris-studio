/** Fast in-memory mesh packet adapter for unit tests. Production uses the native engine. */
import type {Entity,Scene,Vector as V} from '../app/contracts'
import {boat05,physicsPlan05,names05,ctl05} from './geometry'
import {pivot} from './fields'
export function harbourFixture05():Scene{
  const s:Scene={schema_version:1,id:'physics.test',name:'Test',revision:0,objects:[],meshes:[],materials:[],metadata:{}}
  function add(id:string,mesh_id:string|null=null,position:V=[0,0,0],parent_id:string|null=null):Entity{
    const obj={name:id,kind:mesh_id?'mesh':'group',id,mesh_id,material_id:null,parent_id,visible:true,locked:false,metadata:{},
      transform:{position,rotation:[0,0,0] as V,scale:[1,1,1] as V}}
    s.objects.push(obj)
    return obj
  }
  add(boat05,null,[...pivot])
  add(ctl05).metadata={wind_mps:5,vessel_mass_kg:4080}
  for(const cmd of physicsPlan05())if(cmd.op==='create_mesh'){
    const {id,mesh_id,parent_id,vertices,faces}=cmd.args
    add(id as string,mesh_id as string,[0,0,0],parent_id as string)
    const indices:number[]=[]
    for(const face of faces as number[][])for(let j=1;j<face.length-1;j++)indices.push(face[0],face[j],face[j+1])
    s.meshes.push({id:mesh_id as string,positions:(vertices as number[][]).flat(),indices,normals:[],uvs:[]})
  }
  add(names05.sash,'test.tail')
  s.meshes.push({id:'test.tail',positions:Array(396).fill(0),indices:[],normals:[],uvs:[]})
  return s
}
