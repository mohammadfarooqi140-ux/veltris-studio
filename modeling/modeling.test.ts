import {describe,expect,test} from 'bun:test';
import {patternCommands,placements,instanceEdits,shrinkwrap,compile,deform,diagnose,loft,meshArgs,rebuild,repair,roundedRect,sweep,type Mesh,type Recipe,type Vec} from './index';
import {Broker} from '../app/broker';
import type {Args,Scene} from '../app/contracts';
import {join,resolve} from 'node:path';
import {existsSync,unlinkSync} from 'node:fs';
function good(m:Mesh){
  const q=diagnose(m);
  expect(q.indexedClosed).toBeTrue();expect(q.truncated).toBeFalse();
  expect(q.selfIntersections).toBe(0);expect(q.components).toBe(1);expect(q.signedVolume).toBeGreaterThan(0);
  expect(q.degenerateUVs).toBe(0);expect(q.invalidNormals).toBe(0);expect(q.reversedNormals).toBe(0);
  expect(q.validNormals).toBeTrue();expect(q.validUV).toBeTrue();
}
const original:Recipe={shape:'loft',sections:[
  {center:[0,0,0],radius:[.4,.28],exponent:4},
  {center:[0,.4,0],radius:[.55,.44],exponent:2.7,roll:.1},
  {center:[.04,1.2,0],radius:[.16,.21],roll:.34},
  {center:[.04,1.5,0],radius:[.28,.25],roll:.40}],options:{steps:4,sides:28}};
