import type {ComputeManager} from '../compute/manager';
import type {Diagnostics} from '../viewport/contracts';
import type {Policy} from '../compute/profiles';
import {bar,button,click,close,describe,download,el,esc,field,fmt,hint,number,option,panel,select,value,type Call} from './ui';
export type Status={
  seq:number;project:string|null;dirty:boolean;cpuOnly:boolean;pending:number;corePid:number;
  history:{op:string;ok:boolean;duration:number;error?:string;time:number}[];
  compute:ReturnType<ComputeManager['status']>;
};
const qualities=['draft','standard','high'];
const labels:Record<string,string>={
  maxHeight:'Viewport height (px)',renderScale:'Resolution scale',fps:'Frame rate cap',textureSize:'Texture edge (px)',
  maxTriangles:'Triangle budget',workers:'CPU workers',backgroundJobs:'Background jobs',memoryMB:'Memory budget (MiB)',cacheMB:'Cache (MiB)',diskMB:'Disk cache (MiB)'
};
const quality=(key:string,label:string,q:string)=>select(label,key,qualities.map(name=>option(name,name,q===name)).join(''));
function custom(p:Policy) {
  return '<div class="cols">'+Object.keys(labels).map(k=>field(labels[k],k,p[k as keyof Policy],'number','step="any"')).join('')+
    quality('renderingQuality','Rendering',p.renderingQuality)+quality('simulationQuality','Simulation policy',p.simulationQuality)+'</div>'+
    select('Viewport backend','gpu',option('integrated','Verified Radeon R5 or CPU',p.gpu==='integrated')+option('cpu','CPU only',p.gpu==='cpu'))+
    '<div class="inline"><label><input id="adaptive" type="checkbox" '+(p.adaptive?'checked':'')+'> Adaptive preview</label><label><input id="allowWorker" type="checkbox" '+(p.allowWorker?'checked':'')+'> Local worker process</label></div>'+
    hint('Larger previews increase memory and frame time. More workers compete with navigation. System limits may reduce these targets. Simulation is a future policy only; external uploads are disabled.')+
    field('Save this preset as (optional)','customName','');
}
function customValues() {
  return {...Object.fromEntries(Object.keys(labels).map(k=>[k,number(k)])),gpu:value('gpu'),
    renderingQuality:value('renderingQuality'),simulationQuality:value('simulationQuality'),
    adaptive:el<HTMLInputElement>('adaptive').checked,allowWorker:el<HTMLInputElement>('allowWorker').checked};
}
export function showProfiles(s:Status,act:Call) {
  const c=s.compute;
  panel('Computation mode',select('Current policy','chooseMode',c.profiles.map(name=>option(name,name,c.mode===name)).join('')+
    c.customProfiles.map(name=>option('saved:'+name,'Saved: '+name)).join(''))+
    '<div id="profileFields"></div><div class="inline">'+button('applyMode','Apply profile','primary')+'</div>'+
    hint('Modes only affect preview and processing. The editable master is unchanged. Select Distributed for a local isolated worker, not a remote service.'));
  const descriptions:Record<string,string>={Eco:'Render on demand with a smaller preview and limited background work.',
    Balanced:'Adapt quality within a moderate CPU and memory budget.',Maximum:'Higher preview detail within current memory limits.',
    Distributed:'Use a separate local process for eligible compute jobs. Private files never leave this device.'};
  const refresh=()=>{
    const mode=value('chooseMode');
    el('profileFields').innerHTML=mode==='Custom'?custom(c.policy):hint(descriptions[mode]??'Load the stored local settings.');
  };
  el('chooseMode').onchange=refresh;refresh();
  click('applyMode',async()=>{
    const mode=value('chooseMode');
    if(mode.startsWith('saved:'))await act('load_profile',{name:mode.slice(6)});
    else if(mode==='Custom'){
      const settings=customValues(),name=value('customName').trim();
      if(name)await act('save_profile',{name,settings});
      await act('set_computation_mode',{mode,settings});
    }else await act('set_computation_mode',{mode});
    close();
  });
}
export function perf(s:Status,d:Diagnostics){
  const c=s.compute,u=c.usage,p=c.policy;
  const render=bar('Viewport backend',d.backend)+bar('Renderer',d.renderer)+hint(d.reason)+
    bar('Resolution',d.width+' x '+d.height)+bar('Frame / cap',fmt(d.frameMs)+' ms / '+fmt(p.fps)+' fps')+
    bar('Visible triangles / draw calls',fmt(d.triangles)+' / '+fmt(d.drawCalls))+bar('Draw batches / proxies',d.batches+' / '+d.proxies)+
    bar('Geometry / texture estimate',fmt(d.geometryBytes/1048576)+' / '+fmt(d.textureBytes/1048576)+' MiB');
  const host=bar('CPU',c.hardware.cpu)+bar('CPU busy',u.cpuPercent===null?'Sampling':fmt(u.cpuPercent)+'%')+
    bar('Available RAM / total',fmt(u.availableMB)+' / '+fmt(c.hardware.totalMB)+' MiB')+
    bar('Broker process RSS',fmt(u.rssMB)+' MiB')+bar('Disk free',u.diskFreeMB===null?'Unavailable':fmt(u.diskFreeMB/1024)+' GiB')+
    bar('Memory pressure',c.pressure)+bar('Worker limit / mode',p.workers+' / '+c.mode);
  if(el('perfNow'))el('perfNow').innerHTML='<h3>Viewport</h3>'+render+'<h3>System</h3>'+host;
}
export function showJobs(s:Status,act:Call) {
  panel('Background jobs',hint('Bake a local test texture to verify worker throughput and cancellation.')+
    '<div class="inline"><select id="bakeSize" aria-label="Texture size">'+[256,512,1024,2048].map(n=>option(String(n),n+' x '+n,n===512)).join('')+'</select>'+
    button('bake','Bake checker','primary')+'</div><div id="jobRows"></div>','jobs');
  click('bake',async()=>{await act('submit_job',{kind:'bake_checker',size:number('bakeSize'),priority:'background'});});
  refreshJobs(s,act);
}
export function refreshJobs(s:Status,act:Call) {
  if(!el('jobRows'))return;
  const jobs=s.compute.jobs;
  el('jobRows').innerHTML=jobs.length?jobs.map((j,i)=>
    '<h3>'+esc(j.kind.replaceAll('_',' '))+' / '+esc(j.state)+'</h3><progress max="1" value="'+Number(j.progress)+'"></progress>'+
    '<div class="bar"><span>'+esc(j.cached?j.cached+' cache':j.backend)+(j.size?' / '+fmt(j.size)+' px':'')+' / '+fmt(j.elapsedMs)+' ms</span>'+
    (['running','queued'].includes(j.state)?button('job'+i,'Cancel','delete'):j.state==='completed'?button('job'+i,'Get result'):'')+'</div>'+
    (j.error?hint(String(j.error)):'')).join(''):hint('No jobs in this session.');
  jobs.forEach((j,i)=>{
    if(!el('job'+i))return;
    click('job'+i,async()=>{
      if(j.state==='completed'){
        const result=await act('job_result',{id:j.id}) as {mime?:string;base64?:string};
        if(result.mime==='image/png'&&result.base64)download('Checker.png','data:image/png;base64,'+result.base64);
        else describe('Job result',result);
      }else await act('cancel_job',{id:j.id});
    });
  });
}
