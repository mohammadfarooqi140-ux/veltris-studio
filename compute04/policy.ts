/**
 * Veltris 04 | local estimates, never an instruction embedded in a scene.
 * Costs are wall times on one execution lane. Every estimate has a high bound;
 * admission uses the bound rather than the most likely completion time.
 */
import {Monitor} from '../compute/resources';
import {MB,check,inRange,modeOf,only,policyFor,pressure,record,settingsOf,type Mode,type Settings} from '../compute/profiles';
import {digest} from '../delivery/session';
import type {ScenePacket} from '../viewport/contracts';
export type Backend='raster'|'ray';
export type Job={
  width:number;height:number;backend:Backend;frames?:number;samples?:number;bounces?:number;
  lights?:number;mode?:Mode;custom?:Settings;animationSteps?:number;
  triangles:number;visibleTriangles?:number;materials?:number;layers?:number;
  geometryBytes?:number;textureBytes?:number;timeLimitMs?:number;
};
export type SceneJob=Omit<Job,'triangles'|'visibleTriangles'|'materials'|'geometryBytes'|'textureBytes'>;
export type Observation={device:string;backend:Backend;cost:number;elapsedMs:number;triangles:number;pixels:number};
export function probeHardware(dir=process.cwd()){
  const m=new Monitor(dir);
  const r=m.read(), h=m.hardware;
  const device=digest(JSON.stringify([h.cpu,h.cores,h.os,h.bun,h.totalMB])).slice(0,20);
  return {...r,cpu:h.cpu,os:h.os,bun:h.bun,device,adapter:'CPU only' as const};
}
export type Hardware=ReturnType<typeof probeHardware>;
const ranges={
  width:[32,4096],height:[32,4096],frames:[1,3600],samples:[1,4096],lights:[0,256],bounces:[0,64],
  animationSteps:[0,1000000],triangles:[0,1e8],visibleTriangles:[0,1e8],materials:[0,100000],layers:[0,128],
  geometryBytes:[0,2**43],textureBytes:[0,2**43],timeLimitMs:[1,86400000]
} as const;
function normalize(input:Job){
  const j={frames:1,samples:1,bounces:input.backend==='ray'?2:0,lights:1,animationSteps:0,
    materials:1,layers:1,textureBytes:0,geometryBytes:0,visibleTriangles:input.triangles,...input};
  record(j);only(j,[...Object.keys(ranges),'backend','mode','custom']);
  const mode=modeOf(j.mode===undefined?'Eco':j.mode);
  check(j.backend==='ray'||j.backend==='raster','Only CPU raster and CPU ray are supported');
  for (const [k,[lo,hi]] of Object.entries(ranges)) {
    const n=j[k as keyof typeof ranges];
    if(k==='timeLimitMs'&&n===undefined)continue;
    check(inRange(n,lo,hi),'Out of range '+k);
  }
  check(j.width*j.height<=8388608,'Frame exceeds 8 MP limit');
  check(j.visibleTriangles<=j.triangles,'Visible count exceeds instance triangles');
  check(mode==='Custom'||j.custom===undefined,'Overrides require Custom');
  const custom=settingsOf(j.custom===undefined?{}:j.custom);
  check(!custom.gpu||custom.gpu==='cpu','This scheduler is CPU only');
  check(j.backend!=='raster'||j.bounces===0,'Raster does not provide specular bounces');
  return {...j,mode,custom};
}
export function sceneJob(scene:ScenePacket, request:SceneJob):Job{
  const counts=new Map<string,number>();
  let geometryBytes=0,textureBytes=0,triangles=0,visibleTriangles=0,lights=0;
  const objects=new Map(scene.objects.map(o=>[o.id,o]));
  const visibility=new Map<string,boolean>();
  function visible(id:string){
    if(visibility.has(id))return visibility.get(id)!;
    const path=new Set<string>();
    let next:string|undefined|null=id, shown=true;
    while(next){
      if(visibility.has(next)){shown=visibility.get(next)!;break;}
      check(!path.has(next),'Cyclic parent in snapshot');
      path.add(next);
      const obj=objects.get(next);
      check(obj,'Missing ancestor');
      if(obj.visible===false){shown=false;break;}
      next=obj.parent_id;
    }
    for(const key of path)visibility.set(key,shown);
    return shown;
  }
  for(const m of scene.meshes){
    check(m.indices.length%3===0&&!counts.has(m.id),'Invalid mesh');
    counts.set(m.id,m.indices.length/3);
    geometryBytes+=8*(m.positions.length+m.indices.length+(m.normals?.length??0)+(m.uvs?.length??0));
  }
  for(const o of scene.objects){
    if(o.kind==='light'&&visible(o.id))lights++;
    if(!o.mesh_id)continue;
    const n=counts.get(o.mesh_id);check(n!==undefined,'Missing mesh in snapshot');
    triangles+=n;if(visible(o.id))visibleTriangles+=n;
  }
  for(const m of scene.materials)textureBytes+=Buffer.byteLength(JSON.stringify(m));
  return {...request,triangles,visibleTriangles,materials:scene.materials.length,geometryBytes,textureBytes,
    lights:Math.max(request.lights??1,lights)};
}
export type Decision='automatic'|'approval'|'optimize'|'resource-limit'|'time-limit';
export function decide(highMs:number,frames=1):Decision {
  check(Number.isFinite(highMs)&&highMs>=0&&inRange(frames,1,3600),'Invalid total or frame count');
  // Conservative interpretation for substantial multi-frame productions: >1 min total.
  if(highMs>1800000&&frames===1)return 'optimize';
  if(highMs>600000||(frames>1&&highMs>60000))return 'approval';
  return 'automatic';
}
function prior(j:ReturnType<typeof normalize>,h:Hardware){
  const pix=j.width*j.height;
  const v=j.visibleTriangles;
  const accel=1+Math.log2(1+v/4000)*.12;
  const surface=1+.08*Math.max(0,j.layers-1)+.02*Math.log2(1+j.materials);
  // Provision cold JIT / worker startup on the small Windows reference host.
  // This is a cautious prior; compatible observations replace it via robust ratio.
  const prep=(j.backend==='ray'?1800:365)+.001*j.triangles+.0015*v+8*j.textureBytes/MB+.35*j.materials+.08*j.animationSteps;
  const draw=j.backend==='raster'
    ? pix*.0020*j.samples*surface*(1+.05*j.lights)+v*.004
    : pix*.0075*j.samples*surface*accel*(1+.27*j.bounces)*(1+.3*j.lights)+v*.006+110;
  // One worker; no assumed speedup from core count. Preserve agency of measured samples.
  return Math.max(1,(prep+draw)*(h.cores<=2?1.25:1));
}
function median(xs:number[]){
  const a=xs.slice().sort((a,b)=>a-b), i=a.length>>1;return a.length%2?a[i]:(a[i-1]+a[i])/2;
}
function baseEstimate(job:Job,h=probeHardware(),history:readonly Observation[]=[],cacheHits=0) {
  const j=normalize(job);
  check(inRange(cacheHits,0,j.frames),'Cache hits must come from verified frame receipts');
  const cap=policyFor(j.mode,{...j.custom,gpu:'cpu'},h);
  const baseline=prior(j,h);
  const ratios=history.slice(-96).filter(x=>
    x.device===h.device&&x.backend===j.backend&&inRange(x.cost,1,1e14,false)&&inRange(x.elapsedMs,.1,86400000,false)
    &&x.pixels>=j.width*j.height/16&&x.pixels<=j.width*j.height*16
    &&Math.max(1,x.triangles)<=Math.max(1,j.triangles)*4&&Math.max(1,x.triangles)>=Math.max(1,j.triangles)/4
    &&x.cost/baseline>=1/32&&x.cost/baseline<=32
  ).slice(-16).map(x=>x.elapsedMs/x.cost);
  const n=ratios.length;
  const central=n?median(ratios):1;
  const dev=n?median(ratios.map(v=>Math.abs(v-central)))/central:1;
  const confidence=n>=6&&dev<.2?'medium':n?'limited':'uncalibrated';
  const multiplier=n?Math.max(.3,central):1;
  // Uncalibrated values are planning priors, not benchmark promises.
  const perFrameMs=baseline*multiplier;
  const cost=perFrameMs*(j.frames-cacheHits)+cacheHits*(8+.00006*j.width*j.height);
  const expectedMs=Math.ceil(cost);
  const spread=n===0?4:Math.max(n<3?2.2:1.5,1+dev*3,Math.max(...ratios)/multiplier*1.15);
  // Cold-start/JIT and scene coverage vary substantially; the original 4x
  // lower band missed a fast sparse 720p study. Do not loosen the upper gate.
  const lowMs=Math.max(1,Math.floor(cost/(n?spread:6)));
  // History may inform the likely time, but cannot relax the uncached admission
  // threshold. Only the caller's verified frame cache can remove actual work.
  const uncached=baseline*(j.frames-cacheHits)+cacheHits*(8+.00006*j.width*j.height);
  const highMs=Math.ceil(Math.max(cost*spread,uncached*4));
  // Allow the 16B/px accumulator and transferred floats, denoiser/copy +
  // guide, 4B display RGBA, 12B unclipped RGB, and codec scratch. This is
  // a conservative working estimate, not a measured whole-process RSS limit.
  const estimateMiB=Math.ceil(64+(j.geometryBytes*5+j.textureBytes*5+j.visibleTriangles*(j.backend==='ray'?600:240)
    +j.width*j.height*(j.backend==='ray'?112:96*Math.min(4,j.samples)))/MB);
  const resources=pressure(h);
  let decision=decide(highMs,j.frames);
  if(estimateMiB>cap.memoryMB||resources==='critical'||cap.diskMB<1)decision='resource-limit';
  else if(j.timeLimitMs!==undefined&&highMs>j.timeLimitMs)decision='time-limit';
  const alternatives:string[]=[];
  if(decision!=='automatic'){
    if(j.width>64&&j.height>64) alternatives.push('Offer a separate half-width, half-height proof with the same scene and camera.');
    if(j.samples>1)alternatives.push('Offer a separate proof at '+Math.max(1,Math.floor(j.samples/2))+' samples, never mutate the master.');
    if(!n)alternatives.push('Calibrate a low-resolution still on the same device and backend; no full sequence started.');
    if(decision==='resource-limit')alternatives.push('Wait for memory or disk headroom or choose an explicit higher local budget.');
    alternatives.push('Reuse verified checkpoints; optimize the entire batch before reconsidering cost.');
  }
  return {decision,expectedMs,lowMs,highMs,perFrameMs:Math.ceil(perFrameMs),estimateMiB,confidence,
    pressure:resources,calibration:{samples:n,priorMs:baseline,medianRatio:central,madFraction:dev},
    cacheHits,alternatives,backend:j.backend,profile:j.mode,execution:'single CPU lane, local only',
    memoryCapMiB:cap.memoryMB,diskCapMiB:cap.diskMB,frames:j.frames,device:h.device};
}
/** Compare lower cost proofs without changing the admitted job, frame count or backend.
 * No proposed proof claims equivalence to a final or reuses a mismatched cache. */
