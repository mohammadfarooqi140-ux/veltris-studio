/**
 * Alpha.6 efficiency benchmarks. Deterministic inputs; timings are this
 * machine, this run — reported as measured, never extrapolated.
 *   bun --no-env-file efficiency/bench.ts
 */
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {GeometryCache,planInstancing} from './geometry';
import {WasmMeshStatsKernel} from './wasm/mesh-stats';
import {computeNormals,mergeMeshes,meshStats} from '../optimise/mesh';
import {displacedSphere,gear} from '../optimise/fixtures';

const time=(label:string,fn:()=>unknown,reps=5)=>{
  const ts:number[]=[];let value:unknown;
  for(let i=0;i<reps;i++){const t=performance.now();value=fn();ts.push(performance.now()-t);}
  ts.sort((a,b)=>a-b);
  return {label,medianMs:Math.round(ts[Math.floor(ts.length/2)]*100)/100,minMs:Math.round(ts[0]*100)/100,value};
};
const out:Record<string,unknown>={};

// Geometry cache: derived normals for a repeated geometry.
const sphere=displacedSphere('bench-sphere',96,64);
const cache=new GeometryCache();
const cold=time('normals uncached',()=>computeNormals(sphere));
cache.getOrCompute(sphere,'normals',m=>computeNormals(m));
const warm=time('normals cache hit',()=>cache.getOrCompute(sphere,'normals',m=>computeNormals(m)),25);
out.cache={triangles:sphere.indices.length/3,cold:{medianMs:cold.medianMs,minMs:cold.minMs},warm:{medianMs:warm.medianMs,minMs:warm.minMs},stats:cache.stats(),
  speedup:Math.round(cold.medianMs/Math.max(warm.medianMs,0.001)*10)/10};

// Instancing: 500 placements of one gear vs storing/merging every copy.
const placements=Array.from({length:500},(_,i)=>({
  mesh:gear('gear'),translate:[i%25,Math.floor(i/25),0] as [number,number,number],
  material:i%2?'steel':'brass'}));
const plan=time('planInstancing x500',()=>planInstancing(placements),3);
const merged=time('mergeMeshes x500',()=>mergeMeshes(placements.map(p=>({mesh:p.mesh,translate:p.translate}))),3);
out.instancing={plan:{medianMs:plan.medianMs,minMs:plan.minMs},merge:{medianMs:merged.medianMs,minMs:merged.minMs},
  report:(plan.value as ReturnType<typeof planInstancing>).report};

// WASM vs TS mesh stats on a large sphere (positions cross as f32).
const big=displacedSphere('bench-big',256,176);
const kernel=await WasmMeshStatsKernel.create(readFileSync(join(import.meta.dir,'wasm','mesh-stats.wasm')));
const tsStats=time('meshStats TS',()=>meshStats(big),5);
const wasmStats=time('meshStats WASM',()=>kernel.stats(big),5);
out.wasm={triangles:big.indices.length/3,ts:{medianMs:tsStats.medianMs,minMs:tsStats.minMs},
  wasm:{medianMs:wasmStats.medianMs,minMs:wasmStats.minMs},
  speedup:Math.round(tsStats.medianMs/Math.max(wasmStats.medianMs,0.001)*10)/10,
  areaTs:(tsStats.value as ReturnType<typeof meshStats>).surfaceArea,
  areaWasm:(wasmStats.value as ReturnType<typeof kernel.stats>).surfaceArea};
console.log(JSON.stringify(out,null,2));
