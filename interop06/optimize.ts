/** Work exclusively on private delivery copies. No mutation of editable arrays. */
import type {Scene} from '../app/contracts'
import {animationOf} from '../animation/runtime'
import {decodeBaseColor,encodeBaseColor} from '../materials/index.mjs'
import {isCraft} from '../craft/surface'
import {isSurface} from '../materials04/index'
import type {Extra} from '../world/glb'
type Mesh=Scene['meshes'][number]

/** Recognize fully indexed, single-winding rectangular patches. Reject even
 * one deviation (cut, hollow, cap, discontinuity, missing index). Do not
 * pretend a vertex-cluster pass preserves arbitrary topology or sharp edges. */
function grid(m:Mesh){
 const f=m.indices,n=m.positions.length/3
 if(f.length<6*6*6||n>250000||m.modifiers?.length)return
 const w=Math.min(f[1],f[2])===1?Math.max(f[1],f[2]):0
 const h=n/w
 if(!Number.isInteger(h)||w<7||h<7||(h-1)*(w-1)*6!==f.length)return
 const reverse=f[1]===w
 const pattern=reverse?[0,w,1,1,w,w+1]:[0,1,w,1,w+1,w]
 for(let y=0,i=0;y<h-1;y++)for(let x=0;x<w-1;x++)for(const k of pattern){
   if(f[i++]!==y*w+x+k)return
 }
 return {w,h,reverse}
}
function gather(a:readonly number[],sample:number[],size:number){
 if(!a.length)return []
 return sample.flatMap(i=>a.slice(i*size,i*size+size))
}
export function reducePatches(scene:Scene,extra:Extra){
 const blocked=new Set(extra.morphs?.map(m=>m.target))
 const skins=animationOf(scene)?.rigs.flatMap(r=>r.skins)??[]
 const reduced:string[]=[]
 for(const m of scene.meshes){
   const shape=grid(m)
   if(!shape)continue
   const owners=scene.objects.filter(o=>o.mesh_id===m.id).map(o=>o.id)
   if(owners.some(id=>blocked.has(id)))continue
   const {w,h,reverse}=shape
   // Reproduce the face/vertex orientation audit on each candidate. Thin
   // crests may be flatter in one parameter than the other. Try either
   // single-axis reduction before falling back to the intact mesh.
   function trial(dx:number,dy:number){
     const axis=(size:number,step:number)=>Array.from({length:Math.ceil((size-1)/step)+1},(_,i)=>Math.min(i*step,size-1))
     const xs=axis(w,dx),ys=axis(h,dy),sample=ys.flatMap(y=>xs.map(x=>y*w+x))
     const s=xs.length,pattern=reverse?[0,s,1,1,s,s+1]:[0,1,s,1,s+1,s],indices:number[]=[]
     for(let y=0;y<ys.length-1;y++)for(let x=0;x<s-1;x++)for(const k of pattern)indices.push(y*s+x+k)
     const next=gather(m.positions,sample,3)
     const normals=gather(m.normals??[],sample,3)
     for(let i=0;i<indices.length;i+=3){
       const a=indices[i]*3,b=indices[i+1]*3,c=indices[i+2]*3
       const u=next[b]-next[a],v=next[b+1]-next[a+1],z=next[b+2]-next[a+2]
       const l=next[c]-next[a],p=next[c+1]-next[a+1],q=next[c+2]-next[a+2]
       const cx=v*q-z*p,cy=z*l-u*q,cz=u*p-v*l
       const area=Math.hypot(cx,cy,cz)
       if(area<1e-14)return
       if(normals.length){
         const avg=(axis:number)=>normals[a+axis]+normals[b+axis]+normals[c+axis]
         if(!(cx*avg(0)+cy*avg(1)+cz*avg(2)>area*1e-6))return
       }
     }
     return {indices,next,normals,sample}
   }
   const candidate=trial(2,2)??trial(2,1)??trial(1,2)
   if(!candidate)continue
   const {indices,next,normals,sample}=candidate
   m.indices=indices;m.positions=next;m.normals=normals
   m.uvs=gather(m.uvs??[],sample,2)
   for(const skin of skins)if(owners.includes(skin.target)){
     skin.joints=gather(skin.joints,sample,4)
     skin.weights=gather(skin.weights,sample,4)
   }
   reduced.push(m.id)
 }
 return reduced
}

