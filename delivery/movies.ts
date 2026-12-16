import {join} from 'node:path';
import {ensure} from '../app/guard';
import {Stage} from '../viewport/stage';
import {playbackScene,preparePlayback} from '../app/playback';
import type {Scene} from '../app/contracts';
import {inspectScene,prepareOrbit} from '../inspection/index';
import {checkCancel,encodeVideo,validatePNG} from './media';
import type {Settings} from './config';
import {Journal} from './session';

export type Movie='turntable'|'animation';
/** Freeze a common camera across an animation. A tracked authored camera takes precedence. */
async function framing(scene:Scene,cfg:Settings,signal?:AbortSignal){
  if(cfg.cameraId)return undefined;
  const stage=new Stage();
  try{
    const probes=Math.min(cfg.frames,21);
    const all=stage.extents.clone().makeEmpty();
    for(let p=0;p<probes;p++){
      checkCancel(signal);
      const f=Math.round((cfg.frames-1)*p/(probes-1));
      const sample=playbackScene(scene,f/cfg.fps,cfg.animationClip,'Eco');
      if(!stage.pose(sample))stage.set(sample);
      all.union(stage.bounds());
      if(p%4===3)await Bun.sleep(0);
    }
    ensure(!all.isEmpty(),'Animation contains no visible mesh');
    return {min:all.min.toArray(),max:all.max.toArray()};
  }finally{stage.clear();}
}
export async function movie(scene:Scene,cfg:Settings,kind:Movie,job:Journal,step:(phase:string,reused:boolean)=>Promise<void>,signal?:AbortSignal){
  const {width,height,fps,frames,cameraId}=cfg;
  const hashes=new Set<string>();
  let orbit:ReturnType<typeof prepareOrbit>|undefined;
  let bounds:Awaited<ReturnType<typeof framing>>|undefined,ready=false;
  const hooks={cancelled:()=>!!signal?.aborted};
  // Avoid holding all decoded frames; cache one independently checkable PNG and receipt per frame.
  const quality=cfg.profiles.includes('offline')?'final':'draft';
  try{
    for(let i=0;i<frames;i++){
      checkCancel(signal);
      const name=kind+'-'+String(i).padStart(4,'0')+'.png';
      const prior=job.lookup(name,true);
      if(prior)hashes.add(prior.sha256);
      else{
        let bytes:Buffer;
        if(kind==='turntable'){
          orbit??=prepareOrbit(scene,{width,height,elevation:22,lighting:'studio',quality},hooks);
          bytes=orbit(31+360*i/frames);
        }else{
          if(!ready){
            await preparePlayback(scene,'Eco',signal??new AbortController().signal);
            bounds=await framing(scene,cfg,signal);
            ready=true;
          }
          const pose=playbackScene(scene,i/fps,cfg.animationClip,'Eco');
          bytes=inspectScene(pose,{views:[cameraId?'camera':'perspective'],cameraId,
            width,height,quality,frameBounds:bounds,lighting:'studio'},hooks).images[0].bytes;
        }
        checkCancel(signal);
        const validation=validatePNG(bytes,width,height);
        hashes.add(job.store(name,bytes,validation,[],true).sha256);
      }
      await step(kind+':'+i,!!prior);
    }
  }finally{orbit?.dispose();}
  ensure(hashes.size>1,'All '+kind+' frames are identical. Check animation visibility, clip and camera.','validation_failed');
  checkCancel(signal);
  const tmp=job.tempVideo();
  // FFmpeg image2 treats percent in a path as a format code. Escape parent folder literally.
  const pattern=join(job.cache.replaceAll('%','%%'),kind+'-%04d.png');
  const limitations=['Silent '+quality+' CPU preview; no motion blur.'];
  if(kind==='animation'&&!cameraId)limitations.push('Automatic fixed framing fitted over up to 21 sampled poses, not a swept-volume proof.');
  if(kind==='turntable')limitations.push('360 degree orbit at 22 degree elevation. Last frame precedes first by one interval for seamless repetition.');
  try{
    const maxBytes=job.movieLimit();
    const encoded=await encodeVideo(pattern,tmp,width,height,fps,frames,maxBytes,signal);
    checkCancel(signal);
    return job.store(kind+'.mp4',job.readVideo(tmp),encoded+'; '+hashes.size+' unique source frames',limitations);
  }finally{job.discardVideo(tmp);}
}
