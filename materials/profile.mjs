// CPU-only deterministic bake workload. Bytes are exact map array lengths,
// not a driver allocation measurement or whole-process working-set estimate.
import { TexturePool,presets } from './index.mjs';
const all=process.argv.includes('--full');
const levels=all?[64,128,256]:[64,128];
const stats=[];
for(const edge of levels) {
  const pool=new TexturePool(edge*edge*16*presets.length);
  const start=performance.now();
  let bytes=0;
  const bakes=presets.map(({id})=>{
    const maps=pool.get(id,edge);
    bytes+=Object.values(maps).reduce((sum,data)=>sum+data.byteLength,0);
    return maps;
  });
  const cold=performance.now()-start;
  const warm=performance.now();
  for(let i=0;i<100;i++)presets.forEach(({id},k)=>{
    if(pool.get(id,edge)!==bakes[k]) throw Error('Unexpected cache miss '+id);
  });
  const elapsed=performance.now()-warm;
  if(bytes!==pool.used||pool.count!==8) throw Error('Unexpected resident bytes');
  pool.invalidate();
  if(pool.used||pool.count) throw Error('Unexpected retained maps');
  stats.push({edge,tiles:8,bytes,firstBatchMs:+cold.toFixed(3),warm100BatchesMs:+elapsed.toFixed(3)});
}
console.log(JSON.stringify({runtime:'Bun '+Bun.version,os:process.platform,arch:process.arch,stats},null,2));
