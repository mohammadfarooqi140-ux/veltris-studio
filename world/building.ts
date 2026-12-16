import type {Scene, Entity, Vector} from '../app/contracts';
import {Forms,rand} from '../examples/forms.mjs';

export type Edit = {op:string;args:Record<string,unknown>};
export type GuildParams = {seed?:number;windows?:number;floors?:number};
export const guild='living.guild';
type G = InstanceType<typeof Forms>;
const n=(x:number)=>Math.round(x*1e5)/1e5;
const coordinate=(i:number,count:number)=>n(((i+.5)/count-.5)*5.4);
const integer=(x:unknown,min:number,max:number):number=>{
  if(typeof x!=='number'||!Number.isInteger(x)||x<min||x>max)throw Error('Value must be an integer in '+min+'..'+max);
  return x;
};
function generated(o:Entity|undefined){
  if(!o || o.metadata.generator!=='guild/1')throw Error('Not an editable guild assembly');
  return o;
}
function plan(scene:Scene){
  const used=new Set(scene.meshes.map(m=>m.id));
  const edits:Edit[]=[];
  const push=(op:string,args:Record<string,unknown>)=>edits.push({op,args});
  const mesh=(parent_id:string,suffix:string,name:string,material_id:string,key:string,build:()=>G)=>{
    const mesh_id='mesh.living.'+key, id=parent_id+'.'+suffix;
    const args={id,name,parent_id,mesh_id,material_id};
    if(used.has(mesh_id))push('create_object',{...args,kind:'mesh'});
    else {
      const {vertices,faces,uvs}=build();
      push('create_mesh',{...args,vertices,faces,uvs});
      used.add(mesh_id);
    }
  };
  return {push,mesh,edits};
}
function bay(p:ReturnType<typeof plan>,floor:number,i:number,count:number,paint:string){
  const parent_id=guild+'.bay.'+floor+'.'+i,x=coordinate(i,count);
  p.push('create_object',{id:parent_id,parent_id:guild,kind:'group',name:'Casement '+(i+1)+' • floor '+(floor+1),
    position:[x,n(3.75+floor*2.2),0],metadata:{generator:'guild/1',floor,index:i,anchor:x}});
  p.mesh(parent_id,'glass','Arched glass','glazing','arched',()=>new Forms().arch(0,0,.012,.7,1.47,.06));
  p.mesh(parent_id,'frame','Keystone and lintel','chalk','archTrim',()=>{
    const g=new Forms().box([0,-.055,.11],[1.04,.095,.26],.015).box([0,.62,.085],[.045,1.25,.05]).box([0,.89,.084],[.71,.038,.055]);
    for(const sign of [-1,1])g.box([sign*.39,.56,.088],[.08,1.14,.165]);
    for(let j=0;j<9;j++) {
      const angles=[Math.PI*j/9+.006,Math.PI*(j+1)/9-.006];
      g.loft([.016,.152+(j===4?.04:0)].map(z=>[[.35,0],[.44,0],[.44,1],[.35,1]].map(([r,a])=>[r*Math.cos(angles[a]),1.12+r*Math.sin(angles[a]),z])));
    }
    return g;
  });
  p.mesh(parent_id,'slats','Painted wooden shutters',paint,'slats',()=>{
    const g=new Forms();
    for(const sign of [-1,1]){
      const x=.525*sign;
      g.box([x,.57,.067],[.18,1.12,.105]);
      for(let j=0;j<6;j++)g.box([x,.108+j*.175,.13],[.154,.048,.055]);
    }
    return g;
  });
}
// An infill guildhall built on the open part of the quay. Existing façade
// awnings reach to z≈-11.6. The northern edge stops short of them.
export function guildBody(scene:Scene,opts:GuildParams={}):Edit[]{
  if(!opts||Object.keys(opts).some(k=>!['seed','windows','floors'].includes(k)))throw Error('Unknown guild parameter');
  if(scene.objects.some(o=>o.id===guild)||scene.meshes.some(m=>m.id.startsWith('mesh.living.guild.')))throw Error('Guild already present');
  const seed=integer(opts.seed??1847,0,0xffffffff),windows=integer(opts.windows??3,2,4),floors=integer(opts.floors??2,1,3);
  const p=plan(scene),r=rand(seed),h=n(3.42+2.2*floors),paint=['sage','slate','shutters'][Math.floor(r()*3)];
  p.push('create_object',{id:guild,name:'Bureau des négociants • guildhall',kind:'group',position:[25,1.3285,-8.51],
    metadata:{generator:'guild/1',windows,floors,seed,paint,width:6,depth:2.68}});
  p.mesh(guild,'wall','Customs masonry','ochre','guild.wall.'+floors,()=>new Forms().box([0,h/2,-1.34],[6,h,2.68],.024));
  p.mesh(guild,'pilasters','Rusticated masonry and cornice','chalk','guild.trim.'+floors,()=>{
    const g=new Forms().box([0,h,-1.34],[6.34,.18,2.99],.023).box([0,h-.2,-1.34],[6.19,.19,2.89],.021);
    for(const sign of [-1,1]) {
      for(let j=0;j<Math.floor(h/.36);j++)g.box([2.89*sign,.18+.36*j,.029],[.265,.346,.14]);
      g.box([sign*2.48,.1,.04],[.73,.18,.16]);
    }
    return g;
  });
  p.mesh(guild,'roof','Fluted terracotta hipped roof','tile','guild.roof.'+floors,()=>{
    const g=new Forms();
    for(const s of [1,-1])g.sheet(52,4,(u:number,v:number)=>[(u-.5)*(5.72+.75*v),h+.966-.77*v+.045*Math.cos(52*Math.PI*u),-1.34+s*(.03+1.55*v)],[0,-.12,0]);
    return g.beam([-2.91,h+.97,-1.34],[2.91,h+.97,-1.34],.108,10);
  });
  p.mesh(guild,'hall','Arched timber entryways','shadow','guild.doors',()=>{
    const g=new Forms();
    for(const x of [-1.81,0,1.81])g.arch(x,.154,.004,1.44,2.31,.102);
    return g;
  });
  p.mesh(guild,'doors','Braced oak doors and panels','strake','guild.panel',()=>{
    const g=new Forms();
    for(const x of [-1.81,0,1.81]){
      for(const s of [-1,1])g.box([x+.321*s,.99,.135],[.607,1.57,.076],.016);
      for(const y of [.34,1.66])g.box([x,y,.182],[1.27,.113,.074]);
      for(let j=0;j<7;j++)g.beam([x,1.79,.126],[x+.63*Math.cos(j*Math.PI/6),1.79+.615*Math.sin(j*Math.PI/6),.126],.023,5);
    }
    return g;
  });
  p.mesh(guild,'steps','Worn limestone threshold','stone','guild.steps',()=>{
    const g=new Forms();
    for(let j=0;j<2;j++)g.box([0,.05+j*.09,.34-j*.134],[5.61,.1,.67-j*.27],.014);
    return g;
  });
  p.mesh(guild,'gallery','Terrace and corbels','stone','guild.gallery',()=>{
    const g=new Forms().box([0,3.5,.33],[5.61,.126,.82],.018);
    for(const x of [-2.39,-1.59,1.59,2.39])g.beam([x,3.016,.039],[x,3.51,.613],.076,6);
    return g;
  });
  p.mesh(guild,'rail','Galerie • wrought iron','iron','guild.rail',()=>{
    const g=new Forms();
    for(let i=0;i<24;i++)g.beam([-2.65+i*5.3/23,3.55,.69],[-2.65+i*5.3/23,4.3,.69],.019,6);
    for(const y of [3.73,4.28])g.box([0,y,.69],[5.42,.061,.058]);
    for(const s of [-1,1])g.box([s*2.67,4.28,.347],[.067,.065,.685]);
    return g;
  });
  for(let f=0;f<floors;f++)for(let i=0;i<windows;i++)bay(p,f,i,windows,paint);
  return p.edits;
}

