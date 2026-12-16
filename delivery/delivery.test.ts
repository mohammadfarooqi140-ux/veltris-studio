import {expect,test} from 'bun:test';
import {join} from 'node:path';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,readdirSync,existsSync} from 'node:fs';
import {BoxGeometry} from 'three';
import type {Scene} from '../app/contracts';
import {deliverScene} from './index';
import {Journal,digest,mib} from './session';
import {rgba,validatePNG} from './media';
import {png} from '../app/render';

function fixture(){
  const g=new BoxGeometry(1,.45,.71);
  const result:Scene={
    id:'test-delivery',name:'Delivery regression',schema_version:1,revision:8,
    materials:[{id:'m',name:'Amber',base_color:[.95,.3,.05,1],roughness:.42,metallic:.15}],
    objects:[{id:'part',name:'Part',kind:'mesh',mesh_id:'box',material_id:'m',parent_id:null,
      visible:true,locked:false,metadata:{},transform:{position:[0,0,0],rotation:[0,.4,0],scale:[1,1,1]}}],
    meshes:[{id:'box',positions:Array.from(g.attributes.position.array),indices:Array.from(g.index!.array),
      normals:Array.from(g.attributes.normal.array),uvs:Array.from(g.attributes.uv.array)}],
    metadata:{animation:{version:1,active:'tilt',rigs:[],clips:[{id:'tilt',name:'Tilt',duration:1,loop:false,
      tracks:[{target:'part',channel:'rotation',interpolation:'linear',
        keys:[{time:0,value:[0,.4,0]},{time:1,value:[0,.4,2.1]}]}]}]}}
  };
  g.dispose();
  return result;
}
function fresh(){
  const root=join(import.meta.dir,'..','.build');
  mkdirSync(root,{recursive:true});
  return mkdtempSync(join(root,'delivery-test-'));
}
test('Delivery PNG decoder rejects CRC corruption, fake transparency and blank frames',()=>{
  const px=Uint8Array.of(255,100,5,255,25,50,90,255);
  const valid=png(2,1,px);
  expect([...rgba(valid,2,1)]).toEqual([...px]);
  expect(()=>validatePNG(valid,2,1,true)).toThrow();
  expect(()=>validatePNG(png(2,1,new Uint8Array(8)),2,1)).toThrow();
  valid[41]^=1;
  expect(()=>rgba(valid,2,1)).toThrow();
});
test('Journal refuses active writers, conflicting jobs, path traversal and existing unmanaged data',()=>{
  const dir=fresh(),key=digest('first'),j=new Journal(dir,key,mib);
  try{
    expect(()=>new Journal(dir,key,mib)).toThrow();
    expect(()=>j.atomic('../other','bad')).toThrow();
    expect(()=>j.atomic('excess.bin',new Uint8Array(mib))).toThrow();
  }finally{j.close();}
  expect(()=>new Journal(dir,digest('other'),mib)).toThrow();
  const other=fresh();
  writeFileSync(join(other,'a.txt'),'do not replace');
  expect(()=>new Journal(other,key,mib)).toThrow();
  expect(readFileSync(join(other,'a.txt'),'utf8')).toBe('do not replace');
});
test('Preflight rejects invalid profiles, unknown detail IDs, odd video dimensions, low memory and initial cancellation',async()=>{
  const scene=fixture(),outputDir=fresh();
  await expect(deliverScene(scene,{outputDir,profiles:['geometry','geometry']})).rejects.toThrow();
  await expect(deliverScene(scene,{outputDir,profiles:['turntable'],height:65})).rejects.toThrow();
  await expect(deliverScene(scene,{outputDir,detailIds:['missing']})).rejects.toThrow();
  await expect(deliverScene(scene,{outputDir,cameraId:'missing'})).rejects.toThrow();
  await expect(deliverScene(scene,{outputDir,profiles:['offline'],budgetMiB:64})).rejects.toThrow();
  await expect(deliverScene(scene,{outputDir,signal:AbortSignal.abort()})).rejects.toThrow();
  expect(readdirSync(outputDir)).toHaveLength(0);
});
test('All still presets, source, archive and cache repair from immutable input',async()=>{
  const scene=fixture(),outputDir=fresh();
  const opts={outputDir,profiles:['source','draft','material','final','geometry','offline','glb'] as
    ('source'|'draft'|'material'|'final'|'geometry'|'offline'|'glb')[],width:104,height:72,detailIds:['part']};
  const original=JSON.stringify(scene);
  const packet=await deliverScene(scene,{...opts,onProgress:()=>{scene.name='changed live input';}});
  expect(packet.sceneSha256).toBe(digest(original));
  expect(readFileSync(join(outputDir,'asset.veltris.json'),'utf8')).toBe(original);
  expect(packet.artifacts).toHaveLength(17);
  for(const a of packet.artifacts){
    expect(a.sha256).toBe(digest(readFileSync(join(outputDir,a.location))));
    expect(a.assetRevision).toBe(8);
    expect(a.validation.status).toBe('passed');
  }
  await expect(deliverScene(scene,opts)).rejects.toThrow();
  await expect(deliverScene(fixture(),{...opts,width:108})).rejects.toThrow();
  writeFileSync(join(outputDir,'front.png'),'corrupt');
  const repaired=await deliverScene(fixture(),opts);
  expect(repaired.run.cacheHits).toBe(repaired.run.total-1);
  expect(repaired.artifacts).toEqual(packet.artifacts);
},120000);
test.skipIf(!Bun.which('ffmpeg')||!Bun.which('ffprobe'))('Movies cancel, resume, repair frames, verify full decode and preserve clips',async()=>{
  const outputDir=fresh(),scene=fixture(),abort=new AbortController();
  const opts={outputDir,profiles:['turntable','animation'] as ('turntable'|'animation')[],width:128,height:96,duration:1,fps:5};
  await expect(deliverScene(scene,{...opts,signal:abort.signal,onProgress:e=>{if(e.completed===3)abort.abort();}})).rejects.toThrow();
  expect(existsSync(join(outputDir,'manifest.json'))).toBe(false);
  expect(JSON.parse(readFileSync(join(outputDir,'progress.json'),'utf8')).phase).toBe('cancelled');
  writeFileSync(join(outputDir,'.frames','animation-0000.png'),'corrupt');
  const report=await deliverScene(scene,opts);
  expect(report.run.cacheHits).toBe(2);
  expect(report.artifacts).toHaveLength(2);
  for(const item of report.artifacts){
    expect(item.validation.checks).toContain('ffprobe decoded 5 frames');
    expect(item.frames).toBe(5);
    expect(item.duration).toBe(1);
  }
  const rerun=await deliverScene(scene,opts);
  expect(rerun.run.cacheHits).toBe(rerun.run.total);
  expect(rerun.artifacts).toEqual(report.artifacts);
},120000);

