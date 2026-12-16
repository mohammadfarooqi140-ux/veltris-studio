// Ensure that the claims in the editorial are grounded in this build. Read
// only a local, bounded binary GLB. This is a scene-specific sanity check,
// not a replacement for independent Khronos validation of export artifacts.
import { readFileSync,statSync } from 'node:fs'
import { resolve,extname } from 'node:path'
import { hero } from '../showcase091/hero.mjs'
import { check,hash,local } from '../../cinema07/render/contract.ts'

export function verifyEdit() {
  const A=hero('lamp',0).scene, B=hero('lamp',1).scene
  check(A.meshes.length>0&&JSON.stringify(A.meshes)===JSON.stringify(B.meshes),'lamp geometry changed')
  const pose=(s,id)=>s.objects.find(o=>o.id===id).transform
  const change=(pose(B,'elbow').rotation[2]-pose(A,'elbow').rotation[2])*180/Math.PI
  check(Math.abs(change-35)<.001,'elbow edit is not 35 degrees')
  check(JSON.stringify(pose(A,'base'))===JSON.stringify(pose(B,'base')),'base moved')
  const rest=s=>s.objects.filter(o=>o.id!=='elbow')
  check(JSON.stringify(rest(A))===JSON.stringify(rest(B)),'other nodes changed')
  return {change,meshes:A.meshes.length,preservedNodes:rest(A).length}
}

export function verifyExport(path) {
  const src=local(resolve(path))
  check(extname(src).toLowerCase()==='.glb'&&statSync(src).size<134217728,'supply the local revised lamp GLB')
  const data=readFileSync(src)
  check(data.toString('ascii',0,4)==='glTF'&&data.readUInt32LE(4)===2&&data.readUInt32LE(8)===data.length&&
    data.toString('ascii',16,20)==='JSON','expected a GLB 2 file')
  const end=20+data.readUInt32LE(12)
  check(end+8<data.length&&data.toString('ascii',end+4,end+8)==='BIN\x00'&&
    end+8+data.readUInt32LE(end)===data.length,'embedded BIN chunk expected')
  const {nodes,meshes}=JSON.parse(data.toString('utf8',20,end))
  const node=id=>nodes.find(n=>n.extras?.veltrisId===id)
  const q=node('elbow')?.rotation
  check(node('base')&&node('ballast')&&node('joint_ring')&&meshes.length>10&&q?.length===4,'not the lamp')
  check(Math.abs(2*Math.atan2(q[2],q[3])*180/Math.PI-23)<.01,'export must be at revised pose')
  return {glbSha256:hash(data),bytes:data.length,nodes:nodes.length,meshes:meshes.length}
}
