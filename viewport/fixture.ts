// Repeatable lightweight geometry workload. This is not the Marseille scene.
import * as T from 'three'
import type {ViewObject,ScenePacket,Transform,Vec3} from './contracts'
const transform=(position:Vec3):Transform=>({position,scale:[1,1,1],rotation:[0,0,0]})
export function fixture(side=1):ScenePacket {
  const geom=new T.SphereGeometry(.44,16,12)
  const objects:ViewObject[]=[]
  for(let i=0;i<side;i++)for(let j=0;j<side;j++){
    const id='orb'+i+'_'+j
    objects.push({id,name:id,mesh_id:'sphere',kind:'mesh',material_id:(i+j)%2?'jade':'clay',
      transform:transform([i-(side-1)/2,side===1?0:Math.sin(i*j)*.45,j-(side-1)/2])})
  }
  return {
    id:'viewport-fixture-'+side,name:'Viewport fixture',revision:0,objects,
    meshes:[{id:'sphere',positions:Array.from(geom.attributes.position.array),
      indices:Array.from(geom.index!.array),normals:Array.from(geom.attributes.normal.array),uvs:Array.from(geom.attributes.uv.array)}],
    materials:[{id:'clay',name:'Clay',base_color:[.9,.12,.025,1],roughness:.9,preset:'terracotta'},
               {id:'jade',name:'Jade',base_color:[.03,.66,.5,1],roughness:.24,preset:'metal'}]
  }
}
