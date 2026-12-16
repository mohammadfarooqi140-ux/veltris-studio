import {inflateSync} from 'node:zlib';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {png} from '../app/render';
import {ensure,Fault} from '../app/guard';
import type {Scene} from '../app/contracts';
import {mib} from './session';

const table=Uint32Array.from({length:256},(_,n)=>{
  for(let i=0;i<8;i++)n=(n>>>1)^((n&1)?0xedb88320:0);
  return n>>>0;
});
/** Independent of the writing path. Supports exactly engine's 8-bit, filter-0 RGBA PNGs. */
export function rgba(input:Uint8Array,width:number,height:number){
  const file=Buffer.from(input.buffer,input.byteOffset,input.byteLength);
  ensure(file.length>=57&&file.subarray(0,8).toString('hex')==='89504e470d0a1a0a'&&
    file.readUInt32BE(8)===13&&file.toString('ascii',12,16)==='IHDR'&&
    file.readUInt32BE(16)===width&&file.readUInt32BE(20)===height&&file.toString('hex',24,29)==='0806000000',
    'PNG header/dimensions invalid','validation_failed');
  let p=8,end=false;
  const parts:Buffer[]=[];
  while(p+12<=file.length&&!end){
    const n=file.readUInt32BE(p),type=file.toString('ascii',p+4,p+8);
    ensure(p+n+12<=file.length,'Broken PNG chunk','validation_failed');
    let c=0xffffffff;
    for(let i=p+4;i<p+n+8;i++)c=(c>>>8)^table[(c^file[i])&255];
    ensure(((c^0xffffffff)>>>0)===file.readUInt32BE(p+n+8),'PNG checksum mismatch','validation_failed');
    if(type==='IDAT')parts.push(file.subarray(p+8,p+8+n));
    if(type==='IEND')end=n===0;
    p+=n+12;
  }
  ensure(p===file.length&&end&&parts.length,'Incomplete PNG','validation_failed');
  const stride=4*width,bytes=(stride+1)*height;
  const raw=inflateSync(parts.length===1?parts[0]:Buffer.concat(parts),{maxOutputLength:bytes});
  ensure(raw.length===bytes,'Unexpected decompressed image size','validation_failed');
  const pixels=new Uint8Array(stride*height);
  for(let y=0;y<height;y++){
    const i=y*(stride+1);
    ensure(raw[i]===0,'Unexpected PNG filter','validation_failed');
    pixels.set(raw.subarray(i+1,i+stride+1),y*stride);
  }
  return pixels;
}
export function validatePNG(data:Uint8Array,w:number,h:number,transparent=false){
  const px=rgba(data,w,h);
  let clear=0,ink=0,different=0;
  for(let i=0;i<px.length;i+=4){
    if(!px[i+3])clear++;else ink++;
    if(px[i]!==px[0]||px[i+1]!==px[1]||px[i+2]!==px[2]||px[i+3]!==px[3])different++;
  }
  ensure(ink>0&&different>0&&(!transparent||clear>0),'Blank image or no transparent background','validation_failed');
  return 'PNG decoded, dimensions, CRC, nonuniform pixels'+(transparent?', alpha coverage '+(ink/(w*h)*100).toFixed(2)+'%':'');
}
const decode=Float64Array.from({length:256},(_,i)=>i<=10?i/3294.6:((i/255+.055)/1.055)**2.4);
const encode=(x:number)=>Math.round(255*(x<=.0031308?x*12.92:1.055*x**(1/2.4)-.055));
/** Linear-light, premultiplied 2x2 resolve keeps normal silhouettes and avoids dark alpha edges. */
export function resolve2x(src:Uint8Array,w:number,h:number){
  const px=rgba(src,w*2,h*2),out=new Uint8Array(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=(2*y*w+x)*8,j=i+8*w,o=(y*w+x)*4;
    const a=px[i+3],b=px[i+7],c=px[j+3],d=px[j+7],sum=a+b+c+d;
    out[o+3]=Math.round(sum/4);
    if(sum)for(let k=0;k<3;k++)
      out[o+k]=encode((decode[px[i+k]]*a+decode[px[i+k+4]]*b+decode[px[j+k]]*c+decode[px[j+k+4]]*d)/sum);
  }
  return png(w,h,out);
}
/** Four views, no repeated JPEG conversion or softened edges. */
export function contact(files:()=>Iterable<Uint8Array>,w:number,h:number){
  const gap=Math.max(2,Math.round(Math.min(w,h)*.012)),W=w*2+3*gap,H=h*2+3*gap;
  const out=new Uint8Array(W*H*4);
  for(let i=0;i<out.length;i+=4){out[i]=22;out[i+1]=28;out[i+2]=35;out[i+3]=255;}
  let n=0;
  for(const bytes of files()){
    const pixels=rgba(bytes,w,h);
    const x=gap+(n%2)*(gap+w),y=gap+Math.floor(n/2)*(gap+h);
    for(let j=0;j<h;j++)out.set(pixels.subarray(j*w*4,(j+1)*w*4),((j+y)*W+x)*4);
    n++;
  }
  ensure(n===4,'Expected four views');
  return {width:W,height:H,data:png(W,H,out)};
}
export function checkCancel(signal?:AbortSignal){
  if(signal?.aborted)throw new Fault('cancelled','Delivery cancelled; rerun with identical input and settings to resume');
}
async function command(name:'ffmpeg'|'ffprobe',args:string[],signal?:AbortSignal){
  checkCancel(signal);
  const exe=Bun.which(name);
  ensure(exe,name+' not installed on PATH. Install locally for video only, or omit video profiles.','missing_dependency');
  const child=Bun.spawn([exe,...args],{windowsHide:true,stdin:'ignore',stdout:'pipe',stderr:'pipe'});
  const stop=()=>{try{child.kill();}catch{}};
  const timer=setTimeout(stop,30*60*1000);
  signal?.addEventListener('abort',stop,{once:true});
  try{
    const [code,stdout,stderr]=await Promise.all([child.exited,new Response(child.stdout).text(),new Response(child.stderr).text()]);
    checkCancel(signal);
    ensure(code===0&&!stderr.trim(),name+' failed: '+stderr.slice(-450),'media_error');
    return stdout;
  }finally{clearTimeout(timer);signal?.removeEventListener('abort',stop);}
}
export async function encodeVideo(pattern:string,file:string,w:number,h:number,fps:number,count:number,maxSize:number,signal?:AbortSignal){
  // An explicit start and count bound image2; each frame has been verified before spawn.
  await command('ffmpeg',['-nostdin','-loglevel','error','-xerror','-n','-threads','1','-filter_threads','1',
    '-f','image2','-framerate',String(fps),'-start_number','0','-start_number_range','1','-i',pattern,
    '-frames:v',String(count),'-an','-c:v','libx264','-threads','1','-preset','fast','-crf','17','-pix_fmt','yuv420p',
    '-map_metadata','-1','-movflags','+faststart','-fs',String(Math.min(256*mib,maxSize)),file],signal);
  const data=JSON.parse(await command('ffprobe',['-v','error','-threads','1','-count_frames',
    '-show_entries','stream=codec_name,width,height,duration,pix_fmt,avg_frame_rate,nb_read_frames','-of','json',file],signal));
  const st=data.streams?.[0];
  ensure(data.streams?.length===1&&st.codec_name==='h264'&&st.width===w&&st.height===h&&st.pix_fmt==='yuv420p'&&
    st.avg_frame_rate===fps+'/1'&&Number(st.nb_read_frames)===count&&Math.abs(Number(st.duration)-count/fps)<.001,
    'Encoded movie failed independent full-frame probe','validation_failed');
  return 'ffprobe decoded '+count+' frames, H.264 / yuv420p, dimensions, fps, duration';
}
export async function glbArchive(scene:Scene){
  const {exportGlb}=await import('../world/glb');
  const dynamic=scene.objects.some(o=>o.id==='weather.harbour')?await import('../simulation/index'):null;
  const result=exportGlb(scene,'archive',dynamic?{tracks:dynamic.simulationTracks(scene),morphs:dynamic.simulationMorphs(scene,33)}:{});
  const bytes=Buffer.from(result.bytes);
  ensure(bytes.readUInt32LE(0)===0x46546c67&&bytes.readUInt32LE(4)===2&&bytes.readUInt32LE(8)===bytes.length&&
    bytes.readUInt32LE(16)===0x4e4f534a,'Broken GLB header','validation_failed');
  const end=20+bytes.readUInt32LE(12);
  const doc=JSON.parse(bytes.toString('utf8',20,end));
  ensure(doc.asset.version==='2.0'&&doc.meshes.length>0&&bytes.readUInt32LE(end+4)===0x004e4942&&
    end+8+bytes.readUInt32LE(end)===bytes.length&&doc.buffers.length===1&&!doc.buffers[0].uri&&
    (doc.images??[]).every((image:{uri?:string;bufferView:number})=>!image.uri&&Number.isInteger(image.bufferView)),
    'Invalid or externally referenced GLB','validation_failed');
  const validationFile=join(import.meta.dir,'..','.toolchain','geometry-validator','package','index.js');
  let validation='GLB 2.0 structural and embedded-resource checks only';
  const limitations=[...result.warnings,'Native project remains authoritative for construction, simulation and edit history.'];
  if(existsSync(validationFile)){
    const validator=require(validationFile);
    const report=await validator.validateBytes(new Uint8Array(bytes),{uri:'asset.glb',format:'glb',maxIssues:128,
      externalResourceFunction:()=>Promise.reject(new Error('External resources disabled'))});
    ensure(report.issues.numErrors===0,'Khronos validation errors: '+JSON.stringify(report.issues.messages.slice(0,3)),'validation_failed');
    validation='Khronos glTF Validator: 0 errors, '+report.issues.numWarnings+' warnings';
    if(report.issues.numWarnings)limitations.push(JSON.stringify(report.issues.messages.filter((m:{severity:number})=>m.severity===1).slice(0,4)));
  }else limitations.push('Install the pinned local validator before claiming Khronos conformance.');
  return {data:bytes,validation,limitations};
}
