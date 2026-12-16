/** P07 integration. All authored artifacts remain native; posed frames are transient. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { constants, copyFileSync, existsSync, mkdirSync, realpathSync, readFileSync, writeFileSync, mkdtempSync } from 'node:fs'
import { join, resolve, relative } from 'node:path'
import { Engine, location } from '../headless/engine'
import type { Args, Scene } from '../app/contracts'
import type { ScenePacket } from '../viewport/contracts'
import { editBatches } from '../world05/native'
import { animateScene } from '../animation/runtime'
import { normalPose } from '../motion06/delivery'
import { exportGlb } from '../world/glb'
import { bindSailor } from '../rig05'
import { makeActor07 } from './identity'
import { actingPlan } from './acting'
import { posedSet, setCommands } from './camera'

export const studyName = 'The Answering Light'
export const sha256 = (source: string | Uint8Array) => createHash('sha256').update(source).digest('hex')
type Edit = {op:string;args:Args}
let nextId=0
async function cmd<T=Args>(engine:Engine,op:string,args:Args={},revision?:number):Promise<T> {
  const r=await engine.run({id:++nextId,op,args,expected_revision:revision})
  if(!r.ok) throw new Error(op+': '+r.error?.code+' '+r.error?.message)
  const v=r.result as Args
  if(!v.paged) return v as T
  const chunks:Buffer[]=[]
  let offset:number|null=0
  while(offset!==null) {
    const p:{data:string;next_offset:number|null}=await cmd(engine,'result_page',{token:v.token,offset,limit:32768})
    chunks.push(Buffer.from(p.data,'base64'));offset=p.next_offset
  }
  const bytes=Buffer.concat(chunks)
  assert.equal(sha256(bytes),v.sha256)
  return JSON.parse(bytes.toString('utf8')) as T
}
function scratch() {
  const root=realpathSync(location)
  const parent=join(root,'.build')
  mkdirSync(parent,{recursive:true})
  assert.equal(realpathSync(parent),parent,'Redirected scratch directory')
  const file=process.platform==='win32'?'veltris-core.exe':'veltris-core'
  const installed=['.build/p3-native/release','core/target/release','target/release','core/target/debug','bin']
    .map(p=>join(root,p,file)).find(existsSync)
  assert(installed,'Build the native worker as in docs/setup.md')
  const isolated=mkdtempSync(join(parent,'cinema07-native-'))
  mkdirSync(join(isolated,'bin'))
  copyFileSync(installed,join(isolated,'bin',file),constants.COPYFILE_EXCL)
  return isolated
}
export const studyOutput = join(location,'cinema07','evidence')
const master = studyName+'.veltris.json'
const packet = '.build/cinema07-study-packet.json'
let sceneMemo:Scene|undefined
const fingerprint=(scene:Scene)=>sha256(JSON.stringify({...scene,revision:0}))
export function sceneAt(seconds:number,aspect:number,camera:string,offset?:[number,number,number],zoom?:number):ScenePacket {
  if(!sceneMemo) sceneMemo=JSON.parse(readFileSync(join(location,packet),'utf8')) as Scene
  if(!Number.isFinite(seconds)||seconds<0||seconds>8||!Number.isFinite(aspect)||aspect<=0) throw Error('Invalid study sample')
  return posedSet(normalPose(animateScene(sceneMemo,seconds)),seconds,aspect,{camera,offset,zoom})
}

const evidenceNames=[master,studyName+'.glb','Native Receipt.json']
/** Author into a new isolated workspace; never overwrite an editable output. */
export async function buildStudy(dest=studyOutput) {
  const base=realpathSync(location), path=resolve(dest), rel=relative(base,path)
  assert(rel && !rel.startsWith('..') && !rel.includes(':') && /^cinema07(?:[\\/]|$)/.test(rel),'Choose a destination inside cinema07')
  mkdirSync(path,{recursive:true})
  assert.equal(realpathSync(path),path)
  for(const n of evidenceNames) assert(!existsSync(join(path,n)),'Evidence already exists; use reopen or another destination')
  const root=scratch(), engine=new Engine(root)
  const startTime=performance.now()
  const actor=bindSailor(makeActor07())
  const plan=actingPlan(actor)
  const edits:Edit[]=[...setCommands(),...actor.commands,...plan.commands,{op:'set_animation',args:{animation:plan.animation}}]
  let scene!:Scene
  let save!: {file:string;sha256:string}
  let revision=0
  try {
    const start=await cmd<{revision:number;sha256:string}>(engine,'session_create',{name:'answering-light',brief:{
      request:'Original silent acting study: a maritime watchkeeper lifts a brass signal lamp and sees a distant answer.',
      components:['remy','wide','portrait','grip','reaction','widen'],
      acceptance:['Same editable identity in close and wide shots','Grasp and footing continuous','Native reversible authoring and original silent action']
    }})
    revision=start.revision
    const duplicate={op:'create_object',args:{id:'p07_rollback_probe',kind:'group'}}
    const bad=await engine.run({id:++nextId,op:'transaction',args:{commands:[duplicate,duplicate]},expected_revision:revision})
    assert(!bad.ok,'Native transaction accepted duplicate IDs')
    assert.equal((await cmd(engine,'session_status')).sha256,start.sha256,'Failed edit changed the session head')
    const stale=await engine.run({id:++nextId,op:'rename_scene',args:{name:'Rejected stale edit'},expected_revision:revision+1})
    assert(!stale.ok,'Native revision guard accepted stale write')
    for(const [i,batch] of editBatches(edits,6*1024*1024).entries()) {
      const result=await cmd<{revision:number}>(engine,'transaction',{commands:batch,name:'Answering Light build '+(i+1)},revision)
      assert(result.revision>revision); revision=result.revision
    }
    await cmd(engine,'validate_scene')
    scene=await cmd<Scene>(engine,'query_scene')
    save=await cmd<{file:string;sha256:string}>(engine,'save_project',{name:studyName},revision)
  } finally {engine.close()}
  const reader=new Engine(root)
  try {
    await cmd(reader,'open_project',{name:studyName})
    await cmd(reader,'validate_scene')
    const reopened=await cmd<Scene>(reader,'query_scene')
    assert.equal(fingerprint(reopened),fingerprint(scene),'Native save and reload mismatch')
  } finally {reader.close()}
  const source=readFileSync(join(root,save.file))
  assert.equal(sha256(source),save.sha256)
  const glb=exportGlb(scene,'archive')
  const result={schema:'veltris.cinema07.study-receipt/v1',name:studyName,revision,nativeSha256:save.sha256,
    glbSha256:sha256(glb.bytes),packetSha256:sha256(JSON.stringify(scene)),objects:scene.objects.length,meshes:scene.meshes.length,
    animationTracks:plan.clip.tracks.length,elapsedMs:performance.now()-startTime,nativeReopened:true,staleRejected:true,
    transactionRolledBack:true,supportedGlb:glb.stats}
  writeFileSync(join(path,master),source,{flag:'wx'})
  writeFileSync(join(path,studyName+'.glb'),glb.bytes,{flag:'wx'})
  writeFileSync(join(location,packet),JSON.stringify(scene))
  writeFileSync(join(path,'Native Receipt.json'),JSON.stringify(result,null,2),{flag:'wx'})
  return result
}
export async function reopenStudy(source=join(studyOutput,master)) {
  const root=scratch()
  const dest=join(root,'projects')
  mkdirSync(dest)
  copyFileSync(source,join(dest,master),constants.COPYFILE_EXCL)
  const reader=new Engine(root)
  try {
    await cmd(reader,'open_project',{name:studyName})
    await cmd(reader,'validate_scene')
    const scene=await cmd<Scene>(reader,'query_scene')
    const digest=sha256(JSON.stringify(scene))
    writeFileSync(join(location,packet),JSON.stringify(scene))
    return {digest,objects:scene.objects.length}
  } finally {reader.close()}
}
if(import.meta.main) {
  const [mode,path]=Bun.argv.slice(2)
  if(mode==='build') console.log(JSON.stringify(await buildStudy(path),null,2))
  else if(mode==='reopen') console.log(JSON.stringify(await reopenStudy(path),null,2))
  else throw Error('Use study.ts build [new evidence folder] or reopen [editable native master]')
}
