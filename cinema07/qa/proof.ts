/** Bounded synthetic codec fixture only. No film/actor rendering. */
import {readFileSync,writeFileSync,mkdirSync} from "node:fs"
import {resolve,join} from "node:path"
import {createHash} from "node:crypto"
import {strict as assert} from "node:assert"
import {encodeImage} from "../../output06/index"
import {assemble} from "./assembly"
import {unpack,display,over} from "./composite"
const sha=(b:Uint8Array)=>createHash("sha256").update(b).digest("hex")
export function toneMarkers(rate=48000,samples=9600,bits=16){
  const block=bits/8,n=samples*block,b=Buffer.alloc(44+n+(n%2))
  b.write("RIFF");b.writeUInt32LE(n+36+(n%2),4);b.write("WAVEfmt ",8)
  b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22)
  b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*block,28);b.writeUInt16LE(block,32)
  b.writeUInt16LE(bits,34);b.write("data",36);b.writeUInt32LE(n,40)
  for(const i of [0,801,4800,samples-1])if(i<samples)b.writeIntLE((i%2?-1:1)*4681,44+i*block,block)
  return b
}
export function plate(t:number){
  const a=new Uint8Array(96*54*4),b=new Uint8Array(a.length)
  for(let y=0;y<54;y++)for(let x=0;x<96;x++){
    const i=(96*y+x)*4
    a.set(y<30?[x*255/95,x*255/95,x*255/95,255]:y>43?[174,98,56,255]:[12,46,70,255],i)
    const dist=Math.hypot(x-(12+300*t),y-24)
    b.set([255,255,255,Math.max(0,Math.min(255,(10-dist)*255))],i)
    if(y>=31&&y<=43&&(x-Math.round(300*t))%7===0)b.set([255,255,255,255],i)
  }
  return display(over(unpack(a),unpack(b)))
}
function plateReceipt(out:string,fps:number,fmt:"jpg"|"png",maxMs:number){
  const frames=[],audio=join(out,"markers.wav"),output=join(out,"timing-"+fps+".mp4")
  const expected=[]
  let encodeMs=0,writeMs=0
  for(let frame=0;frame<fps/5;frame++){
    const path=join(out,fps+"-"+frame+"."+fmt),rgba=plate(frame/fps)
    const image=encodeImage({width:96,height:54,rgba},{format:fmt})
    const w=performance.now();writeFileSync(path,image.data,{flag:"wx"});writeMs+=performance.now()-w
    expected.push(sha(rgba));encodeMs+=image.encodeMs
    frames.push({frame,path,hash:image.sha256})
  }
  const receipt=assemble({frames,output,audio,fps,cuts:[fps/10],maxMs:Math.floor(maxMs-encodeMs-writeMs)})
  assert.equal(receipt.verified.distinct,frames.length)
  return {receipt,expected,encodeMs,writeMs}
}

/** RGB display-value readback of *decoded* H.264. Force BT.709 limited-range
 * YCbCr -> full-range R'G'B'. Curves stay sRGB end-to-end. */
function plateMetrics(path:string,fps:number,maxMs:number){
  assert(maxMs>100)
  const p=Bun.spawnSync({cmd:["ffmpeg","-nostdin","-v","error","-threads","1","-filter_threads","1","-i",path,"-map","0:v:0","-vf","scale=in_range=tv:out_range=pc:in_color_matrix=bt709:flags=accurate_rnd+bicubic,format=rgb24","-fps_mode","passthrough","-threads","1","-f","rawvideo","pipe:1"],stdout:"pipe",stderr:"pipe",timeout:maxMs-100})
  assert(p.success,p.stderr.toString())
  const pixels=p.stdout, N=fps/5
  assert.equal(pixels.length,96*54*3*N)
  const sums=[0,0,0],patch=[0,0,0],counts=[0,0,0]
  for(let f=0;f<N;f++){
    const expected=plate(f/fps)
    for(let y=0;y<54;y++)for(let x=0;x<96;x++){
      const kind=y<=9?0:y>=33&&y<=41?1:y>=47?2:-1
      if(kind<0)continue
      for(let c=0;c<3;c++){
        const value=pixels[((f*54+y)*96+x)*3+c]
        sums[kind]+=Math.abs(value-expected[(y*96+x)*4+c]);counts[kind]++
        if(kind===2)patch[c]+=value
      }
    }
  }
  const [gradientMAE,fineLinesMAE,flatPatchMAE]=sums.map((x,i)=>x/counts[i])
  assert(gradientMAE<5&&fineLinesMAE<22&&flatPatchMAE<6,JSON.stringify({gradientMAE,fineLinesMAE,flatPatchMAE}))
  return {gradientMAE,fineLinesMAE,flatPatchMAE,target:[174,98,56],observed:patch.map(x=>3*x/counts[2])}
}
if(import.meta.main){
  const start=performance.now(),out=resolve(".build","qa07-"+Date.now())
  mkdirSync(out,{recursive:true})
  console.log(out)
  writeFileSync(join(out,"markers.wav"),toneMarkers())
  const budget=()=>Math.floor((Number(process.argv[2]??19000)-performance.now()+start))
  const a=plateReceipt(out,30,"jpg",budget()),b=plateReceipt(out,60,"png",budget())
  assert.deepEqual(a.expected,b.expected.filter((_,i)=>i%2===0))
  assert.equal(a.receipt.verified.pcm!.hash,b.receipt.verified.pcm!.hash)
  const report={scope:"Synthetic codec exercise, NOT the action study",a,b,jpegReadback:plateMetrics(a.receipt.output,30,budget()),pngReadback:plateMetrics(b.receipt.output,60,budget()),elapsedMs:performance.now()-start}
  writeFileSync(join(out,"proof.json"),JSON.stringify(report,null,2),{flag:"wx"})
  console.log(JSON.stringify(report))
}
