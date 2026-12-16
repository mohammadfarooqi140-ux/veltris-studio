import {expect,test} from 'bun:test';
import {existsSync,readFileSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {start,root} from './server';
import {StudioClient,type Args,type Scene} from './contracts';
import {Store} from './guard';

test('desktop and agent share one live native session with gated, undoable actions',async()=>{
  const project='StudioTest_'+crypto.randomUUID();
  const files=new Store(root),master=files.file(project),glb=files.file(project,'glb');
  expect(existsSync(master)||existsSync(glb)).toBe(false);
  const hub=await start({cpu:true});
  const rpc=new StudioClient(hub.token,hub.url);
  let index=0;
  const call=(op:string,args:Args={},expected_revision?:number)=>rpc.send({id:++index,op,args,expected_revision});
  const ok=async(op:string,args:Args={})=>{
    const r=await call(op,args);
    if(!r.ok)throw new Error(op+': '+r.error?.message);
    return r.result as Record<string,unknown>;
  };
  try{
    expect((await fetch(hub.url+'/api/status')).status).toBe(401);
    expect((await fetch(hub.url+'/api/status',{headers:{origin:'https://example.invalid','x-veltris-token':hub.token}})).status).toBe(403);
    expect((await fetch(hub.url+'/api/command',{method:'POST',headers:{'x-veltris-token':hub.token},body:'x'})).status).toBe(415);
    expect((await (await fetch(hub.url)).text())).toContain('id="viewport"');
    expect((await (await fetch(hub.url+'/studio.js')).text()).length).toBeGreaterThan(5000);
    expect((await call('open_project',{path:'..\\outside.veltris.json'})).ok).toBe(false);
    expect((await call('save_project',{path:'nul'})).ok).toBe(false);
    expect((await call('eval',{value:'ignored'})).ok).toBe(false);
    await ok('create_project',{id:'integration',name:'Integration'});
    await ok('transaction',{commands:[{op:'create_primitive',args:{id:'stone',primitive:'box'}},
      {op:'upsert_material',args:{id:'ochre',base_color:[1,0.5,0.1,1]}},
      {op:'assign_material',args:{id:'stone',material_id:'ochre'}}]});
    const scene=await ok('query_scene') as unknown as Scene;
    expect(scene.objects[0].material_id).toBe('ochre');
    expect((await call('transform_object',{id:'stone',position:[0,1,0]},scene.revision-1)).ok).toBe(false);
    const updates=await Promise.all([call('transform_object',{id:'stone',position:[0,1,0]},scene.revision),call('delete_object',{id:'stone'},scene.revision)]);
    expect(updates.map(x=>x.ok)).toEqual([true,false]);
    const swatch={codec:'vst1',data:'VlNUAQEAAQAA/wAA/w=='};
    await ok('modify_material',{id:'ochre',embedded_base:swatch});
    await ok('save_project',{name:project});
    expect((await rpc.request<{name:string}[]>('projects')).some(x=>x.name===project)).toBe(true);
    await ok('generate_preview',{id:'stone',max_triangles:12});
    await ok('generate_preview',{id:'stone',max_triangles:12});
    await ok('subdivide_surface',{id:'stone',levels:1});
    await ok('undo_operation');await ok('redo_operation');
    await ok('save_project',{name:project});
    await ok('recover_project',{name:project});
    expect((await ok('query_scene') as unknown as Scene).meshes[0].indices.length).toBe(36);
    await ok('open_project',{name:project});
    expect((await ok('query_scene') as unknown as Scene).meshes[0].indices.length).toBeGreaterThan(36);
    expect((await ok('query_scene') as unknown as Scene).materials[0].embedded_base).toEqual(swatch);
    await ok('modify_material',{id:'ochre',embedded_base:null});
    expect((await ok('query_scene') as unknown as Scene).materials[0].embedded_base).toBeFalsy();
    await ok('export_asset',{name:project});
    expect(readFileSync(glb).subarray(0,4).toString('ascii')).toBe('glTF');
    expect((await call('export_asset',{name:project})).error?.code).toBe('exists');
    const image=await ok('render_view',{width:192,height:128});
    expect(Buffer.from(image.base64 as string,'base64').subarray(0,8).toString('hex')).toBe('89504e470d0a1a0a');
    expect((await call('render_view',{width:8192})).ok).toBe(false);
    await ok('import_obj',{source:'v 0 0 0\nv 0 1 0\nv 1 0 0\nf 1 2 3'});
    expect((await ok('validate_scene')).objects).toBe(2);
    await ok('set_computation_mode',{mode:'Balanced'});
    expect((await rpc.request<{compute:{mode:string}}>('status')).compute.mode).toBe('Balanced');
  }finally{
    hub.close();
    for(const path of [master,master+'.bak',glb]){
      const testPath=path.startsWith(join(root,'projects','StudioTest_'))||path.startsWith(join(root,'exports','StudioTest_'));
      if(testPath&&existsSync(path))unlinkSync(path);
    }
  }
},60000);
