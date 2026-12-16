import {describe,expect,test} from "bun:test"
import {existsSync,mkdirSync,readdirSync,writeFileSync} from "node:fs"
import {join} from "node:path"
import {randomUUID} from "node:crypto"
import {createHash} from "node:crypto"
import {display,unpack,over,linear,srgb,formatFor} from "./composite"
import {assemble,audioClock,describeOpaque} from "./assembly"
import {toneMarkers,plate} from "./proof"
import {encodeImage} from "../../output06/index"

describe("Cinema07 display and assembly gates",()=>{
  test("linear compositing and alpha",()=>{
    const white=Uint8Array.of(255,255,255,128),black=Uint8Array.of(0,0,0,255)
    expect(display(over(unpack(black),unpack(white)))).toEqual(Uint8Array.of(188,188,188,255))
    expect(display(unpack(Uint8Array.of(255,255,255,0)))).toEqual(Uint8Array.of(0,0,0,0))
    expect(formatFor(white).format).toBe("png")
    expect(formatFor(black,true).format).toBe("png")
    expect(formatFor(black)).toEqual({format:"jpeg",quality:93})
    expect(()=>over(unpack(black),unpack(white),-0.1)).toThrow()
    expect(()=>display(unpack(black),{exposure:Infinity})).toThrow()
  })
  test("transfer function, gradients and fine-detail motion",()=>{
    for(let i=0;i<256;i++)expect(srgb(linear(i/255))).toBeCloseTo(i/255,6)
    const px=plate(0)
    expect(display(unpack(px))).toEqual(px)
    expect(plate(1/60)).not.toEqual(px)
    for(let i=0;i<6;i++)expect(plate(i/30)).toEqual(plate(i*2/60))
    expect(describeOpaque(encodeImage({width:96,height:54,rgba:px}).data)).toEqual({width:96,height:54,codec:"mjpeg"})
    const frame={width:96,height:54,rgba:px}
    expect(describeOpaque(encodeImage(frame,{format:"png"}).data).codec).toBe("png")
    px[3]=254
    expect(()=>describeOpaque(encodeImage(frame,{format:"png"}).data)).toThrow(/nonopaque/)
    expect(()=>describeOpaque(Buffer.from([255,216,0,255,217]))).toThrow()
  })
  test("48 kHz cut samples contiguous; fractional 44.1k/24, terminal tail, no inferred sync",()=>{
    const tone=toneMarkers()
    const a=audioClock(tone,0,3,30,true),b=audioClock(tone,3,3,30,true)
    expect(a.stop).toBe(b.start);expect(b.stop).toBe(9600)
    expect(audioClock(toneMarkers(48000,9599,24),0,6,30).samples).toBe(9599)
    expect(audioClock(toneMarkers(44100,44100),1,1,24,true).start).toBe(1837)
    expect(()=>audioClock(tone,0,5,30)).toThrow(/overrun/)
    expect(()=>audioClock(tone,0,7,30)).toThrow(/before/)
  })
  test("reject frame gaps, mismatches, budget breaches, missing files, changed identity and accidental overwrite",()=>{
    const dir=join(".build","qa07-bad-"+randomUUID())
    mkdirSync(dir,{recursive:true})
    const output=join(dir,"hold.mp4"),path=join(dir,"frame.jpg"),bytes=encodeImage({width:96,height:54,rgba:plate(0)}).data
    writeFileSync(path,bytes,{flag:"wx"})
    const frame={frame:0,path,hash:createHash("sha256").update(bytes).digest("hex")}
    const o={frames:[frame],output,fps:30,maxMs:1000}
    expect(()=>assemble({...o,expectedCount:2})).toThrow(/count/)
    expect(()=>assemble({...o,maxMs:0})).toThrow(/time/)
    expect(()=>assemble({...o,maxMs:50})).toThrow(/allowance/)
    expect(()=>assemble({...o,frames:[frame,{...frame,frame:2}]})).toThrow(/gap/)
    expect(()=>assemble({...o,frames:[{...frame,hash:"wrong"}]})).toThrow(/damaged/)
    expect(()=>assemble({...o,frames:[path,path],identities:["A","B"]})).toThrow(/identity/)
    expect(()=>assemble({...o,frames:[join(dir,"missing.jpg")]})).toThrow()
    expect(existsSync(output)).toBe(false)
    expect(readdirSync(dir)).toEqual(["frame.jpg"])
    writeFileSync(output,Buffer.of(7),{flag:"wx"})
    expect(()=>assemble(o)).toThrow(/unused/)
  })
})