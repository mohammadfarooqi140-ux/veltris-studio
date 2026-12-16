import {levelStack} from './levels';
import {expect,test} from 'bun:test';
import {diagnose} from '../modeling/diagnose';
import {sculpt,bakeDetail,type Step,type Stroke} from './index';
import type {Mesh,Vec} from '../modeling/basis';

function patch(size=12):Mesh {
  const positions:number[]=[],indices:number[]=[],uvs:number[]=[];
  for(let j=0;j<=size;j++)for(let i=0;i<=size;i++){
    const x=(i/size-.5)*2,z=(j/size-.5)*2;
    positions.push(x,.09*Math.cos(x*3)*Math.cos(z*3),z);
    uvs.push(i/size,j/size);
    if(!i||!j)continue;
    const d=j*(size+1)+i,c=d-1,b=d-size-1,a=b-1;
    indices.push(a,c,d, a,d,b);
  }
  return {positions,indices,uvs};
}
const c:Vec=[0,.09,0],stroke:Stroke={op:'stroke',brush:'inflate',strength:.4,center:c,radius:.55};
const art:Step[]=[{op:'adapt',center:c,radius:.55,target:.13},stroke];
test('all brushes are bounded, replayable and use indexed local candidates',()=>{
  const src=patch(32),copy=structuredClone(src);
  for(const brush of ['grab','pinch','clay','crease','inflate','flatten','smooth','wrinkle'] as const) {
    const s:Stroke={...stroke,brush,strength:.25};
    if(brush==='grab')s.delta=[0,.05,0];
    if(brush==='wrinkle')s.direction=[1,0,0];
    const a=sculpt(src,{steps:[s]}),b=sculpt(src,{steps:[s]});
    expect(a.mesh).toEqual(b.mesh);
    expect(a.report.steps[0].candidates).toBeLessThan(400);
    expect(a.mesh.positions.slice(0,3)).toEqual(src.positions.slice(0,3));
    expect(a.mesh.positions).not.toEqual(src.positions);
    expect(a.mesh.indices).toEqual(src.indices);
    expect(a.mesh.uvs).toEqual(src.uvs!);
  }
  expect(src).toEqual(copy);
},30000);
test('centerline, mirrored grab, protection, fractional pressure and symmetry crossing guard',()=>{
  const src=patch(),n=84,delta:Vec=[.02,.05,0];
  const s:Stroke={...stroke,brush:'grab',symmetry:'x',delta,center:[.22,.09,0]};
  const a=sculpt(src,{steps:[s]});
  expect(a.mesh.positions[3*n]).toEqual(0);
  expect(a.mesh.positions[3*n-3]).toBeCloseTo(-a.mesh.positions[3*n+3],10);
  const weights=Array(169).fill(1);weights[n]=.25;
  const b=sculpt(src,{steps:[s],protect:[n+1],weights});
  expect(b.mesh.positions.slice(3*n+3,3*n+6)).toEqual(src.positions.slice(3*n+3,3*n+6));
  expect(b.mesh.positions[3*n+1]-.09).toBeCloseTo((a.mesh.positions[3*n+1]-.09)*.25,8);
  expect(()=>sculpt(src,{steps:[{...s,delta:[-.6,0,0],strength:.9}]})).toThrow(/symmetry plane/);
});
test('local topology refinement and mask interpolation leave old samples untouched',()=>{
  const src=patch(),a=sculpt(src,{steps:[art[0]],protect:[84]});
  expect(a.mesh.positions.slice(0,src.positions.length)).toEqual(src.positions);
  expect(a.weights.slice(169).some(x=>x>0&&x<1)).toBe(true);
  expect(a.mesh.uvs.slice(0,src.uvs!.length)).toEqual(src.uvs!);
  const q=diagnose(a.mesh);
  expect(q.boundaryEdges).toBe(48);expect(q.nonManifoldEdges+q.windingErrors+q.degenerateFaces+q.selfIntersections).toBe(0);
  const b=sculpt(src,{steps:[{op:'adapt',target:.036,radius:.8,center:c,maxSplits:8}]});
  expect(b.report.vertices).toEqual(177);
  expect(b.report.steps[0]).toMatchObject({budgetExhausted:true});
});
test('reject invalid inputs and foldover atomically',()=>{
  const src=patch(),original=structuredClone(src);
  expect(()=>sculpt(src,{steps:[...art,{...stroke,brush:'grab',radius:.26,strength:1,delta:[.45,0,0]}]})).toThrow(/fold/);
  expect(src).toEqual(original);
  expect(()=>sculpt(src,{steps:[{...stroke,strength:NaN}]})).toThrow();
  expect(()=>sculpt(src,{steps:[stroke],weights:[-1]})).toThrow();
  expect(()=>sculpt(src,{steps:[{...stroke,op:'other'} as unknown as Step]})).toThrow();
  expect(()=>sculpt(src,{steps:[{...stroke,center:[1,3,10]}]})).toThrow();
  expect(()=>sculpt({...src,indices:[...src.indices,...src.indices.slice(0,3)]},{steps:art})).toThrow();
  expect(()=>sculpt({positions:[0,0,0,1,0,0,0,1,0,-1,0,0,0,-1,0],indices:[0,1,2,0,3,4]},{steps:art})).toThrow(/fan|link/);
});
test('UV vector displacement and object-space normal projection give complete coverage',()=>{
  const src=patch();
  const high=sculpt(src,{steps:art});
  const texture=bakeDetail(high,64);
  expect(texture.filled).toBe(4096);
  expect(texture.maxOffset).toBeGreaterThan(.03);
  expect(texture.coverage[5]).toBe(1);
  expect(texture.displacement[0]).toBeCloseTo(0,10);
  expect(texture.normalsMap[(32*64+32)*3+1]).toBeGreaterThan(.98);
  expect(bakeDetail(sculpt(src,{steps:[art[0]]}),32).maxOffset).toBeCloseTo(0,12);
  expect(()=>bakeDetail(high,4096)).toThrow();
});
test('one-pass reduction preserves boundaries, rejects tetrahedral collapse, protects pinned IDs',()=>{
  const src=patch(18);
  const reduce:Step={op:'reduce',center:c,radius:2,target:.18,maxCollapses:24};
  const r=sculpt(src,{steps:[reduce],protect:[180]});
  const q=diagnose(r.mesh);
  expect(r.report.vertices).toBeLessThan(361);
  expect(q.nonManifoldEdges+q.windingErrors+q.selfIntersections+q.degenerateFaces+q.degenerateUVs).toBe(0);
  expect(q.boundaryEdges).toBe(72);
  const id=r.oldToNew[180];
  expect(r.mesh.positions.slice(id*3,id*3+3)).toEqual(src.positions.slice(540,543));
  expect(()=>bakeDetail(r)).toThrow(/collapse/);
  const t=sculpt({positions:[0,0,0,1,0,0,0,1,0,0,0,1],indices:[0,2,1,0,1,3,1,2,3,2,0,3]},{steps:[{...reduce,target:3}]});
  expect(t.report.vertices).toBe(4);
  const a=sculpt(t.mesh,{steps:[{op:'adapt',center:c,radius:2,target:.27}]});
  expect(diagnose(a.mesh).indexedClosed).toEqual(true);
});

