/** Cooperative cancellation for synchronous ray launches.
 * A trusted caller creates a unique lease, shares only the token with another
 * local thread and disposes it after the native worker exits. No command path,
 * scene property or arbitrary filesystem location is accepted. */
import {randomBytes} from 'node:crypto'
import {join} from 'node:path'
import {mkdirSync,lstatSync,writeFileSync,rmdirSync,unlinkSync} from 'node:fs'
export const rayRoot=join(import.meta.dir,'..')
const root=join(rayRoot,'.veltris')
function directory(path:string){
 const st=lstatSync(path)
 if(!st.isDirectory()||st.isSymbolicLink())throw Error('Ray control requires a regular directory')
}
function folder(token:string){
 if(typeof token!=='string'||!/^[a-f0-9]{32}$/.test(token)) throw Error('Invalid ray stop token')
 directory(rayRoot);directory(root)
 const dir=join(root,'ray-stop-'+token)
 directory(dir)
 return dir
}
function flag(path:string){
 const s=lstatSync(path,{throwIfNoEntry:false})
 if(!s)return false
 if(!s.isFile()||s.isSymbolicLink()||s.size!==0)throw Error('Invalid ray control flag')
 return true
}
export function newRayControl(){
 directory(rayRoot)
 try{mkdirSync(root)}catch(e:any){if(e.code!=='EEXIST')throw e}
 directory(root)
 const token=randomBytes(16).toString('hex')
 mkdirSync(join(root,'ray-stop-'+token))
 return token
}
export function rayStarted(token:string){return flag(join(folder(token),'active'))}
export function rayStopped(token:string){return flag(join(folder(token),'stop'))}
export function requestRayStop(token:string){
 const path=join(folder(token),'stop')
 if(!flag(path))writeFileSync(path,'',{flag:'wx'})
}
export function disposeRayControl(token:string){
 const dir=folder(token)
 for(const name of ['active','stop']){
   const path=join(dir,name)
   if(flag(path))unlinkSync(path)
 }
 rmdirSync(dir)
}