/** Reduce only piecewise collinear translation/scale curves. Smooth/step
 * interpolation, rotations (which need SLERP), camera aims and endpoints
 * remain intact. Check every original key against the replacement. */
export function reduceTracks(scene:Scene){
 let removed=0
 const channels=new Set(scene.objects.filter(n=>n.kind==='mesh'||n.kind==='group').map(n=>n.id))
 for(const c of animationOf(scene)?.clips??[])for(const t of c.tracks){
   if(!channels.has(t.target)||t.interpolation!=='linear'||!['position','scale'].includes(t.channel)||t.keys.length<3)continue
   const k=t.keys,next=[k[0]]
   for(let i=1;i<k.length-1;i++){
     const a=next[next.length-1],b=k[i+1],u=(k[i].time-a.time)/(b.time-a.time)
     if(k[i].value.some((x,j)=>Math.abs(x-(a.value[j]+u*(b.value[j]-a.value[j])))>1e-9))next.push(k[i])
   }
   next.push(k[k.length-1])
   let j=0,ok=true
   for(const key of k){
     while(j<next.length-2&&next[j+1].time<key.time)j++
     const a=next[j],b=next[j+1],u=(key.time-a.time)/(b.time-a.time)
     if(key.value.some((x,q)=>Math.abs(x-(a.value[q]+u*(b.value[q]-a.value[q])))>1e-8)){ok=false;break}
   }
   if(ok){removed+=k.length-next.length;t.keys=next}
 }
 return removed
}

/** Small RGB(A) diffuse atlas. No material averaging, UV tiling, transformed
 * maps, normal/ORM maps or cross-material mesh instances. Two source texels
 * of periodic padding preserve repeat sampling at full resolution. */
export function atlasBases(scene:Scene){
 const pad=2,maximum=128
 const maps=new Map(scene.meshes.map(m=>[m.id,m]))
 const used=new Map<string,Set<string|null>>()
 for(const o of scene.objects)if(o.mesh_id){
   const slots=used.get(o.mesh_id)??new Set()
   slots.add(o.material_id);used.set(o.mesh_id,slots)
 }
 const candidates=scene.materials.flatMap(m=>{
   const scale=(m as {texture_scale?:number[]}).texture_scale
   if(!m.embedded_base||m.preset||isCraft(m)||isSurface(m)||scale?.some(x=>x!==1))return []
   const tile=decodeBaseColor(m.embedded_base)
   if(!tile||tile.width+2*pad>maximum||tile.height+2*pad>maximum)return []
   const meshes=[...used].filter(([,slots])=>slots.has(m.id)).map(([id])=>maps.get(id)!)
   if(!meshes.length||meshes.some(a=>used.get(a.id)!.size!==1||!a.uvs?.length||a.uvs.some(x=>x<0||x>1)))return []
   return [{m,tile,meshes}]
 })
 type Place=(typeof candidates)[number]&{x:number;y:number}
 const usedSlots:Place[]=[]
 let x=0,y=0,high=0
 for(const item of candidates.sort((a,b)=>b.tile.height-a.tile.height)){
   const w=item.tile.width+2*pad,h=item.tile.height+2*pad
   if(x+w>maximum){y+=high;x=0;high=0}
   if(y+h>maximum)continue
   usedSlots.push({...item,x:x+pad,y:y+pad});x+=w;high=Math.max(high,h)
 }
 if(usedSlots.length<2)return []
 const width=Math.max(...usedSlots.map(p=>p.x+p.tile.width+pad)),height=y+high
 const data=new Uint8Array(width*height*4)
 for(const {x,y,tile,meshes} of usedSlots){
   const {width:w,height:h}=tile
   for(let v=-pad;v<h+pad;v++)for(let u=-pad;u<w+pad;u++){
     const j=4*(((v%h+h)%h)*w+(u%w+w)%w)
     data.set(tile.data.subarray(j,j+4),4*((v+y)*width+u+x))
   }
   for(const mesh of meshes)mesh.uvs=mesh.uvs.map((n,i)=>i%2?(y+n*h)/height:(x+n*w)/width)
 }
 const atlas=encodeBaseColor({width,height,data})
 for(const {m} of usedSlots){delete m.master_base;m.embedded_base=atlas}
 return usedSlots.map(p=>({id:p.m.id,x:p.x,y:p.y,width:p.tile.width,height:p.tile.height,atlas:[width,height]}))
}
