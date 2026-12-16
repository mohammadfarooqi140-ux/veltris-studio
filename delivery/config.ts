import {sourceFingerprint} from './fingerprint';
import {freemem} from 'node:os';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import type {Scene} from '../app/contracts';
import {ensure,only} from '../app/guard';
import {animationOf} from '../animation/runtime';
import {mib} from './session';

export const profiles=['draft','geometry','material','final','offline','animation','turntable','source','glb'] as const;
export type Profile=typeof profiles[number];
export type Progress={phase:string;completed:number;total:number;cacheHits:number;ms:number};
export type DeliveryOptions={
  outputDir:string;profiles?:Profile[];width?:number;height?:number;fps?:number;duration?:number;
  animationClip?:string;cameraId?:string;detailIds?:string[];budgetMiB?:number;diskMiB?:number;
  signal?:AbortSignal;onProgress?:(event:Progress)=>void;
};
export function configure(scene:Scene,o:DeliveryOptions,length:number){
  only({...o},['outputDir','profiles','width','height','fps','duration','animationClip','cameraId',
    'detailIds','budgetMiB','diskMiB','signal','onProgress']);
  ensure(o.profiles===undefined||Array.isArray(o.profiles),'Expected a list of delivery profiles');
  const chosen:Profile[]=o.profiles===undefined?['final','source','glb','turntable']:o.profiles.slice();
  ensure(chosen.length>=1&&chosen.length<=profiles.length&&chosen.every(p=>profiles.includes(p))&&
    new Set(chosen).size===chosen.length,'Use distinct profiles from '+profiles.join(', '));
  const video=chosen.includes('animation')||chosen.includes('turntable');
  const big=chosen.includes('final')||chosen.includes('offline');
  const {width=big?768:384,height=width,fps=30,cameraId,detailIds,budgetMiB=768,diskMiB=512}=o;
  const animation=animationOf(scene);
  const animationClip=o.animationClip===undefined&&chosen.includes('animation')?animation?.active:o.animationClip;
  const clip=animation?.clips.find(c=>c.id===animationClip);
  if(chosen.includes('animation')){
    ensure(clip,'Supply a real animation clip or select a scene with active native animation');
  }else ensure(animationClip===undefined,'animationClip requires the animation profile');
  const duration=o.duration===undefined?(clip?.duration??4):o.duration;
  ensure([width,height].every(v=>Number.isInteger(v)&&v>=64&&v<=4096)&&width*height<=8388608,
    'Use 64..4096 pixel dimensions up to 8 megapixels');
  if(video)ensure(!(width%2||height%2),'H.264 dimensions must both be even');
  if(chosen.includes('offline'))ensure(width<=2048&&height<=2048&&width*height<=2097152,
    'Offline 2x resolve supports up to 2 megapixels and 2048 per side');
  ensure(Number.isInteger(fps)&&fps>=1&&fps<=60&&typeof duration==='number'&&duration>0&&duration<=120,
    'Use 1..60 integer FPS and a positive duration up to 120 seconds');
  const frames=Math.ceil(duration*fps-1e-9);
  if(video)ensure(frames>=2&&frames<=3600,'Video profiles require 2..3600 frames');
  ensure(cameraId===undefined||(typeof cameraId==='string'&&scene.objects.some(o=>o.id===cameraId&&o.kind==='camera')),
    'Unknown camera ID');
  if(detailIds!==undefined){
    const ids=new Set(scene.objects.map(o=>o.id));
    ensure(Array.isArray(detailIds)&&detailIds.length>=1&&detailIds.length<=256&&detailIds.every(id=>ids.has(id)),
      'Use 1..256 existing stable detail IDs');
  }
  ensure(Number.isInteger(budgetMiB)&&budgetMiB>=64&&budgetMiB<=4096&&Number.isInteger(diskMiB)&&diskMiB>=1&&diskMiB<=8192,
    'Use integer budgetMiB 64..4096 and diskMiB 1..8192');
  // Reservation estimate, not a process-level hard limit. Fail early, never downscale silently.
  const image=chosen.some(p=>p!=='glb'&&p!=='source');
  const pixels=width*height;
  const peakPixels=chosen.includes('offline')?Math.max(4194304,pixels*4):big&&pixels<=1048576?pixels*4:pixels;
  const layers=chosen.includes('final')?Math.max(peakPixels,pixels*2):peakPixels;
  const estimateMiB=Math.ceil(28+length*5/mib+(image?layers*76/mib:0)+(video?32:0)+(chosen.includes('glb')?32:0));
  const usableMiB=Math.max(0,Math.floor(freemem()/mib)-256);
  ensure(estimateMiB<=budgetMiB&&estimateMiB<=usableMiB,
    'Allow at least '+estimateMiB+' MiB estimated working memory or lower the resolution. Available after reserve: '+usableMiB+' MiB.','resource_limit');
  if(video)ensure(Bun.which('ffmpeg')&&Bun.which('ffprobe'),'Install FFmpeg + ffprobe on PATH or omit video profiles','missing_dependency');
  const settings={profiles:chosen.sort(),width,height,fps,duration,frames,animationClip,cameraId,detailIds:detailIds?.slice(),
    validator:chosen.includes('glb')&&existsSync(join(import.meta.dir,'..','.toolchain','geometry-validator','package','index.js'))?'khronos':'structural',
    backend:'CPU / local single lane',engine:'veltris.delivery/3.2',rendererSha256:sourceFingerprint(),bun:Bun.version};
  return {settings,budgetMiB,diskMiB,estimateMiB};
}
export type Settings=ReturnType<typeof configure>['settings'];
