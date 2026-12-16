import {test,expect} from 'bun:test';
import {orientTriangles,type Cage,profileCuts,surfaceAt,compileGeometry,geometryCommands,shadeMesh,seamAudit,type Patch,type Turning,type Field} from './index';
import type {Scene} from '../app/contracts';
import {at,dot,length} from '../modeling/basis';
const arc:Patch={shape:'nurbs',net:[[[1,0,0],[1,1,0,Math.SQRT1_2],[0,1,0]],[[1,0,1],[1,1,1,Math.SQRT1_2],[0,1,1]]],steps:[2,1]};
const pipe:Turning={shape:'turn',profile:[[1,0],[1,2],[.95,2.05],[.8,2.05],[.8,0]],closed:true,sides:24};
const field:Field={shape:'field',size:2,center:[0,0,0],cells:20,root:{kind:'difference',a:{kind:'box',center:[0,0,0],half:[.69,.69,.55],round:.2},b:{kind:'cylinder',center:[0,0,0],radius:.3,halfHeight:1}}};
test('rational circle is exact at off-grid parameters and endpoints',()=>{
 const {evaluate}=surfaceAt(arc);for(let j=0;j<=20;j++){const [x,y,z]=evaluate(j/20,.37);expect(Math.hypot(x,y)).toBeCloseTo(1,12);expect(z).toBeCloseTo(.37,12)}
 expect(evaluate(0,0)).toEqual([1,0,0]);expect(evaluate(1,1)).toEqual([0,1,1]);
 const a=compileGeometry(arc),b=compileGeometry({...arc,chordError:.002});expect(b.indices.length).toBeGreaterThan(a.indices.length);
 expect(()=>surfaceAt({...arc,u:{degree:2,knots:[0,0,0,1,.8,1]}})).toThrow();
});
test('nonuniform internal knots interpolated, invalid multiplicity rejected',()=>{
 const net:Patch['net']=[[[0,0,0],[2,0,0],[3,0,0]],[[0,1,0],[2,1,0],[3,1,0]]];
 expect(surfaceAt({shape:'nurbs',net,u:{degree:1,knots:[0,0,.3,1,1]}}).evaluate(.3,.5)).toEqual([2,.5,0]);
 expect(()=>surfaceAt({...arc,net:[[[0,0,0,0],[1,0,0]],[[0,1,0],[1,1,0]]]})).toThrow();
});
test('annular lathe retains a through bore and unit orthogonal frames across splits',()=>{
 const m=compileGeometry(pipe);
 expect(seamAudit(m)).toMatchObject({boundary:0,nonmanifold:0,duplicate:0,reversed:0,euler:0});
 expect(m.stats.sharpEdges).toBeGreaterThan(0);
 for(let i=0;i<m.source.length;i++){
  const n=at(m.normals,i),t=m.tangents.slice(i*4,i*4+3) as [number,number,number];
  expect(length(t)).toBeCloseTo(1,10);expect(dot(n,t)).toBeCloseTo(0,10);
 }
 expect(()=>compileGeometry({...pipe,profile:[[1,0],[1,1],[2,0],[2,1]]})).toThrow();
 expect(()=>compileGeometry({...pipe,sides:800})).toThrow();
});
test('open endpoints turn into faceted solid with closed caps',()=>{
 const m=compileGeometry({shape:'turn',sides:12,profile:[[.9,0],[1,.1],[1,.8],[.9,1]]});
 expect(seamAudit(m)).toMatchObject({boundary:0,euler:2,reversed:0});
});
test('hard edge, angle and area controls',()=>{
 const a={positions:[0,0,0,1,0,0,0,1,0,0,0,.1],indices:[0,1,2,1,0,3]};
 const b=shadeMesh(a,{creaseAngle:Math.PI,areaPower:1});
 expect(b.source.length).toBe(4);expect(b.normals[2]).toBeGreaterThan(.99);expect(shadeMesh(a,{creaseAngle:Math.PI,hardEdges:[[1,0]]}).source.length).toBe(6);
 expect(()=>shadeMesh({...a,indices:[0,1,2,0,1,3]})).toThrow();
 expect(()=>shadeMesh({...a,indices:[0,1,2,1,0,3,0,1,3]})).toThrow();
});
test('mirror seam splits tangent w without splitting normal',()=>{
 const m=shadeMesh({positions:[0,0,0,1,0,0,0,1,0,1,-1,0],indices:[0,1,2,1,0,3],uvs:[0,0,1,0,0,1,0,1]});
 expect(m.source.length).toBe(6);expect(m.tangents[3]).toBe(1);expect(m.tangents[15]).toBe(-1);
});
test('bounded field subtraction leaves one watertight handle',()=>{
 const r=compileGeometry(field);expect(seamAudit(r)).toMatchObject({boundary:0,euler:0,nonmanifold:0,collapsed:0,reversed:0,duplicate:0});
 expect(()=>compileGeometry({...field,size:1})).toThrow();
 expect(()=>compileGeometry({...field,cells:200})).toThrow();
});
test('candidate generation rejects duplicate ids and lost independent edits',()=>{
 const s={objects:[],meshes:[],metadata:{}} as unknown as Scene;
 const cmd=geometryCommands(s,{id:'seal',recipe:pipe})[0];
 const m={...cmd.args,id:'mesh1'} as Scene['meshes'][number];
 s.objects.push({id:'seal',mesh_id:'mesh1',metadata:cmd.args.metadata} as Scene['objects'][number]);s.meshes.push(m);
 expect(()=>geometryCommands(s,{id:'seal',recipe:pipe})).toThrow();
 expect(geometryCommands(s,{id:'seal',recipe:{...pipe,sides:25},rebuild:true}).length).toBe(2);
 m.positions[0]+=.1;expect(()=>geometryCommands(s,{id:'seal',recipe:pipe,rebuild:true})).toThrow();
});

