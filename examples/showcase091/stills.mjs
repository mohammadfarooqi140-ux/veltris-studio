// Explicit opt-in four-image bundle, using the same authored buffers as
// generate.mjs and the showreel. This does not install a renderer or use a GPU.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { resolve, join, basename } from 'node:path';
import { hero } from './hero.mjs';
import { FilmStage } from '../showreel/film.mjs';
import { png } from '../../app/render.ts';

const width=1280,height=720,limitMs=150000;
const plan=[
  ['drift-35','camera',.23], ['tidekeeper-before','lamp',0],
  ['tidekeeper-after','lamp',1], ['cala','coast',.53]
];
if(process.argv.slice(2).join(' ')!=='--render') {
  console.log('Plan only: four native 1280x720 CPU images, 4 coverage samples/pixel, 150s total limit.');
  console.log('Check total costs and local permissions first. Only the explicit --render flag starts this job.');
  process.exit(0);
}
const t0=performance.now();
const time=()=>performance.now()-t0;
const cancelled=()=>time()>limitMs-4000;
const renderer=new FilmStage(),report=[];
const root=resolve(import.meta.dir,'../..');
const out=join(root,'deliveries');
mkdirSync(out,{recursive:true});
assert.equal(realpathSync(out),join(realpathSync(root),'deliveries'),'Output folder redirects');
const dir=join(out,'brass-and-tides-'+randomUUID().slice(0,8));
mkdirSync(dir);
console.log('deliveries/'+basename(dir));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
try{
  for(const [name,id,u] of plan){
    if(cancelled())throw Error('Showcase time limit reached');
    const start=time(), {scene}=hero(id,u), startRender=time();
    const frame=renderer.draw(scene,width,height,{coast:id==='coast',cancelled});
    const beforeEncode=time();
    if(cancelled())throw Error('Showcase time limit reached');
    const data=png(width,height,frame.rgba), beforeWrite=time();
    const file=name+'.png';
    writeFileSync(join(dir,file),data,{flag:'wx'});
    const finish=time(), bytes=readFileSync(join(dir,file));
    assert.equal(sha(data),sha(bytes));
    assert.equal(bytes.readUInt32BE(16),width);
    assert.equal(bytes.readUInt32BE(20),height);
    const receipt={file,id,u,width,height,coverage:4,triangles:frame.triangles,
      meshes:scene.meshes.length,objects:scene.objects.length,materials:scene.materials.length,
      prepareMs:startRender-start,renderMs:beforeEncode-startRender,encodeMs:beforeWrite-beforeEncode,
      writeMs:finish-beforeWrite,bytes:data.length,sha256:sha(bytes),elapsedMs:time(),
      rssAfterWrite:process.memoryUsage().rss};
    console.log(JSON.stringify(receipt));
    report.push(receipt);
  }
}finally{
  renderer.clear();
  writeFileSync(join(dir,'receipt.json'),JSON.stringify({limitMs,elapsedMs:time(),report},null,2),{flag:'wx'});
}
