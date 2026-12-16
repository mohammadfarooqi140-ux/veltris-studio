/** Trusted in-process benchmark driver. Generates only authored local edits.
 * Each run is isolated. Never opens an old project for editing. */
import {Engine,location} from '../headless/engine'
import {readFileSync,existsSync,mkdirSync,copyFileSync,realpathSync,lstatSync,constants,writeFileSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
import type {Args,Scene} from '../app/contracts'
import type {Edit05} from './index'
export const hash=(s:Uint8Array|string)=>createHash('sha256').update(s).digest('hex')
export function workspace(){
  const base=realpathSync(location),file=process.platform==='win32'?'veltris-core.exe':'veltris-core'
  const binary=['.build/p3-native/release','core/target/release','target/release','core/target/debug','target/debug','bin'].map(folder=>join(base,folder,file)).find(existsSync)
  assert(binary,'Build the native engine before running the study')
  const dir=join(base,'evidence05')
  if(!existsSync(dir))mkdirSync(dir)
  assert(!lstatSync(dir).isSymbolicLink()&&realpathSync(dir)===dir)
  const scratch=join(dir,'.veltris')
  if(!existsSync(scratch))mkdirSync(scratch)
  assert(!lstatSync(scratch).isSymbolicLink()&&realpathSync(scratch)===scratch)
  const root=join(scratch,'study-'+randomUUID().slice(0,12))
  mkdirSync(root);mkdirSync(join(root,'bin'))
  copyFileSync(binary,join(root,'bin',file),constants.COPYFILE_EXCL)
  return {dir,root}
}
export function writeEvidence(dir:string,file:string,data:Uint8Array|string){
  if(!/^[a-zA-Z0-9_. -]+$/.test(file)||file==='..'||file==='.')throw Error('Expected simple output name')
  const dst=join(dir,file)
  if(existsSync(dst)){
    const st=lstatSync(dst)
    assert(st.isFile()&&!st.isSymbolicLink()&&st.nlink===1&&realpathSync(dst)===dst,'No redirected output')
  }
  writeFileSync(dst,data)
}
const elapsed=(t:number)=>+(performance.now()-t).toFixed(3)
let n=0
async function command<T extends object=Args>(engine:Engine,op:string,args:Args={},expected_revision?:number):Promise<T>{
  const r=await engine.run({id:++n,op,args,expected_revision})
  if(!r.ok)throw Error(op+': '+r.error?.code+' '+r.error?.message)
  const v=r.result as Args
  if(!v.paged)return v as T
  const bins:Buffer[]=[]
  let offset:number|null=0
  do{
    const page:{data:string;next_offset:number|null}=await command(engine,'result_page',{token:v.token,offset,limit:32768})
    bins.push(Buffer.from(page.data,'base64'))
    offset=page.next_offset
  }while(offset!==null)
  const packet=Buffer.concat(bins)
  assert.equal(hash(packet),v.sha256)
  return JSON.parse(packet.toString('utf8')) as T
}
export function editBatches(commands:Edit05[],limit=15*1024*1024){
  const batches:Edit05[][]=[]
  let current:Edit05[]=[],len=0
  for(const c of commands){
    const bytes=Buffer.byteLength(JSON.stringify(c))+1
    if(bytes>limit)throw Error('Single native edit exceeds trusted command budget '+c.op)
    if(len+bytes>limit||current.length===10000){batches.push(current);current=[];len=0}
    current.push(c);len+=bytes
  }
  if(current.length)batches.push(current)
  return batches
}
export async function authorStudy(root:string,commands:Edit05[],name='The Harbour - A Living World'){
  const engine=new Engine(root)
  const batches=editBatches(commands)
  let t=performance.now()
  const txMs:number[]=[]
  let rollback='',authorMs=0,snapshotMs=0,saveMs=0
  let project=Buffer.alloc(0) as Buffer, fingerprint='',revision=0
  try{
    const start=await command<{revision:number;sha256:string}>(engine,'session_create',{name:'harbour',brief:{
      request:'A dockside delivery at Port Sainte Aube: a sailor crosses a stone quay, lifts a crate, carries it sideways and sets it down.',
      components:['sailor','p05_boat_root','p05_cargo','p05_follow'],
      acceptance:['Continuous footing and hand contact','Wind driven sail and moving sea','Editable skeletal clips and working camera']
    }})
    revision=start.revision
    // Native edit must roll back even when failure occurs after the first valid edit.
    const bad={op:'create_object',args:{id:'p05_duplicate_probe',kind:'group'}}
    const failed=await engine.run({id:++n,op:'transaction',args:{commands:[bad,bad]},expected_revision:revision})
    assert(!failed.ok)
    const status=await command(engine,'session_status')
    const clean=await command<Scene>(engine,'query_scene')
    assert.equal(clean.objects.length,0);assert.equal(clean.revision,revision)
    assert.equal(status.sha256,start.sha256)
    rollback=failed.error!.message
    t=performance.now()
    for(const [i,batch] of batches.entries()){
      const begin=performance.now()
      const result=await command<{revision:number}>(engine,'transaction',{name:'Harbour build '+(i+1),commands:batch},revision)
      assert(result.revision>revision)
      revision=result.revision;txMs.push(elapsed(begin))
    }
    authorMs=elapsed(t)
    await command(engine,'validate_scene')
    t=performance.now()
    const scene=await command<Scene>(engine,'query_scene')
    fingerprint=hash(JSON.stringify({...scene,revision:0}));snapshotMs=elapsed(t)
    t=performance.now()
    const saved=await command<{file:string;sha256:string}>(engine,'save_project',{name},revision)
    assert.equal(resolve(root,saved.file),join(root,'projects',name+'.veltris.json'))
    project=readFileSync(join(root,saved.file));assert.equal(hash(project),saved.sha256)
    saveMs=elapsed(t)
  }finally{engine.close()}
  const reader=new Engine(root)
  try{
    t=performance.now()
    await command(reader,'open_project',{name})
    const reopenMs=elapsed(t)
    const scene=await command<Scene>(reader,'query_scene')
    assert.equal(hash(JSON.stringify({...scene,revision:0})),fingerprint,'Saved scene differs on reopen')
    return {scene,project,log:{name,revision,hash:hash(project),bytes:project.byteLength,fingerprint,
      rollback,txMs,authorMs,snapshotMs,saveMs,reopenMs,verifiedReload:true}}
  }finally{reader.close()}
}
export async function reopenStudy(root:string,dir:string,name='The Harbour - A Living World'){
  assert(/^[\w -]+$/.test(name))
  mkdirSync(join(root,'projects'));const file=name+'.veltris.json'
  copyFileSync(join(dir,file),join(root,'projects',file),constants.COPYFILE_EXCL)
  const reader=new Engine(root)
  try{await command(reader,'open_project',{name});return await command<Scene>(reader,'query_scene')}
  finally{reader.close()}
}
