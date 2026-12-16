/**
 * Baseline sequential JFIF; 8-bit YCbCr, no chroma subsampling.
 * Separable FDCT, T.81 Annex K quantization example scaled by quality,
 * simple canonical entropy codes (not an adaptive size optimizer).
 * Call through encodeImage to enforce dimension, alpha and quality checks.
 */
const luminance=[
 16,11,10,16,24,40,51,61,12,12,14,19,26,58,60,55,
 14,13,16,24,40,57,69,56,14,17,22,29,51,87,80,62,
 18,22,37,58,68,109,103,77,24,35,55,64,81,104,113,92,
 49,64,78,87,103,121,120,101,72,92,95,98,112,100,103,99
]
const chrominance=[
 17,18,24,47,99,99,99,99,18,21,26,66,99,99,99,99,
 24,26,56,99,99,99,99,99,47,66,99,99,99,99,99,99,
 ...Array<number>(32).fill(99)
]
const zigzag:number[]=[]
for(let sum=0;sum<=14;sum++){
  for(let j=Math.max(0,sum-7);j<=Math.min(sum,7);j++){
    const row=sum&1?j:sum-j
    zigzag.push(row*8+sum-row)
  }
}
const dc=[[],[],[0,1,2,3,4,5],[6,7],[8,9,10],[11]]
const ac=[[],[0,1],[2,3],[],[4,17,18,33],[5,6,34,49],[65,240],[],[],[],[],[]] as number[][]
for(let r=0;r<16;r++)for(let n=1;n<=10;n++){
  const token=r*16+n
  if(!ac.slice(0,6).some(list=>list.includes(token)))ac[11].push(token)
}
const wave=Float64Array.from({length:32},(_,i)=>{
 const k=i>>2,x=i&3
 return .5*(k?1:Math.SQRT1_2)*Math.cos(Math.PI*(2*x+1)*k/16)
})
// Exploit cosine even/odd symmetry; transpose on output for the next pass.
function pass(row:Float64Array,dst:Float64Array){
 for(let offset=0;offset<64;offset+=8){
   const a=row[offset],b=row[offset+1],c=row[offset+2],d=row[offset+3]
   const e=row[offset+4],f=row[offset+5],g=row[offset+6],h=row[offset+7]
   for(let j=0;j<32;j+=8){
    dst[(offset>>3)+j*2]=wave[j]*(a+h)+wave[j+1]*(b+g)+wave[j+2]*(c+f)+wave[j+3]*(d+e)
    dst[(offset>>3)+j*2+8]=wave[j+4]*(a-h)+wave[j+5]*(b-g)+wave[j+6]*(c-f)+wave[j+7]*(d-e)
   }
 }
}
export function jpeg(width:number,height:number,pixels:Uint8Array|Uint8ClampedArray,quality:number){
 const blocks:Buffer[]=[]
 let segment=Buffer.allocUnsafe(32768),pos=0,word=0,used=0
 function octet(n:number){
   if(pos===segment.length){blocks.push(segment);segment=Buffer.allocUnsafe(32768);pos=0}
   segment[pos++]=n
 }
 function marker(code:number,body:number[]){
   octet(255);octet(code)
   octet((body.length+2)>>8);octet(body.length+2)
   for(const n of body)octet(n)
 }
 function bits(x:number,n:number){
   word=(word<<n)|x
   used+=n
   while(used>=8){
    used-=8
    const b=(word>>>used)&255
    octet(b)
    if(b===255)octet(0)
   }
 }
 function huffman(kind:number,buckets:number[][]){
   const counts=Array<number>(16).fill(0)
   const code=new Int32Array(256)
   let next=0
   for(const [i,tokens] of buckets.entries()){
     next<<=1; counts[i]=tokens.length
     for(const t of tokens){
       if(next>=(1<<(i+1))-1)throw Error('JPEG code table full')
       code[t]=(next++<<8)|(i+1)
     }
   }
   marker(196,[kind,...counts,...buckets.flat()])
   return code
 }
 const emit=(token:number)=>{if(!token)throw Error('JPEG coefficient out of range');bits(token>>8,token&255)}
 const scale=quality<50?5000/quality:200-quality*2
 const quant=[luminance,chrominance].map(table=>table.map(q=>Math.max(1,Math.min(255,Math.round(q*scale/100)))))
 octet(255);octet(216)
 marker(224,[74,70,73,70,0,1,1,0,0,1,0,1,0,0])
 for(const [i,q] of quant.entries())marker(219,[i,...zigzag.map(k=>q[k])])
 marker(192,[8,height>>8,height,width>>8,width,3,1,17,0,2,17,1,3,17,1])
 const dct=huffman(0,dc),act=huffman(16,ac)
 marker(218,[3,1,0,2,0,3,0,0,63,0])
 const previous=[0,0,0]
 const planes=[new Float64Array(64),new Float64Array(64),new Float64Array(64)],tmp=new Float64Array(64)
 for(let y=0;y<height;y+=8)for(let x=0;x<width;x+=8){
   for(let j=0,t=0;j<8;j++){
     const start=Math.min(y+j,height-1)*width
     for(let i=0;i<8;i++,t++){
       const p=(start+Math.min(x+i,width-1))*4
       const r=pixels[p],g=pixels[p+1],b=pixels[p+2]
       const l=.299*r+.587*g+.114*b
       planes[0][t]=l-128
       planes[1][t]=(b-l)/1.772
       planes[2][t]=(r-l)/1.402
     }
   }
   for(let c=0;c<3;c++){
     const plane=planes[c],q=quant[c?1:0]
     pass(plane,tmp);pass(tmp,plane)
     let zeros=0
     for(let i=0;i<64;i++){
       const k=zigzag[i]
       let v=Math.round(plane[k]/q[k])
       if(!i){const base=previous[c];previous[c]=v;v-=base}
       else if(!v){zeros++;continue}
       while(zeros>=16){emit(act[240]);zeros-=16}
       const n=32-Math.clz32(Math.abs(v))
       emit(i?act[zeros*16+n]:dct[n])
       if(n)bits(v>0?v:(1<<n)-1+v,n)
       zeros=0
     }
     if(zeros)emit(act[0])
   }
 }
 if(used)bits((1<<(8-used))-1,8-used)
 octet(255);octet(217);blocks.push(segment.subarray(0,pos))
 return Buffer.concat(blocks)
}
