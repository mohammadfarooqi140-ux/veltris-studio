import {test,expect} from 'bun:test';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {GeometryCache,planInstancing,canonicalGeometryBytes} from './geometry';
import {WasmMeshStatsKernel} from './wasm/mesh-stats';
import {meshStats,computeNormals,type OptMesh} from '../optimise/mesh';
import {displacedSphere,gear} from '../optimise/fixtures';
// plain-JS browser core, tested as shipped
import {parseObj,demoSphere,project} from './browser/viewer-core.mjs';

const cube=(name='cube',s=1):OptMesh=>({
  name,
  positions:[0,0,0,s,0,0,s,s,0,0,s,0,0,0,s,s,0,s,s,s,s,0,s,s].map(Number),
  indices:[0,2,1,0,3,2,4,5,6,4,6,7,0,1,5,0,5,4,2,3,7,2,7,6,0,4,7,0,7,3,1,2,6,1,6,5],
});

test('geometry cache: hit, clone isolation, derived values, eviction',()=>{
  const cache=new GeometryCache(1024*1024);
  const a=cube();
  expect(cache.get(a)).toBeUndefined();
  expect(cache.put(a)).toBe(true);
  const hit=cache.get(cube('twin'))!; // same geometry, different name
  expect(hit.positions).toEqual(a.positions);
  hit.positions[0]=999; // mutating the returned clone must not poison
  expect(cache.get(a)!.positions[0]).toBe(0);
  a.positions[0]=555; // mutating the stored-from original must not poison
  expect(cache.get(cube())!.positions[0]).toBe(0);
  let calls=0;
  const first=cache.getOrCompute(cube(),'normals',m=>{calls++;return computeNormals(m);});
  const second=cache.getOrCompute(cube(),'normals',m=>{calls++;return computeNormals(m);});
  expect(first.cached).toBe(false);expect(second.cached).toBe(true);expect(calls).toBe(1);
  expect(second.value).toEqual(first.value);
  const st=cache.stats();
  expect(st.hits).toBeGreaterThanOrEqual(3);expect(st.entries).toBe(1);
  // LRU eviction under a tight budget
  const small=new GeometryCache(2048);
  for(let i=0;i<20;i++)small.put(cube('c'+i,1+i/100));
  expect(small.stats().bytes).toBeLessThanOrEqual(2048);
  expect(small.stats().evictions).toBeGreaterThan(0);
  // Oversize entry: computed, never stored
  const tiny=new GeometryCache(1024);
  expect(tiny.put(displacedSphere('big',64,44))).toBe(false);
  expect(tiny.stats().entries).toBe(0);
});

test('geometry cache + instancing reject malformed input',()=>{
  const cache=new GeometryCache();
  const bad:unknown[]=[
    null,{},{positions:[0,0],indices:[0,1,2]},
    {positions:[0,0,0,1,0,0,0,1,0],indices:[0,1,9]},
    {positions:[0,0,NaN,1,0,0,0,1,0],indices:[0,1,2]},
    {positions:[0,0,Infinity,1,0,0,0,1,0],indices:[0,1,2]},
    {positions:[0,0,0,1,0,0,0,1,0],indices:[0,1,2],uvs:[0,0]},
  ];
  for(const b of bad){
    expect(()=>cache.get(b as OptMesh)).toThrow();
    expect(()=>planInstancing([{mesh:b as OptMesh}])).toThrow();
  }
  expect(cache.stats().rejections).toBe(bad.length);
  expect(()=>planInstancing([])).toThrow();
  expect(()=>planInstancing([{mesh:cube(),matrix:[1,0,0]}])).toThrow();
  expect(()=>planInstancing([{mesh:cube(),matrix:new Array(16).fill(NaN)}])).toThrow();
  expect(()=>planInstancing([{mesh:cube(),scale:0}])).toThrow();
  expect(()=>planInstancing([{mesh:cube(),translate:[0,Infinity,0]}])).toThrow();
  expect(()=>new GeometryCache(10)).toThrow();
});

