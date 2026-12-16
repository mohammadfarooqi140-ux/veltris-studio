import {test,expect} from 'bun:test';
import {landscapeCommands,heightField,treeModel,sampleGrid} from './landscape';
import {terrainExamples} from './landscape-samples';
import {digest} from './harness';
for(const [o] of terrainExamples){
 test(o.shape+' deterministic adaptive land and bounded ground-contact planting',()=>{
  const a=landscapeCommands(o),g=a.grid;
  expect(digest(a.commands)).toBe(digest(landscapeCommands(o).commands));
  const coarse=sampleGrid({...o,tolerance:1.25});
  expect(g.xs.length*g.zs.length).toBeGreaterThan(coarse.xs.length*coarse.zs.length);
  expect(g.xs.length).toBeLessThanOrEqual(65);expect(g.zs.length).toBeLessThanOrEqual(65);
  expect([g.xs,g.zs].some(a=>a.some((x,i)=>i>1&&Math.abs(a[i-1]-a[i-2]-(x-a[i-1]))>.001))).toBe(true);
  // Recover edge incidence across all material groups, proving a continuously
  // stitched interior surface rather than patch borders with T-junctions.
  const edges=new Map<string,{n:number;one:number[];two:number[]}>();
  for(const c of a.commands.filter(c=>c.op==='create_mesh'&&String(c.args.id).startsWith(o.id+'_ground_'))){
    const v=c.args.vertices as number[][],f=c.args.faces as number[][],ns=c.args.normals as number[][];
    for(const q of f)for(let i=0;i<3;i++){
      const one=v[q[i]],two=v[q[(i+1)%3]],k=[one.join(','),two.join(',')].sort().join('/');
      const item=edges.get(k);
      if(item)item.n++;else edges.set(k,{n:1,one,two});
    }
    for(const w of ns)expect(Math.abs(Math.hypot(...w)-1)).toBeLessThan(1e-9);
  }
  for(const {n,one,two} of edges.values())if(n!==2){
    expect(n).toBe(1);
    expect([0,2].some(i=>one[i]===two[i]&&Math.abs(one[i])===(i===0?o.width:o.depth)/2)).toBe(true);
  }
  expect(a.plants.length).toBeGreaterThan(7);expect(a.plants.length).toBeLessThanOrEqual(o.density);
  expect(a.variants.length).toBeGreaterThan(4);
  expect(new Set(a.plants.map(p=>p.type)).size).toBe(2);
  expect(new Set(a.plants.map(p=>p.size)).size).toBe(a.plants.length);
  for(const [i,p] of a.plants.entries()){
    expect(g.slope(p.x,p.z)).toBeLessThanOrEqual(.67);
    expect(Math.abs(g.surface(p.x,p.z)-p.y)).toBeLessThan(1e-8);
    if(o.shape==='coastal')expect(p.y).toBeGreaterThanOrEqual(.72);
    for(const q of o.avoid??[])expect(Math.hypot(p.x-q.x,p.z-q.z)).toBeGreaterThanOrEqual(q.r+1.22);
    for(const q of a.plants.slice(0,i))expect(Math.hypot(p.x-q.x,p.z-q.z)).toBeGreaterThanOrEqual(o.spacing);
  }
  expect(heightField(o)(0,0)).not.toBe(heightField({...o,seed:o.seed+1})(0,0));
  expect(heightField(o)(8,-10)).not.toBe(heightField({...o,roughness:0})(8,-10));
  const leaf=a.commands.filter(c=>c.op==='create_mesh'&&/_leaf$/.test(String(c.args.id)));
  expect(leaf.length).toBe(a.variants.length);
  expect(leaf.every(c=>Array.isArray(c.args.normals)&&(c.args.vertices as unknown[][]).length===(c.args.normals as unknown[][]).length)).toBe(true);
 },20000);
}
test('Branch attachments, smooth foliage normals and invalid controls',()=>{
 const [o]=terrainExamples[0];
 for(const type of ['pine','cypress'] as const)for(let v=0;v<6;v++){
   const tree=treeModel(type,v);
   expect(tree.branches.length).toBe(type==='pine'?7:11);
   for(const b of tree.branches){
     expect(Math.hypot(b.tip[0]-b.base[0],b.tip[2]-b.base[2])).toBeGreaterThan(.1);
     expect(Math.abs(b.crown[0]-b.tip[0])+Math.abs(b.crown[2]-b.tip[2])).toBe(0);
     expect(b.crown[1]-b.tip[1]).toBeCloseTo(.261,6);
   }
   expect(tree.leaf.vertices.length).toBeGreaterThan(300);
   expect(tree.leaf.normals!.every(n=>Math.abs(Math.hypot(...n)-1)<1e-9)).toBe(true);
 }
 expect(()=>sampleGrid({...o,seed:-1})).toThrow();
 expect(()=>sampleGrid({...o,density:128})).toThrow();
 expect(()=>sampleGrid({...o,tolerance:0})).toThrow();
 expect(()=>sampleGrid({...o,avoid:[{x:42,z:0,r:2}]})).toThrow();
});
