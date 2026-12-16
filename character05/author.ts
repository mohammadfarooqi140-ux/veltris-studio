import {Engine} from '../headless/engine';
import {makeSailor} from './index';
import type {Args} from '../app/contracts';
import {createHash} from 'node:crypto';
import {writeFileSync,readFileSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const root=join(import.meta.dir,'..');
const variations=process.argv.includes('--variations');
const token=Date.now().toString(36),name=(variations?'ettorecast05-':'ettore05-')+token;
const t=performance.now();
const actor=makeSailor();
const cast=variations?[
  actor,
  makeSailor({id:'variantOne',origin:[-.78,0,0],yaw:.18,identity:1,height:1.62,build:-.72,shoulderWidth:.95,
    legRatio:1.03,facialHair:'none',footwear:'bare',muscles:{calf:-.6,forearm:-.4}}),
  makeSailor({id:'variantTwo',origin:[.78,0,0],yaw:-.18,identity:-.88,height:1.88,build:.74,shoulderWidth:1.06,
    legRatio:.95,stylization:.92,muscles:{deltoid:.88,forearm:.71,calf:.89,quadriceps:.7,pectorals:.75}})
]:[actor];
const person={id:actor.id,commands:cast.flatMap(a=>a.commands),parts:cast.flatMap(a=>a.parts)},creationMs=performance.now()-t;
const draft=process.argv.includes('--draft');
const evidence=join(import.meta.dir,'evidence');
mkdirSync(evidence,{recursive:true});
let e=new Engine(),id=0;
const call=async(op:string,args:Args={},expected_revision?:number):Promise<any>=>{
  const r=await e.run({id:++id,op,args,expected_revision});
  if(!r.ok)throw Error(op+': '+JSON.stringify(r.error));
  return r.result;
};
try{
  const initial=await call('session_create',{name,brief:{request:'Create an original, life sized Mediterranean sailor with editable anatomy and period clothing.'}});
  let revision=initial.revision;
  console.log('session',name,revision);
  for(let i=0;i<person.commands.length;i+=32){
    await call('transaction',{name:'Tailor '+i,commands:person.commands.slice(i,i+32)},revision);
    revision=(await call('stats')).revision;
  }
  const stats=await call('stats'),validity=await call('validate_scene');
  console.log('native',JSON.stringify(stats).slice(0,350),JSON.stringify(validity).slice(0,250));
  const project=await call('save_project',{name},revision);
  console.log('saved',JSON.stringify(project).slice(0,350));
  const file=join(root,'projects',name+'.veltris.json');
  const digest=()=>createHash('sha256').update(readFileSync(file)).digest('hex');
  const sha=digest(),data=JSON.parse(readFileSync(file,'utf8'));
  e.close();e=new Engine();
  await call('open_project',{name});
  const reopened=await call('stats');
  assert.equal(reopened.revision,revision);assert.equal(sha,digest());
  assert.equal(reopened.objects,stats.objects);
  assert.equal(reopened.meshes,person.parts.length);
  assert.equal(reopened.valid,true);
  assert.equal(reopened.unique_triangles,person.parts.reduce((n,p)=>n+p.faces.length,0));
  assert.equal(data.objects.length,person.parts.length+cast.length);
  assert.equal(data.objects.find((p:{id:string})=>p.id===person.id).metadata.generator,'character05/1');
  console.log('reopened',JSON.stringify(reopened).slice(0,300),Object.keys(data));
  const views=[];
  for(const [suffix,settings] of (variations?[['lineup',{views:['front'],width:880,height:670}]] as const:[
    ['body',{views:['front','right','perspective'],width:430,height:680,azimuth:28,elevation:6}],
    ['head',{views:['front','detail'],width:480,height:520,focusIds:['sailor.geo.face','sailor.geo.chin','sailor.geo.berretto'],azimuth:25,elevation:5}]
  ] as const)){
    const started=performance.now();
    const result=await call('inspect_views',{folder:name+'-'+suffix,...settings,modes:['beauty'],lighting:'studio',quality:draft?'draft':'final'});
    const record={settings,folder:result.folder,duration:(performance.now()-started)/1000};
    console.log('inspection',JSON.stringify(record));views.push(record);
  }
  const measures={variations,name,sha,revision,stats,validity,reopened,views,creationMs,draft,peakRSS:process.resourceUsage().maxRSS,
    vertices:person.parts.reduce((n,p)=>n+p.positions.length/3,0),triangles:person.parts.reduce((n,p)=>n+p.faces.length,0),
    commands:person.commands.length,commandBytes:Buffer.byteLength(JSON.stringify(person.commands)),
    projectBytes:project.bytes,elapsedMs:performance.now()-t};
  writeFileSync(join(evidence,name+'.json'),JSON.stringify(measures,null,2));
}finally{e.close()}
