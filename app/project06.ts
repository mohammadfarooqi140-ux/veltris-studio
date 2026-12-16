import {ensure,only} from './guard';
import type {Args,Scene} from './contracts';
import type {SceneJob} from '../compute04/policy';

const allowed=['width','height','transparent','format','purpose','jpegQuality','backend','intent','cameraId','view','preset','samples','bounces','lighting','folder'];
export function imageOptions(a:Args,profile:string,writing:boolean){
 only(a,writing?allowed:allowed.filter(k=>k!=='folder'));
 const int=(key:string,base:number,min:number,max:number)=>{
   const v=a[key]??base;ensure(typeof v==='number'&&Number.isInteger(v)&&v>=min&&v<=max,key+' out of range');return v;
 };
 const width=int('width',384,32,4096),height=int('height',Math.round(width*9/16),32,4096);
 ensure(width*height<=4194304,'P06 image request may not exceed 4 megapixels');
 const purpose=a.purpose??'inspection';
 ensure(purpose==='inspection'||purpose==='preview'||purpose==='master'||purpose==='radiance','Invalid image purpose');
 const transparent=a.transparent??false;ensure(typeof transparent==='boolean','transparent must be boolean');
 let format=a.format==='jpeg'?'jpg':a.format;
 ensure(format===undefined||format==='jpg'||format==='png'||format==='hdr','Use JPEG, PNG, or HDR');
 if(transparent||purpose==='master'){
   ensure(format===undefined||format==='png','Transparency and production masters require PNG');format='png';
 }
 if(purpose==='radiance'){
   ensure(format===undefined||format==='hdr','Radiance purpose requires HDR and does not support alpha');format='hdr';
 }
 const effectiveFormat = format==='png' ? 'png' : format==='hdr' ? 'hdr' : 'jpg';
 ensure(a.jpegQuality===undefined||effectiveFormat==='jpg','jpegQuality is only valid for JPEG');
 const jpegQuality=a.jpegQuality===undefined?undefined:int('jpegQuality',93,1,100);
 const requestedBackend=a.backend??'auto',intent=a.intent??'inspection';
 ensure(requestedBackend==='auto'||requestedBackend==='raster'||requestedBackend==='ray','Invalid render backend');
 ensure(intent==='inspection'||intent==='optics','Invalid render intent');
 const optics=intent==='optics'||effectiveFormat==='hdr';
 ensure(!(optics&&requestedBackend==='raster'),'Optical transfer or scene-linear HDR requires the ray backend');
 const backend=requestedBackend==='auto'?(optics?'ray':'raster'):requestedBackend;
 const reason=requestedBackend!=='auto'?'Explicit backend selection':effectiveFormat==='hdr'?'Scene-linear HDR output':intent==='optics'?'Explicit optical intent':'Low-cost raster inspection; does not infer optical equivalence';
 const cameraId=a.cameraId;ensure(cameraId===undefined||typeof cameraId==='string'&&cameraId.length>0&&cameraId.length<=96,'Invalid cameraId');
 const view=a.view??(cameraId?'camera':'perspective');
 ensure(typeof view==='string'&&['camera','perspective','front','right','top','left','rear','isometric','orthographic'].includes(view),'Invalid view');
 ensure((view==='camera')===(cameraId!==undefined),'Provide cameraId exactly for camera view');
 const preset=a.preset??'draft';ensure(preset==='draft'||preset==='balanced'||preset==='studio','Invalid render preset');
 const samples=backend==='ray'?int('samples',preset==='studio'?12:preset==='balanced'?4:2,1,128):preset==='draft'||width*height>1048576?1:4;
 const bounces=backend==='ray'?int('bounces',preset==='studio'?4:preset==='balanced'?3:2,0,6):0;
 ensure(backend!=='raster'||(a.samples===undefined&&a.bounces===undefined),'samples and bounces apply only to ray backend');
 const lighting=a.lighting??'studio';ensure(lighting==='studio'||lighting==='environment','Invalid lighting');
 ensure(backend!=='ray'||lighting==='studio','P06 ray image uses studio lighting; use the optics module to author an environment rig');
 const mode=(['Eco','Balanced','Maximum','Distributed'].includes(profile)?profile:'Eco') as SceneJob['mode'];
 const job:SceneJob={width,height,backend,samples,bounces,lights:backend==='ray'?3:1,mode};
 return {width,height,purpose,transparent,format:effectiveFormat,jpegQuality,backend,reason,cameraId,view,preset,samples,bounces,lighting,job} as const;
}
export async function imagePlan(scene:Scene,args:Args,mode:string,writing:boolean,root?:string){
 const opts=imageOptions(args,mode,writing);
 ensure(!opts.cameraId||scene.objects.some(o=>o.id===opts.cameraId&&o.kind==='camera'),'Camera not found','not_found');
 const {planScene,probeHardware,readLocalTimings}=await import('../compute04/index');
 const plan=root?planScene(scene,opts.job,probeHardware(root),readLocalTimings(root)):planScene(scene,opts.job);
 return {opts,plan};
}
export async function renderImageFrame(scene:Scene,opts:ReturnType<typeof imageOptions>,options:{signal?:AbortSignal}={}){
 const deadline=performance.now()+600_000;
 const cancelled=()=>!!options.signal?.aborted||performance.now()>=deadline;
 ensure(!cancelled(),'Render cancelled','cancelled');
 const view={width:opts.width,height:opts.height,views:[opts.view],cameraId:opts.cameraId,transparent:opts.transparent};
 if(opts.backend==='ray'){
   const {renderProFrame}=await import('../render04/index');
   const result=renderProFrame(scene,{...view,preset:opts.preset,spp:opts.samples,bounces:opts.bounces,timeLimitMs:600000},{cancelled});
   return {...result,timing:{renderMs:result.stats.elapsedMs,setupMs:result.stats.setupMs,pixelMs:result.stats.traceMs}};
 }
 const {inspectRasterFrame}=await import('../inspection/index');
 const result=inspectRasterFrame(scene,{...view,lighting:opts.lighting,quality:opts.preset==='draft'?'draft':'final'},{cancelled});
 return {...result,linearRGB:undefined,timing:{renderMs:result.stats.renderMs,setupMs:result.stats.setupMs,pixelMs:result.stats.pixelMs}};
}
