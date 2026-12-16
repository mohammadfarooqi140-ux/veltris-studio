import {test,expect} from 'bun:test';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import type {ScenePacket} from '../viewport/contracts';
import {png} from '../app/render';
import {compileThree} from './three';
import {Mesh,Group,TorusGeometry,MeshStandardMaterial,Texture} from 'three';
import {readLocalTimings,recordLocalTiming,estimateLegacyDelivery,strategy,decide,estimateJob,observe,planScene,probeHardware,runFrames,sceneJob,afterHumanApproval,type Job} from './index';

const example:ScenePacket={id:'example',revision:3,name:'Calibration',materials:[],meshes:[
  {id:'m',positions:[0,0,0, 1,0,0, 1,1,0],indices:[0,1,2]}
],objects:[
  {id:'visible',name:'Visible',kind:'mesh',mesh_id:'m',transform:{position:[0,0,0],rotation:[0,0,0],scale:[1,1,1]}},
  {id:'hidden',name:'Hidden',kind:'mesh',mesh_id:'m',visible:false,transform:{position:[0,0,0],rotation:[0,0,0],scale:[1,1,1]}},
  {id:'child',name:'Child',kind:'mesh',mesh_id:'m',parent_id:'hidden',transform:{position:[0,0,0],rotation:[0,0,0],scale:[1,1,1]}}
]};
const job:Job={backend:'raster',width:256,height:256,triangles:3000};
const hw={...probeHardware(),availableMB:4000,totalMB:10000,diskFreeMB:60000};
const req={backend:'raster' as const,width:48,height:48,frames:3};
function draw(frame:number){
  const bytes=new Uint8Array(48*48*4).fill(255);
  bytes[2]=frame;
  return png(48,48,bytes);
}
function temp(){const root=join(import.meta.dir,'.veltris');mkdirSync(root,{recursive:true});return mkdtempSync(join(root,'probe-'));}
test('consider total wall time with uncertainty and never reset policy by artificial slices',()=>{
  expect(decide(60000)).toBe('automatic');expect(decide(600000)).toBe('automatic');
  expect(decide(600001)).toBe('approval');expect(decide(1800000)).toBe('approval');
  expect(decide(1800001)).toBe('optimize');expect(decide(60001,2)).toBe('approval');
  expect(decide(1800001,30)).toBe('approval');
  expect(()=>decide(NaN)).toThrow();expect(()=>decide(-1)).toThrow();
  const one=estimateJob(job,hw);expect(one.confidence).toBe('uncalibrated');
  expect(estimateJob({...job,frames:400},hw).highMs).toBeGreaterThan(60000);
  expect(estimateJob({...job,frames:400},hw).decision).toBe('approval');
  expect(estimateJob({...job,frames:400},hw,[],400).expectedMs).toBeLessThan(one.expectedMs*400);
  const slow=estimateJob({...job,width:1100,height:1000,backend:'ray',samples:512,bounces:2},hw);
  expect(slow.decision).toBe('optimize');expect(slow.alternatives.length).toBeGreaterThan(1);
  expect(slow.pricedProofs.length).toBe(3);
  expect(slow.pricedProofs[0].highMs).toBeLessThan(slow.highMs);
  expect(slow.pricedProofs.every(x=>x.equivalent===false&&x.frames===slow.frames)).toBe(true);
});
test('CPU profiles, overrides, total memory and deadline guard',()=>{
  for(const mode of ['Eco','Balanced','Maximum','Distributed','Custom'] as const){
    const a=estimateJob({...job,mode},hw);
    expect(a.execution).toBe('single CPU lane, local only');expect(a.profile).toBe(mode);
    expect(a.lowMs).toBeLessThanOrEqual(a.expectedMs);expect(a.highMs).toBeGreaterThanOrEqual(a.expectedMs);
  }
  expect(estimateJob(job,{...hw,availableMB:320}).decision).toBe('resource-limit');
  expect(estimateJob({...job,geometryBytes:1e9},hw).decision).toBe('resource-limit');
  expect(estimateJob({...job,timeLimitMs:1},hw).decision).toBe('time-limit');
  expect(()=>estimateJob({...job,custom:{memoryMB:1024}},hw)).toThrow();
  expect(()=>estimateJob({...job,mode:'Custom',custom:{gpu:'integrated'}},hw)).toThrow();
  expect(()=>estimateJob({...job,frames:0},hw)).toThrow();
  expect(()=>estimateJob({...job,samples:NaN},hw)).toThrow();
  expect(()=>estimateJob({...job,backend:'cloud'} as never,hw)).toThrow();
  expect(()=>estimateJob({...job,foo:true} as never,hw)).toThrow();
});
test('scene instancing, hidden parent, backend requirements and calibration scopes',()=>{
  const source=JSON.stringify(example), j=sceneJob(example,req);
  expect(j.triangles).toBe(3);expect(j.visibleTriangles).toBe(1);
  expect(planScene(example,req,hw).frames).toBe(3);expect(JSON.stringify(example)).toBe(source);
  expect(strategy({goal:'inspect',rayReady:true}).backend).toBe('raster');
  expect(strategy({goal:'preview',glass:true,rayReady:false}).backend).toBe(null);
  expect(strategy({goal:'product',rayReady:true}).backend).toBe('ray');
  const readings=Array.from({length:8},(_,i)=>observe(job,340+i,hw));
  const p=estimateJob(job,hw,readings);
  expect(p.confidence).toBe('medium');expect(p.expectedMs).toBe(344);
  expect(estimateJob(job,{...hw,device:'not-this-host'},readings).calibration.samples).toBe(0);
  expect(estimateJob({...job,backend:'ray'},hw,readings).calibration.samples).toBe(0);
});
test('full-batch denial, key binding, no promise to authorize via arbitrary JSON',async()=>{
  const opts={signature:'test01',outputDir:temp(),draw:()=>{throw Error('must not execute');}};
  const multi={...req,width:512,height:512,frames:180};
  const res=await runFrames(example,multi,opts);expect(res.status).toBe('approval');
  expect((await runFrames(example,multi,{...opts,permit:{scope:res.key}})).status).toBe('approval');
  const simulated=afterHumanApproval(res.key,1800000);
  expect((await runFrames(example,multi,{...opts,signature:'changed',permit:simulated})).status).toBe('approval');
  expect((await runFrames(example,multi,{...opts,permit:simulated})).status).toBe('approval');
  expect(()=>afterHumanApproval(res.key,1800001)).toThrow();
},15000);
test('write verified frame, pause, reuse and invalidate damaged frame; reject source drift',async()=>{
  const opts={signature:'test02',outputDir:temp(),draw};
  let progress=0;
  const p=await runFrames(example,req,{...opts,pause:()=>progress===1,onProgress:e=>{if(e.phase==='saved')progress++;}});
  expect(p.status).toBe('paused');expect(p.frames).toHaveLength(1);
  const q=await runFrames(example,req,opts);
  expect(q.status).toBe('complete');expect(q.frames.filter(x=>x.cache)).toHaveLength(1);
  const target=join(opts.outputDir,q.frames[0].file);
  const old=readFileSync(target);writeFileSync(target,Buffer.alloc(16));
  const r=await runFrames(example,req,opts);
  expect(r.status).toBe('complete');expect(r.frames.filter(x=>x.cache)).toHaveLength(2);
  expect(readFileSync(target).equals(old)).toBe(true);
  await expect(runFrames({...example,revision:4},req,opts)).rejects.toThrow();
},25000);
test('cancellation during callback preserves completed frames',async()=>{
  const a=new AbortController();
  const p=await runFrames(example,req,{signature:'test03',outputDir:temp(),signal:a.signal,draw(i,h){
    if(i===1)a.abort();
    expect(h.cancelled()).toBe(i===1);
    return draw(i);
  }});
  expect(p.status).toBe('cancelled');expect(p.frames).toHaveLength(1);
},15000);

