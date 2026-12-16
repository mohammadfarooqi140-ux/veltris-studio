import * as T from 'three'
import {masterBytes,type MasterBase,type Tile} from '../materials/index.mjs'
import {isCraft,channels} from '../craft/surface'
import {isSurface,channels as layeredChannels} from '../materials04/index'
import type {Surface} from '../viewport/contracts'
import type {Item} from './setup'

export type CraftMaps={albedo:Tile;normal:Tile;orm:Tile}
export function craftChannels(surface:Surface,budget:{pixels:number}) {
  const layered=isSurface(surface)
  if(!isCraft(surface)&&!layered)return
  const master=(surface as Surface&{master_base?:MasterBase}).master_base
  if(!master||master.mime!=='image/png'||![128,256,512,1024].includes(master.width)||master.height!==master.width)
    throw Error('Invalid layered material master: '+surface.id)
  if(budget.pixels<master.width**2)return
  const {maps,size}=layered?layeredChannels(surface,masterBytes(master)):channels(surface,masterBytes(master))
  budget.pixels-=size**2
  const tile=(data:Uint8Array):Tile=>({width:size,height:size,data})
  return {albedo:tile(maps.base_color),normal:tile(maps.normal),orm:tile(maps.orm)}
}
/** World-space dP/dU and handedness of dP/dV per indexed triangle. */
export function tangents(o:Item){
  const {position:p,uv}=o.g.attributes,ix=o.g.index!.array
  const a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3(),u=new T.Vector3()
  const out=new Float32Array(o.triangles*4)
  const sign=Math.sign(o.node.matrixWorld.determinant())||1
  for(let i=0,t=0;i<ix.length;i+=3,t+=4){
    const j=ix[i],k=ix[i+1],l=ix[i+2]
    const du=uv.getX(k)-uv.getX(j),dv=uv.getY(k)-uv.getY(j)
    const eu=uv.getX(l)-uv.getX(j),ev=uv.getY(l)-uv.getY(j)
    const det=du*ev-dv*eu
    if(Math.abs(det)<1e-12)continue
    a.fromBufferAttribute(p,j);b.fromBufferAttribute(p,k).sub(a);c.fromBufferAttribute(p,l).sub(a)
    u.copy(b).multiplyScalar(ev/det).addScaledVector(c,-dv/det).transformDirection(o.node.matrixWorld)
    u.toArray(out,t);out[t+3]=sign*Math.sign(det)
  }
  return out
}
