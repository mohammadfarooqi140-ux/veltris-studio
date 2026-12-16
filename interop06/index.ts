/** Local trusted-scene delivery. No path access or renderer requirements. */
import type {Scene} from '../app/contracts'
import {exportGlb,type Extra} from '../world/glb'
import {valid} from '../world/binary'
import {hierarchy} from '../viewport/mesh'
import {animationOf} from '../animation/runtime'
import {createHash} from 'node:crypto'
import {gzipSync} from 'node:zlib'
import {Box3,Matrix3,Vector3} from 'three'
import {atlasBases,reducePatches,reduceTracks} from './optimize'

const presets={
 interchange:{profile:'archive',maxTriangles:1_000_000,maxDraws:4096,maxBytes:128<<20,atlas:false,simplify:false,compressAnimation:false},
 desktop:    {profile:'archive',maxTriangles:800_000,maxDraws:2048,maxBytes:96<<20,atlas:false,simplify:false,compressAnimation:true},
 godot:      {profile:'game',maxTriangles:250_000,maxDraws:1024,maxBytes:64<<20,atlas:false,simplify:false,compressAnimation:true},
 unity:      {profile:'game',maxTriangles:350_000,maxDraws:1024,maxBytes:64<<20,atlas:false,simplify:false,compressAnimation:true},
 web:        {profile:'game',maxTriangles:120_000,maxDraws:512,maxBytes:32<<20,atlas:true,simplify:false,compressAnimation:true},
 mobile:     {profile:'game',maxTriangles:64_000,maxDraws:256,maxBytes:16<<20,atlas:true,simplify:true,compressAnimation:true}
} as const
export type Target=keyof typeof presets
export type ExchangeOptions={target?:Target; atlas?:boolean; simplify?:boolean; compressAnimation?:boolean; maxTriangles?:number; maxDraws?:number; maxBytes?:number}
export function profile(options:ExchangeOptions={}){
 valid(options&&typeof options==='object'&&[null,Object.prototype].includes(Object.getPrototypeOf(options))&&!Array.isArray(options)&&
   Object.keys(options).every(k=>['target','atlas','simplify','compressAnimation','maxTriangles','maxDraws','maxBytes'].includes(k)),'Unknown package option')
 const {target='interchange'}=options
 valid(typeof target==='string'&&Object.hasOwn(presets,target),'Unknown destination')
 const base=presets[target]
 const {atlas=base.atlas,simplify=base.simplify,compressAnimation=base.compressAnimation,maxTriangles=base.maxTriangles,maxDraws=base.maxDraws,maxBytes=base.maxBytes}=options
 valid([atlas,simplify,compressAnimation].every(b=>typeof b==='boolean'),'Expected boolean optimization settings')
 valid([maxTriangles,maxDraws,maxBytes].every(n=>Number.isSafeInteger(n)&&n>0)&&maxTriangles<=1_000_000&&maxDraws<=4096&&maxBytes<=((base.profile==='game'?64:128)<<20),'Invalid delivery budget')
 return {target,profile:base.profile,atlas,simplify,compressAnimation,maxTriangles,maxDraws,maxBytes}
}
function bounds(source:Scene){
 valid(source.objects.length<=4096&&source.meshes.length<=4096&&source.materials.length<=1024,'Use a smaller asset: 4096 nodes/meshes, 1024 materials')
 const maps=new Map(source.meshes.map(m=>[m.id,m]))
 let vertices=0,triangles=0
 for(const o of source.objects)if(o.mesh_id){
   const m=maps.get(o.mesh_id);valid(m,'Missing mesh '+o.id)
   vertices+=m.positions.length/3;triangles+=m.indices.length/3
 }
 valid(vertices<=600000&&triangles<=1000000&&source.meshes.reduce((n,m)=>n+m.positions.length/3,0)<=600000,'Delivery input exceeds 600k vertices or 1M triangles')
 return {maps,vertices,triangles}
}
const digest=(bytes:string|Uint8Array)=>createHash('sha256').update(bytes).digest('hex')
export function exchange(source:Scene,options:ExchangeOptions={},extra:Extra={}){
 const config=profile(options),{vertices,triangles}=bounds(source)
 const original=digest(JSON.stringify(source))
 const scene=structuredClone(source)
 const reduced=config.simplify?reducePatches(scene,extra):[]
 const removedKeys=config.compressAnimation?reduceTracks(scene):0
 const atlas=config.atlas?atlasBases(scene):[]
 const {stats,bytes,warnings}=exportGlb(scene,config.profile,extra)
 valid(stats.triangles<=config.maxTriangles,'Triangle budget exceeded')
 valid(stats.draws<=config.maxDraws,'Draw count budget exceeded')
 valid(bytes.length<=config.maxBytes,'GLB byte budget exceeded')
 if(config.atlas)warnings.push(atlas.length?'Base-map atlas uses 2 texels of padding; check mip seams at distance.':'No compatible base textures packed.')
 if(config.simplify)warnings.push(reduced.length?'Decimated regular patches only; inspect silhouette before use.':'No compatible regular patch LOD generated.')
 if(config.profile==='game')warnings.push('Game bake can use embedded preview instead of master texture. Keep the native file.')
 if(config.target==='unity'||config.target==='godot')warnings.push('Compatibility profile; actual editor import and project settings still require verification.')
 const a=animationOf(scene)
 if(a?.clips.length)warnings.push('Rotation/smooth interpolation sampled. Native-only simulation or corrections not supplied as baked tracks are not exported.')
 if(Object.hasOwn(scene.metadata,'simulation')||Object.hasOwn(scene.metadata,'physics'))warnings.push('Native simulation settings do not transfer as engine physics.')
 const receipt={config,sourceSha256:original,sha256:digest(bytes),input:{vertices,triangles},reduced,removedKeys,atlas,
   axes:'right handed, Y up, metres; consumer handles conversion',sourceRevision:source.revision}
 return {stats,bytes,warnings,receipt}
}

