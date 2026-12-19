import {chmodSync, constants, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {createHash, randomUUID} from 'node:crypto';
import {basename, dirname, isAbsolute, join, relative, resolve, sep} from 'node:path';
import {homedir,tmpdir} from 'node:os';
import {isDeepStrictEqual} from 'node:util';
import type {Args, Scene} from '../app/contracts';
import type {Engine} from '../headless/engine';
import type {choose as ChooseFn} from './auto-plan';
import {portablePlatform, requirePortablePlatform, type PortablePlatform} from './portable-platform';
import {ENGINE_RELEASE} from './release-identity';

const IDs = {roofId:'lantern-isle-roof', treeId:'lantern-isle-tree-west', cameraId:'lantern-isle-camera'};
const stem = 'Lantern Isle';
// Cold start: Engine, auto-plan and the Lantern Isle example load only
// for first/edit/version. `mcp` and `help` must not pay for them (mcp
// loads its own server graph; help loads almost nothing). `location`
// is the install root: this file sits in tools/, headless/engine.ts in
// headless/, both one level below the root, so this equals the
// `location` export of headless/engine.ts.
const location=resolve(import.meta.dir,'..');
let choose:typeof ChooseFn;
const supportedVersion = ENGINE_RELEASE; // tools/release-identity.ts
const schemaVersion = 1;
function jsonLine(value:unknown){return JSON.stringify(value).replace(/[^\x00-\x7f]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));}
class FirstError extends Error {
  constructor(readonly code:string,message:string){ super(message); }
}
function requireThat(test:unknown,message:string,code='verification_failed'):asserts test {
  if(!test)throw new FirstError(code,message);
}
const descriptor=portablePlatform();
function samePath(a:string,b:string){return descriptor?.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;}
function requireDescriptor():PortablePlatform{
  try{return requirePortablePlatform();}
  catch(error){throw new FirstError('unsupported_system',error instanceof Error?error.message:String(error));}
}
function obj(value:unknown):Args {
  requireThat(value&&typeof value==='object'&&!Array.isArray(value),'Expected object from the Veltris engine');
  return value as Args;
}
function digest(value:Uint8Array){return createHash('sha256').update(value).digest('hex');}
function ms(begin:number){return Math.round((performance.now()-begin)*100)/100;}
function fileRecord(path:string){
  const b=readFileSync(path);
  requireThat(b.byteLength>0,'Output is empty');
  return {path,bytes:b.byteLength,sha256:digest(b)};
}
function contained(root:string,name:string){
  const target=resolve(root,name);
  const part=relative(root,target);
  requireThat(part&&!isAbsolute(part)&&!part.split(sep).includes('..'),'Unexpected path from engine','invalid_path');
  requireThat(samePath(realpathSync(target),target),'Unexpected redirected path from engine','invalid_path');
  return target;
}
function flags(argv:string[]) {
  const command=argv.shift()??'help';
  const opts:Record<string,string>={};
  requireThat(['first','edit','version','help','--help','mcp'].includes(command),'Expected first, edit, version or mcp','invalid_arguments');
  const allow=command==='first'?['--output','--seed','--profile']:command==='edit'?['--project','--output','--profile']:command==='mcp'?['--workspace','--profile','--compact','--full']:[];
  while(argv.length){
    const key=argv.shift()!;
    // --compact/--full are boolean surface selectors (mcp only, mutually exclusive).
    if(key==='--compact'||key==='--full'){
      requireThat(allow.includes(key)&&!('--compact' in opts)&&!('--full' in opts),'Unknown, duplicate, or incomplete option: '+key,'invalid_arguments');
      opts[key]='true'; continue;
    }
    const value=argv.shift();
    requireThat(allow.includes(key)&&value!==undefined&&value.length>0&&!value.startsWith('--')&&!(key in opts),'Unknown, duplicate, or incomplete option: '+key,'invalid_arguments');
    opts[key]=value;
  }
  const profile=opts['--profile']??'auto';
  requireThat(profile==='auto'||profile==='cpu','Use --profile auto or --profile cpu','invalid_arguments');
  requireThat(command!=='edit'||opts['--project'],'edit requires --project <saved.veltris.json>','invalid_arguments');
  const seed=opts['--seed'];
  requireThat(seed===undefined||(/^\d{1,10}$/.test(seed)&&Number(seed)<=0xffffffff),'Seed must be a whole number from 0 to 4294967295','invalid_arguments');
  // Undefined seed = LANTERN_ISLE_SEED, resolved when the example loads.
  return {command,opts,profile:profile as 'auto'|'cpu',seed:seed===undefined?undefined:Number(seed)};
}
const appRoot=(()=>{try{return realpathSync(location);}catch{return location;}})();
function isInApp(path:string){const rel=relative(appRoot,path);return rel===''||(!isAbsolute(rel)&&rel.split(sep)[0]!=='..');}
function outputTarget(input:string|undefined){
  const cwd=realpathSync(process.cwd());
  const base=isInApp(cwd)?homedir():cwd;
  const supplied=resolve(input??join(base,stem+' '+randomUUID().slice(0,8)));
  const parent=realpathSync(dirname(supplied));
  const result=join(parent,basename(supplied));
  requireThat(!isInApp(result),'Choose a project output outside the installed application','invalid_path');
  requireThat(!existsSync(result),'Output already exists; choose a new directory to preserve existing work.','output_exists');
  return result;
}
function makeOutput(result:string){
  try{mkdirSync(result);}catch(error){
    const reason=(error as NodeJS.ErrnoException).code;
    if(reason==='EEXIST')throw new FirstError('output_exists','Output already exists; choose a new directory to preserve existing work.');
    if(reason==='EACCES'||reason==='EPERM')throw new FirstError('destination_denied','Choose a writable parent directory.');
    throw error;
  }
  return result;
}
function nativeRoot(){
  const d=requireDescriptor();
  const workParent=realpathSync(tmpdir());
  sweepStaleWorkspaces(workParent);
  const root=mkdtempSync(join(workParent,'veltris-p1-'));
  const bin=join(root,'bin');
  mkdirSync(bin);
  try{
    const sources=['bin','.build/p3-native/release','core/target/release','target/release'].map(rel=>join(location,rel));
    const provider=sources.find(dir=>existsSync(join(dir,d.nativeName)));
    requireThat(provider,'Bundled native worker missing. Verify and reinstall the portable package.','core_not_built');
    const nativePattern=new RegExp('^'+d.nativeName.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'$',d.platform==='win32'?'i':'');
    const sharedLibPattern=new RegExp('^[A-Za-z0-9_.+-]+'+d.sharedLibExtension.replace('.','\\.')+(d.platform==='linux'?'(\\.\\d+)*':'')+'$',d.platform==='win32'?'i':'');
    for(const name of readdirSync(provider).filter(x=>nativePattern.test(x)||sharedLibPattern.test(x))){
      const source=join(provider,name);
      const stat=lstatSync(source);
      requireThat(stat.isFile()&&!stat.isSymbolicLink(),'Native worker or '+(d.platform==='win32'?'DLL':'shared library')+' is not an ordinary file','invalid_path');
      const destination=join(bin,name);
      copyFileSync(source,destination,constants.COPYFILE_EXCL);
      if(d.platform==='linux'&&name===d.nativeName)chmodSync(destination,0o755);
    }
    return root;
  }catch(e){removeWorkspace(root);throw e;}
}
function removeWorkspace(root:string){
  try {
    const actual=realpathSync(root), parent=realpathSync(tmpdir());
    if(samePath(actual,root)&&samePath(dirname(actual),parent)&&basename(actual).startsWith('veltris-p1-'))
      rmSync(actual,{recursive:true,force:true,maxRetries:3,retryDelay:80});
  }catch{ /* Work is intentionally never deleted from a redirected path. */ }
}
// The native worker runs from inside the workspace; on Windows its .exe image
// and cwd stay locked until the process has fully exited, so removal retries
// briefly instead of silently leaving a veltris-p1-* directory behind.
async function removeWorkspaceRetry(root:string){
  for(let attempt=0;attempt<50;attempt++){
    removeWorkspace(root);
    if(!existsSync(root))return;
    await new Promise(resolve=>setTimeout(resolve,100));
  }
}
// A run killed outright (or an older build whose cleanup raced the worker
// exit) can leave its workspace behind. It is scratch, never a project, so
// sweep stale ones; the age floor keeps a concurrent run's workspace safe.
function sweepStaleWorkspaces(workParent:string){
  try{
    for(const name of readdirSync(workParent)){
      if(!name.startsWith('veltris-p1-'))continue;
      const candidate=join(workParent,name);
      try{
        if(statSync(candidate).isDirectory()&&Date.now()-statSync(candidate).mtimeMs>60*60*1000)
          removeWorkspace(candidate);
      }catch{ /* Another process may be cleaning it up; leave it. */ }
    }
  }catch{ /* Temp directory unreadable; the run itself will surface that. */ }
}
function client(engine:Engine){
  let seq=0;
  async function raw(op:string,args:Args={},expected_revision?:number){
    const response=await engine.run({id:++seq,op,args,expected_revision});
    if(!response.ok)throw new FirstError(response.error?.code??'native_error',op+': '+(response.error?.message??'No details'));
    return obj(response.result);
  }
  async function call(op:string,args:Args={},expectedRevision?:number){
    const needsRevision=['transaction','save_project','export_living_glb','update_object','transform_object','modify_material','create_material','create_object','create_camera','create_light','create_mesh','update_metadata','assign_material'].includes(op);
    const revision=expectedRevision??(needsRevision?Number((await raw('stats')).revision):undefined);
    return raw(op,args,revision);
  }
  return {call,raw};
}
type Client=ReturnType<typeof client>;
async function health(c:Client){
  const version=await c.call('version'), ping=await c.call('ping');
  requireThat(version.release===supportedVersion&&Number.isInteger(ping.revision),'Could not confirm version and native worker health','native_health');
  return {version:String(version.release),protocol:version.protocol,native:{reachable:true,revision:ping.revision}};
}
async function policy(c:Client,requested:'auto'|'cpu',previous?:Args){
  const before=await c.call('compute_status');
  const auto=choose(before as unknown as Parameters<typeof ChooseFn>[0]).args;
  const picked=previous??(requested==='cpu'?{mode:'Custom',settings:{gpu:'cpu',workers:1,backgroundJobs:1,adaptive:true}}:auto);
  const plan=await c.call('compute_plan',picked), set=await c.call('set_computation_mode',picked);
  const current=await c.call('compute_status');
  requireThat(current.mode===picked.mode,'Native session compute profile did not match the requested mode','profile_mismatch');
  const values=obj(current.policy??set.policy??plan);
  if(requested==='cpu'||picked.mode==='Custom')requireThat(values.gpu==='cpu','CPU policy was not confirmed','profile_mismatch');
  return {requested,selection:picked,mode:current.mode,gpuPolicy:values.gpu,workers:values.workers,pressure:current.pressure};
}
function parseScene(path:string){
  const raw=obj(JSON.parse(readFileSync(path,'utf8')));
  const s=obj(raw.scene??raw) as unknown as Scene;
  requireThat(Array.isArray(s.objects)&&Array.isArray(s.materials)&&Array.isArray(s.meshes),'Saved file is not an editable Veltris scene');
  for(const id of Object.values(IDs))requireThat(s.objects.some(o=>o.id===id),'Scene is missing '+id);
  return s;
}
function validateGlb(path:string){
  const b=readFileSync(path);
  requireThat(b.length>=28&&b.toString('ascii',0,4)==='glTF'&&b.readUInt32LE(4)===2&&b.readUInt32LE(8)===b.length,'Invalid GLB header');
  const len=b.readUInt32LE(12);
  requireThat(len%4===0&&b.readUInt32LE(16)===0x4e4f534a&&20+len+8<=b.length,'Invalid GLB JSON chunk');
  const g=obj(JSON.parse(b.toString('utf8',20,20+len)));
  const binary=20+len,binLength=b.readUInt32LE(binary);
  requireThat(b.readUInt32LE(binary+4)===0x004e4942&&binary+8+binLength===b.length,'Invalid GLB binary chunk');
  requireThat(Array.isArray(g.meshes)&&g.meshes.length>=5&&Array.isArray(g.materials)&&g.materials.length>=3&&Array.isArray(g.accessors)&&Array.isArray(g.bufferViews)&&Array.isArray(g.buffers)&&g.buffers.length===1,'GLB lacks expected scene data');
  const buffer=obj(g.buffers[0]);
  requireThat(buffer.uri===undefined&&typeof buffer.byteLength==='number'&&buffer.byteLength<=binLength&&binLength-buffer.byteLength<=3,'GLB is not self-contained');
  for(const image of Array.isArray(g.images)?g.images:[])requireThat(obj(image).uri===undefined,'GLB refers to an external resource');
  const mins=[Infinity,Infinity,Infinity], maxs=[-Infinity,-Infinity,-Infinity];
  let primitiveCount=0;
  for(const mesh of g.meshes){
    const p=obj(mesh).primitives;
    requireThat(Array.isArray(p)&&p.length>0,'GLB contains an empty mesh');
    for(const item of p){
      const prim=obj(item);const pos=obj(g.accessors[Number(obj(prim.attributes).POSITION)]);
      const view=obj(g.bufferViews[Number(pos.bufferView)]);
      const low=pos.min,high=pos.max;
      requireThat(pos.type==='VEC3'&&pos.componentType===5126&&typeof pos.count==='number'&&pos.count>0&&view.buffer===0&&typeof view.byteLength==='number'&&Number(view.byteOffset??0)>=0&&Number(view.byteOffset??0)+view.byteLength<=binLength&&Array.isArray(low)&&Array.isArray(high)&&low.length===3&&high.length===3&&[...low,...high].every(Number.isFinite),'Invalid GLB position buffer or bounds');
      for(let i=0;i<3;i++){mins[i]=Math.min(mins[i],Number(low[i]));maxs[i]=Math.max(maxs[i],Number(high[i]));}
      primitiveCount++;
    }
  }
  requireThat(maxs.every((x,i)=>x-mins[i]>0),'GLB model bounds are empty');
  return {meshCount:g.meshes.length,materialCount:g.materials.length,primitiveCount,positionAccessorBounds:{min:mins,max:maxs},selfContained:true};
}
function sourceAsset(project:string){
  const p=resolve(project), s=lstatSync(p);
  requireThat(p.toLowerCase().endsWith('.veltris.json')&&s.isFile()&&!s.isSymbolicLink()&&s.size>0&&s.size<64*1024*1024,'Select a real .veltris.json file under 64 MiB','invalid_path');
  return p;
}
const slate=[0.085,0.215,0.39,1];
function verifyEdit(before:Scene,after:Scene,materialId:string,newPosition:number[]){
  requireThat(before.id===after.id&&isDeepStrictEqual(before.meshes,after.meshes),'Unrelated mesh geometry changed');
  requireThat(before.objects.length===after.objects.length&&before.materials.length===after.materials.length,'A follow-up edit changed object or material counts');
  const expectedObjects=before.objects.map(o=>o.id!==IDs.treeId?o:{...o,transform:{...o.transform,position:newPosition}});
  requireThat(isDeepStrictEqual(expectedObjects,after.objects),'Unexpected changes outside the target tree transform');
  const edited=after.materials.find(m=>m.id===materialId);
  requireThat(edited&&edited.base_color.every((v,i)=>Math.abs(v-slate[i])<1e-7),'Expected slate roof color was not applied');
  const expectedMaterials=before.materials.map(m=>m.id!==materialId?m:{...m,base_color:edited.base_color});
  requireThat(isDeepStrictEqual(expectedMaterials,after.materials),'Unexpected changes outside the target roof surface');
}
async function run(){
  const started=performance.now(), a=flags(process.argv.slice(2));
  if(a.command==='help'||a.command==='--help'){
    const launcher=descriptor?.launcher??'veltris';
    return {schemaVersion,ok:true,commands:[launcher+' first [--output <new-directory>] [--seed <integer>] [--profile auto|cpu]',launcher+' edit --project <file.veltris.json> [--output <new-directory>] [--profile auto|cpu]',launcher+' version',launcher+' mcp --workspace <directory> [--profile auto|cpu] [--compact | --full]']};
  }
  if(a.command==='mcp'){
    // MCP owns stdout (JSON-RPC over stdio): branch before any JSON-line
    // output, diagnostics to stderr only. Dispatch to mcp/server.ts when
    // present in this build; otherwise fail with a structured error.
    requireDescriptor();
    for(const key of Object.keys(process.env))if(/^VELTRIS_/i.test(key))delete process.env[key];
    const workspace=resolve(a.opts['--workspace']??process.cwd());
    requireThat(existsSync(workspace)&&statSync(workspace).isDirectory(),'--workspace must be an existing directory','invalid_path');
    requireThat(!isInApp(realpathSync(workspace)),'Choose an MCP workspace outside the installed application','invalid_path');
    const serverPath=join(appRoot,'mcp','server.ts');
    if(!existsSync(serverPath))
      throw new FirstError('mcp_not_in_build','MCP server is not in this build (mcp/server.ts absent); use a build that includes the mcp/ module.');
    const {pathToFileURL}=await import('node:url');
    const mod=await import(pathToFileURL(serverPath).href) as Record<string,unknown>;
    const entry=mod.runMcpServer??mod.main??mod.default;
    if(typeof entry==='function')
      await (entry as (o:Record<string,unknown>)=>unknown)({
        workspace:realpathSync(workspace),profile:a.profile,
        // Compact is the default surface; --full restores the full registry.
        compact:a.opts['--full']?false:true,
        bundledDirs:[appRoot],verifyAgainstBundled:true,rejectInside:appRoot,
      });
    // No callable export: importing the module is its entry point (stdio).
    return null; // stdout was the MCP channel; emit no trailing JSON line.
  }
  requireDescriptor();
  for(const key of Object.keys(process.env))if(/^VELTRIS_/i.test(key))delete process.env[key];
  const [{Engine},{choose:chooseImpl},{buildLanternIsle,finishLanternPreview,LANTERN_ISLE_SEED}]=await Promise.all([
    import('../headless/engine'),import('./auto-plan'),import('../examples/lantern-isle')]);
  choose=chooseImpl;
  const defaultSeed=a.seed??LANTERN_ISLE_SEED;
  const target=a.command==='version'?null:outputTarget(a.opts['--output']);
  const clock:Record<string,number>={};
  const input=a.command==='edit'?sourceAsset(a.opts['--project']):null;
  const original=input?digest(readFileSync(input)):null;
  let t=performance.now();
  const work=nativeRoot();
  clock.workspaceMs=ms(t);
  let editProof:Args|undefined;
  const warnings:string[]=[];
  try{
    t=performance.now();
    const author=new Engine(work);
    const c=client(author);
    let v:Awaited<ReturnType<typeof health>>, authorProfile:Awaited<ReturnType<typeof policy>>|undefined;
    let scenePath:string;
    let seed=defaultSeed;
    try{
      v=await health(c);clock.startupMs=ms(t);
      if(a.command==='version')return {schemaVersion,ok:true,command:a.command,...v,timings:{...clock,totalMs:ms(started)}};
      authorProfile=await policy(c,a.profile);
      const dir=input?join(work,'projects'):null;
      if(dir&&input){
        mkdirSync(dir);
        copyFileSync(input,join(dir,'Original.veltris.json'),constants.COPYFILE_EXCL);
        requireThat(digest(readFileSync(join(dir,'Original.veltris.json')))===original,'Input changed while copying','source_changed');
      }
      const brief={request:input?'Turn the roof slate blue and move the west tree left.':'Make an editable floating island with a cottage, trees and a stone path.'};
      t=performance.now();
      await c.call('session_create',{name:'lantern-isle',brief,...(input?{source:'Original'}:{})});
      let before:Scene|undefined, materialId:string|undefined, position:number[]|undefined;
      if(input){
        before=parseScene(join(work,'projects','Original.veltris.json'));
        const origin=before.objects.find(o=>o.id==='lantern-isle-world');
        requireThat(origin&&origin.metadata.example==='lantern-isle'&&Number.isInteger(origin.metadata.seed),'This action edits a saved Lantern Isle project','unsupported_scene');
        seed=Number(origin.metadata.seed);
        const tree=before.objects.find(o=>o.id===IDs.treeId)!;
        const roof=before.objects.find(o=>o.id===IDs.roofId)!;
        materialId=roof.material_id??undefined;
        requireThat(materialId&&before.objects.filter(o=>o.material_id===materialId).length===1,'The roof must have a dedicated editable material');
        position=[Math.fround(tree.transform.position[0]-0.43),...tree.transform.position.slice(1)];
        await c.call('transaction',{name:'Slate roof and west tree',commands:[
          {op:'modify_material',args:{id:materialId,base_color:slate}},
          {op:'transform_object',args:{id:IDs.treeId,position}},
        ]});
      }else {
        const built=await buildLanternIsle(c,defaultSeed);
        requireThat(built.roofId===IDs.roofId&&built.treeId===IDs.treeId&&built.cameraId===IDs.cameraId,'Unexpected Lantern Isle IDs');
      }
      await c.call('validate_scene');
      clock.authoringMs=ms(t);
      t=performance.now();
      const saved=await c.call('save_project',{name:stem});
      scenePath=contained(work,String(saved.file));
      const after=parseScene(scenePath);
      requireThat(digest(readFileSync(scenePath))===saved.sha256,'Saved native SHA did not agree');
      if(before&&materialId&&position){
        verifyEdit(before,after,materialId,position);
        editProof={roofId:IDs.roofId,materialId,baseColor:slate,treeId:IDs.treeId,treeLocalPosition:position,sourceSha256:original,unrelatedGeometryPreserved:true};
      }
      clock.saveMs=ms(t);
    }finally{await author.closeAndWait();}
    t=performance.now();
    const reader=new Engine(work);
    const r=client(reader);
    try{
      const reopenedHealth=await health(r);
      const reopenProfile=await policy(r,a.profile,authorProfile?.selection);
      await r.call('open_project',{name:stem});
      const postOpen=await r.call('compute_status');
      requireThat(postOpen.mode===reopenProfile.mode&&obj(postOpen.policy).gpu===reopenProfile.gpuPolicy,'Profile changed on reopening');
      await r.call('validate_scene');
      for(const id of Object.values(IDs))await r.call('query_object',{id});
      clock.reopenMs=ms(t);
      const width=640,height=360;
      t=performance.now();
      const preview=await r.call('inspect_views',{folder:'lantern-preview',cameraId:IDs.cameraId,views:['camera'],width,height,modes:['beauty'],quality:'final',lighting:'environment',transparent:true});
      const imgDir=contained(work,String(preview.folder??'deliveries/lantern-preview'));
      const candidates=readdirSync(imgDir).filter(f=>f.toLowerCase().endsWith('.png'));
      requireThat(candidates.length===1,'Native preview failed to produce one PNG');
      const nativePng=contained(work,relative(work,join(imgDir,candidates[0])));
      const pngPath=join(work,'finished-preview.png');
      const image=Buffer.from(finishLanternPreview(readFileSync(nativePng)));
      writeFileSync(pngPath,image,{flag:'wx'});
      requireThat(image.length>100&&image.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))&&image.readUInt32BE(16)===width&&image.readUInt32BE(20)===height,'Native preview PNG size or signature did not agree');
      clock.renderMs=ms(t);
      clock.previewReadyMs=ms(started);
      t=performance.now();
      const glb=await r.call('export_living_glb',{name:stem,profile:'archive'});
      const glbPath=contained(work,String(glb.file));
      const validation=validateGlb(glbPath);
      requireThat(digest(readFileSync(glbPath))===glb.sha256,'GLB export SHA did not agree');
      for(const w of Array.isArray(glb.warnings)?glb.warnings:[])if(typeof w==='string')warnings.push(w);
      clock.exportMs=ms(t);
      if(input)requireThat(digest(readFileSync(input))===original,'Input changed while working; nothing was published','source_changed');
      t=performance.now();
      const output=makeOutput(target!);
      const outputs=[
        ['project',scenePath!,stem+'.veltris.json'],
        ['preview',pngPath,stem+'.png'],
        ['glb',glbPath,stem+'.glb']
      ];
      const artifacts=Object.fromEntries(outputs.map(([key,source,name])=>{
        const target=join(output,name);
        copyFileSync(source,target,constants.COPYFILE_EXCL);
        const record=fileRecord(target);
        requireThat(record.sha256===digest(readFileSync(source)),'Published artifact failed hash verification');
        return [key,record];
      }));
      clock.publishMs=ms(t);
      clock.firstVisibleMs=ms(started);
      clock.totalMs=ms(started);
      const receiptPath=join(output,'receipt.json');
      const receipt={schemaVersion,ok:true,command:a.command,version:reopenedHealth.version,seed,output,artifacts,receipt:receiptPath,
        timings:clock,native:{reachable:true,reopened:true,process:'new native worker'},profile:{author:authorProfile,reopened:reopenProfile},
        preview:{width,height,nativeRgbaPngSha256:digest(readFileSync(nativePng)),background:"procedural dusk behind native coverage",backend:'cpu',cameraId:IDs.cameraId},editable:IDs,glbValidation:validation,edit:editProof,warnings,
        workflowPeakRssBytes:Math.max(process.memoryUsage.rss(),process.resourceUsage().maxRSS*1024)};
      writeFileSync(receiptPath,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
      return receipt;
    }finally{await reader.closeAndWait();}
  }finally{await removeWorkspaceRetry(work);}
}
if(import.meta.main){
  try{const result=await run();if(result!==null)console.log(jsonLine(result));}
  catch(error){
    const e=error as NodeJS.ErrnoException;
    const code=error instanceof FirstError?error.code:e.code??'workflow_failed';
    console.error('Veltris first scene: '+(e.message??String(error)));
    // MCP stdout is protocol-only even when startup fails.
    if(process.argv[2]!=='mcp')console.log(jsonLine({schemaVersion,ok:false,error:{code,message:e.message??String(error)}}));
    process.exitCode=1;
  }
}
