/** P06 D + G: generate the study, fork a targeted revision, compare editable
 * sources, verify transform readback in an independent reader, inspect renders. */
import {nursery,ventRevision} from './fernery';
import {scratch,Engine,call,reject,reopen,save,validate,geometry,evidence,record,hash,ms,digest} from './harness';
import {coastalDaylight} from '../environment05/atmosphere';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {Mesh,Vector3,Box3,Raycaster,DoubleSide} from 'three';
import {join} from 'node:path';
import {readFileSync} from 'node:fs';
import type {Scene} from '../app/contracts';
import assert from 'node:assert/strict';
const root=scratch(),start=performance.now(),prior='Fernery',latest='Fernery Ventilated';
const request='Create an editable six-bay timber fernery with pitched lights, tiled floor, growing beds and propagation bench.';
const revision='Lift the east-facing roof vents and pick out only the opened frames in saffron. Preserve the rest of the nursery.';
const ops=nursery();
assert.equal(digest(ops),digest(nursery()));
assert.notEqual(digest(ops),digest(nursery(5,1909)));
const engine=new Engine(root);
let before:Scene,after:Scene;
type Status={revision:number;version:number;sha256:string};
async function keep(name:string,engine:Engine,revision:number){
  await call(engine,'validate_scene',{},revision);
  const {source,model}=await save(root,engine,name,revision);
  assert(model);
  const validation=await validate(model,process.argv[2]);
  const {scene,cameras}=await new GLTFLoader().parseAsync(new Uint8Array(model).buffer,'');
  scene.updateMatrixWorld(true);
  const hinges:number[]=[],leeward:number[]=[],eastBounds=new Box3();
  let draws=0,triangles=0;
  const all:Mesh[]=[],beds=new Box3(),counter=new Box3();
  scene.traverse(o=>{
    if(o instanceof Mesh){
      all.push(o);
      for(const mat of Array.isArray(o.material)?o.material:[o.material])mat.side=DoubleSide;
      draws++;triangles+=(o.geometry.index?.count??o.geometry.attributes.position.count)/3;
    }
    const id=String(o.userData?.id??o.userData?.veltrisId??o.userData?.veltris_id??'');
    if(/^bed[12]_f[0-9]+$/.test(id))beds.expandByObject(o,true);
    if(id==='bench')counter.expandByObject(o,true);
    if(/^(east|west)_vent_[0-9]+$/.test(id)){
      const up=new Vector3(0,1,0).transformDirection(o.matrixWorld);
      (id.startsWith('east')?hinges:leeward).push(Math.atan2(-up.x,up.y));
      if(id.startsWith('east'))eastBounds.expandByObject(o,true);
    }
  });
  if(hinges.length!==6){
    const samples:any[]=[];
    scene.traverse(o=>{if(o.name.includes('vent')&&samples.length<2)samples.push({name:o.name,data:o.userData})});
    console.log('Expected vent identities',JSON.stringify(samples));
  }
  assert.equal(hinges.length,6);assert.equal(leeward.length,6);
  assert(hinges.every(a=>Math.abs(a-(name===prior?-Math.atan(.55):.438))<1e-5));
  assert(leeward.every(a=>Math.abs(a-Math.atan(.55))<1e-5));
  assert.equal(cameras.length,3);
  // Human-scale cross section of the clear aisle, with no helper colliders.
  let clearance=Infinity,samples=0;
  for(const x of [-.43,0,.43])for(let j=0;j<=64;j++){
    const p=new Vector3(x,.182,-2.55+j*.14);
    const top=new Raycaster(p,new Vector3(0,1,0)).intersectObjects(all,false)[0]?.point.y;
    const y=new Raycaster(p,new Vector3(0,-1,0)).intersectObjects(all,false)[0]?.point.y;
    assert(Number.isFinite(y)&&y>=-.162&&y<.018);
    if(top!==undefined)clearance=Math.min(clearance,top-y);
    samples++;
  }
  assert(clearance>2.1);
  assert(!beds.isEmpty()&&beds.min.x>-2.99&&beds.max.x<2.99,'Plants pierce greenhouse side glazing');
  assert(Math.abs(counter.min.y-.0005)<.001,'Bench floor contact');
  evidence(name+'.veltris.json',source);evidence(name+'.glb',model);
  return {source:hash(source),model:hash(model),sourceBytes:source.length,modelBytes:model.length,
    validation,draws,triangles,aisle:{samples,clearance,benchBase:counter.min.y,bedBounds:beds},nativeRevision:revision,eastRadians:hinges,westRadians:leeward,eastBounds};
}
let first,second;
try{
  const s=await call<Status>(engine,'session_create',{name:'alderwick',brief:{request}});
  const t=await call<Status>(engine,'transaction',{name:'Build the garden',commands:ops},s.revision);
  first=await keep(prior,engine,t.revision);
}finally{engine.close()}
before=await reopen(root,prior);
const e=new Engine(root);
const edits=ventRevision(before);assert.equal(edits.length,12);
const edited=edits.map(x=>String(x.args.id));
try{
  const s=await call<Status>(e,'session_create',{name:'eastlights',source:prior,brief:{request:revision}});
  const state=await call<Scene>(e,'query_scene');
  assert.equal(geometry(state),geometry(before));
  await reject(e,'transaction',{commands:edits},'revision_conflict',s.revision-1);
  await reject(e,'transaction',{commands:[...edits,{op:'create_object',args:{id:'nursery'}}]},'duplicate_id',s.revision);
  assert.equal(geometry(await call<Scene>(e,'query_scene')),geometry(before));
  const t=await call<Status>(e,'transaction',{name:'Ventilate east bay only',commands:edits},s.revision);
  const changed=await call<Scene>(e,'query_scene');
  await call(e,'undo',{},t.revision);
  assert.equal(geometry(await call<Scene>(e,'query_scene')),geometry(before));
  await call(e,'redo',{},t.revision+1);
  assert.equal(geometry(await call<Scene>(e,'query_scene')),geometry(changed));
}finally{e.close()}
const resumed=new Engine(root);
try{
  const at=await call<Status>(resumed,'session_resume',{name:'eastlights'});
  second=await keep(latest,resumed,at.revision);
}finally{resumed.close()}
after=await reopen(root,latest);
assert.equal(hash(readFileSync(join(root,'projects',prior+'.veltris.json'))),first.source);
const omit=(s:Scene)=>digest({...s,revision:0,objects:s.objects.filter(o=>!edited.includes(o.id))});
assert.equal(omit(before),omit(after));
assert.equal(digest(before.meshes),digest(after.meshes));
assert(second.eastBounds.max.y>first.eastBounds.max.y+.34);
for(const [i,a] of before.objects.entries()){
  const b=after.objects[i];
  if(!edited.includes(a.id))assert.deepEqual(a,b);
  else if(a.kind==='group')assert.deepEqual({...a,transform:{...a.transform,rotation:[0,0,.438]}},b);
  else assert.deepEqual({...a,material_id:'paint_saffron'},b);
}
const views=[];
for(const [label,scene,camera] of [['before',before,'exterior'],['exterior',after,'exterior'],['hall',after,'hall'],['ridge',after,'ridge']] as const){
  const t=performance.now(),shot=coastalDaylight(scene,camera,1152,768,{hour:10.5});
  const msIncludingPng=ms(t);
  evidence('fernery-'+label+'.png',shot.bytes);
  views.push({label,sha256:hash(shot.bytes),...shot.stats,msIncludingPng});
}
assert.notEqual(views[0].sha256,views[1].sha256);
const data={request,revision,requestSource:'Original specialist-designed benchmark, not a blind operator test',commands:ops.length,
  generatedTwice:true,secondBayCountAndSeedDiffer:true,objects:after.objects.length,materials:after.materials.length,meshes:after.meshes.length,
  edited,otherObjects:after.objects.length-edited.length,unrelatedDigest:omit(after),meshDigest:digest(after.meshes),
  staleRevisionRejected:true,rollbackVerified:true,undoRedo:true,resume:true,first,second,
  backend:'CPU raster, directional PCF and depth haze, blended pane approximation; not a refraction solver. Retained PNG masters.',views,totalMs:ms(start)};
record('fernery.json',data);
console.log(JSON.stringify(data));
