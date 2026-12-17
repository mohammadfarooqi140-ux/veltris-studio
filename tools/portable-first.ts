import {constants, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {createHash, randomUUID} from 'node:crypto';
import {basename, dirname, isAbsolute, join, relative, resolve, sep} from 'node:path';
import {homedir,tmpdir} from 'node:os';
import {isDeepStrictEqual} from 'node:util';
import type {Args, Scene} from '../app/contracts';
import {Engine, location} from '../headless/engine';
import {choose} from './auto-plan';
import {buildLanternIsle, finishLanternPreview, LANTERN_ISLE_SEED} from '../examples/lantern-isle';

const IDs = {roofId:'lantern-isle-roof', treeId:'lantern-isle-tree-west', cameraId:'lantern-isle-camera'};
const stem = 'Lantern Isle';
const defaultSeed = LANTERN_ISLE_SEED;
const supportedVersion = '0.1.0-alpha.1';
const schemaVersion = 1;
function jsonLine(value:unknown){return JSON.stringify(value).replace(/[^\x00-\x7f]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));}
class FirstError extends Error {
  constructor(readonly code:string,message:string){ super(message); }
}
function requireThat(test:unknown,message:string,code='verification_failed'):asserts test {
  if(!test)throw new FirstError(code,message);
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
  requireThat(realpathSync(target).toLowerCase()===target.toLowerCase(),'Unexpected redirected path from engine','invalid_path');
  return target;
}
function flags(argv:string[]) {
  const command=argv.shift()??'help';
  const opts:Record<string,string>={};
  requireThat(['first','edit','version','help','--help'].includes(command),'Expected first, edit or version','invalid_arguments');
  const allow=command==='first'?['--output','--seed','--profile']:command==='edit'?['--project','--output','--profile']:[];
  while(argv.length){
    const key=argv.shift()!,value=argv.shift();
    requireThat(allow.includes(key)&&value!==undefined&&value.length>0&&!value.startsWith('--')&&!(key in opts),'Unknown, duplicate, or incomplete option: '+key,'invalid_arguments');
    opts[key]=value;
  }
  const profile=opts['--profile']??'auto';
  requireThat(profile==='auto'||profile==='cpu','Use --profile auto or --profile cpu','invalid_arguments');
  requireThat(command!=='edit'||opts['--project'],'edit requires --project <saved.veltris.json>','invalid_arguments');
  const seed=opts['--seed']??String(defaultSeed);
  requireThat(/^\d{1,10}$/.test(seed)&&Number(seed)<=0xffffffff,'Seed must be a whole number from 0 to 4294967295','invalid_arguments');
  return {command,opts,profile:profile as 'auto'|'cpu',seed:Number(seed)};
}
function isInApp(path:string){const rel=relative(location,path);return rel===''||(!isAbsolute(rel)&&rel.split(sep)[0]!=='..');}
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
  const workParent=realpathSync(tmpdir());
  const root=mkdtempSync(join(workParent,'veltris-p1-'));
  const bin=join(root,'bin');
  mkdirSync(bin);
  try{
    const sources=['bin','.build/p3-native/release','core/target/release','target/release'].map(rel=>join(location,rel));
    const provider=sources.find(dir=>existsSync(join(dir,'veltris-core.exe')));
    requireThat(provider,'Bundled native worker missing. Verify and reinstall the portable package.','core_not_built');
    for(const name of readdirSync(provider).filter(x=>/^veltris-core\.exe$/i.test(x)||/^[a-z0-9_.+-]+\.dll$/i.test(x))){
      const source=join(provider,name);
      const stat=lstatSync(source);
      requireThat(stat.isFile()&&!stat.isSymbolicLink(),'Native worker or DLL is not an ordinary file','invalid_path');
      copyFileSync(source,join(bin,name),constants.COPYFILE_EXCL);
    }
    return root;
  }catch(e){removeWorkspace(root);throw e;}
}
function removeWorkspace(root:string){
  try {
    const actual=realpathSync(root), parent=realpathSync(tmpdir());
    if(actual.toLowerCase()===root.toLowerCase()&&dirname(actual).toLowerCase()===parent.toLowerCase()&&basename(actual).startsWith('veltris-p1-'))
      rmSync(actual,{recursive:true,force:true,maxRetries:3,retryDelay:80});
  }catch{ /* Work is intentionally never deleted from a redirected path. */ }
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
  const auto=choose(before as unknown as Parameters<typeof choose>[0]).args;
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
    return {schemaVersion,ok:true,commands:['veltris.cmd first [--output <new-directory>] [--seed <integer>] [--profile auto|cpu]','veltris.cmd edit --project <file.veltris.json> [--output <new-directory>] [--profile auto|cpu]','veltris.cmd version']};
  }
  requireThat(process.platform==='win32'&&process.arch==='x64','This portable package requires Windows x64.','unsupported_system');
  for(const key of Object.keys(process.env))if(/^VELTRIS_/i.test(key))delete process.env[key];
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
    let seed=a.seed;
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
        const built=await buildLanternIsle(c,a.seed);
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
    }finally{author.close();}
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
    }finally{reader.close();}
  }finally{removeWorkspace(work);}
}
if(import.meta.main){
  try{console.log(jsonLine(await run()));}
  catch(error){
    const e=error as NodeJS.ErrnoException;
    const code=error instanceof FirstError?error.code:e.code??'workflow_failed';
    console.error('Veltris first scene: '+(e.message??String(error)));
    console.log(jsonLine({schemaVersion,ok:false,error:{code,message:e.message??String(error)}}));
    process.exitCode=1;
  }
}
