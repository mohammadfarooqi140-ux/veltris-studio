import {inflateSync} from 'node:zlib'

const crcTable=Uint32Array.from({length:256},(_,i)=>{
  for(let n=0;n<8;n++)i=(i>>>1)^((i&1)?0xedb88320:0)
  return i>>>0
})
function expect(value:unknown,why:string):asserts value{if(!value)throw Error('Inspection PNG: '+why)}
/** Bounded 8-bit, noninterlaced PNG reader. No paths or native codecs. */
export function decodePng(bytes:Uint8Array){
  expect(bytes.length<=41943040&&bytes.length>=57,'invalid file size')
  const src=Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  expect(src.toString('hex',0,8)==='89504e470d0a1a0a','signature')
  let width=0,height=0,channels=0,offset=8,ended=false,dataEnded=false
  const chunks:Buffer[]=[]
  for(let n=0;offset<src.length;n++){
    expect(n<4096&&offset+12<=src.length,'invalid chunk count or header')
    const size=src.readUInt32BE(offset),type=src.toString('latin1',offset+4,offset+8)
    const start=offset+8,end=start+size
    expect(end+4<=src.length&&/^[A-Za-z]{4}$/.test(type),'invalid chunk')
    let crc=0xffffffff
    for(let j=offset+4;j<end;j++)crc=(crc>>>8)^crcTable[(crc^src[j])&255]
    expect(((crc^0xffffffff)>>>0)===src.readUInt32BE(end),'bad checksum '+type)
    offset=end+4
    if(!n)expect(type==='IHDR','missing header')
    if(type==='IHDR'){
      expect(!n&&size===13,'header size/order')
      width=src.readUInt32BE(start);height=src.readUInt32BE(start+4)
      expect(width>0&&height>0&&width<=8192&&height<=8192&&width*height<=8388608,'dimensions')
      channels=[1,0,3,0,2,0,4][src[start+9]]
      expect(channels&&src[start+8]===8&&!src[start+10]&&!src[start+11]&&!src[start+12],'convert to noninterlaced gray, gray-alpha, RGB or RGBA8')
    }else if(type==='IDAT'){
      expect(!dataEnded,'split image data');chunks.push(src.subarray(start,end))
    }else if(type==='IEND'){
      expect(!size&&offset===src.length&&chunks.length,'unexpected end');ended=true;break
    }else{
      if(chunks.length)dataEnded=true
      expect(!['acTL','tRNS','fcTL','fdAT'].includes(type)&&(type==='PLTE'||/^[a-z]/.test(type)),'unsupported chunk '+type)
    }
  }
  expect(ended,'incomplete image')
  const stride=width*channels+1,size=stride*height
  const raw=inflateSync(Buffer.concat(chunks),{maxOutputLength:size})
  expect(raw.length===size,'decompressed size')
  const pixels=new Uint8Array(4*width*height)
  for(let j=0,row=0;row<size;row+=stride){
    const filter=raw[row];expect(filter<=4,'invalid filter')
    for(let i=row+1;i<row+stride;i++){
      const left=i>row+channels?raw[i-channels]:0,up=row?raw[i-stride]:0,ul=row&&i>row+channels?raw[i-stride-channels]:0
      if(filter===1)raw[i]+=left
      if(filter===2)raw[i]+=up
      if(filter===3)raw[i]+=(left+up)>>1
      if(filter===4){
        const p=left+up-ul,a=Math.abs(p-left),b=Math.abs(p-up),c=Math.abs(p-ul)
        raw[i]+=a<=b&&a<=c?left:b<=c?up:ul
      }
    }
    for(let i=row+1;i<row+stride;i+=channels,j+=4){
      pixels[j]=raw[i];pixels[j+1]=raw[i+(channels>=3?1:0)];pixels[j+2]=raw[i+(channels>=3?2:0)]
      pixels[j+3]=channels===2||channels===4?raw[i+channels-1]:255
    }
  }
  return {width,height,pixels}
}
