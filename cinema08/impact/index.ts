/** Scene packet output: no target, camera or global set mutation. */
import type {MeshData, ScenePacket, Vec3, Transform} from '../../viewport/contracts'
import {checkFX, type FXContext, type FXLayer} from '../execution/contract'
import {cues, planImpact, pose, substances, type ImpactEdit, type XY, type FracturePlan} from './fracture'
export * from './fracture'

const prefix='impact08.'
const face=(x:number,y:number):XY[]=>[[-x/2,-y/2],[x/2,-y/2],[x/2,y/2],[-x/2,y/2]]
const at=(position:Vec3):Transform=>({position,rotation:[0,0,0],scale:[1,1,1]})

/** Closed prism with split side normals and planar UVs; polygons CCW in local XY. */
function prism(id:string,s:XY[],d:number):MeshData{
  const positions:number[]=[],indices:number[]=[],normals:number[]=[],uvs:number[]=[]
  const h=d/2,n=s.length
  for(const side of [1,-1]){
    const k=positions.length/3
    for(const [x,y] of s){positions.push(x,y,side*h);normals.push(0,0,side);uvs.push(x,y)}
    for(let j=1;j<n-1;j++)if(side===1)indices.push(k,k+j,k+j+1);else indices.push(k,k+j+1,k+j)
  }
  let edge=0
  for(let i=0;i<n;i++){
    const [ax,ay]=s[i],[bx,by]=s[(i+1)%n], dx=bx-ax,dy=by-ay,len=Math.hypot(dx,dy)
    const k=positions.length/3
    positions.push(ax,ay,-h,bx,by,-h,bx,by,h,ax,ay,h)
    for(let j=0;j<4;j++)normals.push(dy/len,-dx/len,0)
    uvs.push(edge,0,edge+len,0,edge+len,d,edge,d)
    indices.push(k,k+1,k+2,k,k+2,k+3)
    edge+=len
  }
  return {id,positions,indices,normals,uvs}
}

function build(scene:ScenePacket){
  function paint(id:string,color:readonly number[],roughness=.72,metallic=.02){
    scene.materials.push({id:prefix+'paint.'+id,name:id,base_color:[...color,1],roughness,metallic})
  }
  function add(id:string,p:XY[],d:number,T:Transform,material:string,metadata?:Record<string,unknown>){
    const obj=prefix+id,mesh=obj+'.mesh'
    scene.objects.push({id:obj,name:id,kind:'mesh',transform:T,material_id:prefix+'paint.'+material,
                        mesh_id:mesh,visible:true,metadata})
    scene.meshes.push(prism(mesh,p,d))
  }
  function box(id:string,center:Vec3,size:Vec3,mat:string){add(id,face(size[0],size[1]),size[2],at(center),mat)}
  return {paint,add,box}
}

export function impactFromPlan(t:number,plan:FracturePlan):ScenePacket {
  if(!Number.isFinite(t)||t<0)throw RangeError('impact08 requires global seconds')
  const spec=plan.spec, {center,span,depth,height,material,floor,event,variant}=spec
  const [x,y,z]=center, m=substances[material]
  const broken=t>=event
  const scene:ScenePacket={id:prefix+'panel',name:'Flood Watch | replaceable harbor insert',revision:1,
    objects:[],materials:[],meshes:[],metadata:{schema:'veltris.impact08/1',seconds:t,
      mode:'piecewise parabolas | directed releases | plane contacts',spec:structuredClone(spec),
      variant,cues:cues(plan)}}
  const {add,paint,box}=build(scene)
  paint('dark steel',[.062,.075,.079],.4,.64)
  paint('bronze',[.588,.31,.075],.37,.74)
  paint('oak support',[.209,.076,.028])
  for(let j=0;j<m.rows;j++){
    const color=m.rgb.map(v=>v*[.75,.96,.84,1.08][j])
    const name=material+'.'+j
    paint(name,color)
    if(!broken)box('whole.'+j,[x,y-height/2+height*(j+.5)/m.rows,z],[span,height/m.rows,depth],name)
  }
  // The timber sits directly on the front face of these posts. Bolts and
  // plates fasten only the retained ends, never the releasing centre.
  for(const side of [-1,1]){
    const id=side<0?'left.':'right.', w=.088*span, px=x+side*.447*span
    const top=y+height/2+.07, py=(floor+top)/2, pz=z-depth/2-.052
    box(id+'post',[px,py,pz],[w,top-floor,.104],'oak support')
    box(id+'cap',[px,top+.011,pz],[w+.015,.022,.122],'dark steel')
    box(id+'shoe',[px,floor+.031,pz],[w+.032,.062,.148],'dark steel')
    box(id+'strap',[px,y,z+depth/2+.006],[.56*w,.82*height,.012],'dark steel')
    const bolt:XY[]=Array.from({length:6},(_,i)=>[Math.cos(i*Math.PI/3)*w*.16,Math.sin(i*Math.PI/3)*w*.16])
    for(const h of [-1,1])add(id+'bolt.'+h,bolt,.014,at([px,y+h*.255*height,z+depth/2+.019]),'bronze')
  }
  if(broken){
    for(const stub of plan.fixed)
      add(stub.id,stub.polygon,depth,at([...center]),material+'.'+stub.row,{fixed:true})
    for(const c of plan.cells) {
      const local:XY[]=c.polygon.map(([u,v])=>[u+x-c.pivot[0],v+y-c.pivot[1]])
      add(c.id,local,depth,pose(spec,c,t),material+'.'+c.row,
        {fine:c.fine,release:c.release,firstContact:c.hit,settled:c.rest,massKg:c.mass,
         phase:t<c.release?'attached':t<c.hit?'flight':t<c.rest?'rebound':'at rest'})
    }
  }
  return scene
}
export const impactSceneAt=(seconds:number,edit:ImpactEdit={})=>impactFromPlan(seconds,planImpact(edit))
export function impactAt(context:FXContext,edit:ImpactEdit={}):FXLayer & {additions:ScenePacket} {
  const {variant,event,seed,seconds}=checkFX(context)
  return {id:prefix+'panel',additions:impactSceneAt(seconds,{variant,event,seed,...edit})}
}

/** Isolated comparison fixture, not the integrated camera or production deck. */
export function isolatedImpactAt(seconds:number,edit:ImpactEdit={},aspect=16/9):ScenePacket {
  if(!(Number.isFinite(aspect)&&aspect>0))throw RangeError('invalid aspect')
  const plan=planImpact(edit),scene=impactFromPlan(seconds,plan)
  const {center:[x,y,z],floor,span}=plan.spec
  const {paint,box}=build(scene)
  paint('slate',[.137,.198,.225],.84)
  paint('seam',[.064,.104,.132],.82)
  for(let k=-5;k<11;k++){
    box('slab.'+k,[x,floor-.057,z+k*.42],[span*4,.114,.416],'slate')
    box('joint.'+k,[x,floor-.058,z+(k+.5)*.42],[span*4,.112,.004],'seam')
  }
  const distance=1.34*Math.max(1,.88/aspect)*Math.max(1,span/1.46)
  const target=[x,y-.09,z+.99]
  scene.objects.push({kind:'camera',id:prefix+'isolated',name:'Impact study locked camera',
    transform:at([x+.84*distance,y+1.28*distance,z+.99+1.91*distance]),
    metadata:{target,fov:44,near:.02,far:70,active:true}})
  return scene
}
