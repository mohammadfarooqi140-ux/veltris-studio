import {test,expect} from 'bun:test';
import {join} from 'node:path';
import {Box3,Vector3,Raycaster,Mesh,MeshBasicMaterial,DoubleSide,BufferGeometry,Float32BufferAttribute,Frustum,PerspectiveCamera} from 'three';
import {environmentCommands,observationCommands,repaintLot} from './index';
import {PortStream,packPort,covered} from './stream';
import {workspace,authorStudy,hash,writeEvidence} from '../world05/native';
import {mkdirSync,realpathSync,lstatSync} from 'node:fs';
import {CorePipe} from '../app/native';
import {weatheredLimestone} from '../materials/masters.mjs';
import type {Scene,Vector} from '../app/contracts';
import {hierarchy} from '../viewport/mesh';

test('Bounded generation, stable seeded slots, affordable integrated geometry',()=>{
 const make=()=>environmentCommands({dynamicSea:true});
 const list=make();expect(hash(JSON.stringify(list))).toBe(hash(JSON.stringify(make())));
 expect(list.some(c=>c.args.id==='p05_boat_canvas')).toBe(false);
 expect(list.some(c=>c.args.id==='p05_bay_water')).toBe(false);
 expect(list.length).toBeLessThan(256);
 expect(()=>environmentCommands({bays:90})).toThrow();
 expect(()=>environmentCommands({hour:24})).toThrow();
 expect(()=>environmentCommands({seed:1.2})).toThrow();
 expect(()=>environmentCommands({weather:'storm'} as any)).toThrow();
 const first=environmentCommands({bays:1}).filter(c=>String(c.args.id).startsWith('p05_lot_0'));
 expect(environmentCommands({bays:5}).filter(c=>String(c.args.id).startsWith('p05_lot_0'))).toEqual(first);
 expect(observationCommands({hour:7})).not.toEqual(observationCommands({hour:12}));
},60000);
test('Conservative coverage: one corner peeking out keeps the whole set',()=>{
 const box=new Box3(new Vector3(-1,0,8),new Vector3(1,2,10));
 expect(covered([0,1,0],{z:4,min:[-.6,.4],max:[.6,1.6]},box)).toBe(true);
 expect(covered([0,1,0],{z:4,min:[-.49,.4],max:[.6,1.6]},box)).toBe(false);
 expect(covered([0,1,0],{z:9,min:[-12,-12],max:[12,12]},box)).toBe(false);
});
test('Author, reload, walk, stream, selectively revise an independent settlement',async()=>{
 const {root}=workspace(),name='Gulf arcade';
 const options={seed:1884,detail:'eco' as const,houses:'arcade' as const,bays:2,weather:'haze' as const};
 const edits=[...environmentCommands(options),...observationCommands(options),
   {op:'create_material',args:weatheredLimestone('p05_test_stone',1717)},
   {op:'assign_material',args:{id:'med05_quay_courses',material_id:'p05_test_stone'}}];
 const {scene,log}=await authorStudy(root,edits,name);
 const sha=(s:unknown)=>hash(JSON.stringify(s));
 const original=sha(scene),folder=join(root,'spool');
 const {nodes}=hierarchy(scene.objects);
 const mesh=(id:string)=>{
   const obj=scene.objects.find(o=>o.id===id)!;
   const native=scene.meshes.find(m=>m.id===obj.mesh_id)!;
   const g=new BufferGeometry().setAttribute('position',new Float32BufferAttribute(native.positions,3)).setIndex(native.indices);
   g.applyMatrix4(nodes.get(id)!.matrixWorld);
   return new Mesh(g,new MeshBasicMaterial({side:DoubleSide}))
 };
 const walk=[...['street','treads','piazza','steps'].map(k=>mesh('med05_quay_'+k))];
 const top=(x:number,z:number,items:typeof walk)=>new Raycaster(new Vector3(x,3,z),new Vector3(0,-1,0)).intersectObjects(items)[0]?.point.y;
 for(const x of [-.45,0,.75])for(let j=0;j<=36;j++)expect(top(x,-5+.3*j,walk)).toBeCloseTo(0,4);
 for(let i=0;i<6;i++)expect(top(0,6+(i+.5)*.32,walk)).toBeCloseTo(.16*(i+1),4);
 expect(top(0,8,walk)).toBeCloseTo(.96,4);
 expect(top(1.45,2.4,[mesh('p05_bench_seat')])).toBeCloseTo(.45,4);
 expect(top(-3.2,-1.5,[mesh('p05_boat_root_deck')])).toBeCloseTo(-.18,4);
 const rail=mesh('p05_boat_root_rail');
 // Three warp rays (centre and both rope edges) pass through the actual rail gap.
 for(const dz of [-.023,0,.023])for(let i=0;i<12;i++){
  const p=(t:number)=>new Vector3(-2.96+2.06*t,-.1+.4*t-.205*Math.sin(Math.PI*t),2+.5*t+dz);
  const a=p(i/12),b=p((i+1)/12),ray=new Raycaster(a,b.clone().sub(a).normalize(),0,a.distanceTo(b));
  expect(ray.intersectObject(rail).length).toBe(0)
 }
 const baseline=performance.now();
 const archive=packPort(scene,folder,4);
 const packed=performance.now()-baseline;
 const loadStart=performance.now();
 const pages=new PortStream(folder,archive.sha256,4*1024*1024);
 expect(pages.count.diskReads).toBe(0);
 const eye:Vector=[-.3,.1,0];
 const district=pages.view({eye,radius:4,detail:2});
 const loadMs=performance.now()-loadStart;
 const warmStart=performance.now(); const warm=pages.view({eye,radius:4,detail:2});
 const warmMs=performance.now()-warmStart;
 expect(warm.stats.diskReads).toBe(0);
 expect(warm.stats.cacheHits).toBeGreaterThan(0);
 expect(pages.count.textureReads).toBe(1);
 expect(district.stats.draws).toBeLessThan(district.stats.sourceDraws);
 expect(district.stats.draws).toBeGreaterThan(8);
 expect(district.stats.diskBytes).toBeLessThan(archive.disk);
 const camera=new PerspectiveCamera(47,1,.05,19);camera.position.set(...eye);camera.lookAt(0,1,6);camera.updateMatrixWorld();
 const frustum=new Frustum().setFromProjectionMatrix(camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse));
 const constrained=pages.view({eye,radius:12,detail:2,maxBytes:220000,maxDraws:20,frustum});
 expect(constrained.stats.charge).toBeLessThanOrEqual(220000);
 expect(constrained.stats.budget).toBeGreaterThan(0);
 expect(constrained.stats.low).toBeGreaterThan(0);
 expect(constrained.stats.culled).toBeGreaterThan(0);
 const full=pages.view({eye,radius:300,maxBytes:12*1024*1024});
 expect(full.scene.objects).toEqual(scene.objects);
 for(const item of full.scene.meshes)expect(sha(item)).toBe(sha(scene.meshes.find(m=>m.id===item.id)));
 for(const mat of full.scene.materials)expect(sha(mat)).toBe(sha(scene.materials.find(m=>m.id===mat.id)));
 const tiny=new PortStream(folder,archive.sha256,110000);
 tiny.view({eye,radius:24});
 expect(tiny.count.evictions).toBeGreaterThan(0);
 expect(tiny.view({eye,radius:3}).stats.retained).toBeLessThanOrEqual(110000);
 expect(()=>new PortStream(folder,'bad')).toThrow();
 expect(()=>pages.view({eye,radius:-1})).toThrow();
 expect(sha(scene)).toBe(original);
 const core=new CorePipe(root);
 const call=async(op:string,args:Record<string,unknown>,r?:number)=>{
   const x=await core.call(op,args,r);
   if(!x.ok)throw Error(JSON.stringify(x.error));return x.result as Scene
 };
 let revisionEvidence={};
 try{
  await call('load_scene',{path:join(root,'projects',name+'.veltris.json')});
  const loaded=await call('query_scene',{});
  await call('transaction',{commands:[
   {op:'assign_material',args:{id:'p05_lot_0_shutters',material_id:'p05_env_amber'}},
   {op:'transform_object',args:{id:'p05_lot_0_door',position:[.016,0,0]}}
  ]},loaded.revision);
  const manual=await call('query_scene',{});
  const select=(s:Scene,id:string)=>s.objects.find(o=>o.id===id);
  let result=repaintLot(manual,0,1994);
  for(let i=1;i<=6&&!result.commands.some(r=>r.op==='assign_material');i++)result=repaintLot(manual,0,61187*i);
  expect(result.kept).toContain('p05_lot_0_shutters');
  await call('transaction',{commands:result.commands},manual.revision);
  const changed=await call('query_scene',{});
  for(const id of ['p05_lot_0_shutters','p05_lot_0_door','p05_boat_root','p05_lot_1_envelope'])expect(select(changed,id)).toEqual(select(manual,id));
  expect(select(changed,'p05_lot_0_front')?.material_id).not.toEqual(select(manual,'p05_lot_0_front')?.material_id);
  expect(sha(changed.meshes)).toBe(sha(manual.meshes));
  revisionEvidence={edits:result.commands.length,kept:result.kept,meshDigestPreserved:true,neighbourPreserved:true}
 }finally{core.close()}
 const dir=join(import.meta.dir,'evidence');
 mkdirSync(dir,{recursive:true});expect(realpathSync(dir)).toBe(dir);expect(lstatSync(dir).isSymbolicLink()).toBe(false);
 const report={native:log,contacts:{walk:111,stairs:6,plaza:1,seat:1,deck:1,hawses:36},archive,packed,loadMs,warmMs,
  district:district.stats,warm:warm.stats,constrained:constrained.stats,full:full.stats,tinyCache:tiny.count,revisionEvidence};
 // Evidence file is tracked: strip volatile timings so a test run never
 // dirties the tree (CI guard step). Full report still goes to console.
 const {txMs:_tx,authorMs:_a,snapshotMs:_s,saveMs:_sv,reopenMs:_r,...nativeStable}=log as Record<string,unknown>;
 const {packed:_p,loadMs:_l,warmMs:_w,...stable}=report;
 // gzip bytes (sha256/disk) vary by platform zlib; keep them out too.
 const {sha256:_sha,disk:_disk,...archiveStable}=archive;
 writeEvidence(dir,'stream.json',JSON.stringify({...stable,native:nativeStable,archive:archiveStable},null,2)+'\n');
 console.log(JSON.stringify(report))
},180000);
