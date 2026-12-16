// Finish the approved film from already-committed, hash-checked plates.
import { join,resolve } from 'node:path'
import { copyFileSync,constants,readFileSync,mkdirSync,writeFileSync } from 'node:fs'
import { pressure } from '../../compute/profiles.ts'
import { Monitor } from '../../compute/resources.ts'
import { local,check,hash } from '../../cinema07/render/contract.ts'
import { decodePng } from '../../inspection/png.ts'
import { saveImage } from '../../output06/index.ts'
import { cut } from './edit.mjs'
import { verifyEdit,verifyExport } from './proof.mjs'
import { readJSON,authorize,number } from './reel.mjs'

function finish(root,budget,glb) {
  const start=performance.now()
  const monitor=new Monitor(root)
  const {width,height,sequence}=authorize(budget)
  const receipt=readJSON(join(root,'plates.json'))
  check(hash(JSON.stringify(budget))===receipt.budgetHash,'approval or scope changed')
  check(receipt.width===width&&receipt.height===height&&receipt.rendered===sequence.jobs.length,
    'unexpected plate count or dimensions')
  const allowance=Math.min(budget.reelCapMs-receipt.elapsedMs,budget.assemblyReserveMs)
  const remaining=()=>{
    const rest=Math.floor(allowance-(performance.now()-start))-500
    check(rest>0,'assembly allowance consumed; checkpoint, do not deliver')
    return rest
  }
  const safe=()=>{
    const state=monitor.read()
    check(pressure(state)!=='critical'&&state.diskFreeMB>=1500&&state.rssMB<700,'resource pressure, stop')
    remaining()
  }
  const run=(tool,args)=>{
    const r=Bun.spawnSync({cmd:[tool,...args],stdin:'ignore',stdout:'pipe',stderr:'pipe',
      timeout:remaining(),windowsHide:true,maxBuffer:4*1024*1024})
    check(!r.exitedDueToTimeout&&r.success,tool+' failed: '+r.stderr.toString().slice(-600))
    remaining()
    return r.stdout.toString()
  }
  safe()
  const evidence={edit:verifyEdit(),export:verifyExport(glb)}
  const plates=join(root,'plates')
  const lines=readFileSync(join(plates,'render.jsonl'))
  check(hash(lines)===receipt.ledgerHash,'changed ledger')
  const ledger=lines.toString().trim().split('\n').map(v=>JSON.parse(v))
  check(ledger.length===sequence.jobs.length,'wrong number of receipts')
  const clean=join(root,'clean'), titles=join(root,'titles')
  mkdirSync(clean); mkdirSync(titles)
  const metrics={inputMs:0,cutMs:0,pngEncodeMs:0,pngWriteMs:0,cleanCopyMs:0}
  const edited=[]
  let plate, index=-1
  for(const slot of sequence.slots) {
    safe()
    const before=performance.now()
    const source=join(plates,number(slot.plate))
    if (slot.plate!==index) {
      index=slot.plate
      const bytes=readFileSync(source), row=ledger[index], plan=sequence.jobs[index]
      check(row.f===index&&plan.name===row.name&&row.u===plan.u&&hash(bytes)===row.sha256,'changed plate')
      const pixel=decodePng(bytes)
      check(pixel.width===width&&pixel.height===height&&hash(pixel.pixels)===row.sourceSha256,'source pixel drift')
      plate={width,height,rgba:pixel.pixels}
    }
    const opened=performance.now()
    metrics.inputMs+=opened-before
    copyFileSync(source,join(clean,number(slot.frame)),constants.COPYFILE_EXCL)
    const ready=performance.now()
    metrics.cleanCopyMs+=ready-opened
    const shot=cut(plate,slot)
    metrics.cutMs+=performance.now()-ready
    const {encodeMs,writeMs,sha256}=saveImage(join(titles,number(slot.frame)),shot,{purpose:'master'})
    metrics.pngEncodeMs+=encodeMs
    metrics.pngWriteMs+=writeMs
    edited.push({frame:slot.frame,plate:index,clean:ledger[index].sha256,titled:sha256})
    if(!(slot.frame%90))console.log('edited',slot.frame,'/',sequence.slots.length)
  }
  writeFileSync(join(root,'edit.json'),JSON.stringify(edited,null,2),{flag:'wx'})
  const ff=['-nostdin','-hide_banner','-v','error','-xerror','-threads','1','-filter_threads','1','-protocol_whitelist','file,pipe']
  function encode(name,input) {
    safe()
    const output=join(root,name+'.mp4')
    const t=performance.now()
    run('ffmpeg',[...ff,'-n','-framerate','30','-start_number','0','-f','image2','-i',join(input,'%04d.png'),
      '-frames:v',String(sequence.slots.length),'-map','0:v:0','-an','-map_metadata','-1',
      '-vf','scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setsar=1',
      '-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709',
      '-c:v','libx264','-threads','1','-g','30','-crf','15','-preset','veryfast','-movflags','+faststart',output])
    const encoded=performance.now()
    const {streams}=JSON.parse(run('ffprobe',['-v','error','-protocol_whitelist','file','-show_streams','-of','json',output]))
    const v=streams[0]
    check(streams.length===1&&v.codec_name==='h264'&&v.r_frame_rate==='30/1'&&v.avg_frame_rate==='30/1'&&
      v.width===width&&v.height===height&&+v.nb_frames===sequence.slots.length&&
      Math.abs(Number(v.duration)-sequence.slots.length/30)<.0001,'unexpected video properties')
    const frames=run('ffmpeg',[...ff,'-i',output,'-map','0:v:0','-threads','1','-f','framehash','-hash','sha256','pipe:1'])
    check(frames.includes('#tb 0: 1/30'),'unexpected timebase')
    const rows=frames.split(/\r?\n/).filter(s=>s.startsWith('0,')).map(s=>s.split(',').map(x=>x.trim()))
    check(rows.length===sequence.slots.length&&rows.every((r,i)=>+r[2]===i&&+r[3]===1),'decode or cadence error')
    writeFileSync(join(root,name+'.framehash'),frames,{flag:'wx'})
    const bytes=readFileSync(output)
    const motion=sequence.spans.map((span,i)=>{
      const start=sequence.spans.slice(0,i).reduce((a,b)=>a+b,0)
      const hashes=rows.slice(start,start+span).map(r=>r.at(-1))
      return {start,span,distinct:new Set(hashes).size}
    })
    remaining()
    return {name,width,height,frames:rows.length,seconds:+v.duration,fps:v.avg_frame_rate,codec:v.codec_name,
      bytes:bytes.length,sha256:hash(bytes),motion,encodeMs:encoded-t,qcMs:performance.now()-encoded}
  }
  const videos=[encode('Brass and Tides',titles),encode('Brass and Tides - Clean',clean)]
  const result={metrics,videos,evidence,elapsedMs:Math.ceil(performance.now()-start),resources:monitor.read(),
    reelSpentMs:Math.ceil(receipt.elapsedMs+performance.now()-start)}
  writeFileSync(join(root,'assembly.json'),JSON.stringify(result,null,2),{flag:'wx'})
  console.log(JSON.stringify(result))
}

const [path,record,glb]=Bun.argv.slice(2)
check(path&&record&&glb,'assemble.mjs <plate-run-directory> <original-approved-budget.json> <revised-lamp.glb>')
finish(local(resolve(path)),readJSON(local(resolve(record))),glb)
