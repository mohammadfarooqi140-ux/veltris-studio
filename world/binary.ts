/** Local glTF 2.0 writer: little-endian, padded chunks and tightly packed views. */
export type Profile='game'|'archive';
export type Json=Record<string,unknown>;
type ArrayData=Float32Array|Uint8Array|Uint16Array|Uint32Array;
type Count=1|2|3|4|16;
const types={1:'SCALAR',2:'VEC2',3:'VEC3',4:'VEC4',16:'MAT4'};
const pad=(n:number)=>(n+3)&~3;
export function valid(test:unknown,message:string):asserts test{
  if(!test) throw new Error(message);
}
export class Writer {
  private parts:Buffer[]=[];
  private length=0;
  private views:Json[]=[];
  private accessors:Json[]=[];
  readonly warnings:string[]=[];
  readonly cap:number;
  constructor(readonly profile:Profile){
    valid(profile==='game'||profile==='archive','Unknown GLB export profile');
    this.cap=profile==='game'?64*2**20:128*2**20;
    valid(new Uint8Array(Uint16Array.of(1).buffer)[0]===1,'Requires little-endian host');
  }
  bytes(data:ArrayData,target?:34962|34963){
    const byteLength=data.byteLength;
    valid(byteLength>0&&this.length+pad(byteLength)<=this.cap,'GLB payload budget exceeded');
    const b=Buffer.alloc(pad(byteLength));
    b.set(new Uint8Array(data.buffer,data.byteOffset,byteLength));
    this.parts.push(b);
    const index=this.views.length;
    this.views.push({buffer:0,byteOffset:this.length,byteLength,...(target?{target}:{})});
    this.length+=b.length;
    return index;
  }
  accessor(data:ArrayData,dim:Count,target?:34962|34963,bounds=false){
    valid(data.length%dim===0&&data.length>0,'Malformed accessor');
    valid(this.accessors.length<40000,'GLB accessor budget exceeded');
    const componentType=data instanceof Float32Array?5126:data instanceof Uint16Array?5123:data instanceof Uint32Array?5125:5121;
    const desc:Json={bufferView:this.bytes(data,target),componentType,count:data.length/dim,type:types[dim]};
    if(bounds||componentType===5126){
      const min=Array<number>(dim).fill(Infinity),max=min.map(()=>-Infinity);
      for(let i=0;i<data.length;i++){
        const x=data[i],k=i%dim;
        valid(Number.isFinite(x),'Non-finite attribute');
        if(bounds){min[k]=Math.min(x,min[k]);max[k]=Math.max(x,max[k]);}
      }
      if(bounds){desc.min=min;desc.max=max;}
    }
    return this.accessors.push(desc)-1;
  }
  finish(doc:Json){
    valid(this.length>0,'Nothing to export');
    Object.assign(doc,{buffers:[{byteLength:this.length}],bufferViews:this.views,accessors:this.accessors});
    const json=Buffer.from(JSON.stringify(doc,(_,v)=>{
      valid(typeof v!=='number'||Number.isFinite(v),'Non-finite scene values');
      return v;
    }));
    const jsonSize=pad(json.length),total=28+jsonSize+this.length;
    valid(total<=this.cap,'GLB file size exceeded');
    const head=Buffer.alloc(28+jsonSize,32);
    head.write('glTF');head.writeUInt32LE(2,4);head.writeUInt32LE(total,8);
    head.writeUInt32LE(jsonSize,12);head.write('JSON',16);head.set(json,20);
    head.writeUInt32LE(this.length,20+jsonSize);head.writeUInt32LE(0x004E4942,24+jsonSize);
    return Buffer.concat([head,...this.parts],total);
  }
}