test('instancing planner: exact grouping, per-instance material, savings',()=>{
  const placements=[
    ...Array.from({length:50},(_,i)=>({mesh:gear('gear-'+i),translate:[i,0,0] as [number,number,number],material:i%2?'steel':'brass'})),
    {mesh:cube('solo')},
    {mesh:cube('scaled-twin',2)}, // different geometry: must NOT merge with cube
  ];
  const plan=planInstancing(placements);
  expect(plan.report.placements).toBe(52);
  expect(plan.report.uniqueGeometries).toBe(3);
  expect(plan.report.instancedPlacements).toBe(50);
  expect(plan.instances.filter(i=>i.geometry===0)).toHaveLength(50);
  expect(new Set(plan.instances.slice(0,50).map(i=>i.material))).toEqual(new Set(['steel','brass']));
  expect(plan.report.bytesSaved).toBeGreaterThan(0);
  expect(plan.report.savingRatio).toBeGreaterThan(0.8);
  expect(plan.report.trianglesPlaced).toBeGreaterThan(plan.report.trianglesStored*10);
  // Canonical bytes distinguish material-carrying twins
  const m1={...cube(),faceMaterials:new Array(12).fill('a')};
  const m2={...cube(),faceMaterials:new Array(12).fill('b')};
  expect(canonicalGeometryBytes(m1)).not.toEqual(canonicalGeometryBytes(m2));
  expect(planInstancing([{mesh:m1},{mesh:m2}]).report.uniqueGeometries).toBe(2);
});

test('wasm mesh-stats matches meshStats; malformed rejected',async()=>{
  const bytes=readFileSync(join(import.meta.dir,'wasm','mesh-stats.wasm'));
  expect(bytes.length).toBeLessThan(16*1024);
  const kernel=await WasmMeshStatsKernel.create(bytes);
  for(const mesh of [cube(),displacedSphere('s',32,22),gear('g')]){
    const w=kernel.stats(mesh),t=meshStats(mesh);
    expect(w.triangles).toBe(t.triangles);
    expect(w.degenerateTriangles).toBe(t.degenerateTriangles);
    expect(Math.abs(w.surfaceArea-t.surfaceArea)).toBeLessThan(1e-4*Math.max(1,t.surfaceArea));
    expect(Math.abs(w.signedVolume-t.signedVolume)).toBeLessThan(1e-4*Math.max(1,Math.abs(t.signedVolume)));
    w.boundsMin.forEach((v,i)=>expect(Math.abs(v-t.boundsMin[i])).toBeLessThan(1e-6));
    w.boundsMax.forEach((v,i)=>expect(Math.abs(v-t.boundsMax[i])).toBeLessThan(1e-6));
  }
  expect(()=>kernel.stats({positions:[0,0,NaN,1,0,0,0,1,0],indices:[0,1,2]})).toThrow();
  await expect(WasmMeshStatsKernel.create(new Uint8Array([0,1,2,3]))).rejects.toThrow();
  await expect(WasmMeshStatsKernel.create(bytes.subarray(0,20))).rejects.toThrow();
});

test('browser core: OBJ parse/project/sphere + malformed rejection',()=>{
  const mesh=parseObj('v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nf 1 2 3 4\n');
  expect(mesh.indices).toHaveLength(6);
  expect(()=>parseObj('v a b c\nf 1 1 1\n')).toThrow();
  expect(()=>parseObj('v 0 0 0\nf 1 2 3\n')).toThrow();
  expect(()=>parseObj('')).toThrow();
  expect(()=>parseObj('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 99\n')).toThrow();
  const sphere=demoSphere(16,12);
  expect(sphere.indices.length/3).toBe(16*12*2);
  const pts=project(sphere.positions,{yaw:0,pitch:0,scale:100,cx:0,cy:0});
  expect(pts.length).toBe(sphere.positions.length/3*2);
  expect([...pts].every(Number.isFinite)).toBe(true);
  expect(()=>project(sphere.positions,{yaw:NaN})).toThrow();
});