export function estimateJob(job:Job,h=probeHardware(),history:readonly Observation[]=[],cacheHits=0) {
  const result=baseEstimate(job,h,history,cacheHits);
  type Proof={kind:string;width:number;height:number;samples:number;frames:number;expectedMs:number;
    lowMs:number;highMs:number;decision:Decision;confidence:string;equivalent:false};
  const pricedProofs:Proof[]=[];
  if(result.decision!=='automatic'){
    const {width,height,samples=1}=job;
    const add=(kind:string,w:number,ht:number,spp:number)=>{
      const p=baseEstimate({...job,width:w,height:ht,samples:spp},h,history,0);
      pricedProofs.push({kind,width:w,height:ht,samples:spp,frames:p.frames,
        lowMs:p.lowMs,expectedMs:p.expectedMs,highMs:p.highMs,decision:p.decision,
        confidence:p.confidence,equivalent:false});
    };
    const quarter=width>=64&&height>=64;
    if(quarter)add('quarter-pixels',Math.floor(width/2),Math.floor(height/2),samples);
    if(samples>1)add('reduced-samples',width,height,Math.floor(samples/2));
    if(quarter&&samples>1)add('combined',Math.floor(width/2),Math.floor(height/2),Math.floor(samples/2));
    pricedProofs.sort((a,b)=>a.highMs-b.highMs);
  }
  return {...result,pricedProofs};
}
export function planScene(scene:ScenePacket,o:SceneJob,h=probeHardware(),history:readonly Observation[]=[]){
  return estimateJob(sceneJob(scene,o),h,history);
}
export function observe(job:Job,elapsedMs:number,h=probeHardware()):Observation{
  const j=normalize(job);
  check(inRange(elapsedMs,.1,86400000,false),'Invalid calibration duration');
  return {device:h.device,backend:j.backend,elapsedMs,cost:prior(j,h),triangles:j.triangles,pixels:j.width*j.height};
}
/** Never silently degrade a required optical effect in exchange for a cheaper frame. */
export function strategy(req:{goal:'inspect'|'product'|'preview';glass?:boolean;reflections?:boolean;rayReady:boolean}) {
  check(['inspect','product','preview'].includes(req.goal)&&typeof req.rayReady==='boolean','Invalid strategy request');
  const ray=req.goal==='product'||!!req.glass||!!req.reflections;
  if(ray&&!req.rayReady)return {backend:null,reason:'Required optical backend unavailable; no silent approximation.'} as const;
  return ray?{backend:'ray',reason:'Optical transport requested.'} as const:
    {backend:'raster',reason:'Existing local CPU inspection without optical transport.'} as const;
}

