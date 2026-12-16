/** Headless JSON packet -> archive GLB -> Three CPU playback agreement.
 * Verify a trusted LOCAL Veltris export, never resolve textures from the network.
 */
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js'
import {AnimationMixer,LoadingManager,Mesh,MeshStandardMaterial,Vector3,PerspectiveCamera,SkinnedMesh,
 LoopOnce,Object3D} from 'three'
import type {Scene} from '../../app/contracts'
import {animateScene,animationOf} from '../../animation/runtime'
import {makeCamera,Stage} from '../../viewport/stage'
import {hierarchy} from '../../viewport/mesh'
import {cpuTexture} from '../../world/probe-png'
import {readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {check,hash} from './contract'
import {exportGlb} from '../../world/glb'
import {checkAdapter} from '../../viewport/contracts'
export async function playback(bytes:Uint8Array){
 const loader=new GLTFLoader(new LoadingManager().setURLModifier(()=>{throw Error('No external resources')}))
 loader.register(p=>({name:'LocalPNG',async loadTexture(i:number){
   const im=p.json.images[p.json.textures[i].source]
   check(im.mimeType==='image/png'&&Number.isInteger(im.bufferView),'expected local archive PNG')
   return cpuTexture(await p.getDependency('bufferView',im.bufferView))
 }}))
 const {scene:group,animations}=await loader.parseAsync(Uint8Array.from(bytes).buffer,'')
 const nodes=new Map<string,Object3D>()
 group.traverse(o=>{if(o.userData.veltrisId)nodes.set(o.userData.veltrisId,o)})
 const mixer=new AnimationMixer(group)
 function seek(clipName:string,seconds:number){
   const clip=animations.find(a=>a.name===clipName)
   check(clip&&Number.isFinite(seconds)&&seconds>=0&&seconds<=clip.duration+1e-5,'unknown animation / sample time')
   mixer.stopAllAction()
   const action=mixer.clipAction(clip)
   action.reset().setLoop(LoopOnce,1);action.clampWhenFinished=true;action.play()
   mixer.setTime(seconds);group.updateMatrixWorld(true)
 }
 group.updateMatrixWorld(true)
 return {group,animations,nodes,seek}
}
const maxDiff=(a:ArrayLike<number>,b:ArrayLike<number>)=>{
 check(a.length===b.length,'array size drift')
 let result=0
 for(let i=0;i<a.length;i++)result=Math.max(result,Math.abs(a[i]-b[i]))
 return result
}
export async function checkBridge(scene:Scene,bytes:Uint8Array){
 const original=hash(JSON.stringify(scene))
 const {nodes,animations,seek}=await playback(bytes)
 const anim=animationOf(scene),skins=anim?.rigs.flatMap(r=>r.skins)??[]
 const sourceMeshes=new Map(scene.meshes.map(m=>[m.id,m]))
 const materials=new Map(scene.materials.map(m=>[m.id,m]))
 const stage=new Stage()
 stage.set(scene)
 let materialError=0,weightError=0,weights=0,meshes=0,triangles=0,uvChecks=0
 const cameras=[] as {id:string;projectionError:number;poseError:number}[]
 const limits=new Set(['GLB playback is not GPU raster validation; CPU raster uses a directional key and screen-space lighting.',
   'Animated environment/camera functions, depth post, grading and editorial overlays remain in native source, not embedded GLB clips.',
   'Layered materials and texture bakes cannot reproduce full native microgeometry, lighting or optical transport in stock Three.'])
 for(const obj of scene.objects){
   const n=nodes.get(obj.id)
   check(n,'object lost: '+obj.id)
   if(obj.kind==='camera'){
     check(n instanceof PerspectiveCamera,'wrong projection')
     const {camera}=makeCamera(stage,1920,1080,'camera',obj.id)
     n.aspect=camera.aspect;n.updateProjectionMatrix();n.updateMatrixWorld(true)
     cameras.push({id:obj.id,projectionError:maxDiff(camera.projectionMatrix.elements,n.projectionMatrix.elements),
       poseError:maxDiff(camera.matrixWorld.elements,n.matrixWorld.elements)})
   }
   if(!obj.mesh_id)continue
   const source=sourceMeshes.get(obj.mesh_id)!,mat=materials.get(obj.material_id!)
   check(n instanceof Mesh&&n.material instanceof MeshStandardMaterial&&mat,'missing geometry or PBR '+obj.id)
   check(n.geometry.attributes.position.count===source.positions.length/3,'vertex count '+obj.id)
   check(n.geometry.index?.count===source.indices.length,'index count '+obj.id)
   check(n.material.userData.veltrisId===mat.id,'material pairing '+obj.id)
   if(!n.material.map){
     const a=[...n.material.color.toArray(),n.material.opacity,n.material.metalness,n.material.roughness]
     materialError=Math.max(materialError,maxDiff(a,[...mat.base_color,mat.metallic,mat.roughness]))
   }else{
     const uv=n.geometry.attributes.uv
     if(uv&&source.uvs.length)for(let i=0;i<uv.count;i++){
       check(Math.abs(source.uvs[i*2]-uv.getX(i))<1e-5&&Math.abs(1-source.uvs[i*2+1]-uv.getY(i))<1e-5,'base UV mismatch')
       uvChecks++
     }
   }
   if(n instanceof SkinnedMesh){
     const skin=skins.find(x=>x.target===obj.id)
     check(skin,'unexpected skin')
     const w=n.geometry.attributes.skinWeight.array,j=n.geometry.attributes.skinIndex.array
     weightError=Math.max(weightError,maxDiff(w,skin.weights))
     for(let i=0;i<w.length;i++)if(w[i])check(j[i]===skin.joints[i],'joint remap')
     weights+=w.length
   }else check(!skins.some(s=>s.target===obj.id),'skin lost: '+obj.id)
   meshes++;triangles+=source.indices.length/3
 }
 stage.clear()
 const clips=[]
 for(const c of anim?.clips??[]){
   const clip=animations.find(a=>a.name===c.name)
   check(clip&&Math.abs(clip.duration-c.duration)<1e-4,'clip duration')
   if(c.tracks.some(t=>t.channel==='target'))limits.add('Camera target tracks are sampled; not editable Three target channels.')
   let maxMetres=0,worldChecks=0,worst=''
   const times=[0,.117,.284,.454,.53125,.617,.736,.852,.97,.995].map(n=>n*c.duration)
   const v=new Vector3(),u=new Vector3()
   for(const t of times){
     seek(c.name,t)
     const posed=animateScene(scene,t,c.id),h=hierarchy(posed.objects)
     const meshById=new Map(posed.meshes.map(m=>[m.id,m]))
     for(const obj of posed.objects){
       if(!obj.mesh_id)continue
       const n=nodes.get(obj.id) as Mesh
       const ps=meshById.get(obj.mesh_id)!.positions,world=h.nodes.get(obj.id)!.matrixWorld
       for(let k=0;k<ps.length/3;k+=Math.max(1,Math.floor(ps.length/36))){
         const d=n.getVertexPosition(k,v).applyMatrix4(n.matrixWorld).distanceTo(u.fromArray(ps,3*k).applyMatrix4(world))
         check(Number.isFinite(d),'invalid vertex')
         if(d>maxMetres){maxMetres=d;worst=obj.id}
         worldChecks++
       }
     }
   }
   clips.push({clip:c.name,duration:c.duration,times,worldChecks,maxMetres,worst})
 }
 const guard=['1002:666F','AMD Radeon HD 8570M','AMD Radeon R5 Graphics (0x666F)'].every(s=>!checkAdapter(s).ok)
 check(guard&&hash(JSON.stringify(scene))===original,'GPU guard or source changed')
 check(!!meshes&&!!triangles&&materialError<1e-5&&weightError<1e-5,'scalar or weight mismatch '+JSON.stringify({materialError,weightError,meshes}))
 for(const c of cameras)if(c.projectionError>1e-5||c.poseError>1e-5)limits.add('Review projection / camera pose difference: '+c.id)
 for(const c of clips)if(c.maxMetres>.002)limits.add('Motion approximation exceeds 2mm: '+c.worst)
 return {schema:'veltris.bridge/7.1',original,glbSha256:hash(bytes),guard,
   backend:'Three.js r160; CPU only, embedded images only; Y-up, metres, linear PBR',meshes,triangles,
   weights,weightError,materialError,uvChecks,cameras,clips,limits:[...limits]}
}
if(import.meta.main){
 const [packet='.build/cinema07-study-packet.json',file,output]=Bun.argv.slice(2)
 const scene=JSON.parse(readFileSync(resolve(packet),'utf8')) as Scene
 const glb=file?readFileSync(resolve(file)):exportGlb(scene,'archive').bytes
 const proof=await checkBridge(scene,glb)
 const body=JSON.stringify(proof,null,2)
 if(output)writeFileSync(resolve(output),body,{flag:'wx'})
 console.log(body)
}
