import type {ProOptions} from '../render04/types'
export type Environment = NonNullable<ProOptions['env']>

function check(ok:unknown, why:string):asserts ok { if(!ok)throw new Error('HDR: '+why) }

/** Radiance RGBE panorama (+X east, -Y row order), never a local path.
 * Supports flat interleaved RGBE and independent plane RLE scanlines.
 * No XYZE, old 1/1/1/run, noncanonical orientation or concatenated frames.
 * Stored RGBE values are scene-linear channel values (no colorimetric remapping).
 * Header EXPOSURE is intentionally not inverted: use stop compensation via EV.
 */
export function decodeHDR(input:Uint8Array, ev=0, yawDeg=0):Environment {
  check(input instanceof Uint8Array && input.length<=40*1024*1024,'expected up to 40 MiB of bytes')
  check(Number.isFinite(ev)&&ev>=-16&&ev<=16&&Number.isFinite(yawDeg)&&Math.abs(yawDeg)<=3600,'gain or yaw out of bounds')
  const b=Buffer.from(input.buffer,input.byteOffset,input.byteLength)
  let at=0
  function line() {
    let end=at
    while(end<Math.min(b.length,16384)&&b[end]!==10)end++
    check(end<16384&&end<b.length,'invalid or oversized header')
    const out=b.toString('latin1',at,end).replace(/\r$/,'')
    at=end+1;return out
  }
  check(/^#\?(?:RADIANCE|RGBE)$/.test(line()),'bad signature')
  let formats=0
  for(let l=line();l.length;l=line()) if(l.startsWith('FORMAT=')){
    check(l==='FORMAT=32-bit_rle_rgbe','only FORMAT=32-bit_rle_rgbe is supported')
    formats++
  }
  check(formats===1,'expected a single FORMAT')
  const m=/^-Y\s+(\d+)\s+\+X\s+(\d+)\s*$/.exec(line())
  check(m,'expected -Y height +X width')
  const width=Number(m[2]),height=Number(m[1])
  check(width>=2&&height>=1&&width<=4096&&height<=2048&&width*height<=2097152,'dimensions outside bounded image budget')
  const rgb=new Float32Array(3*width*height), row=new Uint8Array(width*4)
  const shift=((Math.round(width*yawDeg/360)%width)+width)%width
  let peak=0
  for(let y=0;y<height;y++){
    check(at+4<=b.length,'truncated row')
    if(width>=8&&b[at]===2&&b[at+1]===2&&!(b[at+2]&128)){
      check(b.readUInt16BE(at+2)===width,'scanline width mismatch')
      at+=4
      for(let c=0;c<4;c++){
        let x=0
        while(x<width){
          check(at<b.length,'truncated run')
          const a=b[at++], run=a>128, n=run?a-128:a
          check(n>0&&x+n<=width&&at+(run?1:n)<=b.length,'run length or data out of range')
          if(run){const val=b[at++];for(let j=0;j<n;j++)row[4*(x++)+c]=val}
          else for(let j=0;j<n;j++)row[4*(x++)+c]=b[at++]
        }
      }
    }else{
      check(at+row.length<=b.length,'truncated flat scanline')
      row.set(b.subarray(at,at+row.length)); at+=row.length
      for(let x=0;x<width;x++)
        check(!(row[4*x]===1&&row[4*x+1]===1&&row[4*x+2]===1),'obsolete RGBE RLE not supported')
    }
    for(let x=0;x<width;x++){
      const i=4*x,j=3*(y*width+(x+shift)%width), e=row[i+3]
      if(!e)continue
      const scale=2**(e-136+ev)
      for(let c=0;c<3;c++){
        const value=(row[i+c]+.5)*scale
        check(value<=65504,'radiance above working range; decrease EV')
        rgb[j+c]=value;peak=Math.max(peak,value)
      }
    }
  }
  check(at===b.length,'unexpected extra bytes')
  check(peak>0,'unlit image')
  return {width,height,rgb}
}