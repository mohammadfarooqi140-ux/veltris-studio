/** P05 public motion API. Emits only standard native scene and clip data. */
import type {Clip,Key,Track,V} from '../animation/runtime';
import type {Command} from '../animation/marin';
import {harbour05 as site} from '../world05/contract';
import {motionSolver,type Actor05} from './solve';
import {durations,type Action05,type PoseOptions} from './actions';
import {mix} from './curves';
import {Forms} from '../examples/forms.mjs';
/** Non-degenerate local chart on all six faces, with the same eight
 * corners and extent as a primitive box. Opposite sides share UV space;
 * this is a repeating paint chart, not an atlas. */
export function boardMesh(size:V){
  if(size.length!==3||size.some(s=>!Number.isFinite(s)||s<=0))throw RangeError('Board extents must be finite and positive')
  const box=new Forms().box([0,0,0],size);
  const uvs=box.vertices.map(([x,y,z]:number[])=>[
    .5+.74*x/size[0]+.21*z/size[2],.5+.74*y/size[1]+.21*z/size[2]
  ]);
  return {vertices:box.vertices,faces:box.faces,uvs};
}
export {motionSolver,type Actor05} from './solve';
export {durations,type Action05,type PoseOptions} from './actions';
export {curve} from './curves';
export type BakeOptions=PoseOptions & {fps?:number; precision?:number};
const quant=(n:number)=>Math.round(n*1e5)/1e5;
/** Iterative bounded-error reduction. Every omitted dense sample is compared
 * to the linear segment which replaces it, not just the previous sample. */
function compact(seq:Key[],eps:number):Key[]{
  const keep=new Uint8Array(seq.length);keep[0]=keep[seq.length-1]=1;
  const spans=[[0,seq.length-1]];
  while(spans.length){
    const [left,right]=spans.pop()!;
    const a=seq[left],b=seq[right];
    let err=eps,split=0;
    for(let i=left+1;i<right;i++){
      const c=seq[i],x=(c.time-a.time)/(b.time-a.time);
      for(let j=0;j<3;j++){
        const e=Math.abs(c.value[j]-mix(a.value[j],b.value[j],x));
        if(e>err){err=e;split=i}
      }
    }
    if(split){keep[split]=1;spans.push([left,split],[split,right])}
  }
  return seq.filter((_,i)=>keep[i]);
}
export function bakeMotion(actor:Actor05,action:Action05,options:BakeOptions={}):Clip{
  const fps=options.fps??60,eps=options.precision??.00027;
  if(!Number.isInteger(fps)||fps<12||fps>60||!Number.isFinite(eps)||eps<0||eps>.003)
    throw RangeError('Expected 12..60 fps and tolerance 0..0.003');
  if(!Object.hasOwn(durations,action))throw RangeError('Unknown action');
  const duration=durations[action], count=Math.ceil(fps*duration);
  const evaluate=motionSolver(actor,action,options);
  const tracks=new Map<string,Track>();
  for(let i=0;i<=count;i++){
    const time=quant(i*duration/count);
    const {channels,legMiss,handMiss}=evaluate(time);
    if(Math.max(legMiss,handMiss)>.001)throw RangeError('Unreachable contact at '+time+' s; adjust stage or body');
    for(const [id,value] of Object.entries(channels)){
      const [target,channel]=id.split(':');
      if(!tracks.has(id))tracks.set(id,{target,channel:channel as Track['channel'],interpolation:'linear',keys:[]});
      tracks.get(id)!.keys.push({time,value:value.map(quant) as V});
    }
  }
  for(const track of tracks.values())track.keys=compact(track.keys,eps);
  return {id:'p05_'+action,name:'Harbour / '+action,duration,loop:['idle','look'].includes(action),
    tracks:[...tracks.values()]};
}
/** A native hierarchy: built-up timbers remain editable. The animated parcel
 * is a root-level transform, deliberately not parented to either wrist. */
export function deliveryProps():Command[]{
  const commands:Command[]=[];
  function push(op:string,args:Record<string,unknown>){commands.push({op,args})}
  function mat(id:string,name:string,rgb:V,roughness=.76,metallic=0){
    push('upsert_material',{id:'p05_'+id,name,base_color:[...rgb,1],roughness,metallic});
  }
  mat('cedar','Planed cedar',[.39,.192,.077]);
  mat('oak','Old oak',[.192,.079,.034]);
  mat('leather','Tarred leather',[.054,.032,.025],.52);
  mat('copper','Bronze studs',[.48,.29,.092],.42,.57);
  mat('pine','Pale pinewood',[.65,.387,.165]);
  mat('seal','Shipping mark',[.55,.062,.035]);
  const {cargo:p,action}=site;
  const center=(p.to[0]+p.from[0])/2;
  function box(parent_id:string,key:string,position:V,size:V,mat:string,rotation:V=[0,0,0]){
    const id=parent_id+'.'+key;
    push('create_mesh',{id,mesh_id:'mesh.'+id,parent_id,position,...boardMesh(size),
      material_id:'p05_'+mat,...(rotation.some(x=>x!==0)?{rotation}:{})});
  }
  push('create_object',{id:p.table,name:'Quayside sorting trestle',kind:'group',position:[center,0,p.from[2]+.032]});
  for(let i=0;i<3;i++)
    box(p.table,'top'+i,[0,p.tableTop-.029,(i-1)*.13],[1.87,.058,.128],i===1?'oak':'cedar');
  for(const i of [-1,1]){
    box(p.table,'rail'+i,[0,p.tableTop-.101,i*.124],[1.66,.085,.05],'oak');
    for(const j of [-1,1])box(p.table,'leg'+i+'_'+j,[i*.793,(p.tableTop-.058)/2,j*.123],[.086,p.tableTop-.058,.086],'cedar');
    box(p.table,'rung'+i,[i*.793,.163,0],[.059,.068,.25],'oak');
  }
  push('create_object',{id:p.id,name:'Packet of print blocks',kind:'group',position:[...p.from]});
  box(p.id,'case',[0,0,0],[.40,.34,.304],'pine');
  for(const i of [-1,1]){
    for(const j of [-1,1]){
      box(p.id,'band'+i+'_'+j,[.12*i,0,.156*j],[.032,.335,.008],'leather');
      for(const k of [-1,1])
        box(p.id,'rivet'+i+'_'+j+'_'+k,[.12*i,.123*k,.161*j],[.014,.012,.004],'copper');
    }
    box(p.id,'binding'+i,[.12*i,.1715,0],[.032,.003,.316],'leather');
    box(p.id,'stamp'+i,[0,.02,.155*i],[.085,.087,.006],'seal');
    box(p.id,'stampbar'+i,[0,.019,.159*i],[.018,.056,.003],'pine');
  }
  push('create_camera',{id:action.camera,name:'Harbour / shoulder dolly',position:[2.29,1.52,.2],target:[-.59,.94,-1.5],fov:44});
  return commands;
}
export function harbourMotion(actor:Actor05,options:BakeOptions={}){
  return {commands:deliveryProps(),clip:bakeMotion(actor,'delivery',options)};
}
