import {createViewport,type AxisView,type Diagnostics,type Mode,type Tool,type Viewport} from '../viewport/index';
import {StudioClient,type Args,type Scene} from './contracts';
import {button,click,close,data,describe,download,el,esc,field,fmt,hint,icon,icons,notify,option,panel,trap,uid,value} from './ui';
import {inspect,type Tab} from './inspector';
import {perf,refreshJobs,showJobs,showProfiles,type Status} from './dashboard';
import {SceneTree} from './tree';
import {creation} from './creation';
import {StudioTimeline} from './timeline';
import {playbackScene,preparePlayback} from './playback';

const key=location.hash.slice(1)||sessionStorage.getItem('studio.local')||'';
if(location.hash){sessionStorage.setItem('studio.local',key);history.replaceState(null,'','/');}
const api=new StudioClient(key);
const tree=new SceneTree(selectObject,act);
let status:Status,scene:Scene,view:Viewport;
let selected:string|null=null,tab:Tab='inspect',cameraId:string|null=null;
let seq=-1,reqId=0,editing=false,refreshing=false,policyKey='',lastReport=-Infinity;
const timeline=new StudioTimeline(el('timeline'),{frame:playbackScene,prepare:preparePlayback,
  request:value=>view?.setAnimationPreview(value),profile:()=>status?.compute.mode??'Eco',cpu:()=>!/^WebGL/.test(view?.diagnostics().backend??'')});
const protectedEdits=/^(create|transform|duplicate|delete|upsert|assign|modify|set_generator|set_modifier|bake_modifiers|add_modifier|remove_modifier|update|undo|redo|transaction|batch|import|extrude|inset|bevel|subdivide|mirror|apply|array|move|repair|triangulate|save_scene|save_project|export|open|load_scene|new|recover)/;
const changingProjects=/^(open_project|load_scene|recover_project|recover_scene|create_project|new_scene)$/;

async function act(op:string,args:Args={},after?:string):Promise<unknown> {
  if(editing)throw new Error('Please wait for the current operation.');
  if(changingProjects.test(op)&&status.dirty&&!confirm('Discard unsaved changes and replace the current scene?'))throw new Error('Project unchanged.');
  timeline.pause(false);
  editing=true;
  const delay=setTimeout(()=>data('last','Working: '+op.replaceAll('_',' ')),150);
  try{
    const r=await api.send({id:++reqId,op,args,expected_revision:protectedEdits.test(op)?scene.revision:undefined});
    if(!r.ok)throw new Error((r.error?.code||'error')+': '+r.error?.message);
    if(changingProjects.test(op)){selected=null;tree.reset();tab='inspect';cameraId=null;}
    if(after)selected=after;
    await update(changingProjects.test(op));
    if(after&&scene.objects.find(x=>x.id===after)?.mesh_id)view.fit(after);
    const result=r.result as {warnings?:string[]};
    if(result?.warnings?.length)notify(result.warnings.join(' '));
    return r.result;
  }catch(e){await update(false,true).catch(()=>{});throw e;}
  finally{clearTimeout(delay);editing=false;}
}

