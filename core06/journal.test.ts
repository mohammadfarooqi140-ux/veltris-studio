/** Headless regression gates, only ever damage our own disposable fixtures. */
import {test,expect} from 'bun:test';
import {writeFileSync,readFileSync,lstatSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import type {Scene} from '../app/contracts';
import {scratch,Engine,call,reject,geometry,save,location,hash} from './harness';
const brief={request:'Inspect an editable joinery study; never mutate protected masters.'};
type Status={revision:number;version:number;sha256:string;undo_steps:number;redo_steps:number};
const board={id:'board',primitive:'box'};
async function author(root:string){
  const first=new Engine(root);
  try{
    await call(first,'session_create',{name:'trial',brief});
    await call(first,'create_primitive',board,1);
    await save(root,first,'Joinery',2,false);
    await call(first,'transform_object',{id:board.id,position:[1,0,0]},2);
  }finally{first.close()}
}
function breakScratch(root:string,step:string,leaf:'scene.gz'|'event.json'){
  const path=join(root,'.veltris','sessions','trial',step,leaf);
  assert(root.startsWith(join(realpathSync(location),'.build','core06-')));
  assert(realpathSync(path)===path&&lstatSync(path).nlink===1);
  writeFileSync(path,'{');
}
test('CORE06-01: rejected duplicate session creation preserves inspected protected project',async()=>{
  const root=scratch();await author(root);
  const e=new Engine(root);
  try{
    await call(e,'open_project',{name:'Joinery'});
    const before=await call<Scene>(e,'query_scene');
    expect(before.objects.map(o=>o.id)).toEqual(['board']);
    await reject(e,'session_create',{name:'trial',brief},'session_exists');
    const after=await call<Scene>(e,'query_scene');
    expect(after.objects.map(o=>o.id)).toEqual(['board']);
    expect(after.revision).toBe(before.revision);
    expect(geometry(after)).toBe(geometry(before));
  }finally{e.close()}
},60000);
test('CORE06-02: recovery never offers a damaged checkpoint as the next undo target',async()=>{
  const root=scratch();await author(root);
  breakScratch(root,'r00003','scene.gz');
  const e=new Engine(root);
  try{
    await reject(e,'session_resume',{name:'trial'},'session_integrity');
    const restored=await call<Status>(e,'session_resume',{name:'trial',recover_version:1});
    expect(restored.revision).toBe(4);expect(restored.version).toBe(3);
    expect(restored.undo_steps).toBe(0);expect(restored.redo_steps).toBe(0);
    await reject(e,'undo',{},'empty_history',4);
    await call(e,'transform_object',{id:board.id,position:[2,0,0]},4);
  }finally{e.close()}
  const again=new Engine(root);
  try{
    const s=await call<Status>(again,'session_resume',{name:'trial'});
    expect(s.undo_steps).toBe(1);
    await call(again,'undo',{},5);
    expect((await call<Scene>(again,'query_scene')).objects[0].transform.position).toEqual([0,0,0]);
    await call(again,'redo',{},6);
    expect((await call<Scene>(again,'query_scene')).objects[0].transform.position).toEqual([2,0,0]);
    await call(again,'session_restore',{version:0},7);
    expect((await call<Scene>(again,'query_scene')).objects.length).toBe(0);
  }finally{again.close()}
},60000);
test('CORE06-03: interrupted event JSON yields session_integrity and closes the writer',async()=>{
  const root=scratch();await author(root);
  const e=new Engine(root);
  try{
    await call(e,'session_resume',{name:'trial'});
    breakScratch(root,'r00003','event.json');
    await reject(e,'session_status',{},'session_integrity');
    await reject(e,'transform_object',{id:board.id,position:[2,0,0]},'working_copy_required',3);
    await reject(e,'session_resume',{name:'trial'},'session_integrity');
  }finally{e.close()}
},60000);
test('Unsupported schema and invalid project are rejected without mutating protected native masters',async()=>{
  const root=scratch();await author(root);
  const e=new Engine(root),base=join(root,'projects','Joinery.veltris.json'),b=readFileSync(base);
  try{
    await call(e,'open_project',{name:'Joinery'});
    const before=await call<Scene>(e,'query_scene');
    const next=JSON.parse(b.toString());next.schema_version+=100;
    for(const [name,bytes,code] of [['Future',JSON.stringify(next),'unsupported_version'],['Truncated','{','invalid_project']]){
      writeFileSync(join(root,'projects',name+'.veltris.json'),bytes,{flag:'wx'});
      await reject(e,'open_project',{name},code);
      const after=await call<Scene>(e,'query_scene');
      expect(after.revision).toBe(before.revision);expect(geometry(after)).toBe(geometry(before));
    }
    expect(hash(readFileSync(base))).toBe(hash(b));
  }finally{e.close()}
},60000);
