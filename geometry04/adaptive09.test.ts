import {test,expect} from 'bun:test';
import type {Scene} from '../app/contracts';
import {attributes,compileGeometry,geometryCommands,seamAudit,type Patch} from './index';
const canopy:Patch = {shape:'nurbs',steps:[1,1],chordError:.01,net:[
 [[-1,0,1],[0,0,1],[1,0,1]], [[-1,0,0],[0,2,0],[1,0,0]], [[-1,0,-1],[0,0,-1],[1,0,-1]]
]};
const saddle:Patch={shape:'nurbs',steps:[1,1],chordError:.01,net:[[[-1,0,1],[1,0,1]],[[-1,0,-1],[1,1,-1]]]};
const wave:Patch={shape:'nurbs',steps:[1,1],chordError:.01,net:[
 [[0,0,0],[1,1,0],[2,-1,0],[3,0,0]], [[0,0,-1],[1,1,-1],[2,-1,-1],[3,0,-1]]]};
test('adaptive patch preserves the interior crest on flat-boundary control nets',()=>{
 const mesh=compileGeometry(canopy), y=mesh.positions.filter((_,i)=>i%3===1);
 expect(Math.max(...y)).toBeCloseTo(.5,12);
 expect(seamAudit(mesh)).toMatchObject({nonmanifold:0,duplicate:0,reversed:0,euler:1});
 expect(compileGeometry(canopy).positions).toEqual(mesh.positions);
 expect(compileGeometry({...canopy,chordError:undefined}).indices.length).toBe(6);
});
test('straight patch edges do not hide bilinear twist along triangle diagonals',()=>{
 const m=compileGeometry(saddle);let deviation=0;
 for(let i=0;i<m.indices.length;i+=3){
   const a=m.indices[i],c=m.indices[i+2];
   const u=(m.uvs[a*2]+m.uvs[c*2])/2,v=(m.uvs[a*2+1]+m.uvs[c*2+1])/2;
   deviation=Math.max(deviation,Math.abs(u*v-(m.positions[a*3+1]+m.positions[c*3+1])/2));
 }
 expect(deviation).toBeLessThanOrEqual(.01);
 expect(compileGeometry({...saddle,net:[saddle.net[0],[[-1,0,-1],[1,0,-1]]]}).indices.length).toBe(6);
});
test('symmetric cubic with zero midpoint bends only on its varying axis',()=>{
 const m=compileGeometry(wave),y=m.positions.filter((_,i)=>i%3===1);
 expect(Math.max(...y)).toBeGreaterThan(.28);expect(Math.min(...y)).toBeLessThan(-.28);
 expect(new Set(m.uvs.filter((_,i)=>i%2===1)).size).toBe(2);
});
test('adaptive tessellation respects the working-grid ceiling',()=>{
 const net=Array.from({length:32},(_,j)=>Array.from({length:32},(_,i):[number,number,number]=>[i,0,-j]));
 expect(()=>compileGeometry({...saddle,net,u:{degree:1},v:{degree:1},steps:[128,128]})).toThrow(/budget/);
});
test('pre-v2 editable recipes migrate only if unmodified; v2 rebuild remains guarded',()=>{
 const s={objects:[],meshes:[],metadata:{}} as unknown as Scene;
 const arg={id:'roof',recipe:canopy};
 const baseline=attributes(compileGeometry({...canopy,chordError:undefined}));
 const m={...baseline,id:'mesh1'} as Scene['meshes'][number];
 const obj={id:'roof',mesh_id:'mesh1',metadata:{geometry04:canopy,note:'retain'}} as unknown as Scene['objects'][number];
 s.meshes.push(m);s.objects.push(obj);
 const rebuild=()=>geometryCommands(s,{...arg,rebuild:true});
 const migrated=rebuild();
 expect(migrated[1].args.metadata).toMatchObject({geometry04Sampling:2,note:'retain'});
 expect((migrated[0].args.indices as number[]).length).toBeGreaterThan(6);
 m.positions[1]=.01;expect(rebuild).toThrow(/outside recipe/);m.positions[1]=0;
 obj.metadata=migrated[1].args.metadata as typeof obj.metadata;
 expect(rebuild).toThrow(/outside recipe/);
 Object.assign(m,migrated[0].args);expect(rebuild().length).toBe(2);
 m.positions[1]=.02;expect(rebuild).toThrow(/outside recipe/);
});