function selectObject(id:string|null) {
  if(!scene)return;
  selected=id;
  if(!scene.objects.find(x=>x.id===id)?.mesh_id)tab='inspect';
  view.select(id);tree.render(scene,id,true);drawInspector();
}
function drawInspector(){
  for(const key of ['inspect','model','surface']) {
    const b=el<HTMLButtonElement>(key+'Tab');
    b.classList.toggle('active',key===tab);
    b.disabled=key!=='inspect'&&!scene.objects.some(x=>x.id===selected&&x.mesh_id);
  }
  inspect(scene,selected,tab,act,selectObject,add,look);
  data('objectInfo',scene.objects.find(x=>x.id===selected)?.name??'');
}
function look(id:string){
  if(!view.setCamera(id))throw new Error('Camera unavailable');
  cameraId=id;el<HTMLSelectElement>('camera').value='camera:'+id;
}
function diagnostics(d:Diagnostics) {
  data('stats',fmt(d.triangles)+' tris   /   '+fmt(d.drawCalls)+' draws');
  data('renderer',d.backend+'  '+d.width+' x '+d.height);
  el('projection').classList.toggle('active',d.projection==='orthographic');
  if(performance.now()-lastReport<650)return;
  lastReport=performance.now();
  const {fps,frameMs,objects,triangles,drawCalls,textureBytes,geometryBytes,backend}=d;
  const args={fps,frameMs,objects,triangles,drawCalls,textureBytes,geometryBytes,backend,
    renderer:d.renderer.slice(0,256),interacting:d.frameMs>0,maxTextureSize:d.capabilities?.maxTextureSize};
  api.send({id:++reqId,op:'compute_sample',args}).catch(()=>{});
}
function policyId(s:Status){
  const {mode,policy:p}=s.compute;
  return [mode,p.maxHeight,p.renderScale,p.textureSize,p.renderingQuality,p.fps,p.gpu,p.adaptive,p.maxTriangles].join(':');
}
async function update(projectChanged=false,force=false) {
  const next=await api.request<Status>('status');
  if(status&&next.seq<status.seq)return;
  status=next;
  if(!view) {
    policyKey=policyId(status);
    view=createViewport(el('viewport'),{
      gpu:status.cpuOnly?'cpu':undefined,profile:status.compute.mode,policy:status.compute.policy,
      onSelect:selectObject,onDiagnostics:diagnostics,onError:message=>notify(message,true),
      onTransform:(id,transform)=>trap(()=>act('transform_object',{id,transform}))()
    });
    Object.defineProperty(window,'veltrisDiagnostics',{value:()=>({...view.diagnostics(),
      selected,sceneName:scene?.name,objectCount:scene?.objects.length,cameraId,seq,dirty:status.dirty})});
  }else if(policyKey!==policyId(status)){
    policyKey=policyId(status);view.setProfile(status.compute.mode,status.compute.policy);
  }
  if(seq!==status.seq||force) {
    const r=await api.send<Scene>({id:++reqId,op:'query_scene',args:{}});
    if(!r.ok||!r.result)throw new Error(r.error?.message||'Scene unavailable');
    if((r.meta?.seq??next.seq)<seq)return;
    const replace=projectChanged||!scene||scene.id!==r.result.id;
    scene=r.result;timeline.set(scene);view.setScene(scene);seq=r.meta?.seq??next.seq;
    const cameras=scene.objects.filter(x=>x.kind==='camera');
    const camera=el<HTMLSelectElement>('camera'),old=camera.value;
    camera.innerHTML=option('perspective','Perspective')+option('front','Front')+option('top','Top')+option('right','Right')+
      cameras.map(c=>option('camera:'+c.id,c.name)).join('');
    if(replace&&cameras.length)look(cameras[0].id);
    else if(replace){cameraId=null;view.setView('perspective');}
    else if(Array.from(camera.options).some(o=>o.value===old))camera.value=old;
    else cameraId=null;
    if(selected&&!scene.objects.some(x=>x.id===selected))selected=null;
    selectObject(selected);
  }
  const name=(status.project||scene.name)+(status.dirty?' *':'');
  data('filename',name);document.title=name+' | Veltris Studio';
  data('mode',status.compute.mode);data('graph',fmt(scene.objects.length)+' objects / rev '+scene.revision);
  const recent=status.history[0];
  if(recent)data('last',(recent.ok?'':'Failed: ')+recent.op.replaceAll('_',' ')+' / '+fmt(recent.duration)+' ms');
  const count=status.compute.jobs.filter(j=>['queued','running'].includes(j.state)).length;
  data('jobcount',count?'Jobs ('+count+')':'Jobs');
  const dialog=el<HTMLDialogElement>('panel');
  if(dialog.open&&dialog.dataset.tag==='perf')perf(status,view.diagnostics());
  if(dialog.open&&dialog.dataset.tag==='jobs')refreshJobs(status,act);
}
async function poll(){
  if(!editing&&!refreshing&&!document.hidden){
    refreshing=true;try{await update();}catch(e){notify((e as Error).message,true);}finally{refreshing=false;}
  }
  const dlg=el<HTMLDialogElement>('panel');
  setTimeout(poll,dlg.open&&dlg.dataset.tag==='jobs'?500:2600);
}
function add(){
  const shapes=['box','sphere','cylinder','cone','torus','plane','camera','light','group'];
  panel('New object','<div class="tiles">'+shapes.map(x=>'<button class="secondary" id="new_'+x+'">'+icon(x==='group'?'folder':x)+x[0].toUpperCase()+x.slice(1)+'</button>').join('')+'</div>');
  for(const x of shapes)click('new_'+x,async()=>{
    const id=uid(x),name=x[0].toUpperCase()+x.slice(1);
    let op='create_primitive',args:Args={id,name,primitive:x};
    if(x==='camera'){op='create_camera';args={id,name,position:[4,3,6],target:[0,0,0],fov:46};}
    if(x==='light'){op='create_light';args={id,name,type:'directional',position:[5,7,3],target:[0,0,0],intensity:1.4,color:[1,1,1]};}
    if(x==='group'){op='create_object';args={id,name,kind:'group'};}
    tab='inspect';await act(op,args,id);close();
  });
}
async function projects(){
  const list=await api.request<{name:string;modified:number;bytes:number;backup:boolean}[]>('projects');
  panel('Projects',field('New project name','newName','Untitled')+'<div class="inline">'+button('create','Create empty project','primary')+button('saveAs','Save current as')+'</div>'+
    '<h3>Recently saved</h3>'+list.map((p,i)=>'<div class="row"><button class="label" id="open'+i+'">'+icon('folder')+'<span>'+esc(p.name)+'</span></button><small>'+new Date(p.modified).toLocaleDateString()+' / '+fmt(p.bytes/1048576)+' MiB</small>'+(p.backup?button('recover'+i,'Recover'):'')+'</div>').join('')+
    hint('Stored locally in the projects folder. Recover opens the previous saved version.'));
  click('create',async()=>{await act('create_project',{id:uid('project'),name:value('newName')});close();});
  click('saveAs',()=>write(false,true));
  list.forEach(({name,backup},i)=>{
    click('open'+i,async()=>{await act('open_project',{name});close();});
    if(backup)click('recover'+i,async()=>{await act('recover_project',{name});close();});
  });
}
async function write(glb:boolean,ask=false) {
  const op=glb?'export_living_glb':'save_project';
  if(!glb&&!ask&&status.project&&!/^marseille(?:-edited)?$/i.test(status.project)){await act(op,{name:status.project});notify('Project saved.');return;}
  panel(glb?'Export GLB':'Save project',field('File name','fileName',status.project||scene.name)+
    (glb?'<label for="exportProfile">Export quality</label><select id="exportProfile"><option value="game">Game</option><option value="archive">Archive</option></select>':'')+
    hint(glb?'Export named hierarchy, animated tracks and available texture data to exports/. Save your native project separately.':'Store editable scene data and modifiers in projects/.')+
    '<div class="inline">'+button('write',glb?'Export snapshot':'Save project','primary')+'</div>');
  click('write',async()=>{
    const name=value('fileName');let result;
    const profile=glb?value('exportProfile'):undefined;
    try{result=await act(op,{name,...(profile?{profile}:{})});}
    catch(e){
      if(!(e as Error).message.startsWith('exists:')||!confirm('Replace the existing file?'))throw e;
      result=await act(op,{name,overwrite:true,...(profile?{profile}:{})});
    }
    close();notify((glb?'Exported to exports/':'Saved to projects/')+name+(glb?'.glb':'.veltris.json'));
  });
}
function command(){
  panel('Structured command',hint('Use the same local scene as the inspector. JSON only. No script execution.')+
    '<textarea id="payload" aria-label="Command JSON" spellcheck="false"></textarea><div class="inline">'+button('run','Run command','primary')+'</div><pre id="response"></pre>');
  el<HTMLTextAreaElement>('payload').value=JSON.stringify(selected?{op:'query_object',args:{id:selected}}:{op:'validate_scene',args:{}},null,2);
  click('run',async()=>{
    el('dialogError').hidden=true;data('response','');
    const input=JSON.parse(value('payload'));
    if(!input||typeof input.op!=='string'||Object.keys(input).some(k=>!['op','args'].includes(k)))throw new Error('Expected {op,args}.');
    const result=await act(input.op,input.args);
    data('response',JSON.stringify(result,null,2).slice(0,24000));
  });
}
function tool(mode:Tool){
  view.setTransformMode(mode);
  for(const b of document.querySelectorAll<HTMLElement>('[data-tool]'))b.classList.toggle('active',b.dataset.tool===mode);
}
function bind(){
  click('close',close);click('projects',projects);click('save',()=>write(false));click('export',()=>write(true));click('command',command);click('creation',()=>creation(api,()=>scene.revision,()=>update(false,true)));
  click('undo',()=>act('undo'));click('redo',()=>act('redo'));click('add',add);
  click('check',async()=>describe('Scene validation',await act('validate_scene')));
  click('profile',()=>showProfiles(status,act));click('jobs',()=>showJobs(status,act));
  click('performance',()=>{panel('Performance','<div id="perfNow"></div>','perf');perf(status,view.diagnostics());});
  click('history',()=>panel('Command history',status.history.map(r=>'<div class="bar"><b>'+esc(r.op)+'</b><span>'+fmt(r.duration)+' ms / '+(r.ok?'OK':'Failed')+'</span></div>'+(r.error?hint(r.error):'')).join('')||hint('No commands yet.')));
  click('keys',()=>panel('Keyboard shortcuts',Object.entries({'Add object':'Shift+A','Select / Move / Rotate / Scale':'Q / W / E / R','Frame selection / scene':'F / Home','Save / Save as':'Ctrl+S / Ctrl+Shift+S','Projects':'Ctrl+O','Undo / Redo':'Ctrl+Z / Ctrl+Y','Command':'Ctrl+K'}).map(([label,keys])=>'<div class="bar"><span>'+label+'</span><kbd>'+keys+'</kbd></div>').join('')));
  click('import',()=>el('obj').click());
  const obj=el<HTMLInputElement>('obj');
  obj.onchange=trap(async()=>{
    const file=obj.files?.[0];obj.value='';if(!file)return;
    if(!/\.obj$/i.test(file.name)||file.size>4194304)throw new Error('Select an OBJ polygon mesh under 4 MiB.');
    const id=uid('obj');
    await act('import_obj',{source:await file.text(),name:file.name.slice(0,-4),id},id);
    notify('Imported polygons. OBJ materials and texture coordinates are not imported.');
  });
  for(const k of ['scene','asset'])click(k+'Tab',()=>{
    tree.assets=k==='asset';tree.reset();el('sceneTab').classList.toggle('active',!tree.assets);el('assetTab').classList.toggle('active',tree.assets);
    el<HTMLInputElement>('filter').placeholder=tree.assets?'Find asset':'Find object';tree.render(scene,selected);
  });
  el('filter').oninput=()=>tree.render(scene,selected);
  for(const t of ['inspect','model','surface'] as Tab[])click(t+'Tab',()=>{tab=t;drawInspector();});
  for(const b of document.querySelectorAll<HTMLElement>('[data-tool]'))b.onclick=()=>tool(b.dataset.tool as Tool);
  el('camera').onchange=trap(()=>{
    const target=value('camera');
    if(target.startsWith('camera:'))look(target.slice(7));
    else{cameraId=null;view.setView(target as AxisView);}
  });
  el('shading').onchange=()=>view.setMode(value('shading') as Mode);
  click('projection',()=>{cameraId=null;view.setProjection(view.diagnostics().projection==='perspective'?'orthographic':'perspective');});
  click('fit',()=>{cameraId=null;view.fit(selected);});
  click('capture',()=>download('Veltris preview.png',view.capture()));
  document.addEventListener('keydown',e=>{
    if(el<HTMLDialogElement>('panel').open||e.target instanceof HTMLInputElement||e.target instanceof HTMLSelectElement||e.target instanceof HTMLTextAreaElement)return;
    const k=e.key.toLowerCase();
    const bindings:Record<string,()=>unknown>=e.ctrlKey||e.metaKey?
      {z:()=>act(e.shiftKey?'redo':'undo'),y:()=>act('redo'),s:()=>write(false,e.shiftKey),k:command,o:projects}:
      {q:()=>tool('none'),w:()=>tool('translate'),e:()=>tool('rotate'),r:()=>tool('scale'),f:()=>view.fit(selected),home:()=>view.fit(),escape:()=>selectObject(null),...(e.shiftKey?{a:add}:{})};
    if(Object.hasOwn(bindings,k)){e.preventDefault();trap(bindings[k])();}
  });
  window.onbeforeunload=e=>{if(status.dirty){e.preventDefault();e.returnValue=true;}};
}
icons();
update(true).then(()=>{bind();setTimeout(poll,2600);}).catch(e=>{data('last','Initialize failed');notify(e.message,true);});

