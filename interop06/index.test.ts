import {expect,test} from 'bun:test'
import type {Scene} from '../app/contracts'
import {encodeBaseColor} from '../materials/index.mjs'
import {gunzipSync} from 'node:zlib'
import {profile,exchange,wavefront,embeddedGltf,gzipGlb} from './index'
function planes(){
 const s:Scene={id:'pads',schema_version:1,name:'Pads',revision:1,materials:[],meshes:[],objects:[],metadata:{}}
 for(const [n,id] of ['sky','sea'].entries()){
   const positions:number[]=[],indices:number[]=[],uvs:number[]=[]
   for(let y=0;y<=8;y++)for(let x=0;x<=8;x++){
     positions.push(x/8,y/8,0);uvs.push(x/8,y/8)
     const k=9*y+x
     if(x<8&&y<8)indices.push(k,k+1,k+9,k+1,k+10,k+9)
   }
   const data=new Uint8Array(64).fill(255)
   data[0]=n*255
   s.materials.push({id,name:id,base_color:[1,1,1,1],metallic:0,roughness:.55,embedded_base:encodeBaseColor({width:4,height:4,data})})
   s.meshes.push({id,positions,indices,normals:[],uvs})
   s.objects.push({id,name:id,kind:'mesh',parent_id:null,material_id:id,mesh_id:id,visible:true,locked:false,metadata:{},transform:{position:[n*2,0,0],rotation:[0,0,0],scale:[1,1,1]}})
 }
 return s
}
test('Profile inputs reject unknown fields, invalid budgets and truthy strings',()=>{
 for(const opts of [{target:'__proto__'},{x:1},{maxBytes:NaN},{maxTriangles:1.2},{maxDraws:0},{atlas:'yes'},{simplify:{}},{compressAnimation:1}]){
   expect(()=>profile(opts as any)).toThrow()
 }
 for(const target of ['unity','godot','web','interchange','mobile','desktop'] as const){
   expect(profile({target}).target).toBe(target)
 }
})
test('Regular LOD and atlas are delivery derivatives; hard budgets reject rather than silently alter',()=>{
 const scene=planes(),source=JSON.stringify(scene)
 const a=exchange(scene),b=exchange(scene,{target:'mobile'})
 expect(a.stats.triangles).toBe(256)
 expect(b.stats.triangles).toBe(64)
 expect(a.stats.embeddedImages).toBe(2)
 expect(b.stats.embeddedImages).toBe(1)
 expect(JSON.stringify(scene)).toBe(source)
 expect(gunzipSync(gzipGlb(b.bytes)).equals(b.bytes)).toBe(true)
 expect(JSON.parse(embeddedGltf(a.bytes).toString()).buffers[0].uri).toStartWith('data:application/octet-stream;base64,')
 for(const opts of [{maxTriangles:60},{maxDraws:1},{maxBytes:1024}])expect(()=>exchange(scene,opts)).toThrow('budget')
})
test('Tiled UVs and nonregular topology opt out rather than corrupting UVs or removing cuts',()=>{
 const scene=planes()
 scene.meshes[0].uvs[0]=2
 scene.meshes[1].indices.splice(0,3)
 const a=exchange(scene,{target:'mobile'})
 expect(a.receipt.atlas).toHaveLength(0)
 expect(a.receipt.reduced).toEqual(['sky'])
})
test('Snapshots bake mirrored winding; collision boxes carry distinct names',()=>{
 const scene=planes()
 scene.objects[0].transform.scale[0]=-1
 expect(wavefront(scene).toString()).toContain('f 1/1 10/10 2/2')
 const col=wavefront(scene,true).toString()
 expect(col).toContain('o COL_2_sea')
 expect(col.match(/^f /gm)).toHaveLength(24)
 expect(()=>embeddedGltf(Buffer.alloc(64))).toThrow()
})

test('LOD cannot preserve a reduced face with opposed supplied normals',()=>{
 const s=planes(),m=s.meshes[0]
 m.normals=Array.from({length:m.positions.length},(_,i)=>i%3===2?-1:0)
 const reduced=exchange(s,{target:'mobile'}).receipt.reduced
 expect(reduced).toEqual(['sea'])
})