// Reflow just the generator-owned bay roots. Keep user's child geometry,
// material edits, visibility overrides and offsets relative to authored anchors.
// Deactivated bays are hidden rather than deleted so later restoration is safe.
export function windowCommands(scene:Scene,windows:number):Edit[]{
  integer(windows,2,4);
  const byId=new Map(scene.objects.map(o=>[o.id,o]));
  const o=generated(byId.get(guild)),p=plan(scene);
  const old=integer(o.metadata.windows,2,4),floors=integer(o.metadata.floors,1,3);
  if(windows===old)throw Error('This window count is already active');
  const paint=String(o.metadata.paint);
  if(!['sage','slate','shutters'].includes(paint))throw Error('Invalid shutter preset');
  for(let f=0;f<floors;f++)for(let i=0;i<Math.max(old,windows);i++){
    const id=guild+'.bay.'+f+'.'+i,b=byId.get(id);
    if(!b){if(i<old)throw Error('Manually deleted bay requires inspection: '+id);bay(p,f,i,windows,paint);continue;}
    if(generated(b).parent_id!==guild||b.locked||b.metadata.index!==i||b.metadata.floor!==f)throw Error('Manual or locked bay: '+id);
    if(i>=windows){p.push('update_object',{id,visible:false,metadata:{restoreVisible:b.visible}});continue;}
    const anchor=coordinate(i,windows),offset=b.transform.position[0]-Number(b.metadata.anchor);
    if(!Number.isFinite(offset)||Math.abs(offset)>.055)throw Error('Manual offset may collide with adjacent casements: '+id);
    const position:Vector=[n(anchor+offset),b.transform.position[1],b.transform.position[2]];
    p.push('update_object',{id,position,metadata:{anchor},...(i>=old?{visible:b.metadata.restoreVisible!==false}:{})});
  }
  p.push('update_object',{id:guild,metadata:{windows}});
  return p.edits;
}
