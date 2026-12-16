import {integer} from './clock'
/** Test-only PCM synchronization pips, not a voice or replacement narration. */
export function pulse(samples:number,events:number[],second=false,sr=48000){
  integer(samples,'pulse length',1,sr*130)
  const b=Buffer.alloc(44+samples*2)
  b.write('RIFF',0);b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16)
  b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(sr,24);b.writeUInt32LE(sr*2,28)
  b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(samples*2,40)
  for(const start of events){
    integer(start,'pulse onset',0,samples-1)
    for(let k=0;k<Math.min(1200,samples-start);k++){
      const envelope=Math.sin(Math.PI*(k+.5)/1200)
      b.writeInt16LE(Math.round(3600*envelope*Math.sin(2*Math.PI*(second?620:480)*k/sr)),44+2*(start+k))
    }
  }
  return b
}
