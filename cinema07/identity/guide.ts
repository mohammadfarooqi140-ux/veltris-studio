/** Local, assisted visual reference. No matching against a database, no
 * detection or recognition, no identifiers, no paths and no implicit logging.
 * Caller supplies personally authorized, upright sRGB image bytes and points.
 * The resulting editable recipe is sensitive; keep in memory or outside
 * the engine repository. Do not pass personal subjects to study.ts. */
import type {Actor07Options} from './index'
import type {Vector as V} from '../../app/contracts'
import {spawnSync} from 'node:child_process'
type Point=[number,number]
type UnitRatioPair=[Point,Point]
export type Front07={image:Uint8Array;eyes:UnitRatioPair;jaw:UnitRatioPair;cheek:Point;hair?:Point}
export type Side07={image:Uint8Array;view:'profile'|'three-quarter';nose:Point;upperLip:Point;eye:Point;chin:Point}
export type Guide07={rights:'self'|'permission'|'original-fixture';front:Front07;side?:Side07}
function condition(ok:unknown):asserts ok{if(!ok)throw Error('Invalid private input: use upright PNG/JPEG with non-overlapping normalized landmarks')}
function decode(data:Uint8Array){
  condition(data instanceof Uint8Array&&data.byteLength>=32&&data.byteLength<=16*1024*1024)
  const b=Buffer.from(data.buffer,data.byteOffset,data.byteLength)
  const png=b.toString('hex',0,8)==='89504e470d0a1a0a'&&b.toString('ascii',12,16)==='IHDR'
  let w=0,h=0
  if(png){w=b.readUInt32BE(16);h=b.readUInt32BE(20)}
  else{
    condition(b.readUInt16BE(0)===0xffd8)
    for(let n=2;n+9<=b.length;){
      condition(b[n]===255)
      const marker=b[n+1],len=b.readUInt16BE(n+2)
      if(marker===0xc0||marker===0xc1||marker===0xc2){w=b.readUInt16BE(n+7);h=b.readUInt16BE(n+5);break}
      condition(len>1&&marker!==0xda)
      n+=2+len
    }
  }
  condition(w>=32&&h>=32&&w<=8192&&h<=8192&&w*h<=16000000)
  // Force one still via pipes. No URL/file/playlist input, autorotation, reports or side files.
  const res=spawnSync('ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-threads','1','-filter_threads','1',
    '-protocol_whitelist','pipe','-f','image2pipe','-vcodec',png?'png':'mjpeg','-noautorotate','-i','pipe:0',
    '-vframes','1','-vf','scale=192:192:flags=area','-vcodec','rawvideo','-threads','1','-f','rawvideo','-pix_fmt','rgb24','pipe:1'],
    {input:b,windowsHide:true,timeout:10000,maxBuffer:256*1024,
      env:{PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,WINDIR:process.env.WINDIR}})
  condition(res.status===0&&res.stdout.length===192*192*3)
  return {w,h,pixels:res.stdout}
}
function mark(p:Point):Point{
  condition(Array.isArray(p)&&p.length===2&&p.every(x=>Number.isFinite(x)&&x>=.015&&x<=.985));return p
}
function patch(pixels:Uint8Array,point:Point):V{
  const [px,py]=mark(point).map(v=>Math.round(v*191))
  return [0,1,2].map(k=>{
    const a:number[]=[]
    for(let i=px-2;i<=px+2;i++)for(let j=py-2;j<=py+2;j++)a.push(pixels[(j*192+i)*3+k])
    const v=a.sort((x,y)=>x-y)[12]/255
    return +((v<=.04045?v/12.92:((v+.055)/1.055)**2.4)).toFixed(5)
  }) as V
}
const clamp=(v:number)=>Math.max(-1,Math.min(1,v))
export function guideFromReference07(input:Guide07){
  if(!['self','permission','original-fixture'].includes(input?.rights))throw Error('Confirm rights before decoding any reference.')
  const {front,side}=input
  condition(front&&front.eyes?.length===2&&front.jaw?.length===2)
  const {w,h,pixels}=decode(front.image)
  try{
    function distance([a,b]:UnitRatioPair){
      mark(a);mark(b);const d=Math.hypot((b[0]-a[0])*w,(b[1]-a[1])*h)
      condition(d>w*.02);return d
    }
    const ratio=distance(front.jaw)/distance(front.eyes)
    condition(ratio>.6&&ratio<4)
    const sliders:Actor07Options={jawWidth:clamp((ratio-1.83)/.35),skin:patch(pixels,front.cheek)}
    if(front.hair)sliders.hairColor=patch(pixels,front.hair)
    if(side){
      const {view,nose,upperLip,eye,chin}=side
      condition(view==='profile'||view==='three-quarter')
      ;[nose,upperLip,eye,chin].forEach(mark)
      const additional=decode(side.image)
      try{
        const height=(chin[1]-eye[1])*additional.h
        condition(height>additional.h*.04&&nose[1]>eye[1]&&chin[1]>upperLip[1])
        const k=Math.abs(nose[0]-upperLip[0])*additional.w/height
        sliders.tipProjection=clamp((k-(view==='profile'?.18:.12))/.08)*(view==='profile'?1:.55)
      }finally{additional.pixels.fill(0)}
    }
    return {sliders,uncertain:['cheek depth','brow shape','expression','body scale','hair style',
      'apparent swatch colours depend on illumination and camera processing',
      side?'nose projection approximate; perspective not calibrated':'nose depth unavailable; choose manually'],
      persistence:'private-memory-only' as const}
  }finally{pixels.fill(0)}
}