test('closed CSG union and intersection are bounded and outward',()=>{
 const a={kind:'sphere' as const,center:[-.19,0,0] as [number,number,number],radius:.54};
 const b={...a,center:[.19,0,0] as [number,number,number]};
 const counts:number[]=[];
 for(const kind of ['union','intersection'] as const){
   const m=compileGeometry({...field,cells:13,root:{kind,a,b,blend:.04}});
   expect(seamAudit(m)).toMatchObject({boundary:0,reversed:0,euler:2});
   counts.push(m.indices.length);
 }
 expect(counts[0]).toBeGreaterThan(counts[1]);
 expect(()=>compileGeometry({...field,root:{kind:'difference',a,b:a}})).toThrow();
});
test('no silent repair of malformed inputs or unbounded work',()=>{
 const fans={positions:[0,0,0,1,0,0,0,1,0,0,-1,0,-1,0,0],indices:[0,1,2,0,3,4]};
 expect(()=>shadeMesh(fans)).toThrow(/fans/);
 expect(()=>compileGeometry({...arc,steps:[8192,8192]})).toThrow();
 expect(()=>compileGeometry({...pipe,profile:[[1,0],[2,1],[1,1],[2,0]]})).toThrow(/intersection/);
 expect(()=>compileGeometry({...pipe,flutes:{count:192,depth:.9}})).toThrow();
 expect(()=>compileGeometry({...arc,v:{degree:2}})).toThrow();
 expect(()=>compileGeometry({...pipe,sides:NaN})).toThrow();
});
test('recipe edits refuse linked, locked and modified meshes without mutation',()=>{
 const s={objects:[],meshes:[],metadata:{}} as unknown as Scene;
 const cmd=geometryCommands(s,{id:'dial',recipe:pipe})[0];
 const m={...cmd.args,id:'mesh1'} as Scene['meshes'][number];
 const o={id:'dial',mesh_id:'mesh1',metadata:cmd.args.metadata} as Scene['objects'][number];
 s.objects.push(o);s.meshes.push(m);
 const build=()=>geometryCommands(s,{id:'dial',recipe:{...pipe,sides:26},rebuild:true});
 o.locked=true;expect(build).toThrow();o.locked=false;
 s.objects.push({...o,id:'second'});expect(build).toThrow();s.objects.pop();
 m.modifiers=[{op:'scale',args:{},enabled:false}];expect(build).toThrow();m.modifiers=[];
 s.metadata.animation={rigs:[{skins:[{target:'dial'}]}]};expect(build).toThrow();
 expect(o.metadata.geometry04).toEqual(pipe);
});

test('variable fillet and chamfer stay tangent to a turned profile',()=>{
 const p:Turning={shape:'turn',sides:32,closed:true,profile:[[2,0],[2,1],[1,1],[1,0]],corners:[{vertex:0,chamfer:.1},{vertex:1,radius:.2,segments:4},{vertex:2,radius:.3}]};
 const q=profileCuts(p.profile,true,p.corners!);
 expect(q[0]).toEqual([1.9,0]);expect(q[1]).toEqual([2,.1]);
 for(const [x,y] of q.slice(2,7))expect(Math.hypot(x-1.8,y-.8)).toBeCloseTo(.2,12);
 const shell=compileGeometry(p);expect(seamAudit(shell)).toMatchObject({boundary:0,collapsed:0,reversed:0,nonmanifold:0,euler:0});
 expect(()=>compileGeometry({...p,corners:[{vertex:0,radius:.55},{vertex:1,radius:.55}]})).toThrow(/overlap/);
 expect(()=>compileGeometry({...p,corners:[{vertex:0,radius:.1},{vertex:0,chamfer:.2}]})).toThrow(/Duplicate/);
});

const tetra:Cage={shape:'cage',positions:[0,0,0,1,0,0,0,1,0,0,0,1],indices:[0,2,1,0,1,3,0,3,2,1,2,3]};
test('orientation propagation is component local and rejects an open volume',()=>{
 const shuffled={...tetra,indices:[0,1,2,...tetra.indices.slice(3)]};
 const before=shuffled.indices.slice();
 const repaired=orientTriangles(shuffled,'outward');
 expect(repaired.indices).toEqual(tetra.indices);expect(repaired.flips).toEqual([0]);
 expect(shuffled.indices).toEqual(before);
 expect(()=>orientTriangles({...tetra,indices:tetra.indices.slice(3)},'outward')).toThrow(/closed/);
 const m=compileGeometry({...shuffled,levels:0,orient:'outward'});
 expect(seamAudit(m)).toMatchObject({boundary:0,nonmanifold:0,reversed:0,euler:2});
});
test('Loop stencils respect boundaries, pinned corners, split creases and refinement limits',()=>{
 const m=compileGeometry({...tetra,levels:2});
 expect(m.indices.length).toBe(12*16);
 expect(seamAudit(m)).toMatchObject({boundary:0,euler:2,unique:34});
 const pinned=compileGeometry({...tetra,levels:2,shade:{hardEdges:[[0,1],[0,2],[0,3]],creaseAngle:Math.PI}});
 expect(pinned.stats.sharpEdges).toBe(12);
 expect(at(pinned.positions,pinned.source.indexOf(0))).toEqual([0,0,0]);
 const boundary=compileGeometry({shape:'cage',positions:tetra.positions.slice(0,9),indices:[0,1,2],uvs:[0,0,1,0,0,1]});
 expect(at(boundary.positions,boundary.source.indexOf(0))).toEqual([.125,.125,0]);
 expect(boundary.indices.length).toBe(12);
 expect(()=>compileGeometry({...tetra,levels:13})).toThrow();
});
