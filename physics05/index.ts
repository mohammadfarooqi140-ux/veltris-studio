import type {Scene,Vector as V} from '../app/contracts'
import {surface} from '../simulation/waves'
import {swell05,pivot} from './fields'
import {boat05,ctl05,names05,rest05,line05} from './geometry'
import {bakePhysics05,type Physics05} from './bake'
export * from './bake'
export * from './fields'
export * from './net'
export {physicsPlan05,names05,boat05,ctl05,type Edit05} from './geometry'
type Mesh05=Scene['meshes'][number]
// Grid spacing increases outside the berth. Short ripples cannot be
// resolved there, so taper before the first broad cells; do not alias
// distant 5-50 m cells into long bands. Hull quadrature is inside the
// full-amplitude patch, and the exterior sheet remains closed.
export function seaFade(x:number,z:number){
  const t=Math.min(1,Math.max(0,(-x-8)/6,(z-6)/4,(-z-8)/6))
  return 1-t*t*(3-2*t)
}
/** Optional 0..1 quay-return amplitude for P06 controllers only.
 * Deterministically warped phase removes spatial tiling. The eight-second
 * time seam stays exact. This is a cosmetic reflected wave, not CFD. None
 * of the six buoyancy sample stations falls inside its one metre strip. */
export function localWave05(x:number,z:number,t:number,wind:number,shore=0){
  const main=swell05(x,z,t,wind)
  if(shore===0||x<= -2.2)return main
  const p=Math.min(1,x+2.2),q=t*Math.PI/4
  const phase=2.74*(x+1.2)+1.13*z-3*q+.56*Math.sin(.62*z+q)
  return main+shore*(.55+.09*wind)*(.009*Math.sin(phase)+.003*Math.sin(2*q-.86*z))*p*p*(3-2*p)
}
export function waterNormals05(rest:number[],n:number[],t:number,wind:number,shore=0){
  const top=rest.length/2,y=rest[1]
  for(let i=1;i<top;i+=3)if(Math.abs(rest[i]-y)>1e-6)return
  const d=.0001
  for(let i=0;i<top;i+=3){
    const x=rest[i],z=rest[i+2]
    const f=seaFade(x,z)
    if(f<=0){n[i]=0;n[i+1]=1;n[i+2]=0;continue}
    const a=(seaFade(x+d,z)*localWave05(x+d,z,t,wind,shore)-seaFade(x-d,z)*localWave05(x-d,z,t,wind,shore))/(2*d)
    const b=(seaFade(x,z+d)*localWave05(x,z+d,t,wind,shore)-seaFade(x,z-d)*localWave05(x,z-d,t,wind,shore))/(2*d)
    const inv=1/Math.sqrt(a*a+1+b*b)
    n[i]=-a*inv;n[i+1]=inv;n[i+2]=-b*inv
  }
}
const restPoints={sail:rest05.sail.vertices.flat(),moor:rest05.moor.vertices.flat(),stay:rest05.stay.vertices.flat()}
export function physicsFromScene05(scene:Scene){
  const meta=scene.objects.find(x=>x.id===ctl05)?.metadata
  return bakePhysics05({wind:(meta?.wind_mps??5) as number,mass:(meta?.vessel_mass_kg??4080) as number})
}
/** Post-pose sampling. Replace arrays on a FRESH packet only; shared authored
 * records remain immutable. Pass an explicit cache only to override controller values. */