/** Whole legacy package gate, after delivery.configure validation. No rendering.
 * Includes the six hero angles, four geometry passes, two material passes,
 * doubled offline dimensions, both possible movies and encoding allowances.
 * Source / GLB-only requests are not render operations.
 */
export function estimateLegacyDelivery(scene:ScenePacket,settings:{
  width:number;height:number;frames:number;profiles:readonly string[]
},h=probeHardware(),history:readonly Observation[]=[]){
  const {width,height,frames,profiles}=settings;
  const allowed=['draft','geometry','material','final','offline','animation','turntable','source','glb'];
  check(Array.isArray(profiles)&&profiles.length>0&&new Set(profiles).size===profiles.length&&
    profiles.every(x=>allowed.includes(x)),'Expected validated delivery profiles');
  check(inRange(frames,1,7200)&&inRange(width,64,4096)&&inRange(height,64,4096)&&width*height<=8388608,'Invalid legacy settings');
  const has=(x:string)=>profiles.includes(x);
  const videoCount=Number(has('animation'))+Number(has('turntable'));
  const draft=Number(has('draft'))+4*Number(has('geometry'))+Number(has('material'));
  const quality=Number(has('material'))+6*Number(has('final'));
  const offline=Number(has('offline'));
  const count=draft+quality+offline+frames*videoCount;
  const sceneInfo=sceneJob(scene,{width,height,backend:'raster'});
  const components:Array<ReturnType<typeof estimateJob>>=[];
  const add=(w:number,hg:number,passes:number,samples:number,animated=false)=>{
    if(passes===0)return;
    components.push(estimateJob({...sceneInfo,width:w,height:hg,samples,frames:passes,
      animationSteps:animated?scene.objects.length:0},h,history));
  };
  add(width,height,draft,1);add(width,height,quality,width*height<=1048576?4:1);
  add(width*2,height*2,offline,1);
  if(has('animation'))add(width,height,frames,1,true);
  if(has('turntable'))add(width,height,frames,1);
  const encode=videoCount*(800+frames*(16+width*height*.00012));
  const total=(k:'expectedMs'|'lowMs'|'highMs')=>components.reduce((s,c)=>s+c[k],0);
  const lowMs=Math.floor(total('lowMs')+encode*.5);
  const expectedMs=Math.ceil(total('expectedMs')+encode);
  const highMs=Math.ceil(total('highMs')+encode*3);
  let decision=decide(highMs,videoCount>0||count>=12?2:1);
  if(!videoCount&&highMs>1800000)decision='optimize';
  if(components.some(c=>c.decision==='resource-limit'))decision='resource-limit';
  const alternatives=decision==='automatic'?[]:[
    'Review the full package estimate before starting any heavy computation.',
    'Offer a lower-resolution proof or shorter purpose-built sample; never split to bypass approval.',
    'Retain original native detail; request explicit approval for any substantial full sequence.'
  ];
  return {decision,lowMs,expectedMs,highMs,estimateMiB:Math.max(0,...components.map(x=>x.estimateMiB)),
    frames:count,videoCount,stillCount:draft+quality+offline,components,alternatives,
    confidence:components.every(c=>c.confidence!=='uncalibrated')&&components.length?'limited':'uncalibrated'};
}
