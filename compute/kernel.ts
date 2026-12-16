/** The worker accepts these two closed operations, never scripts, file paths or URLs. */
import {createHash} from "node:crypto";
import {deflateSync} from "node:zlib";
import {check,inRange,only,record,type Policy,type Quality, ComputeError} from "./profiles";
export const digest=(x:string|Buffer)=>createHash("sha256").update(x).digest("hex");
export type Bake = {kind:"bake_checker";size:number;quality:Quality};
export type Mesh = {kind:"mesh_stats";positions:number[];indices:number[]};
export type Task = Bake|Mesh;
export interface TextureResult {
  kind:"bake_checker";size:number;mime:"image/png";bytes:number;sha256:string;base64:string;
}
export interface StatsResult {
  kind:"mesh_stats";vertices:number;triangles:number;min:number[];max:number[];area:number;degenerate:number;
}
export type Result=TextureResult|StatsResult;
export type Progress=(fraction:number)=>void;
export function taskOf(input:unknown,policy?:Policy):Task {
  record(input);
  if (input.kind==="bake_checker"){
    only(input,["kind","size","quality"]);
    const s=input.size===undefined && policy ? Math.min(policy.textureSize,2048):input.size;
    check(inRange(s,16,4096),"Size must be 16..4096");
    const q=policy?policy.renderingQuality:input.quality;
    check(q==="draft"||q==="standard"||q==="high","Unknown sampling quality");
    return {kind:input.kind,size:policy?Math.min(s,policy.textureSize):s,quality:q};
  }
  check(input.kind==="mesh_stats","Unknown job type");
  only(input,["kind","positions","indices"]);
  const p=input.positions,i=input.indices;
  check(Array.isArray(p)&&p.length%3===0&&p.length>=9&&p.length<=300000,"Expected 3..100000 XYZ vertices");
  check(Array.isArray(i)&&i.length%3===0&&i.length>=3&&i.length<=600000,"Expected 1..200000 indexed triangles");
  for (const x of p) check(inRange(x,-1e9,1e9,false),"Invalid coordinate");
  for (const x of i) check(inRange(x,0,p.length/3-1),"Invalid vertex index");
  return {kind:"mesh_stats",positions:p.slice(),indices:i.slice()};
}
export function estimatedBytes(t:Task) {
  return t.kind==="bake_checker" ? t.size*t.size*4+65536 : 64*(t.indices.length+t.positions.length)+65536;
}
export function resultOf(r:unknown,t:Task):Result {
  record(r);check(r.kind===t.kind,"Mismatched result","INVALID_RESULT");
  if (t.kind==="bake_checker"){
    only(r,["kind","size","mime","bytes","base64","sha256"]);
    check(r.size===t.size && r.mime==="image/png" && inRange(r.bytes,64,2000000)
      && typeof r.base64==="string" && r.base64.length===4*Math.ceil(r.bytes/3),"Invalid texture payload","INVALID_RESULT");
    const b=Buffer.from(r.base64,"base64");
    check(b.length===r.bytes && digest(b)===r.sha256 && b.toString("hex",0,8)==="89504e470d0a1a0a"
      && b.readUInt32BE(16)===t.size && b.readUInt32BE(20)===t.size && b.toString("ascii",b.length-8,b.length-4)==="IEND",
      "Invalid texture checksum/header","INVALID_RESULT");
  } else {
    only(r,["kind","vertices","triangles","min","max","area","degenerate"]);
    check(r.vertices===t.positions.length/3 && r.triangles===t.indices.length/3 &&
      inRange(r.area,0,1e26,false) && inRange(r.degenerate,0,t.indices.length/3),"Invalid geometry counts","INVALID_RESULT");
    const lo=r.min,hi=r.max;
    check(Array.isArray(lo)&&Array.isArray(hi)&&lo.length===3&&hi.length===3,"Expected XYZ bounds","INVALID_RESULT");
    for(let k=0;k<3;k++)check(inRange(lo[k],-1e9,1e9,false)&&inRange(hi[k],lo[k],1e9,false),"Invalid bounds","INVALID_RESULT");
  }
  return r as unknown as Result;
}
function pngChunk(type:string,data:Buffer){
  const b=Buffer.alloc(data.length+12);b.writeUInt32BE(data.length);b.write(type,4,"ascii");data.copy(b,8);
  let crc=0xffffffff;
  for(let j=4;j<b.length-4;j++){
    crc^=b[j]!;
    for(let k=0;k<8;k++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);
  }
  b.writeUInt32BE((crc^0xffffffff)>>>0,b.length-4);
  return b;
}
function grayscalePng(side:number,pixels:Buffer){
  const info=Buffer.alloc(13);info.writeUInt32BE(side);info.writeUInt32BE(side,4);info[8]=8;
  return Buffer.concat([Buffer.from("89504e470d0a1a0a","hex"),pngChunk("IHDR",info),
    pngChunk("IDAT",deflateSync(pixels,{level:2})),pngChunk("IEND",Buffer.alloc(0))]);
}
export async function execute(t:Task, signal:AbortSignal, onProgress:Progress):Promise<Result> {
  const checkpoint=async (p:number)=>{
    if (signal.aborted) throw new ComputeError("CANCELLED","Job cancelled");
    onProgress(p);
    await new Promise<void>(resolve=>setImmediate(resolve));
    if (signal.aborted) throw new ComputeError("CANCELLED","Job cancelled");
  };
  await checkpoint(0);
  if (t.kind==="bake_checker"){
    // Pre-integrate the 1D periodic colour and bevel profiles; combine in separable rows.
    const n=t.size, taps=t.quality==="high"?8:t.quality==="standard"?4:1;
    const sign=new Float32Array(n),edge=new Float32Array(n);
    for(let i=0;i<n;i++){
      for(let k=0;k<taps;k++){
        const x=(i+(k+.5)/taps)*10/n,a=Math.floor(x),u=x-a;
        sign[i]=sign[i]!+(a%2?1:-1)/taps;
        edge[i]=edge[i]!+Math.min(1,Math.min(u,1-u)*36)/taps;
      }
    }
    const rows=Buffer.alloc((n+1)*n);
    for(let y=0;y<n;y++){
      if(y%Math.max(1,Math.floor(n/32))===0) await checkpoint(.9*y/n);
      for(let x=0,index=y*(n+1)+1;x<n;x++,index++)
        rows[index]=Math.round(24+(110+85*sign[x]!*sign[y]!)*edge[x]!*edge[y]!);
    }
    await checkpoint(.94);
    const png=grayscalePng(n,rows);
    return {kind:t.kind,mime:"image/png",size:n,bytes:png.length,sha256:digest(png),base64:png.toString("base64")};
  }
  const p=t.positions,i=t.indices,min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  let area=0,degenerate=0;
  for(let k=0;k<p.length;k++){
    if(k%24000===0) await checkpoint(.3*k/p.length);
    const a=k%3;min[a]=Math.min(min[a]!,p[k]!);max[a]=Math.max(max[a]!,p[k]!);
  }
  for(let k=0;k<i.length;k+=3){
    if(k%12000===0) await checkpoint(.3+.65*k/i.length);
    const a=i[k]!*3,b=i[k+1]!*3,c=i[k+2]!*3;
    const u=p[b]!-p[a]!,v=p[b+1]!-p[a+1]!,w=p[b+2]!-p[a+2]!;
    const x=p[c]!-p[a]!,y=p[c+1]!-p[a+1]!,z=p[c+2]!-p[a+2]!;
    const s=Math.hypot(v*z-w*y,w*x-u*z,u*y-v*x)*.5;
    if(s===0)degenerate++;
    area+=s;
  }
  return {kind:t.kind,min,max,area,vertices:p.length/3,triangles:i.length/3,degenerate};
}
