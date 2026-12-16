/** Optional CPU-only proof. Derive 60 JPEG inspection frames in memory,
 * then use system FFmpeg, never a GPU codec. Nominal 2 s loop at 30 fps. */
import {spawnSync} from 'node:child_process'
import {join,resolve} from 'node:path'
import {strict as assert} from 'node:assert'
import {createHash} from 'node:crypto'
import {CorePipe} from '../app/native'
import type {Scene} from '../app/contracts'
import {render} from './stage'
import {encodeImage,saveExclusive} from '../output06'
const dir=resolve(process.argv[2]??'.build/interop06')
const root=resolve(import.meta.dir,'..')
const core=new CorePipe(root)
const start=performance.now(),limitMs=210000
const frames:Buffer[]=[]
let renderMs=0,encodeMs=0
try{
 const res=await core.call('open_project',{path:join(dir,'F.veltris.json')})
 assert(res.ok,res.error?.message)
 const s=await core.call('query_scene',{})
 assert(s.ok)
 for(let i=0;i<60;i++){
   if(performance.now()-start>limitMs)throw Error('CPU proof time limit reached')
   const sample=render(s.result as Scene,360,240,i/30,'draft')
   const j=encodeImage(sample,{purpose:'preview',quality:94})
   frames.push(j.data)
   renderMs+=sample.stats.renderMs;encodeMs+=j.encodeMs
 }
}finally{core.close()}
const jpegBytes=Buffer.concat(frames)
const videoStart=performance.now()
function run(input:Buffer,args:string[]){
 const r=spawnSync('ffmpeg',['-v','error','-nostdin','-threads','1',...args],{input,windowsHide:true,maxBuffer:8<<20,timeout:30000})
 assert.equal(r.status,0,String(r.error??r.stderr))
 return r.stdout
}
const mp4=run(jpegBytes,['-f','image2pipe','-c:v','mjpeg','-framerate','30','-i','pipe:0','-an','-threads','1','-c:v','libx264','-preset','veryfast','-crf','16','-pix_fmt','yuv420p','-f','mp4','-movflags','frag_keyframe+empty_moov+default_base_moof','pipe:1'])
const mp4EncodeMs=performance.now()-videoStart
const decoded=run(mp4,['-i','pipe:0','-f','framemd5','pipe:1']).toString('utf8')
const rows=decoded.trim().split(/\r?\n/).filter(r=>!r.startsWith('#'))
assert.equal(rows.length,60)
const uniqueFrames=new Set(rows.map(row=>row.split(',').at(-1))).size
assert.equal(uniqueFrames,60)
const sheet=run(mp4,['-i','pipe:0','-vf','select=not(mod(n\\,10)),scale=264:176,tile=3x2','-frames:v','1','-c:v','mjpeg','-q:v','2','-f','image2pipe','pipe:1'])
const writeMs=saveExclusive(join(dir,'F.motion.mp4'),mp4)
saveExclusive(join(dir,'F.motion.jpg'),sheet)
const receipt={file:'F.motion.mp4',bytes:mp4.length,sha256:createHash('sha256').update(mp4).digest('hex'),frames:60,fps:30,width:360,height:240,uniqueFrames,renderMs,encodeMs,mp4EncodeMs,writeMs,wallMs:performance.now()-start,limits:'2 s CPU draft of native Drift; glTF-only extra pulse not in native pose'}
saveExclusive(join(dir,'F.motion.json'),Buffer.from(JSON.stringify(receipt,null,2)))
console.log(receipt)