export function applyPhysics05(scene:Scene,t:number,cache?:Physics05):Scene{
  if(!scene.objects.some(o=>o.id===ctl05))return scene
  const config=scene.objects.find(o=>o.id===ctl05)?.metadata
  const legacy=config?.solver==='harbour05.1'
  const inputShore=config?.solver==='harbour06.1'?(config.shore_return??0):0
  if(typeof inputShore!=='number'||!Number.isFinite(inputShore)||inputShore<0||inputShore>1)
    throw RangeError('shore_return must be between 0 and 1')
  const shore:number=inputShore
  // Reopened P05 documents retain their exact previous height field.
  const fade=legacy?(x:number,z:number)=>Math.max(0,Math.min(1,1-(-x-9)/33,1-(Math.abs(z)-9)/36)):seaFade
  const source=scene.objects.find(o=>o.id===boat05)
  if(!source)throw Error('Missing vessel root')
  const {position,rotation,scale}=source.transform
  if(position.some((x,i)=>Math.abs(x-pivot[i])>1e-5)||rotation.some(v=>Math.abs(v)>1e-6)||scale.some(v=>Math.abs(v-1)>1e-6))
    throw Error('Rebind vessel anchor or pass a freshly posed packet')
  const bake=cache??physicsFromScene05(scene),frame=bake.at(t),time=Math.min(8,Math.max(0,t))
  const slots=new Map<string,string>(),count=new Map<string,number>()
  for(const o of scene.objects)if(o.mesh_id){
    slots.set(o.id,o.mesh_id);count.set(o.mesh_id,(count.get(o.mesh_id)??0)+1)
  }
  const lookup=new Map(scene.meshes.map(m=>[m.id,m]))
  const replace=new Map<string,Mesh05>()
  function apply(id:string,n:number,action:(p:number[])=>void,optional=false){
    const key=slots.get(id)
    if(!key&&optional)return
    const m=key&&lookup.get(key)
    if(!m||count.get(m.id)!==1||m.positions.length!==n)throw Error(id+': missing, shared or rebound mesh; refusing to distort')
    const p=m.positions.slice()
    action(p)
    const {metadata,normals}=surface(m,p)
    // A closed height field shares its boundary with the vertical side.
    // Face-area normals are biased toward the side wall there. On a flat
    // unedited rest field use the water height derivative for lighting.
    // Keep face-derived normals on edited fields and the rim underside.
    if(!legacy&&id===names05.bay&&normals)waterNormals05(m.positions,normals,time,bake.wind,shore)
    replace.set(m.id,{...m,positions:p,normals:normals!,metadata})
  }
  apply(names05.bay,rest05.bay.vertices.length*3,p=>{
    for(let j=0;j<p.length;j+=3)p[j+1]+=fade(p[j],p[j+2])*localWave05(p[j],p[j+2],time,bake.wind,shore)
  })
  apply(names05.sail,restPoints.sail.length,p=>{
    for(let j=0;j<p.length;j++){
      const k=j%frame.sail.length
      p[j]+=frame.sail[k]-restPoints.sail[k]
    }
  })
  for(const key of ['moor','stay'] as const)apply(names05[key],restPoints[key].length,p=>{
    const moved=line05(frame[key],key==='moor'?.025:.017).vertices.flat()
    for(let j=0;j<p.length;j++)p[j]+=moved[j]-restPoints[key][j]
  })
  // Project a free-tip ten segment rig onto the 11-ring sash. Preserve skin
  // pose and leave ring zero exactly on its rig; bound free-tip offsets.
  apply(names05.sash,11*12*3,p=>{
    for(let i=1;i<=10;i++){
      const dx=.045*Math.tanh(frame.sash[i*3]/.095)
      const dy=.03*Math.tanh((frame.sash[i*3+1]+.0263*i)/.09)
      const dz=.05*Math.tanh(frame.sash[i*3+2]/.08)
      // Torsion from the solved free tip, never baked noise. Rotate each
      // section about its own centre, preserving width and thickness.
      const theta=legacy?0:.14*(i/10)*Math.tanh((frame.sash[i*3+2]-frame.sash[i*3-1])/.011)
      const c=Math.cos(theta),s=Math.sin(theta)
      let X=0,Z=0
      for(let j=0;j<12;j++){const k=(12*i+j)*3;X+=p[k]/12;Z+=p[k+2]/12}
      for(let j=0;j<12;j++){
        const k=(12*i+j)*3,x=p[k]-X,z=p[k+2]-Z
        p[k]+=dx+(c-1)*x-s*z;p[k+1]+=dy;p[k+2]+=dz+s*x+(c-1)*z
      }
    }
  },true)
  const tr={...source.transform,position:position.map((x,i)=>x+frame.hull.position[i]) as V,rotation:frame.hull.rotation}
  scene.objects=scene.objects.map(o=>o===source?{...o,transform:tr}:o)
  scene.meshes=scene.meshes.map(m=>replace.get(m.id)??m)
  return scene
}

export * from './contact'
export * from './studies'
