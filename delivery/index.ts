/** Project 03 local presentation delivery. Caller authorizes the folder; scene is never mutated. */
import {readFileSync} from 'node:fs';
import {basename} from 'node:path';
import type {Scene} from '../app/contracts';
import {ensure} from '../app/guard';
import {inspectScene,type InspectOptions} from '../inspection/index';
import {configure,type DeliveryOptions} from './config';
import {estimateLegacyDelivery} from '../compute04/policy';
import {Journal,mib,digest,type Receipt} from './session';
import {checkCancel,contact,glbArchive,resolve2x,validatePNG} from './media';
import {movie,type Movie} from './movies';

export {profiles,type DeliveryOptions,type Profile,type Progress} from './config';
type Dimensions={width?:number;height?:number;duration?:number;fps?:number;frames?:number};
export type Artifact=Dimensions&{
  type:string;location:string;mime:string;bytes:number;assetRevision:number;sha256:string;
  validation:{status:'passed';checks:string};limitations:string[];
};
type Plan={type:string;file:string;view:string;mode:string;quality:'draft'|'final'};
const plan=(type:string,view='perspective',mode='beauty',quality:'draft'|'final'='final'):Plan=>
  ({type,file:type+'.png',view,mode,quality});
export async function deliverScene(input:Scene,options:DeliveryOptions){
  const t=performance.now(),{signal,onProgress}=options;
  checkCancel(signal);
  const raw=JSON.stringify(input);
  ensure(raw&&Number.isInteger(input.revision)&&input.id&&input.objects?.length&&input.meshes?.length,
    'Expected populated native scene from query_scene');
  const length=Buffer.byteLength(raw);
  ensure(length<=96*mib,'Native snapshot exceeds delivery limit','resource_limit');
  const {settings,budgetMiB,diskMiB,estimateMiB}=configure(input,options,length);
  const timePlan=estimateLegacyDelivery(input,settings);
  ensure(timePlan.decision==='automatic','Delivery not started: '+timePlan.decision+'. Estimated range '+timePlan.lowMs+'–'+timePlan.highMs+' ms. Reduce output size, video duration or frame rate.','render_budget');
  // Own a compact immutable source packet, not a live scene or caller-provided transform array.
  const scene:Scene=JSON.parse(raw);
  const sha256=digest(raw),key=digest(JSON.stringify({sha256,settings}));
  const {width:w,height:h,profiles,cameraId,detailIds,frames,fps}=settings;
  const plans:Plan[]=[];
  if(profiles.includes('draft'))plans.push(plan('draft','isometric','beauty','draft'));
  if(profiles.includes('geometry'))for(const mode of ['wireframe','normals','silhouette','depth'])
    plans.push(plan(mode,'isometric',mode,'draft'));
  if(profiles.includes('material'))plans.push(plan('material','isometric'),plan('material-id','isometric','material-id','draft'));
  const hero=cameraId?'camera':'perspective',full=profiles.includes('final');
  if(full)plans.push(plan('beauty',hero),plan('transparent','perspective'),plan('front','front'),
    plan('right','right'),plan('rear','rear'),plan('detail','detail'));
  if(profiles.includes('offline'))plans.push(plan('offline',hero));
  const videos=profiles.filter((p):p is Movie=>p==='turntable'||p==='animation');
  const total=plans.length+Number(full)+Number(profiles.includes('source'))+Number(profiles.includes('glb'))+videos.length*(frames+1);
  const job=new Journal(options.outputDir,key,diskMiB*mib);
  const artifacts:Artifact[]=[];
  let completed=0,cacheHits=0,peakBunRss=process.memoryUsage().rss;
  const progress=(phase:string)=>({phase,completed,total,cacheHits,ms:Math.round(performance.now()-t)});
  function saveCheckpoint(phase:string){
    job.atomic('progress.json',JSON.stringify({key,assetRevision:scene.revision,...progress(phase)},null,2)+'\n');
  }
  async function step(phase:string,reused=false,count=1){
    completed+=count;
    if(reused)cacheHits+=count;
    peakBunRss=Math.max(peakBunRss,process.memoryUsage().rss);
    if(!phase.includes(':')||completed%12===0)saveCheckpoint(phase);
    onProgress?.(progress(phase));
    await Bun.sleep(0);
    checkCancel(signal);
    ensure(performance.now()-t<600_000,'The delivery reached its automatic time budget. Retain its checkpoint and review a smaller workload.','render_budget');
  }
  function add(type:string,location:string,mime:string,receipt:Receipt,dim:Dimensions={}){
    artifacts.push({type,location,mime,...dim,bytes:receipt.size,sha256:receipt.sha256,assetRevision:scene.revision,
      validation:{status:'passed',checks:receipt.validation},limitations:receipt.limitations});
  }
  try{
    saveCheckpoint('started');
    onProgress?.(progress('started'));
    checkCancel(signal);
    if(profiles.includes('source')){
      const name='asset.veltris.json',prior=job.lookup(name);
      const result=prior??job.store(name,Buffer.from(raw),'JSON parsed; exact native snapshot SHA-256 readback',
        ['Place a copy in projects/ and open with open_project. Local undo history is not embedded.']);
      ensure(result.sha256===sha256,'Native project digest mismatch','validation_failed');
      add('source',name,'application/json',result);
      await step('source',!!prior);
    }
    for(const p of plans){
      const prior=job.lookup(p.file);
      if(prior)add(p.type,p.file,'image/png',prior,{width:w,height:h});
      else{
        const offline=p.type==='offline',transparent=p.type==='transparent',factor=offline?2:1;
        const opts:InspectOptions={views:[p.view],modes:[p.mode],quality:p.quality,lighting:'studio',transparent,
          width:w*factor,height:h*factor,cameraId:p.view==='camera'?cameraId:undefined};
        if(p.type==='detail')Object.assign(opts,{focusIds:detailIds,azimuth:-36,elevation:16,margin:.025,fov:26});
        const {images,metadata}=inspectScene(scene,opts,{cancelled:()=>!!signal?.aborted});
        const data=offline?resolve2x(images[0].bytes,w,h):images[0].bytes;
        checkCancel(signal);
        const limitations:string[]=[];
        if(p.type==='detail'&&!detailIds)limitations.push('Automatic tight three-quarter framing; supply detailIds for part-level targeting.');
        if(p.mode==='beauty')limitations.push('CPU raster, studio lighting, '+metadata.samplesPerPixel*factor*factor+' samples per output pixel; not a path-traced result.');
        const receipt=job.store(p.file,data,validatePNG(data,w,h,transparent),limitations);
        add(p.type,p.file,'image/png',receipt,{width:w,height:h});
      }
      await step(p.type,!!prior);
    }
    if(full){
      const file='contact.png',prior=job.lookup(file);
      if(prior){
        const head=readFileSync(job.path(file));
        add('contact',file,'image/png',prior,{width:head.readUInt32BE(16),height:head.readUInt32BE(20)});
      }else{
        const sheet=contact(function*(){
          for(const name of ['beauty.png','front.png','right.png','rear.png'])yield readFileSync(job.path(name));
        },w,h);
        const validation=validatePNG(sheet.data,sheet.width,sheet.height);
        const receipt=job.store(file,sheet.data,validation,['Clockwise from top left: beauty, front, rear, right.']);
        add('contact',file,'image/png',receipt,{width:sheet.width,height:sheet.height});
      }
      await step('contact',!!prior);
    }
    if(profiles.includes('glb')){
      const file='asset.glb',prior=job.lookup(file);
      let receipt=prior;
      if(!receipt){
        const asset=await glbArchive(scene);
        checkCancel(signal);
        receipt=job.store(file,asset.data,asset.validation,asset.limitations);
      }
      add('glb',file,'model/gltf-binary',receipt);
      await step('glb',!!prior);
    }
    for(const kind of videos){
      const file=kind+'.mp4',prior=job.lookup(file);
      const receipt=prior??await movie(scene,settings,kind,job,step,signal);
      add(kind,file,'video/mp4',receipt,{width:w,height:h,fps,frames,duration:frames/fps});
      await step(kind,!!prior,prior?frames+1:1);
    }
    ensure(completed===total&&artifacts.every(a=>a.sha256===job.lookup(a.location)?.sha256),
      'Output changed during delivery','validation_failed');
    const manifest={schema:'veltris.delivery/1',folder:'deliveries/'+basename(job.dir),manifest:'manifest.json',
      job:key,sceneId:scene.id,assetRevision:scene.revision,sceneSha256:sha256,settings,artifacts,
      run:{...progress('complete'),budgetMiB,diskMiB,estimateMiB,preflight:{lowMs:timePlan.lowMs,expectedMs:timePlan.expectedMs,highMs:timePlan.highMs,decision:timePlan.decision,confidence:timePlan.confidence},sampledPeakBunRssMiB:Math.ceil(peakBunRss/mib)},
      limitations:['RAM estimate is not an OS cap. RSS samples exclude external processes.',
        'Technical validation is not artistic approval. Review framing, motion, scale and shading before handoff.',
        'No automatic upload. Artifact locations are relative to this manifest.']};
    checkCancel(signal);
    saveCheckpoint('complete');
    job.atomic('manifest.json',JSON.stringify(manifest,null,2)+'\n');
    return manifest;
  }catch(e){
    try{saveCheckpoint(signal?.aborted?'cancelled':'interrupted');}catch{}
    checkCancel(signal);
    throw e;
  }finally{job.close();}
}
