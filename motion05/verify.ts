import {mkdirSync} from 'node:fs';
import {sailorAnchors} from '../character05/anatomy';
import {skeleton,enhanceClip} from '../rig05';
import {deckPose05} from '../physics05';
import {durations,bakeMotion,type Action05,type BakeOptions} from './index';
import {inspectMotion} from './inspect';

export const actor05=skeleton({id:'sailor',anchors:sailorAnchors()});
export function exercise(action:Action05){
  const options:BakeOptions=action==='deck'?{deck:deckPose05,deckStation:[-.59,.66,-1.26]}:{};
  const t=performance.now();
  const clip=enhanceClip(actor05,bakeMotion(actor05,action,options));
  const bake_ms=+(performance.now()-t).toFixed(2);
  const readings=inspectMotion(actor05,action,clip,options);
  return {clip,readings:{bake_ms,...readings}};
}
if(import.meta.main){
  if(Bun.argv.includes('--write'))mkdirSync(new URL('baked/',import.meta.url),{recursive:true});
  const report=[];
  for(const action of Object.keys(durations) as Action05[]){
    const {clip,readings}=exercise(action);
    report.push(readings);
    console.log(JSON.stringify(readings));
    if(Bun.argv.includes('--write'))
      await Bun.write(new URL('baked/'+clip.id+'.json',import.meta.url),JSON.stringify(clip));
  }
  if(Bun.argv.includes('--write'))await Bun.write(new URL('proof.json',import.meta.url),JSON.stringify({
    method:'60 Hz authored poses, analytical two-link solve, linear reduction, independent native forward key readback at 120 Hz',
    units:'mm, radians, seconds; per-clip cook times in milliseconds; wall clock varies by system load',
    scope:'Joint and support probes, not skin mesh collisions or displayed FPS. Includes rig enhancement; deck uses simulated pose.',
    reads:report
  },null,2)+'\n')
}