test('editable second level transports details without reselection or cumulative drift',()=>{
  const src=patch(),original=structuredClone(src),recipe={steps:art,protect:[83]};
  const stack=levelStack(src,recipe);
  const master=structuredClone(stack.fine);
  const coarse:Stroke={...stroke,brush:'grab',delta:[.006,.018,.01]};
  const {low,high,transfer}=stack.resolve([coarse]);
  expect(transfer.midpoints).toBeGreaterThan(1);
  expect(transfer.changed).toBeGreaterThan(1);
  expect(low.mesh.indices).toEqual(src.indices);
  expect(high.mesh.indices).toEqual(master.mesh.indices);
  expect(high.mesh.positions).not.toEqual(master.mesh.positions);
  expect(high.mesh.positions.slice(249,252)).toEqual(src.positions.slice(249,252));
  expect(src).toEqual(original);
  expect(stack.fine).toEqual(master);
  let worst=0;
  function magnitude(level:typeof high,i:number){
    return Math.hypot(...level.mesh.positions.slice(i,i+3).map((x,k)=>x-level.cage![i+k]));
  }
  for(let i=0;i<high.mesh.positions.length;i+=3)worst=Math.max(worst,Math.abs(magnitude(high,i)-magnitude(master,i)));
  expect(worst).toBeLessThan(1e-12);
  expect(bakeDetail(high,32).filled).toBe(1024);
  stack.fine.mesh.positions[0]=999;
  high.mesh.positions[0]=123;
  const repeated=stack.resolve([coarse]);
  expect(repeated.high.mesh.positions[0]).toBe(-1);
  const restored=levelStack(JSON.parse(JSON.stringify(stack.master)),JSON.parse(JSON.stringify(stack.recipe)));
  expect(restored.resolve([coarse])).toEqual(repeated);
  expect(()=>stack.resolve([art[0] as Stroke])).toThrow(/correspondence/);
  expect(()=>levelStack(src,{steps:[stroke]})).toThrow(/subdivision/);
  expect(()=>levelStack(src,{steps:[{op:'reduce',center:c,radius:1,target:.2}]})).toThrow(/collapse/);
},30000);
