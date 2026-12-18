import {randomUUID,createHash} from 'node:crypto';
import {lstatSync,mkdirSync,realpathSync} from 'node:fs';
import {rename,unlink,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import type {Args,Scene} from './contracts';
import {authorizeEdit,ensure,only,record,stem} from './guard';

type Description={about:string,args:Record<string,string>,kind:'read'|'edit'|'file'|'job'|'session'};
const op=(about:string,args:Record<string,string>,kind:Description['kind']='read'):Description=>({about,args,kind});
export const operations:Record<string,Description>={
  project04_import_static_glb:op('Compile bounded static GLB bytes into native commands. No external resources, paths or network.',{bytesBase64:'canonical base64, up to 8 MiB decoded',namespace:'short alphanumeric import prefix'}),
  project06_exchange:op('Export a local budgeted GLB, embedded glTF, or static OBJ with exact capability warnings.',{folder:'new local delivery folder','format?':'glb, gltf, or obj','options?':'target profile and bounded atlas/simplify/compress/size settings','collision?':'optional static OBJ collision boxes'},'file'),
  project06_estimate:op('Estimate one local image without doing the work.',{ 'width?':'pixels','height?':'pixels','backend?':'auto, raster or ray','purpose?':'inspection, preview, master or radiance','format?':'jpg, png or hdr','intent?':'inspection or optics','cameraId?':'camera object ID','view?':'single named view','preset?':'draft, balanced or studio','samples?':'ray samples','bounces?':'ray bounces','transparent?':'boolean','lighting?':'studio or environment','jpegQuality?':'1–100 for JPEG'}),
  project06_image:op('Render and encode one local image; JPEG is default for opaque inspection, PNG for alpha/masters, HDR for scene-linear radiance.',{folder:'new local delivery folder','width?':'pixels','height?':'pixels','backend?':'auto, raster or ray','purpose?':'inspection, preview, master or radiance','format?':'jpg, png or hdr','intent?':'inspection or optics','cameraId?':'camera object ID','view?':'single named view','preset?':'draft, balanced or studio','samples?':'ray samples','bounces?':'ray bounces','transparent?':'boolean','lighting?':'studio or environment','jpegQuality?':'1–100 for JPEG'},'job'),
  project05_actor:op('Compile a new sailor with editable skinning and a facial expression clip.',{'options?':'same bounded input as project05_character'}),
  project05_harbour_pose:op('Sample stable object transforms from the active integrated harbour scene; no mutation.',{time:'seconds 0..8','ids?':'1..12 object IDs'}),
  project05_harbour_export:op('Export baked vessel, cloth, sail, ropes, water and native skeletal tracks where representable. Native scene is unchanged.',{folder:'new local delivery folder','profile?':'archive or game'},'file'),
  project05_harbour_render:op('Render one budget-checked local CPU PNG from an exact integrated harbour pose.',{time:'seconds 0..8',folder:'new local delivery folder','cameraId?':'existing camera ID','width?':'pixels','height?':'pixels'},'job'),
  project05_character:op('Compile an original editable adult sailor for native preview and commit.',{'options?':'bounded character proportions, identity, pose origin, costume and facial options'}),
  project04_material:op('Compile a procedural P04 material for native candidate review.',{id:'material ID',kind:'surface family','optics?':'bounded optical properties','size?':'128, 256, or 512','patch?':'bounded displaced surface cage'}),
  project04_geometry:op('Compile a P04 precision surface candidate.',{id:'object ID','name?':'display name',recipe:'typed turn, nurbs, field or cage','placement?':'material, parent, transform','rebuild?':'replace eligible existing editable mesh'}),
  project04_sculpt:op('Compile sculpted geometry as a distinct editable object. Source remains unchanged.',{sourceId:'existing mesh object ID',id:'new object ID',name:'display name',recipe:'bounded sculpt steps and protection mask'}),
  project04_estimate:op('Estimate an offline Project 04 ray render without launching it.',{ 'width?':'pixel width','height?':'pixel height','samples?':'samples per pixel','bounces?':'maximum bounce depth','cameraId?':'native camera ID','preset?':'draft, balanced, studio','lightingPreset?':'porcelain, nocturne, gallery, north'}),
  project04_render:op('Render one local PNG; fail closed when estimated budget needs approval.',{folder:'deliveries folder basename','width?':'pixel width','height?':'pixel height','samples?':'samples per pixel','bounces?':'maximum bounce depth','cameraId?':'native camera ID','preset?':'draft, balanced, studio','lightingPreset?':'porcelain, nocturne, gallery, north','transparent?':'boolean','floor?':'boolean','exposure?':'stops','tone?':'filmic or neutral','azimuth?':'degrees','elevation?':'degrees','indirect?':'boolean','adaptive?':'relative sample error'},'job'),
  model_compile:op('Compile an editable bounded loft/sweep candidate. Does not write scene.',{id:'object ID',name:'display name',recipe:'loft or sweep recipe',placement:'optional material_id, parent_id and transform'}),
  model_pattern:op('Compile bounded linked radial, linear or surface-scattered instances.',{id:'source object ID',prefix:'instance ID prefix',pattern:'typed pattern', 'target?':'surface object ID for scatter'}),
  model_rebuild:op('Compile a new candidate for an unlocked, unshared loft or sweep with metadata.construction. No skin, native modifiers or independent mesh edits. Preserves the object ID.',{id:'object ID from model_compile and candidate_apply; inspect query_object first',recipe:'complete revised loft or sweep recipe, not a patch; see examples/first-scene.ts'}),
  diagnose_mesh:op('Measure closedness, degeneracy, connectivity, normalization and bounded intersection evidence.',{id:'object ID',maxPairs:'optional integer pair budget'}),
  inspect_views:op('Produce a named local visual packet from scene, viewpoint and layer choices.',{folder:'new output folder basename under deliveries',views:'optional view names',modes:'optional inspection layers',width:'pixel width',height:'pixel height',objectIds:'optional stable IDs',focusIds:'optional stable IDs',transparent:'optional alpha',lighting:'studio or environment',quality:'draft or final',time:'optional animation time',clip_id:'optional clip',cameraId:'existing camera ID',turntable:'optional count'},'file'),
  render_delivery:op('Produce a resumable named CPU presentation from an immutable scene snapshot.',{folder:'output name under deliveries',profiles:'preset list',width:'pixel width',height:'pixel height',fps:'frames per second',duration:'seconds',animationClip:'clip ID',cameraId:'camera ID',detailIds:'stable detail IDs',budgetMiB:'optional memory ceiling',diskMiB:'optional cache ceiling'},'job'),
  craft_material:op('Compile an editable textured native material, then apply as a separate transaction.',{id:'material ID',kind:'surface family',color:'hex sRGB',layers:'optional typed procedural layers',size:'128,256,512'}),
  craft_mechanism:op('Compile checked articulated mechanical tracks, no automatic commit.',{id:'clip ID',duration:'seconds',parts:'spin, rock, slide or sliderCrank declarations',replace:'optional boolean'}),
  craft_physics:op('Bake bounded approximate body/constraint/contact motion into native tracks.',{id:'clip ID',duration:'seconds',bodies:'body specifications',links:'optional links',water:'optional wave settings'}),
  craft_character:op('Compile a parametric clothing/rig variant and compatible native action.',{id:'root ID',origin:'XYZ',height:'metres',build:'proportion factor',action:'existing reusable action family'})
};

function safeFolder(root:string,folder:unknown,fresh:boolean){
 const base=realpathSync(root), name=stem(folder);
 const dir=resolve(base,'deliveries');const out=join(dir,name);
 for(const p of [dir,out]){
  const old=lstatSync(p,{throwIfNoEntry:false});
  ensure(!fresh||p!==out||!old,'Pick a new inspection folder name','exists');
  if(!old)mkdirSync(p);
  const stat=lstatSync(p);
  ensure(stat.isDirectory()&&!stat.isSymbolicLink()&&realpathSync(p).toLowerCase()===p.toLowerCase(),'Artifact folder cannot redirect','invalid_path');
 }
 return out;
}
async function inNewFolder(dir:string,name:string,data:Uint8Array|string){
 ensure(/^[a-z0-9][a-z0-9.-]{0,98}$/i.test(name)&&!name.includes('..'),'Bad generated filename');
 const path=join(dir,name);
 const tmp=join(dir,'write-'+randomUUID()+'.tmp');
 try{await writeFile(tmp,data,{flag:'wx'});await rename(tmp,path);}
 catch(e){await unlink(tmp).catch(()=>{});throw e;}
 return {file:name,bytes:typeof data==='string'?Buffer.byteLength(data):data.byteLength,sha256:createHash('sha256').update(data).digest('hex')};
}
const commands=(edits:{op:string;args:Args}[])=>{
 ensure(edits.length&&edits.length<=256,'Expected a bounded candidate batch');
 for(const e of edits)authorizeEdit(e.op,e.args);
 return edits;
};
export async function executeExtension(name:string,args:Args,host:{root:string;scene:()=>Promise<Scene>;profile:string;signal?:AbortSignal;progress?:(event:unknown)=>void}):Promise<unknown>{
 if(host.signal?.aborted)throw Error('Cancelled');
 if(name==='project06_exchange'){
  only(args,['folder','format','options','collision']);
  const format=args.format??'glb';
  ensure(format==='glb'||format==='gltf'||format==='obj','Use glb, gltf or obj');
  const opts=args.options??{};
  ensure(record(opts),'Expected exchange options object');
  only(opts,['target','atlas','simplify','compressAnimation','maxTriangles','maxBytes','maxDraws']);
  ensure(opts.target===undefined||typeof opts.target==='string'&&['interchange','godot','unity','web','mobile','desktop'].includes(opts.target),'Unknown exchange target profile');
  for(const key of ['atlas','simplify','compressAnimation'])ensure(opts[key]===undefined||typeof opts[key]==='boolean','Expected boolean '+key);
  for(const [key,min,max] of [['maxTriangles',1,1500000],['maxBytes',512,128*1024*1024],['maxDraws',1,10000]] as const){
    const v=opts[key];ensure(v===undefined||typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max,key+' out of range');
  }
  ensure(args.collision===undefined||(format==='obj'&&typeof args.collision==='boolean'),'collision is an OBJ-only boolean');
  ensure(format!=='obj'||Object.keys(opts).length===0,'Static OBJ does not use GLB optimization profiles');
  const scene=await host.scene();
  ensure(scene.meshes.reduce((n,m)=>n+m.indices.length/3,0)<=1500000,'Exchange source triangle limit exceeded','resource_limit');
  const {exchange,embeddedGltf,wavefront}=await import('../interop06/index');
  const begin=performance.now();
  const glb=format==='obj'?undefined:exchange(scene,opts as Parameters<typeof exchange>[1]);
  const bytes=glb?(format==='gltf'?embeddedGltf(glb.bytes):glb.bytes):wavefront(scene,args.collision===true);
  const maxFinalBytes=typeof opts.maxBytes==='number'?opts.maxBytes:(format==='gltf'?16:64)*1024*1024;
  ensure(bytes.length>0&&bytes.length<=maxFinalBytes,'Final encoded representation exceeds the requested byte budget','resource_limit');
  const elapsedMs=performance.now()-begin;
  const dir=safeFolder(host.root,args.folder,true),artifact=await inNewFolder(dir,'asset.'+format,bytes);
  const result={revision:scene.revision,format,artifact,elapsedMs,stats:glb?.stats,
    exchange:glb?.receipt,warnings:glb?.warnings??['Static position/normal/UV geometry only; no MTL, skin, animation or material transfer.']};
  await inNewFolder(dir,'exchange.json',JSON.stringify(result,null,2)+'\n');
  return {folder:'deliveries/'+stem(args.folder),manifest:'exchange.json',...result};
 }
 if(name==='project06_estimate'||name==='project06_image'){
  const writing=name==='project06_image';
  const scene=await host.scene();
  const {imagePlan,renderImageFrame}=await import('./project06');
  const {opts,plan}=await imagePlan(scene,args,host.profile,writing,host.root);
  const identity={id:scene.id,revision:scene.revision,width:opts.width,height:opts.height,backend:opts.backend,
   reason:opts.reason,purpose:opts.purpose,format:opts.format};
  if(!writing)return {...identity,plan};
  ensure(plan.decision==='automatic','Image not started: '+plan.decision+'. Estimated range '+plan.lowMs+'–'+plan.highMs+' ms. Lower the resolution/samples or use raster for an inspection.','render_budget');
  ensure(typeof args.folder==='string','Output folder required');
  const folder=stem(args.folder);
  const start=performance.now();
  const frame=await renderImageFrame(scene,opts,{signal:host.signal});
  const {encodeImage,saveExclusive}=await import('../output06/index');
  const {data,...encoded}=encodeImage(frame,{format:opts.format,purpose:opts.purpose,...(opts.jpegQuality!==undefined?{quality:opts.jpegQuality}:{})});
  const dir=safeFolder(host.root,folder,true);
  const file='image.'+encoded.format;
  const writeMs=saveExclusive(join(dir,file),data);
  const finished=performance.now();
  try{const {recordLocalTiming}=await import('../compute04/index');recordLocalTiming(host.root,scene,opts.job,frame.timing.renderMs);}catch{/* Timing history is optional and cannot change output ownership or approvals. */}
  const receipt={...identity,plan,image:{file,...encoded},render:frame.stats,
   timing:{...frame.timing,encodeMs:encoded.encodeMs,writeMs,wallMs:finished-start}};
  await inNewFolder(dir,'image.json',JSON.stringify(receipt,null,2)+'\n');
  return {folder:'deliveries/'+folder,manifest:'image.json',...receipt};
 }
 if(name==='project05_character'||name==='project05_actor'){
  only(args,['options']);
  const options=args.options??{};
  ensure(record(options),'Expected a character options object');
  only(options,['id','origin','yaw','height','build','shoulderWidth','hipWidth','legRatio','identity','stylization','muscles','facialHair','footwear']);
  const {makeSailor}=await import('../character05/index');
  const scene=await host.scene(),sailor=makeSailor(options as Parameters<typeof makeSailor>[0]);
  ensure(!scene.objects.some(o=>o.id===sailor.id),'Choose a fresh character ID','duplicate_id');
  const report={id:sailor.id,parts:sailor.parts.length,vertices:sailor.parts.reduce((n,p)=>n+p.positions.length/3,0),
   wireBytes:Buffer.byteLength(JSON.stringify(sailor.commands)),measures:sailor.measures,anchors:sailor.anchors};
  if(name==='project05_actor'){
   const {bindSailor,expressionClip}=await import('../rig05/index');
   const {animationOf}=await import('../animation/runtime');
   const bound=bindSailor(sailor),clip=expressionClip(bound),existing=animationOf(scene);
   ensure(!existing?.rigs.some(r=>r.id===bound.rig.id)&&!existing?.clips.some(c=>c.id===clip.id),
      'A rig or clip with this ID already exists','duplicate_id');
   const animation={...existing,version:1 as const,rigs:[...(existing?.rigs??[]),bound.rig],
     clips:[...(existing?.clips??[]),clip],active:existing?.active??clip.id};
   ensure(Buffer.byteLength(JSON.stringify(animation))<=1572864,'Combined native animation record exceeds 1.5 MiB');
   const edits=commands([...bound.commands,{op:'set_animation',args:{animation}}]);
   return {revision:scene.revision,commands:edits,report:{...report,wireBytes:Buffer.byteLength(JSON.stringify(edits)),
    rig:bound.rig.id,bones:bound.rig.bones.length,skins:bound.rig.skins.length,clip:clip.id}};
  }
  return {revision:scene.revision,commands:commands(sailor.commands),report};
 }
 if(name==='project05_harbour_export'){
  only(args,['folder','profile']);
  const profile=args.profile??'archive';
  ensure(profile==='archive'||profile==='game','Use archive or game profile');
  const scene=await host.scene();
  const {harbourExchange}=await import('../world05/export');
  const out=harbourExchange(scene,profile);
  ensure(out.bytes.toString('ascii',0,4)==='glTF','Expected standard GLB output');
  const dir=safeFolder(host.root,args.folder,true);
  const artifact=await inNewFolder(dir,'harbour.glb',out.bytes);
  const receipt={revision:scene.revision,profile,artifact,stats:out.stats,exchange:out.exchange,warnings:out.warnings};
  await inNewFolder(dir,'harbour.json',JSON.stringify(receipt,null,2)+'\n');
  return {folder:'deliveries/'+stem(args.folder),manifest:'harbour.json',...receipt};
 }
 if(name==='project05_harbour_pose'||name==='project05_harbour_render'){
  const drawing=name==='project05_harbour_render';
  only(args,drawing?['time','folder','cameraId','width','height']:['time','ids']);
  ensure(typeof args.time==='number'&&Number.isFinite(args.time)&&args.time>=0&&args.time<=8,'Expected time from 0 to 8 seconds');
  const {sampleHarbour05,harbour05}=await import('../world05/index');
  const source=await host.scene(),posed=sampleHarbour05(source,args.time);
  if(!drawing){
   const ids=args.ids??[harbour05.actor.id,harbour05.boat.id,harbour05.cargo.id,harbour05.action.camera];
   ensure(Array.isArray(ids)&&ids.length>0&&ids.length<=12&&ids.every(v=>typeof v==='string'&&v.length<=96),'Supply 1 to 12 stable IDs');
   return {revision:source.revision,time:args.time,objects:ids.map(id=>{
    const o=posed.objects.find(x=>x.id===id);
    ensure(o,'Object unavailable in sampled harbour: '+id,'not_found');
    return {id,transform:o.transform,parent_id:o.parent_id};
   })};
  }
  const width=args.width??320,height=args.height??180,cameraId=args.cameraId??harbour05.action.camera;
  ensure(typeof width==='number'&&typeof height==='number'&&Number.isInteger(width)&&Number.isInteger(height)&&
   width>=64&&width<=640&&height>=64&&height<=480&&width*height<=200000,'Expected bounded 64–640 x 64–480 dimensions, max 200,000 pixels');
  ensure(typeof cameraId==='string'&&posed.objects.some(o=>o.id===cameraId&&o.kind==='camera'),'Expected an existing sample camera');
  const {planScene}=await import('../compute04/index');
  const plan=planScene(posed,{backend:'raster',width,height,samples:1});
  ensure(plan.decision==='automatic','Sample not started: '+plan.decision+'; lower dimensions.','render_budget');
  const {inspectScene}=await import('../inspection/index');
  const start=performance.now();
  const view=inspectScene(posed,{views:['camera'],modes:['beauty'],cameraId,width,height,quality:'draft',lighting:'environment'},
    {cancelled:()=>!!host.signal?.aborted});
  const image=view.images[0];ensure(image,'Sample renderer returned no image');
  const dir=safeFolder(host.root,args.folder,true);
  const receipt=await inNewFolder(dir,'harbour.png',image.bytes),elapsedMs=performance.now()-start;
  const manifest={revision:source.revision,time:args.time,cameraId,width,height,backend:'CPU raster',elapsedMs,plan,artifact:receipt};
  await inNewFolder(dir,'harbour.json',JSON.stringify(manifest,null,2)+'\n');
  return {folder:'deliveries/'+stem(args.folder),manifest:'harbour.json',...manifest};
 }
 if(name.startsWith('project04_')){
  const scene=await host.scene();
  if(name==='project04_import_static_glb'){
   only(args,['bytesBase64','namespace']);
   ensure(typeof args.bytesBase64==='string'&&args.bytesBase64.length>0&&args.bytesBase64.length<=Math.ceil(8*1024*1024/3)*4&&args.bytesBase64.length%4===0&&/^[A-Za-z0-9+/]+={0,2}$/.test(args.bytesBase64),'Expected canonical base64 GLB up to 8 MiB');
   ensure(typeof args.namespace==='string','A namespace is required');
   const blob=Buffer.from(args.bytesBase64,'base64');
   ensure(blob.toString('base64')===args.bytesBase64,'Invalid base64 GLB');
   const {importStaticGlb}=await import('../world/import');
   const value=importStaticGlb(blob,args.namespace);
   return {revision:scene.revision,commands:commands(value.commands),report:{...value.stats,warnings:value.warnings}};
  }
  if(name==='project04_material'){
   const m=await import('../materials04/index');
   const value=m.materialCommands(args,scene);
   return {revision:scene.revision,commands:commands(value.commands),report:value.report};
  }
  if(name==='project04_geometry'){
   const m=await import('../geometry04/index');
   return {revision:scene.revision,commands:commands(m.geometryCommands(scene,args))};
  }
  if(name==='project04_sculpt'){
   only(args,['sourceId','id','name','recipe']);
   ensure(typeof args.id==='string'&&args.id!==args.sourceId&&typeof args.name==='string'&&record(args.recipe),'Supply distinct id, name and typed sculpt recipe');
   const adapter=await import('./project04');
   const {object,mesh}=adapter.sourceMesh(scene,args.sourceId);
   const {sculpt}=await import('../sculpt04/index');
   const value=sculpt(mesh,args.recipe as Parameters<typeof sculpt>[1]);
   return {revision:scene.revision,commands:commands([{op:'create_mesh',args:{id:args.id,name:args.name,
    ...value.mesh, ...(object.transform?{transform:object.transform}:{}), ...(object.material_id?{material_id:object.material_id}:{}),
    ...(object.parent_id?{parent_id:object.parent_id}:{}),metadata:{sculptSource:object.id}
   }}]),report:value.report};
  }
  ensure(name==='project04_estimate'||name==='project04_render','Unknown Project 04 command');
  const {parseP04Render}=await import('./project04');
  const {planScene,probeHardware,readLocalTimings,recordLocalTiming,runFrames}=await import('../compute04/index');
  const {opts,mode,lightingPreset}=parseP04Render(name,args,host.profile);
  const {lightsFor}=await import('../lighting04/index');
  const lightOpts=lightsFor(scene,lightingPreset?{rig:lightingPreset as NonNullable<Parameters<typeof lightsFor>[1]>['rig']}:{});
  const drawOpts={...lightOpts,...opts};
  const job={backend:'ray' as const,width:opts.width!,height:opts.height!,samples:opts.spp!,bounces:opts.bounces!,lights:drawOpts.lights?.length??3,mode};
  const history=readLocalTimings(host.root);
  const plan=planScene(scene,job,probeHardware(host.root),history);
  if(name==='project04_estimate')return {revision:scene.revision,plan,options:opts};
  ensure(plan.decision==='automatic','Render not started: '+plan.decision+'. Estimated range '+plan.lowMs+'–'+plan.highMs+' ms. Use project04_estimate or lower resolution/samples.','render_budget');
  const {renderPro,rayFingerprint}=await import('../render04/index');
  const outputDir=safeFolder(host.root,args.folder,false);
  let rendererStats:unknown;
  const report=await runFrames(scene,job,{outputDir,signature:JSON.stringify({pipeline:'P04-ray-v1',worker:rayFingerprint(),options:drawOpts}),signal:host.signal,onProgress:host.progress,history,
   draw:(_i,h)=>{
    const image=renderPro(scene,{...drawOpts,timeLimitMs:h.timeLimitMs,...(drawOpts.adaptive?{batch:drawOpts.spp}:{})},{cancelled:h.cancelled,progress:h.progress});
    rendererStats=image.stats;return image.bytes;
   }});
  const timing=report.observations.at(-1);
  if(report.status==='complete'&&report.frames[0]&&!report.frames[0].cache&&timing){
   try{recordLocalTiming(host.root,scene,job,timing.elapsedMs);}catch{/* timing cache is optional; never invalidate a completed render */}
  }
  return {revision:scene.revision,folder:'deliveries/'+stem(args.folder),...report,rendererStats};
 }

 if(name==='model_compile'||name==='model_rebuild'||name==='model_pattern'||name==='diagnose_mesh'){
  const m=await import('../modeling/index');
  if(name==='model_compile'){
   only(args,['id','name','recipe','placement']);
   ensure(typeof args.id==='string'&&typeof args.name==='string'&&record(args.recipe),'Expected id, name and typed recipe');
   const placement=args.placement??{};ensure(record(placement),'Expected object placement');
   only(placement,['material_id','parent_id','transform']);
   const mesh=m.compile(args.recipe as Parameters<typeof m.compile>[0]);
   return {commands:commands([{op:'create_mesh',args:{...m.meshArgs(args.id,args.name,mesh),...placement}}]),diagnostics:m.diagnose(mesh,{maxPairs:15000})};
  }
  const scene=await host.scene();
  ensure(typeof args.id==='string','Expected object ID');
  if(name==='model_pattern')return {revision:scene.revision,commands:commands(m.patternCommands(scene,args))};
  if(name==='model_rebuild'){
   only(args,['id','recipe']);ensure(record(args.recipe),'Expected typed recipe');
   return {revision:scene.revision,commands:commands(m.rebuild(scene,args.id,args.recipe as Parameters<typeof m.compile>[0]))};
  }
  only(args,['id','maxPairs']);
  const o=scene.objects.find(n=>n.id===args.id);const mesh=scene.meshes.find(n=>n.id===o?.mesh_id);
  ensure(mesh,'Object has no evaluated mesh','not_found');
  ensure(args.maxPairs===undefined||typeof args.maxPairs==='number'&&Number.isInteger(args.maxPairs)&&args.maxPairs>=0&&args.maxPairs<=200000,'Invalid pair budget');
  return {id:args.id,revision:scene.revision,stats:m.diagnose(mesh,{maxPairs:args.maxPairs as number|undefined})};
 }
 if(name.startsWith('craft_')){
  const scene=await host.scene();const {craftCommands}=await import('../craft/index');
  const value=craftCommands(name,args,scene);
  return {revision:scene.revision,commands:commands(value.commands),report:value.report};
 }
 if(name==='inspect_views'){
  const {folder,time,clip_id,...options}=args;
  let scene=await host.scene();
  if(time!==undefined){
   ensure(typeof time==='number'&&Number.isFinite(time)&&time>=0&&time<=600,'Invalid inspection time');
   ensure(clip_id===undefined||typeof clip_id==='string','Invalid clip ID');
   const {playbackScene}=await import('./playback');
   scene=playbackScene(scene,time,clip_id as string|undefined,host.profile);
  }else ensure(clip_id===undefined,'Specify time for clip inspection');
  const {inspectScene}=await import('../inspection/index');
  const packet=inspectScene(scene,options as Parameters<typeof inspectScene>[1]);
  const dir=safeFolder(host.root,folder,true);
  const artifacts=[];
  for(const f of packet.images)artifacts.push({...await inNewFolder(dir,f.name,f.bytes),type:'image/png',view:f.view,mode:f.mode,width:f.width,height:f.height});
  await inNewFolder(dir,'inspection.json',JSON.stringify({...packet.metadata,artifacts,assetRevision:scene.revision},null,2)+'\n');
  return {folder:'deliveries/'+stem(folder),manifest:'inspection.json',metadata:packet.metadata,artifacts};
 }
 if(name==='render_delivery'){
  only(args,['folder','profiles','width','height','fps','duration','animationClip','cameraId','detailIds','budgetMiB','diskMiB']);
  const {folder,...opts}=args;
  const scene=await host.scene();const {deliverScene}=await import('../delivery/index');
  return deliverScene(scene,{...opts,outputDir:safeFolder(host.root,folder,false),signal:host.signal,onProgress:host.progress} as Parameters<typeof deliverScene>[1]);
 }
 throw Error('Unregistered extension');
}