/** Only for a GLB returned by our exporter, never an arbitrary input resolver. */
export function embeddedGltf(bytes:Buffer){
 valid(Buffer.isBuffer(bytes)&&bytes.length>=32&&bytes.length<=64<<20&&bytes.toString('ascii',0,4)==='glTF'&&bytes.readUInt32LE(4)===2&&bytes.readUInt32LE(8)===bytes.length,'Expected a generated GLB up to 64 MiB')
 const length=bytes.readUInt32LE(12),offset=28+length
 valid(length<=16<<20&&offset<bytes.length&&bytes.toString('ascii',16,20)==='JSON'&&bytes.readUInt32LE(offset-4)===0x004e4942&&bytes.readUInt32LE(offset-8)===bytes.length-offset,'Unexpected GLB chunks')
 const d=JSON.parse(bytes.toString('utf8',20,20+length))
 valid(d.buffers?.length===1&&d.buffers[0].byteLength===bytes.length-offset&&d.buffers[0].uri===undefined&&(d.images??[]).every((i:{uri?:string})=>i.uri===undefined),'Inline buffers only')
 d.buffers[0].uri='data:application/octet-stream;base64,'+bytes.toString('base64',offset)
 return Buffer.from(JSON.stringify(d),'utf8')
}

/** Compressed transport, not a GLB extension. Inflate before import. */
export function gzipGlb(bytes:Buffer){
 valid(Buffer.isBuffer(bytes)&&bytes.length<=128<<20&&bytes.length>=28&&bytes.readUInt32LE(0)===0x46546c67&&bytes.readUInt32LE(8)===bytes.length,'Expected GLB')
 return gzipSync(bytes,{level:6})
}

/** Geometry snapshot. Collision mode exports separate named world AABBs only.
 * Neither mode evaluates animation: pass the sampled scene when a pose is desired. */
export function wavefront(scene:Scene,collision=false){
 valid(typeof collision==='boolean','Expected boolean collision switch')
 const {maps,vertices,triangles}=bounds(scene)
 valid(collision||(vertices<=200000&&triangles<=300000),'Use a smaller OBJ selection')
 const {root,nodes}=hierarchy(scene.objects),visible=new Set<string>()
 root.traverseVisible(n=>{if(n!==root)visible.add(n.userData.id)})
 const chunks:string[]=['# Veltris snapshot; metre; Y up; no MTL, skin or animation\n']
 const v=new Vector3()
 let ip=1,it=1,ino=1,objects=0
 for(const o of scene.objects)if(o.mesh_id&&visible.has(o.id)){
   const mesh=maps.get(o.mesh_id)!,m=nodes.get(o.id)!.matrixWorld
   const mirrored=m.determinant()<0
   const p=mesh.positions,n=mesh.normals??[],u=mesh.uvs??[],ix=mesh.indices
   valid(p.length&&p.length%3===0&&ix.length&&ix.length%3===0&&ix.every(i=>i>=0&&i<p.length/3&&Number.isInteger(i))&&(!u.length||u.length===p.length/3*2)&&(!n.length||n.length===p.length),'Invalid snapshot mesh')
   const box=new Box3()
   chunks.push('o '+(collision?'COL_':'')+(++objects)+'_'+o.id.replace(/[^A-Za-z0-9_.-]/g,'_')+'\n')
   for(let i=0;i<p.length;i+=3){
     v.fromArray(p,i).applyMatrix4(m)
     valid([v.x,v.y,v.z].every(Number.isFinite),'Invalid coordinate')
     if(collision)box.expandByPoint(v)
     else chunks.push('v '+v.x+' '+v.y+' '+v.z+'\n')
   }
   if(collision){
     const a=box.min,b=box.max
     for(const c of ['x','y','z'] as const)if(b[c]-a[c]<1e-5){a[c]-=5e-6;b[c]+=5e-6}
     for(const z of [a.z,b.z])for(const y of [a.y,b.y])for(const x of [a.x,b.x])chunks.push('v '+x+' '+y+' '+z+'\n')
     for(const [a,b,c,d] of [[0,2,3,1],[4,5,7,6],[0,1,5,4],[2,6,7,3],[0,4,6,2],[1,3,7,5]])chunks.push('f '+[a,b,c].map(i=>ip+i).join(' ')+'\nf '+[a,c,d].map(i=>ip+i).join(' ')+'\n')
     ip+=8;continue
   }
   for(let i=0;i<u.length;i+=2)chunks.push('vt '+u[i]+' '+u[i+1]+'\n')
   const normal=new Matrix3().getNormalMatrix(m)
   for(let i=0;i<n.length;i+=3){
     v.fromArray(n,i).applyNormalMatrix(normal)
     valid(v.lengthSq()>.99,'Invalid snapshot normal')
     chunks.push('vn '+v.x+' '+v.y+' '+v.z+'\n')
   }
   const idx=(k:number)=>String(k+ip)+(u.length||n.length?'/'+(u.length?k+it:'')+(n.length?'/'+(k+ino):''):'')
   for(let i=0;i<ix.length;i+=3)chunks.push('f '+idx(ix[i])+' '+idx(ix[i+(mirrored?2:1)])+' '+idx(ix[i+(mirrored?1:2)])+'\n')
   ip+=p.length/3;it+=u.length/2;ino+=n.length/3
 }
 valid(objects,'No visible geometry')
 const data=Buffer.from(chunks.join(''),'utf8')
 valid(data.length<=(64<<20),'OBJ too large')
 return data
}
