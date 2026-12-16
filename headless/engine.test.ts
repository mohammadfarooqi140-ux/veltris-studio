import {test,expect} from 'bun:test';
import {mkdirSync,mkdtempSync,copyFileSync,readFileSync,existsSync,lstatSync,realpathSync,readdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {strict as assert} from 'node:assert';
import {Engine,encodeReply,location} from './engine';
import type {Args,Reply} from '../app/contracts';
import {Results} from './results';
import {sha} from './workspace';
import {catalog} from './catalog';

function sandbox(){
  const work=resolve(location,'.build');
  if(!existsSync(work))mkdirSync(work);
  assert(lstatSync(work).isDirectory()&&realpathSync(work)===work);
  const dir=mkdtempSync(join(work,'p3-headless-test-'));
  mkdirSync(join(dir,'bin'));
  const name=process.platform==='win32'?'veltris-core.exe':'veltris-core';
  const staged=join(location,'.build','p3-native','release',name);
  copyFileSync(existsSync(staged)?staged:join(location,'core','target','release',name),join(dir,'bin',name));
  return dir;
}
function caller(engine:Engine){
  let next=0;
  return async(op:string,args:Args={},expected_revision?:number,error?:string)=>{
    const id=++next;
    const reply:Reply=await engine.run({id,op,args,expected_revision});
    assert(Buffer.byteLength(encodeReply(reply))<=65536,'reply budget');
    if(error){assert(!reply.ok,op+' should fail');assert.equal(reply.error?.code,error,op+': '+JSON.stringify(reply.error));return {} as Args;}
    assert(reply.ok,op+': '+JSON.stringify(reply.error));
    assert.equal(reply.id,id);
    return reply.result as Args;
  };
}
const brief={request:'Construct a painted metal spindle with its own locator.'};
test('Discovery registers native vocabulary and rejects descriptor collisions',()=>{
  const vocabulary=catalog();
  expect(vocabulary.transform_object.kind).toBe('edit');
  expect(()=>catalog({stats:{kind:'edit',about:'changed',args:{}}})).toThrow();
});
test('Bounded result page restores exact UTF8 over base64; only live compiler outputs authorize candidates',()=>{
  const results=new Results(location);
  const cmd={id:1,op:'query_scene',args:{}};
  const value={detail:'春🌊'.repeat(16000)};
  const reply=results.bound(cmd,{id:1,ok:true,result:value},1);
  const token=(reply.result as Args).token;
  assert(typeof token==='string');
  const rows:Buffer[]=[];let offset:number|null=0;
  while(offset!==null){
    const seg=results.page({token,offset,limit:503});
    rows.push(Buffer.from(seg.data,'base64'));offset=seg.next_offset;
  }
  expect(JSON.parse(Buffer.concat(rows).toString('utf8'))).toEqual(value);
  expect(()=>results.expand({id:1,op:'candidate_apply',args:{token},expected_revision:1},1)).toThrow();
});
test('New session, rollback, catalog, candidate guards, authoring, immutable exports, reopen and fork',async()=>{
  const dir=sandbox();
  let engine=new Engine(dir),call=caller(engine);
  try{
    await call('create_primitive',{id:'shaft',primitive:'box'},0,'working_copy_required');
    await call('new_scene',{},0,'working_copy_required');
    await call('session_create',{name:'../invalid',brief},undefined,'invalid_path');
    const version=await call('version');expect(version.project).toBe(6);
    const metadata=JSON.parse(readFileSync(join(location,'package.json'),'utf8'));
    expect(version.release).toBe(metadata.version);
    expect(version.tag).toBe('v'+metadata.version);
    expect(version.compatibility).toContain('headless compatibility');
    expect(version.protocol).toBe('veltris.headless/1');
    await call('describe',{op:'inspect_views'});
    const first=await call('capabilities',{limit:2});expect(first.next_offset).toBe(2);
    const start=await call('session_create',{name:'spindle',brief});
    assert.equal(start.revision,1);
    await call('open_project',{name:'other'},undefined,'session_active');
    await call('create_primitive',{id:'rod',primitive:'box'},undefined,'revision_required');
    await call('batch',{commands:[{op:'create_object',args:{id:'a'}},{op:'create_object',args:{id:'a'}}]},1,'duplicate_id');
    assert.equal((await call('stats')).objects,0);
    const data=await call('transaction',{commands:[
      {op:'create_material',args:{id:'brass',base_color:[0.8,0.45,0.12,1],roughness:0.27,metallic:0.8}},
      {op:'create_object',args:{id:'body',name:'Rotating assembly'}},
      {op:'create_primitive',args:{id:'rod',parent_id:'body',primitive:'cylinder',radius:0.12,height:1.2,material_id:'brass'}},
      {op:'create_instance',args:{id:'rod',new_id:'rod2',position:[0.8,0,0]}}
    ]},1);
    assert.equal(data.revision,2);
    await call('transform_object',{id:'rod',position:[0,2,0]},1,'revision_conflict');
    const page=await call('find_objects',{query:'assembly brass',limit:1},2);
    assert.equal(page.total,2); assert.equal(page.next_offset,1);
    const next=await call('find_objects',{parent_id:'body',offset:page.next_offset,limit:1},2);
    assert.equal(next.next_offset,null);
    assert.equal((await call('object_links',{id:'rod',relation:'same_mesh'})).total,1);
    const mesh=await call('mesh_page',{id:'rod',field:'vertices',limit:2});expect(mesh.next_offset).toBe(2);
    const args={id:'tip',name:'Turned finial',recipe:{shape:'loft',sections:[{center:[0,0,0],radius:0.25},{center:[0,0.55,0],radius:[0.5,0.37],exponent:2.5},{center:[0,1.2,0],radius:0.05}],options:{sides:16,steps:3}}};
    const candidate=await call('model_compile',args,2);assert(candidate.token);
    await call('candidate_preview',{token:candidate.token},2);
    assert.equal((await call('stats')).objects,3);
    await call('candidate_apply',{token:candidate.token},2);
    assert.equal((await call('stats')).objects,4);
    await call('candidate_apply',{token:candidate.token},3,'candidate_stale');
    const pattern=await call('model_pattern',{id:'tip',prefix:'ring',pattern:{kind:'radial',count:5,radius:2}},3);
    assert.equal(pattern.command_count,5);
    assert.equal((await call('candidate_preview',{token:pattern.token},3)).objects,9);
    assert.equal((await call('stats')).objects,4);
    await call('save_project',{name:'Marseille'},3,'protected_project');
    const image=await call('render_view',{width:128,height:128},3);
    assert.equal(readFileSync(join(dir,String(image.file))).toString('ascii',1,4),'PNG');
    await call('save_project',{name:'../escaped'},3,'invalid_path');
    const copy=await call('save_project',{name:'Spindle'},3);
    const file=join(dir,String(copy.file));assert.equal(sha(readFileSync(file)),copy.sha256);
    await call('save_scene',{name:'Spindle'},3,'exists');
    const exportResult=await call('export_living_glb',{name:'Spindle',profile:'game'},3);
    assert.equal(readFileSync(join(dir,String(exportResult.file))).toString('ascii',0,4),'glTF');
    await call('export_asset',{name:'Spindle'},3,'exists');
    assert.equal(readdirSync(join(dir,'projects')).length,1);
    engine.close();engine=new Engine(dir);call=caller(engine);
    await call('open_project',{name:'Spindle'});
    await call('delete_object',{id:'rod'},3,'working_copy_required');
    const fork=await call('session_create',{name:'fork',source:'Spindle',brief});
    await call('transform_object',{id:'rod',position:[2,3,4]},Number(fork.revision));
    await call('save_project',{name:'Spindle'},Number(fork.revision)+1,'protected_project');
    assert.equal(sha(readFileSync(file)),copy.sha256);
    engine.close();engine=new Engine(dir);call=caller(engine);
    const resumed=await call('session_resume',{name:'spindle'});
    assert.equal(resumed.revision,3);
    assert.equal((await call('find_objects',{filter:'tip'})).total,1);
    await call('undo',{},3);assert.equal((await call('stats')).objects,3);
    await call('redo',{},4);assert.equal((await call('stats')).objects,4);
  }finally{engine.close();}
},90000);