test('full legacy delivery cost counts all resolutions, movies, and encoding',()=>{
  const d=estimateLegacyDelivery(example,{width:128,height:96,frames:10,
    profiles:['source','draft','geometry','material','final','offline','animation','turntable']},hw);
  expect(d.stillCount).toBe(14);expect(d.frames).toBe(34);expect(d.videoCount).toBe(2);
  expect(d.components.length).toBe(5);
  expect(d.components.map(c=>c.frames)).toEqual([6,7,1,10,10]);
  expect(d.expectedMs).toBeGreaterThan(d.components.reduce((s,c)=>s+c.expectedMs,0));
  const many=estimateLegacyDelivery(example,{width:960,height:540,frames:300,profiles:['turntable']},hw);
  expect(many.decision).toBe('approval');
  const both=estimateLegacyDelivery(example,{width:80,height:80,frames:3600,profiles:['animation','turntable','draft']},hw);
  expect(both.frames).toBe(7201);expect(both.decision).toBe('approval');
  expect(()=>estimateLegacyDelivery(example,{width:960,height:540,frames:300,profiles:['fake']},hw)).toThrow();
});
test('Three static conversion keeps local hierarchy and PBR sharing, rejects unsupported content',()=>{
  const group=new Group(),geometry=new TorusGeometry(.4,.04,6,12);
  const metal=new MeshStandardMaterial({color:0xabcaa2,metalness:.24,roughness:.35});
  const ring=new Mesh(geometry,metal);
  ring.name='Ring';ring.position.set(.25,0,0);
  group.add(ring,ring.clone());
  const r=compileThree(group);
  expect(r.nodes).toBe(3);expect(r.triangles).toBe(288);
  expect(r.materials).toBe(1);expect(r.vertices).toBe(182);
  expect(r.commands[2].args.parent_id).toBe('hybrid-node-0');
  expect(r.commands[2].args.name).toBe('Ring');
  expect(r.commands[2].args.position).toEqual([.25,0,0]);
  expect(r.commands[2].args.material_id).toEqual(r.commands[3].args.material_id);
  expect(r.commands[2].args.normals).toHaveLength(91);expect(r.commands[2].args.uvs).toHaveLength(91);
  metal.map=new Texture();
  expect(()=>compileThree(group)).toThrow();
  metal.map=null;ring.scale.x=-1;expect(()=>compileThree(group)).toThrow();
  ring.scale.x=1;geometry.attributes.position.setX(0,NaN);
  expect(()=>compileThree(group)).toThrow();
});
test('local throughput hints are host-bound, capped and never lower approval',()=>{
  const dir=temp();
  expect(readLocalTimings(dir)).toEqual([]);
  const frame={...req,frames:1};
  expect(recordLocalTiming(dir,example,req,4)).toBe(false);
  expect(recordLocalTiming(dir,example,frame,34)).toBe(true);
  const observed=readLocalTimings(dir);
  expect(observed).toHaveLength(1);
  expect(observed[0].device).toBe(hw.device);
  const plan=planScene(example,frame,hw,observed);
  expect(plan.calibration.samples).toBe(1);
  expect(plan.highMs).toBeGreaterThanOrEqual(planScene(example,frame,hw).highMs);
  const target=join(dir,'.veltris','compute04-timings.json');
  const state=JSON.parse(readFileSync(target,'utf8'));
  state.rows[0].device='different';
  writeFileSync(target,JSON.stringify(state));
  expect(readLocalTimings(dir)).toEqual([]);
  writeFileSync(target,'invalid');
  expect(readLocalTimings(dir)).toEqual([]);
  expect(recordLocalTiming(dir,example,frame,34)).toBe(false);
  expect(readFileSync(target,'utf8')).toBe('invalid');
});