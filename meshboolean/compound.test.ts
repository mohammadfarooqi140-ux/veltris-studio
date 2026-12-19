import {expect,test} from "bun:test";
import {meshBoolean} from "./index";
// Original analytic fixtures, metres. No shared implementation with either engine.
type M={positions:number[],indices:number[]};
function box(x:number,y:number,z:number,w:number):M {
 const positions=[0,0,0,1,0,0,1,1,0,0,1,0,0,0,1,1,0,1,1,1,1,0,1,1].map((v,i)=>[x,y,z][i%3]!+w*v);
 const indices=[0,2,1,0,3,2,4,5,6,4,6,7,0,1,5,0,5,4,3,7,6,3,6,2,0,4,7,0,7,3,1,2,6,1,6,5]; return {positions,indices};
}
function join(...meshes:M[]):M {const out:M={positions:[],indices:[]};for(const m of meshes){const offset=out.positions.length/3;out.positions.push(...m.positions); out.indices.push(...m.indices.map(x=>x+offset))}return out}
function reverse(m:M):M {return {positions:m.positions,indices:m.indices.map((v,i,a)=>i%3===1?a[i+1]!:i%3===2?a[i-1]!:v)}}
function drum(x:number,r:number,h:number,n=12):M{
 const p:number[]=[],f:number[]=[];
 for(let j=0;j<2;j++)for(let i=0;i<n;i++){const t=2*Math.PI*i/n;p.push(x+r*Math.cos(t),r*Math.sin(t),j*h)}
 p.push(x,0,0,x,0,h);
 for(let i=0;i<n;i++){const k=(i+1)%n;f.push(i,k,k+n,i,k+n,i+n,2*n,k,i,2*n+1,i+n,k+n)}
 return {positions:p,indices:f};
}
type Op="union"|"intersection"|"difference";
function check(a:M,b:M,values:[number,number,number], counts:[number,number,number]){
 (["union","intersection","difference"] as Op[]).forEach((op,k)=>{
 const r=meshBoolean(a,b,op); expect(r.stats.method).toBe("containment");expect(r.stats.intersectingPairs).toBe(0);
 expect(r.validation.watertight).toBe(true);expect(r.validation.windingConflicts).toBe(0);expect(r.validation.boundaryOrNonManifoldEdges).toBe(0);
 expect(r.stats.outputVolume).toBeCloseTo(values[k]!,8);expect(r.validation.components).toBe(counts[k]!);
 expect(new Set(r.mesh.indices).size*3).toBe(r.mesh.positions.length);
 });
}
for(const swap of [false,true])test("one inside shell, one disjoint; ordering "+swap,()=>{
 const inside=box(1,1,1,1),outside=box(10,0,0,1),a=swap?join(outside,inside):join(inside,outside),b=box(0,0,0,4);
 check(a,b,[65,1,1],[2,1,1]);check(b,a,[65,1,63],[2,1,2]);
});
for (const flipA of [false,true]) for (const flipB of [false,true])
 test("mixed shells in both operands, independent permutations "+flipA+"/"+flipB,()=>{
 const smallA=box(1,1,1,1), bigA=box(10,0,0,4), smallB=box(11,1,1,1), bigB=box(0,0,0,4);
 const a=flipA?join(bigA,smallA):join(smallA,bigA), b=flipB?join(bigB,smallB):join(smallB,bigB);
 check(a,b,[128,2,63],[2,2,2]);check(b,a,[128,2,63],[2,2,2]);
});
test("shell inside a cavity is outside material; keep cavity orientation",()=>{
 const a=join(box(0,0,0,10), reverse(box(2,2,2,6))), b=join(box(3,3,3,1),box(.25,.25,.25,1));
 check(a,b,[785,1,783],[3,1,3]);check(b,a,[785,1,1],[3,1,1]);
});
test("faceted curved shells in different regions retain analytic net volume",()=>{
 const a=join(drum(0,.25,.75),drum(5,.25,.75)), b=box(-1,-1,-1,3), v=6*.25*.25*Math.sin(Math.PI/6)*.75;
 check(a,b,[27+v,v,v],[2,1,1]);
});
test("unused vertices are not valid containment witnesses",()=>{
 const a=box(6,6,6,1), b=box(0,0,0,4);
 const orphan={positions:[2,2,2,...a.positions],indices:a.indices.map(i=>i+1)};
 check(orphan,b,[65,0,1],[2,0,1]);
});
