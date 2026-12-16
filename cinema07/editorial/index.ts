import { digest, integer, fraction, ticks, requireThat, type Lock, type Marker } from './clock'
export * from './clock'
export type XY=[number,number,number]
export interface Shot {
  id:string; scene:string; start:number; end:number; camera:string; zoom:number; offset:XY
  action:string; framing:string; continuity:string; review:string; assets:string[]
  versions:{identity:string;look:string;action:string;environment:string;effects:string;seed:number}
}
export interface Overlay {
  id:string;start:number;end:number;box:[number,number,number,number];rgba:[number,number,number,number]
  shape:'bar'|'ring'
}
export interface Sequence {
  schema:'veltris.sequence/7.1';id:string;revision:number;fps:number;sampleRate:number;samples:number;frames:number
  mode:'study'|'fixture'|'locked';shots:Shot[];markers:{at:number;id:string}[];source:Lock|null
  audio:string;overlays:Overlay[]; approvals:Approval[]
}
export const pins=['script','audio','identity','look','action','camera','environment','effects','edit','preview'] as const
export type Pin=typeof pins[number]
export interface Approval {shotId:string;pin:Pin;fingerprint:string;ownerReceipt:string;evidenceHash:string;revision:number}
export function validId(id:string){requireThat(typeof id==='string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,87}$/.test(id),'bad identifier');return id}
export function validate(seq:Sequence){
  const {fps,sampleRate,frames,samples,source}=seq
  requireThat(seq.schema==='veltris.sequence/7.1' && ['study','fixture','locked'].includes(seq.mode),'wrong schema or mode')
  validId(seq.id);integer(seq.revision,'revision');integer(fps,'fps',1,240);integer(sampleRate,'sample rate',8000,192000)
  integer(samples,'samples',1);integer(frames,'frames',1,100_000_000)
  requireThat(ticks(samples,fps,sampleRate,'ceil')===frames,'frame count does not cover exact sound clock')
  requireThat(seq.mode==='locked'?source!==null:source===null,'unlocked production')
  if(source){
    requireThat(source.voice.samples===samples && source.voice.sampleRate===sampleRate && seq.audio===source.voice.sha256,'voice lock differs')
  }
  let cursor=0; const seen=new Set<string>()
  for(const s of seq.shots){
    requireThat(!seen.has(validId(s.id)) && s.start===cursor,'duplicate shot / gap / overlap')
    integer(s.end,'shot end',s.start+1,frames);validId(s.scene);validId(s.camera)
    requireThat(Array.isArray(s.offset) && s.offset.length===3 && s.offset.every(Number.isFinite) && Number.isFinite(s.zoom) && s.zoom>=.05 && s.zoom<=10,'camera range')
    integer(s.versions.seed,'seed')
    requireThat(Array.isArray(s.assets) && s.assets.length>0,'missing required assets')
    for(const k of ['identity','look','action','environment','effects'] as const){
      requireThat(typeof s.versions[k]==='string' && !!s.versions[k].trim(),'missing version binding')
    }
    for(const a of [...s.assets,s.action,s.framing,s.continuity,s.review])requireThat(typeof a==='string' && a.trim(),'empty direction')
    seen.add(s.id);cursor=s.end
  }
  requireThat(cursor===frames,'incomplete shot coverage')
  for(const m of seq.markers){integer(m.at,'marker',0,samples-1);validId(m.id)}
  for(const o of seq.overlays){
    validId(o.id);integer(o.start,'overlay start');integer(o.end,'overlay end',o.start+1,frames)
    const [x,y,w,h]=o.box
    requireThat(o.box.length===4 && o.box.every(Number.isFinite) && o.rgba.length===4 && ['bar','ring'].includes(o.shape) &&
      x>=0 && y>=0 && w>0 && h>0 && x+w<=1 && y+h<=1,'overlay outside safe title area')
    o.rgba.forEach(n=>integer(n,'RGBA',0,255))
  }
  digest(seq);return seq
}
export function locate(seq:Sequence,frame:number){
  integer(frame,'frame',0,seq.frames-1)
  let lo=0,hi=seq.shots.length-1
  while(lo<hi){const mid=(lo+hi)>>1;if(seq.shots[mid].end<=frame)lo=mid+1;else hi=mid}
  const shot=seq.shots[lo];requireThat(shot.start<=frame && frame<shot.end,'frame gap');return shot
}
export function sampleEdge(seq:Sequence,frame:number){
  integer(frame,'edge',0,seq.frames)
  return Math.min(seq.samples,ticks(frame,seq.sampleRate,seq.fps))
}
function imageInputs(s:Shot){
  return {id:s.id,scene:s.scene,start:s.start,end:s.end,camera:s.camera,zoom:s.zoom,offset:s.offset,
    versions:s.versions,assets:s.assets}
}
export function sample(seq:Sequence,frame:number){
  const shot=locate(seq,frame),time=fraction(frame,seq.fps),sampleStart=sampleEdge(seq,frame),sampleEnd=sampleEdge(seq,frame+1)
  const overlays=seq.overlays.filter(o=>o.start<=frame && frame<o.end)
  return {id:seq.id+'@'+seq.fps+':'+String(frame).padStart(9,'0'),frame,time,seconds:time.n/time.d,sampleStart,sampleEnd,
    shot,localFrame:frame-shot.start,overlays,
    visualKey:digest({schema:seq.schema,mode:seq.mode,clock:[frame,seq.fps],shot:imageInputs(shot),overlays}),
    audioKey:digest({source:seq.audio,rate:seq.sampleRate,sampleStart,sampleEnd})}
}
export function batchIndex(seq:Sequence,targetSeconds=60){
  validate(seq);integer(targetSeconds,'batch seconds',1)
  const rows:{start:number,end:number,sampleStart:number,sampleEnd:number,shots:string[],sceneIds:string[]}[]=[]
  let first=0
  for(let k=0;k<seq.shots.length;k++){
    const start=seq.shots[first].start,end=seq.shots[k].end
    const target=start+targetSeconds*seq.fps,next=seq.shots[k+1]
    if(!next || end>=target || next.end-target>=target-end){
      const shots=seq.shots.slice(first,k+1)
      rows.push({start,end,sampleStart:sampleEdge(seq,start),sampleEnd:sampleEdge(seq,end),
        shots:shots.map(s=>s.id),sceneIds:[...new Set(shots.map(s=>s.scene))]})
      first=k+1
    }
  }
  return rows
}
export function sceneIndex(seq:Sequence){
  return {batches:batchIndex(seq),duration:fraction(seq.samples,seq.sampleRate),segments:seq.shots.map(s=>{
    const a=sampleEdge(seq,s.start),b=sampleEdge(seq,s.end)
    return {...s,sampleStart:a,sampleEnd:b,markers:seq.markers.filter(m=>a<=m.at && m.at<b),
      sourceSpans:seq.source?.markers.filter(m=>m.start<b && m.end>a)??[]}
  })}
}
export function makeShot(id:string,start:number,end:number,camera:string):Shot{
  return {id,start,end,camera,scene:'quay',zoom:1,offset:[0,0,0],action:'Signal moves across a clock target',
    framing:'Keep the dial readable',continuity:'Maintain global phase',review:'Light remains visible',assets:['dial'],
    versions:{identity:'none',look:'dusk1',action:'clock1',environment:'bay1',effects:'none',seed:71}}
}
export function study(fps=30):Sequence{
  const marks:[string,number][]=[['notice',650],['hesitate',2000],['look-down',2350],['reach',3000],['grip',4250],
    ['lift',4750],['signal',5700],['answer',6250],['ease',6500]]
  const steps:[string,number,string,string,string][]=[
    ['wide',0,'Notice a distant signal','Establish actor, jetty and lantern','Both feet, horizon, direction of glance'],
    ['portrait',1200,'Hesitate; eyes find the brass lamp','Readable eyes and brow','Notice, blink, eye focus before head turn'],
    ['grip',3000,'Reach, take the lantern and lift','Keep the hand and brass handle in frame','Grip closes before lift; no handle clipping'],
    ['reaction',5500,'Wait for the answer; soften','Hold eyes and responding light','Answer precedes release of tension'],
    ['widen',7000,'Hold the new posture','Reveal stance','Clear silhouette and planted feet through last frame']]
  const shots=steps.map(([id,ms,action,framing,review],i)=>{
    const shot=makeShot(id,ticks(ms,fps,1000,'nearest'),ticks(steps[i+1]?.[1]??8000,fps,1000,'nearest'),id)
    return {...shot, action,framing,review,assets:['remy','signal_lamp','quay'],
      continuity:'Right hand on screen left; lamp stays at the pedestal until grip; continue global action across cuts.',
      versions:{identity:'remy1',look:'quay1',action:'signal1',environment:'quay1',effects:'beacon1',seed:71}}
  })
  return validate({id:'signal',schema:'veltris.sequence/7.1',mode:'study',revision:0,fps,frames:8*fps,sampleRate:48000,
    samples:384000,shots,markers:marks.map(([id,t])=>({id,at:t*48})),source:null,audio:'silent',approvals:[],overlays:[]})
}
/** Each direction record references the first reviewed audio marker that belongs to its shot, or gives exact edit frame. */
export type Direction=Omit<Shot,'start'|'end'> & ({marker:number}|{frame:number})
export function fromLocked(id:string,source:Lock,directions:Direction[],fps=30){
  const {sampleRate,samples,sha256}=source.voice,frames=ticks(samples,fps,sampleRate,'ceil')
  const cuts=directions.map(d=>'frame' in d?d.frame:ticks(source.markers[integer(d.marker,'marker',0,source.markers.length-1)].start,fps,sampleRate,'nearest'))
  const shots=directions.map((d,i)=>{
    const {marker,frame,...rest}=d as Direction&{marker?:number,frame?:number}
    return {...structuredClone(rest),start:i?cuts[i]:0,end:cuts[i+1]??frames}
  })
  requireThat(!directions.length || ('frame' in directions[0]?directions[0].frame===0:directions[0].marker===0),'first shot must start at origin')
  return validate({schema:'veltris.sequence/7.1',id,revision:0,fps,sampleRate,samples,frames,mode:'locked',
    shots,markers:source.markers.map(({start},i)=>({at:start,id:'cue'+i})),source:structuredClone(source),audio:sha256,overlays:[],approvals:[]})
}
export function timeline():Sequence{
  const ids=['prologue','watch','crossing','passage','coda'],cuts=[0,20,60,68,120,124]
  const shots=ids.map((id,i)=>({...makeShot(id,cuts[i]*2,cuts[i+1]*2,'dial'),scene:['shore','shore','pier','pier','approach'][i]}))
  return validate({schema:'veltris.sequence/7.1',id:'clock',mode:'fixture',revision:0,fps:2,frames:248,samples:124*48000,
    sampleRate:48000,shots,markers:[0,20,60,68,120,123].map(t=>({at:t*48000,id:'pulse'+t})),
    audio:'pulse-v1',source:null,approvals:[],overlays:[]})
}
export type {Marker}
