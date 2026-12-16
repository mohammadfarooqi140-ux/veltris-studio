/**
 * Trusted local post-approval assembler. No renderer or user-approval bypass.
 * Caller passes the *remaining* whole-job allowance, not a per-shot renewal.
 * No shell, no concat-list interpretation, no source overwrite, no network.
 */
import {createHash, randomUUID} from "node:crypto"
import {closeSync,existsSync,fsyncSync,linkSync,mkdirSync,openSync,readFileSync,statSync,unlinkSync,writeFileSync} from "node:fs"
import {join,dirname,resolve,extname} from "node:path"
import {inflateSync} from "node:zlib"

export interface FrameRef {frame:number;path:string;hash:string}
export type Assembly = {
  frames: readonly (string|FrameRef)[]
  fps:number
  output:string
  /** Absolute clock WAV; if rendering a subrange trim by startFrame.
   * Audio may end *within* the last video frame. Never time-stretch. */
  audio?:string; audioSha256?:string; startFrame?:number; cuts?:readonly number[]
  /** Full audio must be consumed unless range extraction is intentional. */
  excerpt?:boolean
  /** Enforce numbered frame digests and locked audio for non-fixture use. */
  locked?:boolean
  maxMs:number
  crf?:number
  expectedCount?:number
  identities?:readonly string[]
}
export type Inspection = {
  width:number;height:number;fps:number;count:number;startFrame?:number;cuts?:readonly number[]
  pcm?: {hash:string, rate:number, samples:number, bits:number, channels:number}
}
const hash=(b:Uint8Array)=>createHash("sha256").update(b).digest("hex")
const now=()=>performance.now()
const ms=(t:number)=>Math.round((now()-t)*1000)/1000
function check(ok:unknown,detail:string):asserts ok{if(!ok)throw Error("Cinema07 QA: "+detail)}
function local(path:string){
  check(path.length&& !/^[\\/]{2}|^[a-z]+:\/\//i.test(path),"local path required")
  const p=resolve(path);check(!/^[\\/]{2}/.test(p),"local path required")
  return p
}
function bound(due:number){
  const left=Math.floor(due-now())-100
  check(left>0,"elapsed allowance reached; checkpoint, do not publish")
  return left
}
function run(cmd:string[],due:number){
  const r=Bun.spawnSync({cmd,stdin:"ignore",stdout:"pipe",stderr:"pipe",timeout:bound(due),maxBuffer:64*1024**2,windowsHide:true})
  check(r.success&&!r.exitedDueToTimeout,cmd[0]+" failed: "+r.stderr.toString().slice(-900))
  bound(due);return r.stdout
}
const bin=["ffmpeg","-nostdin","-v","error","-xerror","-threads","1","-filter_threads","1","-protocol_whitelist","file,pipe"]

/** Only opaque noninterlaced 8-bit RGB(A) PNG or 3-channel baseline JFIF
 * working frames. Reject mixed formats, hidden alpha and mismatches. */
function paeth(a:number,b:number,c:number){
  const x=Math.abs(b-c),y=Math.abs(a-c),z=Math.abs(a+b-c-c)
  return x<=y&&x<=z?a:y<=z?b:c
}
export function describeOpaque(b:Buffer){
  if(b.length>44&&b.readUInt32BE()===0x89504e47){
    const w=b.readUInt32BE(16),h=b.readUInt32BE(20)
    check(w>0&&h>0&&w*h<=16777216&&b[24]===8&&[2,6].includes(b[25])&&!b[28]&&b.subarray(-8,-4).toString()==="IEND","unsupported/damaged PNG")
    const parts:Buffer[]=[]
    for(let i=8;i+12<=b.length;){
      const n=b.readUInt32BE(i),tag=b.toString("ascii",i+4,i+8)
      check(i+12+n<=b.length&&!["tRNS","acTL"].includes(tag),"invalid, animated or transparent PNG")
      if(tag==="IDAT")parts.push(b.subarray(i+8,i+8+n))
      i+=n+12
    }
    if(b[25]===6){
      const stride=w*4+1,size=stride*h, p=inflateSync(Buffer.concat(parts),{maxOutputLength:size})
      check(p.length===size,"damaged PNG")
      for(let y=0;y<h;y++){
        const f=p[y*stride];check(f<=4,"invalid PNG filter")
        for(let j=y*stride+4;j<(y+1)*stride;j+=4){
          const a=j===y*stride+4?0:255,u=y?255:0
          check(((p[j]+[0,a,u,(a+u)>>1,paeth(a,u,a&&u?255:0)][f])&255)===255,"nonopaque frame: composite before MP4")
        }
      }
    }
    return {width:w,height:h,codec:"png"}
  }
  check(b.length>32&&b.readUInt16BE()===0xffd8&&b.readUInt16BE(b.length-2)===0xffd9,"corrupt or unsupported frame")
  for(let i=2;i+10<=b.length&&b[i]===255;){
    if(b[i+1]===192&&b[i+4]===8&&b[i+9]===3) return {width:b.readUInt16BE(i+7),height:b.readUInt16BE(i+5),codec:"mjpeg"}
    if(b[i+1]===218)break
    i+=b.readUInt16BE(i+2)+2
  }
  throw Error("Cinema07 QA: expected three-channel 8-bit baseline JPEG")
}

/** Hash exactly the PCM bytes expected after assembly, not the source container. */
export function audioClock(b:Buffer,first:number,count:number,fps:number,excerpt=false){
  check(b.toString("ascii",0,4)==="RIFF"&&b.toString("ascii",8,12)==="WAVE","use integer PCM WAV")
  check(b.readUInt32LE(4)+8===b.length,"WAV RIFF size mismatch")
  let data:Buffer|undefined,rate=0,channels=0,bits=0,i=12
  for(;i+8<=b.length;){
    const n=b.readUInt32LE(i+4),tag=b.toString("ascii",i,i+4)
    check(i+8+n<=b.length,"truncated WAV")
    if(tag==="fmt "){
      check(!rate&&n>=16&&b.readUInt16LE(i+8)===1,"only standard PCM WAV")
      channels=b.readUInt16LE(i+10);rate=b.readUInt32LE(i+12);bits=b.readUInt16LE(i+22)
      check([1,2].includes(channels)&&[16,24].includes(bits)&&rate>=8000&&rate<=192000&&b.readUInt16LE(i+20)===bits*channels/8&&b.readUInt32LE(i+16)===rate*bits*channels/8,"unsupported WAV format")
    }
    if(tag==="data"){check(!data,"multiple data chunks");data=b.subarray(i+8,i+8+n)}
    i+=n+8+(n&1)
  }
  check(data&&rate&&channels&&i===b.length,"missing WAV metadata or padding")
  const block=channels*bits/8,available=data.length/block
  const sample=(i:number)=>Number(BigInt(i)*BigInt(rate)/BigInt(fps))
  const start=sample(first),end=sample(first+count)
  check(Number.isInteger(available)&&available>sample(first+count-1),"audio ends before the last frame")
  check(excerpt||available<=end,"audio overrun: refusing silent truncation")
  const stop=Math.min(available,end)
  return {hash:hash(data.subarray(start*block,stop*block)),rate,samples:stop-start,bits,channels,start,stop,available}
}


/** Independently decode every frame and optional PCM payload. Irregular PTS,
 * drift, dropped frames and a mismatched colour tag are hard failures.
 * Repeated frames or suspicious luma impulses are flags for a human reviewer. */
export function inspect(input:string,o:Inspection,maxMs:number){
  const t=now(),due=t+maxMs,path=local(input), count=o.count, fps=o.fps, first=o.startFrame??0
  check(Number.isSafeInteger(fps)&&fps>0&&fps<=120&&Number.isSafeInteger(count)&&count>0&&count<=36000&&maxMs>0&&maxMs<=600000,"invalid inspection range or allowance")
  const args=["ffprobe","-v","error","-threads","1","-protocol_whitelist","file,pipe","-show_streams","-show_frames","-show_entries","frame=media_type,pts:stream=codec_type,codec_name,width,height,pix_fmt,avg_frame_rate,time_base,start_pts,duration_ts,color_space,color_range,color_transfer,color_primaries,sample_rate,channels","-of","json",path]
  const info=JSON.parse(run(args,due).toString())
  const [v,a]=info.streams
  check(info.streams.length===(o.pcm?2:1)&&v.codec_name==="h264"&&v.width===o.width&&v.height===o.height&&v.pix_fmt==="yuv420p","size, codec or stream mismatch")
  check(v.color_space==="bt709"&&v.color_primaries==="bt709"&&v.color_range==="tv"&&v.color_transfer==="iec61966-2-1","unexpected display tags: "+[v.color_space,v.color_primaries,v.color_range,v.color_transfer].join("/"))
  const [n,d]=v.time_base.split("/").map(Number)
  check(v.avg_frame_rate===fps+"/1"&&v.start_pts===0&&v.duration_ts*n*fps===count*d,"frame rate or duration drift")
  const video=info.frames.filter((f:{media_type:string})=>f.media_type==="video")
  check(video.length===count&&video.every((f:{pts:number},i:number)=>f.pts*n*fps===i*d),"missing or irregular frame")
  if(o.pcm){
    const s=o.pcm
    check(a.codec_name==="alac"&&Number(a.sample_rate)===s.rate&&a.time_base==="1/"+s.rate&&a.duration_ts===s.samples&&a.start_pts===0&&a.channels===s.channels,"audio clock mismatch")
  }
  const base=join(dirname(path),".verify-"+randomUUID())
  const digest=base+".sha256",pcm=base+".pcmhash"
  const w=Math.min(80,o.width),h=Math.min(48,o.height)
  const stats:number[]=[],changes:number[]=[],repeated:number[]=[],spikes:number[]=[]
  const cuts=new Set(o.cuts??[])
  let digests:string[]=[]
  try {
    const raw=run([...bin,"-i",path,
      "-map","0:v:0","-fps_mode","passthrough","-threads","1","-f","framehash","-hash","sha256",digest,
      ...(o.pcm?["-map","0:a:0","-c:a","pcm_s"+o.pcm.bits+"le","-f","hash","-hash","sha256",pcm]:[]),
      "-map","0:v:0","-vf","scale="+w+":"+h+":flags=area,format=gray","-fps_mode","passthrough","-threads","1","-f","rawvideo","pipe:1"],due)
    if(o.pcm) check(readFileSync(pcm,"utf8").trim().split("=").pop()===o.pcm.hash,"decoded PCM hash mismatch")
    digests=readFileSync(digest,"utf8").split(/\r?\n/).filter(l=>/^\d+,/.test(l)).map(l=>l.split(",").pop()!.trim())
    const step=w*h
    check(raw.length===count*step&&digests.length===count&&digests.every(x=>/^[a-f0-9]{64}$/.test(x)),"decoded frame count/hash mismatch")
    for(let i=0;i<count;i++){
      let sum=0,delta=0
      for(let p=i*step;p<(i+1)*step;p++){
        sum+=raw[p];if(i)delta+=Math.abs(raw[p]-raw[p-step])
      }
      stats.push(sum/step);changes.push(delta/step)
      if(i&&digests[i]===digests[i-1])repeated.push(first+i)
    }
    for(let i=1;i<count-1;i++){
      if(cuts.has(first+i)||cuts.has(first+i+1))continue
      const before=stats[i]-stats[i-1],after=stats[i+1]-stats[i]
      if(before*after<0&&Math.min(Math.abs(before),Math.abs(after))>9)spikes.push(first+i)
    }
  } finally {
    for(const f of [digest,pcm])if(existsSync(f))unlinkSync(f)
  }
  const boundary=[...new Set([first,first+count-1,...[...cuts].flatMap(c=>[c-1,c])])].filter(x=>x>=first&&x<first+count).sort((a,b)=>a-b)
  return {
    frames:count,distinct:new Set(digests).size,first,last:first+count-1,
    width:v.width,height:v.height,fps,duration:count/fps,pts:"exact",color:[v.color_primaries,v.color_transfer,v.color_space,v.color_range],
    decodedSHA256:hash(Buffer.from(digests.join("\n"))),repeated,lumaSpikes:spikes,
    lumaRange:[Math.min(...stats),Math.max(...stats)],
    boundaries:boundary.map(frame=>({frame,hash:digests[frame-first],meanLuma:stats[frame-first],meanDelta:changes[frame-first]})),
    pcm:o.pcm??null,verifyMs:ms(t)
  }
}

export function assemble(o:Assembly){
  const t=now(),due=t+Math.min(600000,o.maxMs),output=local(o.output)
  const first=o.startFrame??0,count=o.frames.length,fps=o.fps,crf=o.crf??15
  check(Number.isFinite(o.maxMs)&&o.maxMs>0,"provide remaining bounded assembly time")
  check(Number.isSafeInteger(fps)&&fps>0&&fps<=120&&Number.isSafeInteger(first)&&first>=0&&Number.isSafeInteger(first+count)&&count>0&&count<=36000,"invalid range")
  if(o.locked)check(o.expectedCount!=null&&o.frames.every(f=>typeof f!=="string")&&(!o.audio||o.audioSha256),"supply numbered frame digests, count and locked audio checksum")
  check(o.expectedCount==null||o.expectedCount===count,"expected frame count mismatch")
  check(!o.identities||(o.identities.length===count&&o.identities.every((x)=>!!x&&x===o.identities![0])),"unexpected actor identity change")
  check(Number.isInteger(crf)&&crf>=0&&crf<=28,"invalid preview quality")
  check(extname(output).toLowerCase()===".mp4"&&!existsSync(output),"expected unused .mp4 output")
  const file=join(dirname(output),".cinema-"+randomUUID()),frames=file+".frames",tmp=file+".mp4"
  let shape:ReturnType<typeof describeOpaque>|undefined,sourceBytes=0,stagingWriteMs=0
  const src=createHash("sha256")
  mkdirSync(dirname(output),{recursive:true})
  try{
    const fd=openSync(frames,"wx")
    try{
      for(let i=0;i<count;i++){
        bound(due)
        const ref=o.frames[i],path=local(typeof ref==="string"?ref:ref.path),st=statSync(path)
        check(st.isFile()&&st.size<=80*1024**2&&sourceBytes+st.size<=2048*1024**2,"frame or staging space limit")
        const b=readFileSync(path),digest=hash(b)
        if(typeof ref!=="string"){
          check(ref.frame===i+first,"frame number gap or order mismatch at "+(i+first))
          check(digest===ref.hash.toLowerCase(),"damaged source at "+(i+first))
        }
        const current=describeOpaque(b)
        if(!shape){
          shape=current
          check(current.width>0&&current.height>0&&current.width*current.height<=16777216&&current.width%2===0&&current.height%2===0,"4:2:0 requires even dimensions")
        }else check(current.width===shape.width&&current.height===shape.height&&current.codec===shape.codec,"mixed size or codec")
        src.update((i+first)+":"+digest+"\n")
        const ts=now();writeFileSync(fd,b);stagingWriteMs+=now()-ts;sourceBytes+=b.byteLength
      }
      const td=now();fsyncSync(fd);stagingWriteMs+=now()-td
    } finally{closeSync(fd)}
    check(shape,"no working frames")
    const {width,height,codec}=shape
    const audio=o.audio?local(o.audio):undefined
    let pcm:ReturnType<typeof audioClock>|undefined,sourceAudioSha256:string|undefined
    if(audio){
      const s=statSync(audio);check(s.isFile()&&s.size<=256*1024**2,"WAV size limit")
      const b=readFileSync(audio);sourceAudioSha256=hash(b)
      check(!o.audioSha256||o.audioSha256.toLowerCase()===sourceAudioSha256,"locked audio changed")
      pcm=audioClock(b,first,count,fps,!!o.excerpt)
    }else check(!o.audioSha256,"locked audio missing")
    const prepareMs=ms(t),t1=now()
    const scale="scale=in_range=pc:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709:flags=bicubic+accurate_rnd,format=yuv420p,setparams=range=limited:color_primaries=bt709:color_trc=iec61966-2-1:colorspace=bt709"
    run([...bin,"-n","-f","image2pipe","-framerate",String(fps),"-c:v",codec,"-i",frames,
      ...(audio&&pcm?["-protocol_whitelist","file,pipe","-f","wav","-i",audio,"-map","0:v:0","-map","1:a:0","-af","atrim=start_sample="+pcm.start+":end_sample="+pcm.stop+",asetpts=PTS-STARTPTS","-c:a","alac"]:["-map","0:v:0","-an"]),
      "-map_metadata","-1","-vf",scale,"-fps_mode","passthrough","-c:v","libx264","-threads:v","1","-preset","veryfast","-crf",String(crf),
      "-color_primaries","bt709","-color_trc","iec61966-2-1","-colorspace","bt709","-color_range","tv",
      "-bsf:v","h264_metadata=colour_primaries=1:transfer_characteristics=13:matrix_coefficients=1:video_full_range_flag=0","-video_track_timescale",String(fps*1000),"-movflags","+faststart",tmp],due)
    const muxMs=ms(t1)
    const verified=inspect(tmp,{width,height,fps,count,startFrame:first,cuts:o.cuts,pcm},bound(due))
    const bytes=statSync(tmp).size;check(bytes<=256*1024**2,"MP4 QA readback limit")
    const sha256=hash(readFileSync(tmp))
    bound(due)
    const tp=now()
    // Atomic no-clobber publish on local filesystems that support hard links.
    linkSync(tmp,output)
    const publishMs=ms(tp)
    return {schema:"cinema07.movie/1",output,sha256,bytes,sourceFramesSha256:src.digest("hex"),sourceAudioSha256,sourceBytes,codec,crf,
      prepareMs,stagingWriteMs,muxMs,publishMs,verified,elapsedMs:ms(t)}
  } finally{
    for(const p of [frames,tmp])if(existsSync(p))unlinkSync(p)
  }
}
