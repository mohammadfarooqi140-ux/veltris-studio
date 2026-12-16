import * as T from 'three'
import type {ScenePacket,Surface} from '../viewport/contracts'
export function stillLife():ScenePacket{
 const scene:ScenePacket={id:'ray',name:'Ray optics',revision:0,materials:[],objects:[],meshes:[]}
 function part(id:string,g:T.BufferGeometry,x:number,y:number,z:number,mat:Partial<Surface>,recipe?:any){
   scene.materials.push({id,name:id,base_color:[.35,.37,.39,1],roughness:.36,metallic:0,...mat,...(recipe?{recipe}:{})})
   scene.meshes.push({id,positions:Array.from(g.attributes.position.array),indices:Array.from(g.index!.array),normals:Array.from(g.attributes.normal.array),uvs:Array.from(g.attributes.uv.array)})
   scene.objects.push({id,name:id,kind:'mesh',mesh_id:id,material_id:id,transform:{position:[x,y,z],scale:[1,1,1],rotation:[0,0,0]}})
 }
 part('chrome',new T.SphereGeometry(.32,48,32),-.72,.32,0,{metallic:1,roughness:.18,base_color:[.79,.82,.9,1]})
 part('glass',new T.SphereGeometry(.38,64,40),0,.38,0,{roughness:.04,base_color:[.8,.8,.8,1]},{optics:{transmission:1,attenuationColor:[.6,.9,1],attenuationDistance:1}})
 part('ceramic',new T.SphereGeometry(.32,48,32),.72,.32,0,{roughness:.42,base_color:[.68,.075,.035,1]})
 part('inlay',new T.BoxGeometry(.19,.55,.12),0,.275,-.48,{base_color:[.8,.2,.02,1]})
 return scene
}
