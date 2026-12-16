/**
 * A small original fluted porcelain drop with a stepped metal foot and gilded finial.
 * This is an example caller, not a recipe registered inside the engine.
 */
import {randomUUID} from 'node:crypto';
import type {Args} from '../app/contracts';
import {Engine} from './engine';

const engine=new Engine();
const name='flute-'+randomUUID().slice(0,8);
let seq=0,revision:number|undefined;
async function call(op:string,args:Args={}){
  const r=await engine.run({id:++seq,op,args,expected_revision:revision});
  if(!r.ok)throw new Error(op+': '+r.error?.code+' '+r.error?.message);
  const result=r.result as Args;
  if(typeof result.revision==='number')revision=result.revision;
  return result;
}
async function main(){
  const start=await call('session_create',{name,brief:{
    request:'Make a fluted blue ceramic ornament with a brushed gold finial.',
    direction:'A bijou of the night sky. Deep glazes, restrained metal trim, repeatable ribbing.',
    components:['body','plinth','collar','finial','cap'],
    acceptance:['Keep a constant stepped footprint.','Read as a tall teardrop from the side.']
  }});
  const edit=(op:string,args:Args)=>({op,args});
  const ring=(id:string,y:number,radius:number,height:number,material_id:string)=>
    edit('create_primitive',{id,primitive:'cylinder',height,radius,segments:48,position:[0,y,0],material_id});
  await call('transaction',{name:'Foot, crown and glaze',commands:[
    edit('create_material',{id:'gold',name:'Honey gold',base_color:[0.89,0.48,0.105,1],metallic:0.76,roughness:0.3}),
    edit('create_material',{id:'blue',name:'Blue glaze',base_color:[0.025,0.20,0.48,1],metallic:0.08,roughness:0.23}),
    edit('create_material',{id:'ink',name:'Ink',base_color:[0.012,0.026,0.058,1],metallic:0.1,roughness:0.4}),
    ring('plinth',0.04,0.43,0.08,'ink'),ring('rim',0.092,0.39,0.024,'gold'),
    ring('foot',0.142,0.32,0.076,'ink'),ring('collar',0.198,0.29,0.036,'gold'),
    ring('cap',1.301,0.095,0.05,'gold'),
    edit('create_primitive',{id:'finial',primitive:'sphere',radius:0.091,segments:28,rings:16,position:[0,1.406,0],material_id:'gold'}),
  ]});
  const candidate=await call('model_compile',{id:'body',name:'Twisted porcelain',placement:{material_id:'blue'},
    recipe:{shape:'loft',
      sections:[[0.216,0.235],[0.32,0.397],[0.52,0.467],[0.73,0.42],[0.98,0.277],[1.16,0.13],[1.28,0.068]]
        .map(([y,radius])=>({center:[0,y,0],radius})),
      options:{sides:64,steps:4},modifiers:[{op:'ripple',waves:12,amplitude:0.063},{op:'twist',angle:0.68}]}
  });
  const preview=await call('candidate_preview',{token:candidate.token});
  if(preview.objects!==7)throw new Error('Expected 7 objects; not committing.');
  await call('candidate_apply',{token:candidate.token,name:'Fluted porcelain'});
  const stats=await call('validate_scene');
  const details=await call('find_objects',{query:'porcelain',limit:1});
  const inspection=await call('inspect_views',{folder:name,views:['front','isometric'],modes:['beauty','silhouette'],width:380,height:420});
  const project=await call('save_project',{name});
  const glb=await call('export_living_glb',{name,profile:'archive'});
  console.log(JSON.stringify({name,revision,baseline:start.sha256,stats,details,folder:inspection.folder,manifest:inspection.manifest,project,glb},null,2));
}
try{await main();}catch(e){console.error('Session: '+name);throw e;}finally{engine.close();}
