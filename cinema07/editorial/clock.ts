/** Exact frame/sample boundaries. [a,b) throughout; no floating sum or per-cut re-zero. */
import { createHash } from 'node:crypto'
export function requireThat(ok: unknown, why: string): asserts ok { if(!ok) throw Error(why) }
export function integer(x:number, label:string, min=0, max=Number.MAX_SAFE_INTEGER){
  requireThat(Number.isSafeInteger(x) && x>=min && x<=max, 'invalid '+label); return x
}
export function sha(b:string|Uint8Array){return createHash('sha256').update(b).digest('hex')}
export function canonical(value:unknown):string {
  if (Array.isArray(value)) return '['+Array.from(value,canonical).join(',')+']'
  if(value!==null && typeof value==='object'){
    const v=value as Record<string,unknown>
    return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}'
  }
  requireThat(value===null || typeof value==='string'||typeof value==='boolean'||Number.isFinite(value),'non-JSON key')
  return JSON.stringify(value)
}
export const digest=(data:unknown)=>sha(canonical(data))
export type Rational={n:number,d:number}
export function fraction(n:number,d:number):Rational{
  integer(n,'numerator');integer(d,'denominator',1)
  let a=n,b=d;while(b){[a,b]=[b,a%b]} return {n:n/a,d:d/a}
}
export function ticks(n:number,scale:number,base:number,round:'floor'|'ceil'|'nearest'='floor'){
  const p=BigInt(integer(n,'tick'))*BigInt(integer(scale,'scale',1)), q=BigInt(integer(base,'base',1))
  return integer(Number((p+(round==='ceil'?q-1n:round==='nearest'?q/2n:0n))/q),'converted tick')
}
export interface AudioLock {sha256:string,sampleRate:number,samples:number,channels:number,bits:number}
export function wavLock(b:Buffer):AudioLock{
  const tag=(i:number)=>b.toString('ascii',i,i+4)
  requireThat(b.length>=44 && tag(0)==='RIFF' && tag(8)==='WAVE' && b.readUInt32LE(4)+8===b.length,'expected intact RIFF WAVE')
  let fmt=-1,len=-1,p=12
  while(p+8<=b.length){
    const size=b.readUInt32LE(p+4)
    requireThat(p+8+size<=b.length,'truncated WAV chunk')
    if(tag(p)==='fmt '){requireThat(fmt===-1 && size>=16,'invalid WAV format');fmt=p+8}
    if(tag(p)==='data'){requireThat(len===-1,'multiple WAV data chunks');len=size}
    p+=8+size+(size%2)
  }
  requireThat(p===b.length && fmt>=0 && len>0 && b.readUInt16LE(fmt)===1,'expected one PCM WAV')
  const channels=b.readUInt16LE(fmt+2),sampleRate=b.readUInt32LE(fmt+4),bits=b.readUInt16LE(fmt+14),align=b.readUInt16LE(fmt+12)
  requireThat([16,24].includes(bits) && [1,2].includes(channels) && sampleRate>=8000 && sampleRate<=192000 &&
    align===channels*bits/8 && b.readUInt32LE(fmt+8)===sampleRate*align && len%align===0,'unsupported or misaligned WAV')
  return {sha256:sha(b),sampleRate,samples:len/align,channels,bits}
}
/** Private UTF8 source spans are offsets in JS code units, never raw words in the sequence. */
export interface Marker {start:number,end:number,from:number,to:number}
export interface Lock {script:string, voice:AudioLock, notes:string, markers:Marker[]}
export function lock(script:string,voice:Buffer,markers:Marker[],brief=''):Lock{
  requireThat(script.trim() && markers.length,'expected script and reviewed sample markers')
  const audio=wavLock(voice)
  let sample=0,offset=0
  for(const {start,end,from,to} of markers){
    integer(start,'marker start',sample);integer(end,'marker end',start+1,audio.samples)
    integer(from,'span start',offset);integer(to,'span end',from+1,script.length)
    requireThat(!script.slice(offset,from).trim() && !!script.slice(from,to).trim() &&
      !/[\uDC00-\uDFFF]/.test(script[from]!) && !/[\uD800-\uDBFF]/.test(script[to-1]!), 'skipped source or split code point')
    sample=end;offset=to
  }
  requireThat(!script.slice(offset).trim(),'unlocked script ending')
  return {script:sha(script),voice:audio,notes:sha(brief),markers:structuredClone(markers)}
}
export function verifySource(source:Lock,script:string,wav:Buffer,brief=''){
  requireThat(digest(lock(script,wav,source.markers,brief))===digest(source),'locked materials changed')
}
export function safeFrame(w:number,h:number){
  integer(w,'width',2,32768);integer(h,'height',2,32768)
  return {aspect:w/h, gate:w<h?'portrait':w>h?'landscape':'square', left:.08*w, right:(w<h?.85:.92)*w,
    top:.09*h,bottom:(w<h?.78:.90)*h}
}
const stamp=(ms:number)=>[Math.floor(ms/3600000),Math.floor(ms/60000)%60,Math.floor(ms/1000)%60]
  .map(v=>String(v).padStart(2,'0')).join(':')+'.'+String(ms%1000).padStart(3,'0')
export function captions(source:Lock,script:string){
  requireThat(sha(script)===source.script,'caption source changed')
  const at=(s:number)=>ticks(s,1000,source.voice.sampleRate,'nearest')
  return 'WEBVTT\n\n'+source.markers.map(({start,end,from,to},i)=>{
    requireThat(at(start)<at(end),'cue shorter than VTT resolution')
    const text=script.slice(from,to)
    requireThat(!/[\r\n][\t ]*(?:\r\n|\r|\n)/.test(text.replace(/\r\n/g,'\n')),'split cues at blank lines')
    return (i+1)+'\n'+stamp(at(start))+' --> '+stamp(at(end))+'\n'+text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')+'\n\n'
  }).join('')
}
