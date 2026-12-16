import type {Sequence, sample} from '../editorial'
import type {Mode,Settings} from '../../compute/profiles'
import {createHash,randomUUID} from 'node:crypto'
import {readFileSync,writeFileSync,renameSync,mkdirSync,existsSync,statSync,openSync,closeSync,fsyncSync} from 'node:fs'
import {join,dirname,resolve,isAbsolute} from 'node:path'

export type RenderJob={
 id:string;root:string;sequence:Sequence;source:'study'|'fixture'|'native';scenes?:Record<string,string>
 width:number;height:number;format?:'jpg'|'png';quality?:number;antialias?:boolean
 workers?:1|2;profile?:Mode;custom?:Settings;start?:number;end?:number;shotId?:string
 cacheNamespace?:string;stopAfter?:number;temporalSamples?:1|2;transparent?:boolean
 /** preview proxies only; never active on masters. */
 filaments?:import('./filaments').Filaments;layoutTriangles?:number;purpose?:'layout'|'preview'|'master'
}
export type Budget={id:string;expectedMs:number;upperMs:number;capMs:number;frames:number;approvalId?:string;
 priorMs?:number;assemblyReserveMs?:number;exceptional?:boolean;scope?:string[]}
export type FrameReceipt={
 frame:number;key:string;hash:string;path:string;cached:boolean;renderMs:number;encodeMs:number;writeMs:number;bytes:number;
 triangles:number;objects:number;proxies:number;geometryHits:number;bakeHit:boolean;worker:number;attempts:number;
 sourceSha256:string;shot:string;sampleStart:number;sampleEnd:number;audioKey:string
}
export type Sample=ReturnType<typeof sample>
export type Packet = {
 sample: Sample;worker:number; deadline:number;key:string;stem:string;attempts:number;fps:number
 spec:Pick<RenderJob,'source'|'width'|'height'|'format'|'quality'|'antialias'|'temporalSamples'|'transparent'|'layoutTriangles'|'purpose'|'filaments'>
 native?:{path:string;hash:string}
}
export const hash=(bytes:Uint8Array|string)=>createHash('sha256').update(bytes).digest('hex')
export function check(condition:unknown,msg:string):asserts condition{if(!condition)throw Error('Renderer07: '+msg)}
export function local(path:string){
 check(typeof path==='string'&&isAbsolute(path)&&!/^[/\\]{2}/.test(path),'absolute local path required')
 return resolve(path)
}
export function atom(path:string,value:unknown){
 const staging=join(dirname(path),'.pending-'+randomUUID()+'.tmp')
 const fd=openSync(staging,'wx',0o600)
 try{writeFileSync(fd,JSON.stringify(value));fsyncSync(fd)}finally{closeSync(fd)}
 renameSync(staging,path)
}
export function getJson(path:string){return JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,''))}
export function snapshotFile(file:string){
 const path=local(file)
 check(statSync(path).isFile()&&statSync(path).size<=268435456,'expected a bounded scene snapshot')
 return {path,hash:hash(readFileSync(path))}
}
/** Fingerprint local executable source, never use file modification times or untrusted scene text as code.
 * Native paths are hashed separately per shot; an unrelated scene edit need not evict sibling shots. */
export function codeStamp(source:RenderJob['source']){
 const files=new Map<string,string>()
 const seen=new Set<string>()
 const transpiler=new Bun.Transpiler({loader:'ts'})
 function visit(path:string){
   if(seen.has(path))return
   seen.add(path)
   const bytes=readFileSync(path)
   const text=bytes.toString('utf8')
   files.set(path.slice(resolve(import.meta.dir,'../..').length).replaceAll('\\','/'),hash(bytes))
   if(source==='fixture'||!/\.(ts|js|mjs)$/.test(path))return
   for(const dep of transpiler.scanImports(text)){
     if(!dep.path.startsWith('.'))continue
     if(dep.path==='../study'&&source!=='study'||dep.path==='../editorial/fixture'||dep.path==='../camera'&&source!=='study')continue
     const target=resolve(dirname(path),dep.path)
     const file=[target,target+'.ts',target+'.js',target+'.mjs',join(target,'index.ts')].find(p=>existsSync(p)&&statSync(p).isFile())
     if(file)visit(file)
   }
 }
 for(const path of ['worker.ts','contract.ts','../editorial/index.ts','../../bun.lock'])visit(resolve(import.meta.dir,path))
 if(source==='study'){visit(resolve(import.meta.dir,'../study.ts'));visit(resolve(import.meta.dir,'../../.build/cinema07-study-packet.json'))}
 if(source==='fixture')for(const f of ['../editorial/fixture.ts','../editorial/overlays.ts','../editorial/clock.ts','../../output06/index.ts','../../output06/jpeg.ts','../../app/render.ts'])visit(resolve(import.meta.dir,f))
 return hash(JSON.stringify(['veltris.render07/1',Bun.version,[...files].sort()]))
}