test('cli discovery fast path answers without engine/native',async()=>{
  const root=join(import.meta.dir,'..');
  const run=async(args:string[])=>{
    const proc=Bun.spawn(['bun','--no-env-file','--no-install','headless/cli.ts',...args],{cwd:root,stdout:'pipe',stderr:'pipe'});
    const [out,code]=await Promise.all([new Response(proc.stdout).text(),proc.exited]);
    return {out,code};
  };
  const help=await run(['--help']);
  expect(help.code).toBe(0);expect(help.out).toContain('capabilities');
  const caps=JSON.parse((await run(['capabilities'])).out);
  expect(caps.ok).toBe(true);expect(caps.result.total).toBeGreaterThan(100);
  const desc=JSON.parse((await run(['describe','session_create'])).out);
  expect(desc.ok).toBe(true);expect(desc.result.op).toBe('session_create');
  const bad=await run(['describe','no_such_op']);
  expect(bad.code).toBe(1);expect(JSON.parse(bad.out).error.code).toBe('unknown_operation');
});

test('QA1: derived cache bounded, LRU touch, identity strictness',()=>{
  // Derived kinds capped per entry (was unbounded: 500 kinds in a 2 KiB cache)
  const c=new GeometryCache(2048);
  for(let i=0;i<64;i++)c.getOrCompute(cube(),'k'+i,()=>i);
  expect(c.stats().derivedEvictions).toBe(64-16);
  expect(c.getOrCompute(cube(),'k63',()=>-1).cached).toBe(true);
  expect(c.getOrCompute(cube(),'k0',()=>-1).cached).toBe(false); // evicted, recomputed
  // faceMaterials type coercion must not merge distinct meshes (123 vs '123')
  expect(()=>canonicalGeometryBytes({...cube(),faceMaterials:new Array(12).fill(123)} as unknown as OptMesh)).toThrow();
  expect(()=>canonicalGeometryBytes({...cube(),faceMaterials:new Array(12).fill('x'.repeat(1025))})).toThrow();
  // Singular / non-affine instance matrices rejected like scale:0
  expect(()=>planInstancing([{mesh:cube(),matrix:new Array(16).fill(0)}])).toThrow();
  const persp=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,1,0];
  expect(()=>planInstancing([{mesh:cube(),matrix:persp}])).toThrow();
  expect(()=>planInstancing([{mesh:{...cube(),name:{}} as unknown as OptMesh}])).toThrow();
  // Mirror matrix (negative determinant) is legitimate instancing
  expect(planInstancing([{mesh:cube(),matrix:[-1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]}]).instances).toHaveLength(1);
});

test('QA1: wasm f32 range, browser-core parameter validation',async()=>{
  const bytes=readFileSync(join(import.meta.dir,'wasm','mesh-stats.wasm'));
  const kernel=await WasmMeshStatsKernel.create(bytes);
  expect(()=>kernel.stats({positions:[0,0,0,1e39,0,0,0,1,0],indices:[0,1,2]})).toThrow(/f32/);
  expect(kernel.stats({positions:[0,0,0,1e30,0,0,0,1e30,0],indices:[0,1,2]}).triangles).toBe(1);
  expect(()=>demoSphere(16,12,NaN)).toThrow();
  expect(()=>demoSphere(16,12,-1)).toThrow();
  expect(()=>project([0,0,0,1],{})).toThrow();
  expect(()=>project([0,0,NaN],{})).toThrow();
  expect(()=>project([0,0,0],{scale:0})).toThrow();
  expect(()=>parseObj('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n',{maxVerts:NaN})).toThrow();
  expect(()=>parseObj('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n',{maxTris:0})).toThrow();
});