describe('local procedural mesh toolkit',()=>{
  test('Section construction keeps axis, winding and UV, including descending and odd counts',()=>{
    for(const [axis,c] of [['x',[-2,0,0]],['y',[0,1,0]],['z',[0,0,-3]]] as const){
      const m=loft([{center:[0,0,0],radius:.5},{center:[...c],radius:.5}],{axis,sides:25});
      good(m);expect(diagnose(m).signedVolume).toBeCloseTo(Math.hypot(...c)*.25*12.5*Math.sin(2*Math.PI/25),9);
    }
    const m=compile(original);good(m);expect(compile(m.recipe)).toEqual(m);
    m.positions[0]=123;expect(compile(original).positions[0]).not.toBe(123);
  },45000);
  test('Subdivision and parallel transport preserve a curved sweep and profile transition',()=>{
    const p:Vec[]=[[0,0,0],[.4,1,.2],[1,1.5,.5],[2,1.6,.75]];
    const coarse=sweep(p,[.08,.055],{steps:1});
    const fine=sweep(p,[.08,.055],{steps:1,chordError:.005});
    expect(fine.indices.length).toBeGreaterThan(coarse.indices.length);good(fine);
    good(loft([{center:[0,0,0],radius:1,profile:roundedRect([.2,.1,.4,.6])},
      {center:[0,2,0],radius:.5,profile:roundedRect(.22)}],{steps:5}));
    good(loft([{center:[0,0,0],radius:1},{center:[0,2,0],radius:1}],{profile:roundedRect(.2,1)}));
  },45000);
  test('Annular sections have two continuous rims, outward sides, inward lining and correct physical volume',()=>{
    const h=sweep([[0,0,0],[0,1,0]],.5,{sides:36,wall:.1});good(h);
    expect(diagnose(h).signedVolume).toBeCloseTo((.25-.16)*18*Math.sin(Math.PI/18),8);
    good(loft([{center:[0,0,0],radius:.3},{center:[0,.5,0],radius:.22},{center:[.1,1,0],radius:.55}],
      {sides:32,wall:.018,steps:5}));
    expect(()=>sweep([[0,0,0],[0,1,0]],.2,{wall:.2})).toThrow();
  },45000);
  test('Local sculpt, lattice, taper, twist, bend, displacement and ribbing compose non-destructively',()=>{
    const base=compile(original),snapshot=structuredClone(base);
    const offsets:Vec[]=Array.from({length:27},(_,i)=>i===13?[.03,.1,0]:[0,0,0]);
    const derived=deform(base,[{op:'lattice',offsets},{op:'taper',factor:.75},{op:'ripple',waves:5,amplitude:.06},
      {op:'twist',angle:.42},{op:'brush',center:[.5,.35,.1],radius:.32,delta:[.018,0,0],symmetry:'x',mask:[0]},
      {op:'displace',frequency:[.1,4,.4],amount:.001},{op:'bend',angle:.17}]);
    good(derived);expect(base).toEqual(snapshot);expect(derived.positions).not.toEqual(base.positions);
    expect(compile(derived.recipe)).toEqual(derived);
  },45000);
  test('Selective edge splits keep manifold neighbors, old vertices and UVs through subsequent operations',()=>{
    const m=compile(original);
    for(const faces of [[2],[5,8],[0,1,4,9,250,270,271]]) {
      const fresh=deform(m,[{op:'refine',faces}]);good(fresh);
      expect(fresh.positions.slice(0,m.positions.length)).toEqual(m.positions);
      expect(fresh.uvs.slice(0,m.uvs.length)).toEqual(m.uvs);
      expect(fresh.positions.length).toBeGreaterThan(m.positions.length);
    }
    good(deform(m,[{op:'refine',center:[.5,.41,0],radius:.28},{op:'twist',angle:.3}]));
    expect(()=>deform(m,[{op:'refine',faces:[-1]}])).toThrow();
  },45000);
  test('Area-weighted seeded scatter, arrays and nearest point reprojection',()=>{
    const plane={positions:[-2,0,-2, -2,0,2, 2,0,2, 2,0,-2],indices:[0,1,2,0,2,3]};
    const pattern={kind:'scatter' as const,count:200,seed:100,offset:.2,jitter:.2};
    const a=placements(pattern,plane);
    expect(a).toEqual(placements(pattern,plane));expect(a).not.toEqual(placements({...pattern,seed:101},plane));
    expect(a.every(({position:[x,y,z]})=>Math.abs(x)<=2&&y===.2&&Math.abs(z)<=2)).toBeTrue();
    expect(a.filter(q=>q.face===0).length).toBeGreaterThan(65);
    expect(a.filter(q=>q.face===1).length).toBeGreaterThan(65);
    const surface={...plane,positions:[-.5,1,-.5,-.5,1,1,1,1,1,2.8,1,-.4]};
    const aligned=shrinkwrap(surface,plane,{offset:.1,vertices:[0,3]});
    expect(aligned.hits).toEqual([0,3]);expect(aligned.positions[1]).toBeCloseTo(.1);
    expect(aligned.positions[9]).toBeCloseTo(2);expect(aligned.positions[4]).toBe(1);
    expect(shrinkwrap(surface,plane,{distance:.05}).hits).toEqual([]);
    expect(placements({kind:'radial',count:4,radius:2})[1].position[2]).toBeCloseTo(-2);
    expect(placements({kind:'linear',count:3,step:[2,1,0]})[2].position).toEqual([4,2,0]);
  },45000);
  test('Bounds reject collapsed, inverted, malformed or oversize control data',()=>{
    const f=compile(original);
    expect(()=>deform(f,[{op:'bend',angle:6}])).toThrow();
    expect(()=>deform(f,[{op:'twist',angle:NaN}])).toThrow();
    expect(()=>deform(f,[{op:'brush',center:[0,0,0],radius:1,delta:[1,0,0],mask:[900000]}])).toThrow();
    expect(()=>sweep([[0,0,0],[0,0,0]],.5)).toThrow();
    expect(()=>sweep([[0,0,0],[0,2,0],[0,0,0]],.5)).toThrow();
    expect(()=>loft([{center:[0,0,0],radius:1},{center:[0,0,1],radius:1}])).toThrow();
    expect(()=>sweep([[0,0,0],[1,0,0]],.5,{profile:[[0,0],[0,1],[1,1]]})).toThrow();
    expect(()=>sweep(Array.from({length:512},(_,i)=>[i,0,0]),.5,{steps:48})).toThrow();
    expect(()=>compile({...original,inject:true} as Recipe)).toThrow();
    expect(()=>diagnose({positions:[0,1,2],indices:[0,1,2]})).toThrow();
  },45000);
  test('SAT separates perpendicular and coplanar hits from overlapping AABBs and reports truncation',()=>{
    const pair=(other:number[])=>diagnose({positions:[0,0,0, 2,0,0, 0,2,0,...other],indices:[0,1,2,3,4,5]});
    expect(pair([.3,.5,-1,.3,.5,1,.6,.5,0]).selfIntersections).toBe(1);
    expect(pair([.2,.2,0,.3,.3,0,.8,.2,0]).selfIntersections).toBe(1);
    const apart=pair([1.2,1.2,0,1.5,1.2,0,1.2,1.5,0]);
    expect(apart.selfIntersections).toBe(0);expect(apart.components).toBe(2);expect(apart.boundaryEdges).toBe(6);
    const body=compile(original);expect(diagnose(body,{maxPairs:2}).truncated).toBeTrue();
    expect(diagnose(body,{maxPairs:0}).truncated).toBeTrue();
  },45000);
  test('Targeted repairs remove known duplicate and zero-area faces, fix requested winding, preserve source',()=>{
    const m=compile(original),bad=structuredClone(m);
    bad.indices.push(...m.indices.slice(0,3),0,0,0);
    const q=diagnose(bad);expect(q.degenerateFaces).toBe(1);expect(q.duplicateFaces).toBe(1);expect(q.nonManifoldEdges).toBe(3);
    const clean=repair(bad,{dropDuplicates:true,dropDegenerate:true});good(clean);expect(clean.indices.length).toBe(m.indices.length);
    expect(bad.indices.length).toBe(m.indices.length+6);
    const flipped=structuredClone(m);[flipped.indices[0],flipped.indices[1]]=[flipped.indices[1],flipped.indices[0]];
    expect(diagnose(flipped).windingErrors).toBe(3);good(repair(flipped,{flipFaces:[0]}));
    expect(diagnose({...m,normals:m.normals.map(n=>-n)}).reversedNormals).toBe(m.positions.length/3);
  },45000);
});
test('Native persist, recover recipe and selectively rebuild in one revision with undo and conflict guards',async()=>{
  const root=resolve(import.meta.dir,'..'),binary=join(root,'core','target','release',process.platform==='win32'?'veltris-core.exe':'veltris-core');
  expect(existsSync(binary)).toBeTrue();
  const session=new Broker(root),name='Integration-model-'+crypto.randomUUID(),file=session.files.file(name);
  let token=0;
  const call=async(op:string,args:Args={},expected_revision?:number)=>{
    const r=await session.run({id:++token,op,args,expected_revision});
    if(!r.ok) throw new Error(op+': '+r.error?.message);
    return r.result;
  };
  const read=async()=>await call('query_scene') as Scene;
  try{
    await call('create_project',{id:'authoring',name:'Authoring'});
    await call('transaction',{commands:[
      {op:'create_mesh',args:meshArgs('study','Profile study',compile(original))},
      {op:'create_primitive',args:{id:'other',primitive:'box',position:[3,0,0]}}]});
    await call('save_project',{name});await call('open_project',{name});
    const snap=await read(),target=snap.objects.find(o=>o.id==='study')!,mesh=snap.meshes.find(m=>m.id===target.mesh_id)!;
    good(mesh);expect(target.metadata.construction).toEqual(original);
    const edit:Recipe={...original,modifiers:[{op:'twist',angle:.35}]};
    const commands=rebuild(snap,'study',edit);
    await call('transaction',{commands},snap.revision);
    const result=await read();
    expect(result.objects.find(o=>o.id==='other')).toEqual(snap.objects.find(o=>o.id==='other'));
    expect(result.meshes[1]).toEqual(snap.meshes[1]);expect(result.meshes[0].positions).not.toEqual(mesh.positions);
    expect(result.revision).toBe(snap.revision+1);expect(result.objects[0].metadata.construction).toEqual(edit);
    const stale=await session.run({id:++token,op:'transaction',args:{commands},expected_revision:snap.revision});
    expect(stale.ok).toBeFalse();
    await call('undo');expect((await read()).meshes[0]).toEqual(mesh);
    await call('redo');expect((await read()).meshes[0]).toEqual(result.meshes[0]);
    const linked=instanceEdits('study','leaf',{kind:'radial',count:6,radius:3});
    await call('transaction',{commands:linked});
    const group=await read();expect(group.objects.length).toBe(8);expect(group.meshes.length).toBe(2);
    expect(group.objects[2].mesh_id).toBe(mesh.id);
    expect(()=>rebuild(group,'study',edit)).toThrow();
    await call('undo');
    const scattered=patternCommands(await read(),{id:'study',prefix:'bud',pattern:{kind:'scatter',count:4,seed:71,size:.05},target:'other'});
    await call('transaction',{commands:scattered});
    const surface=await read();
    expect(surface.objects.find(o=>o.id==='bud.0')?.parent_id).toBe('other');
    expect(()=>patternCommands(surface,{id:'study',prefix:'bud',pattern:{kind:'linear',count:3,step:[2,0,0]}})).toThrow();
    await call('undo');
    await call('project_uv',{id:'study',projection:'xy'});
    const changed=await read();expect(()=>rebuild(changed,'study',edit)).toThrow();
  }finally{
    session.close();
    if(existsSync(file))unlinkSync(file);
  }
},90000);
