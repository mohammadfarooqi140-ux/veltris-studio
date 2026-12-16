import {CorePipe} from '../app/native'
import {marseilleCommands} from '../examples/marseille.mjs'
import type {ScenePacket} from '../viewport/contracts'
import {simulationCommands} from './index'
import {resolve} from 'node:path'

/** Local in-memory integration fixture; does not overwrite any project. */
export async function fixture():Promise<ScenePacket>{
  const root=resolve(import.meta.dir,'..')
  const engine=new CorePipe(root)
  async function call(op:string,args:Record<string,unknown>={}){
    const r=await engine.call(op,args)
    if(!r.ok)throw Error(op+': '+JSON.stringify(r.error))
    return r.result as ScenePacket
  }
  try{
    await call('create_project',{id:'simulation-study',name:'Quayside simulation study'})
    await call('transaction',{commands:marseilleCommands()})
    await call('transaction',{commands:simulationCommands()})
    await call('validate_scene')
    const base=await call('query_scene')
    await call('update_object',{id:'weather.harbour',metadata:{wind_mps:11}})
    if((await call('query_object',{id:'weather.harbour'}) as any).metadata?.wind_mps!==11)throw Error('Wind revision failed')
    await call('undo')
    const restored=await call('query_scene')
    if(JSON.stringify(base.objects)!==JSON.stringify(restored.objects))throw Error('Undo drift')
    return base
  }finally{engine.close()}
}
