import type {V} from './fields'
import {corners,local,cleat,bollard,mast,stern} from './fields'
import {sail05,strand05} from './net'
import {Forms} from '../examples/forms.mjs'
export type Edit05={op:string;args:Record<string,unknown>}
export const boat05='p05_boat_root', ctl05='p05_tide'
export const names05={bay:'p05_basin',sail:'p05_lateen',moor:'p05_moor',stay:'p05_stay',sash:'sailor.tail'}
export const pairs05=(a:ArrayLike<number>)=>Array.from({length:a.length/3},(_,i)=>[a[i*3],a[i*3+1],a[i*3+2]] as V)
export function line05(a:ArrayLike<number>,r:number){
  const p=pairs05(a)
  return new Forms().sweep(p,p.map(()=>r),8)
}
/** Thin watertight shell from a coherent indexed sheet. */
function shell05(points:V[],faces:number[][],uvs:number[][],inner:V){
  const n=points.length
  const back=points.map(p=>p.map((v,i)=>v+inner[i]))
  const sides=new Map<string,[number,number]>()
  for(const f of faces)for(let i=0;i<f.length;i++){
    const a=f[i],b=f[(i+1)%f.length]
    if(!sides.delete(b+'/'+a))sides.set(a+'/'+b,[a,b])
  }
  const loops=[...faces,...faces.map(f=>f.map(i=>i+n).reverse()),...[...sides.values()].map(([a,b])=>[b,a,a+n,b+n])]
  // Keep the existing top chart, offset its underside toward the polygon
  // centroid. The border strip now has nonzero width without a topology
  // change. Front/back use overlapping coordinates, not a lightmap atlas.
  const [cx,cy]=uvs.reduce(([x,y],[u,v])=>[x+u/n,y+v/n],[0,0])
  const inset=uvs.map(([u,v])=>[u+.03*(cx-u),v+.03*(cy-v)])
  return new Forms().part([...points,...back],loops,[...uvs,...inset])
}
function basin05(){
  // Geometrically widen cells outside the active berth instead of replicating
  // the nearfield density to the horizon. Shared indices mean no tile cracks.
  const xs=[...Array.from({length:25},(_,i)=>-1.2-.38*i),-11.4,-12.8,-15,-19,-25,-36,-58,-97,-153,-220]
  const zs=[-140,-72,-38,-22,-15,-12,...Array.from({length:35},(_,i)=>-10+.5*i),9,13,19,30,51,84,140]
  const points:V[]=[],uvs:number[][]=[],faces:number[][]=[]
  for(let r=0;r<zs.length;r++)for(let c=0;c<xs.length;c++){
    const i=points.length,l=xs.length
    // Slight, deterministic blue-noise-like irregularity breaks the repeated
    // flat-shaded water grid. Vertex order and quay boundary remain fixed.
    // +/-17% of the nearest spacing keeps every cell winding unchanged.
    const interior=c>0&&c<l-1&&r>0&&r<zs.length-1
    const jitter=(j:number)=>2*((Math.imul((j^(j>>>15)),1597334677)>>>0)/4294967296)-1
    const dx=interior?.17*jitter(Math.imul(i+13,277803737))*Math.min(xs[c-1]-xs[c],xs[c]-xs[c+1]):0
    const dz=interior?.17*jitter(Math.imul(i+97,2891336453))*Math.min(zs[r+1]-zs[r],zs[r]-zs[r-1]):0
    points.push([xs[c]+dx,-.84,zs[r]+dz]);uvs.push([c/(l-1),r/(zs.length-1)])
    if(r&&c)faces.push([i-l-1,i-l,i,i-1])
  }
  return shell05(points,faces,uvs,[0,-.23,0])
}
function masters(){
  const {fabric,faces,uvs}=sail05()
  const sail=shell05(pairs05(fabric.point),faces,uvs,[-.011,0,0])
  const moor=line05(strand05(cleat,bollard,16,.23).point,.025)
  const stay=line05(strand05(local(mast),local(stern),16,.092).point,.017)
  const tape=new Forms(),p=corners.map(local)
  for(const v of p)v[0]=.095
  for(let i=0;i<3;i++){
    tape.beam(p[i],p[(i+1)%3],.018,7)
    tape.beam(p[i],[0,p[i][1],p[i][2]],.023,7)
  }
  // Swept cables need a non-collinear cap chart just like a body loft.
  // Geometry and vertex order are unchanged; bindings remain reusable.
  for(const line of [moor,stay,tape])for(const uv of line.uvs){
    uv[1]=.5+(uv[1]-.5)*(1-.14*(2*uv[0]-1)**2)
  }
  return {sail,moor,stay,tape,bay:basin05()}
}
export const rest05=masters()
const palette05={sea:[.027,.252,.306],flax:[.94,.816,.54],rope:[.415,.216,.086],hem:[.63,.132,.041]}
export function physicsPlan05():Edit05[]{
  const cmds:Edit05[]=[]
  const push=(op:string,args:Record<string,unknown>)=>cmds.push({op,args})
  for(const [id,c] of Object.entries(palette05)){
    push('create_material',{id:'p05_wave_'+id,name:'Harbour / '+id,base_color:[...c,1],roughness:id==='sea'?.36:.78,metallic:0})
  }
  push('create_object',{id:ctl05,kind:'group',name:'Wind and hydrostatics',position:[0,0,0],metadata:{wind_mps:5,vessel_mass_kg:4080,solver:'harbour06.1'}})
  function add(id:string,name:string,g:Forms,m:keyof typeof palette05,host=boat05){
    const {vertices,faces,uvs}=structuredClone({vertices:g.vertices,faces:g.faces,uvs:g.uvs})
    push('create_mesh',{id,name,parent_id:host,position:[0,0,0],material_id:'p05_wave_'+m,mesh_id:'mesh.'+id,vertices,faces,uvs})
  }
  add(names05.bay,'Breakwater / moving sea',rest05.bay,'sea',ctl05)
  add(names05.sail,'Lateen / flax canvas',rest05.sail,'flax')
  add('p05_bolt_rope','Ochre bolt rope and lashings',rest05.tape,'hem')
  add(names05.moor,'Bollard / mooring warp',rest05.moor,'rope',ctl05)
  add(names05.stay,'Mast / backstay',rest05.stay,'rope')
  return cmds
}
