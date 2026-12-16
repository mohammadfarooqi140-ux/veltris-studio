/** Static independent check for crossing edges between distinct sail meshes.
 * Reports actual tested triangles, not a proof of clearance for entire motion. */
import {createHash} from 'node:crypto'
import {Ray,Triangle,Vector3,Box3} from 'three'
import {Stage} from '../../viewport/stage'
import type {ScenePacket} from '../../viewport/contracts'
import {strict as assert} from 'node:assert'
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
export function panelTest(scene:ScenePacket,ids:string[]){
  const stage=new Stage();stage.set(scene)
  try{
    const panels=ids.map(id=>{
      const n=stage.nodes.get(id)
      assert(n)
      const g=stage.geometry(n),points=g.attributes.position
      const v=Array.from({length:points.count},(_,i)=>new Vector3().fromBufferAttribute(points,i).applyMatrix4(n.matrixWorld))
      const idx=g.index!.array
      const triangles=Array.from({length:idx.length/3},(_,i)=>{
        const [a,b,c]=[v[idx[3*i]],v[idx[3*i+1]],v[idx[3*i+2]]]
        return {shape:new Triangle(a,b,c),bbox:new Box3().setFromPoints([a,b,c])}
      })
      return {id,triangles,bbox:new Box3().setFromPoints(v),vertices:v.length,hash:hash([v,Array.from(idx)])}
    })
    let segmentHits=0,candidateTests=0,considered=0
    const ray=new Ray(),hit=new Vector3(),sweep=new Box3(),results:Array<{from:string;to:string;hits:number}>=[]
    for(const p of panels)for(const q of panels){
      if(p===q||!p.bbox.intersectsBox(q.bbox))continue
      const start=segmentHits
      for(const f of p.triangles){
        if(!f.bbox.intersectsBox(q.bbox))continue
        const {a,b,c}=f.shape
        for(const [x,y] of [[a,b],[b,c],[c,a]]){
          considered++
          sweep.makeEmpty().expandByPoint(x).expandByPoint(y)
          const len=x.distanceTo(y)
          ray.origin.copy(x);ray.direction.subVectors(y,x).normalize()
          for(const g of q.triangles){
            if(!sweep.intersectsBox(g.bbox))continue
            candidateTests++
            const v=g.shape
            if(ray.intersectTriangle(v.a,v.b,v.c,false,hit)&&x.distanceTo(hit)<len-1e-6&&x.distanceTo(hit)>1e-6){segmentHits++;break}
          }
        }
      }
      results.push({from:p.id,to:q.id,hits:segmentHits-start})
    }
    return {meshes:panels.map(({id,vertices,triangles,hash})=>({id,vertices,triangles:triangles.length,hash})),
      segmentHits,candidateTests,considered,results}
  }finally{stage.clear()}
}
