/**
 * Local triangular box charts for repeating materials. Original position,
 * winding and part IDs stay intact. Not a disjoint atlas for baked lighting.
 */
import {strict as assert} from 'node:assert'
import {Vector3} from 'three'
import {shadeMesh} from '../geometry04'
import type {Scene} from '../app/contracts'

type Surface = Pick<Scene['meshes'][number], 'positions'|'indices'|'normals'|'uvs'>

export function auditUV({positions:p, indices:ix, uvs:u}:Surface) {
  if (!u.length) return {missing:true,collapsed:0}
  assert.equal(u.length,2*p.length/3)
  let collapsed=0
  for(let i=0;i<ix.length;i+=3){
    const a=2*ix[i],b=2*ix[i+1],c=2*ix[i+2]
    const area=(u[b]-u[a])*(u[c+1]-u[a+1])-(u[c]-u[a])*(u[b+1]-u[a+1])
    if(!Number.isFinite(area)|| Math.abs(area)<1e-12) collapsed++
  }
  return {missing:false,collapsed}
}
export function tileCharts(input:Surface, pitch=.020):Surface {
  assert(Number.isFinite(pitch)&&pitch>0)
  const mesh=input.positions.length===input.normals.length ? input :
    shadeMesh({positions:input.positions,indices:input.indices},{creaseAngle:.60,areaPower:.22})
  const {positions:p,indices:ix,normals:n}=mesh
  const out:Surface={positions:[], indices:[], normals:[], uvs:[]}
  const seen=new Map<number,number>()
  const v=(idx:number)=>new Vector3().fromArray(p,3*idx)
  for(let i=0;i<ix.length;i+=3){
    const a=v(ix[i]), normal=v(ix[i+1]).sub(a).cross(v(ix[i+2]).sub(a))
    const N=normal.toArray(), mag=N.map(Math.abs)
    const k=mag.indexOf(Math.max(...mag)), face=2*k+(N[k]<0?1:0)
    assert(mag[k]>0,'Degenerate triangle in box chart')
    const x=(k+1)%3,y=(k+2)%3, sign=N[k]<0 ? -1 : 1
    for(let j=i;j<i+3;j++){
      const vertex=ix[j],key=vertex*6+face
      if(!seen.has(key)){
        const q=vertex*3
        seen.set(key,seen.size)
        out.positions.push(p[q],p[q+1],p[q+2])
        out.normals.push(n[q],n[q+1],n[q+2])
        out.uvs.push(.5+sign*p[q+x]/pitch,.5+p[q+y]/pitch)
      }
      out.indices.push(seen.get(key)!)
    }
  }
  assert.deepEqual(auditUV(out),{missing:false,collapsed:0})
  // Splitting UV seams cannot move a single submitted triangle corner.
  assert.equal(out.indices.length,input.indices.length)
  for(let i=0;i<input.indices.length;i++)for(let j=0;j<3;j++)
    assert.equal(out.positions[3*out.indices[i]+j],input.positions[3*input.indices[i]+j])
  return out
}