test('A different Bun process resumes a checkpoint using the same immutable job',async()=>{
  const outputDir=fresh(),scene=fixture();
  const cp=Bun.spawn([process.execPath,'--no-env-file','-e',[
    "import {deliverScene} from './delivery/index';",
    "const {scene,outputDir}=JSON.parse(await Bun.stdin.text());",
    "const ctl=new AbortController();",
    "try{await deliverScene(scene,{profiles:['source','draft'],outputDir,width:80,height:64,signal:ctl.signal,onProgress:e=>{if(e.phase==='source')ctl.abort()}});process.exitCode=2;}",
    "catch(e){if(e.code!=='cancelled')throw e;}"
  ].join('\n')],{cwd:join(import.meta.dir,'..'),windowsHide:true,
    stdin:Buffer.from(JSON.stringify({scene,outputDir})),stdout:'ignore',stderr:'inherit'});
  expect(await cp.exited).toBe(0);
  const state=JSON.parse(readFileSync(join(outputDir,'progress.json'),'utf8'));
  expect(state.phase).toBe('cancelled');
  expect(existsSync(join(outputDir,'manifest.json'))).toBe(false);
  const report=await deliverScene(scene,{profiles:['source','draft'],outputDir,width:80,height:64});
  expect(report.job).toBe(state.key);
  expect(report.run.cacheHits).toBe(1);
  expect(report.artifacts).toHaveLength(2);
},120000);
