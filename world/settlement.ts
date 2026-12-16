/** A second asset, independent of the Marseille document. Deterministic native
 * command synthesis, not an image or an opaque runtime-only construction. */
import {Forms,rand,TAU} from '../examples/forms.mjs';
import type {Edit} from './harbour';
type Surface=InstanceType<typeof Forms>;
export type Village={houses?:number;seed?:number;trees?:number};
const palette={
  chalk:[.92,.777,.551],mist:[.699,.769,.707],peach:[.839,.472,.313],
  stone:[.51,.447,.33],terracotta:[.664,.223,.106],shutters:[.041,.198,.185],
  pane:[.066,.145,.189],oak:[.276,.128,.068],pine:[.117,.301,.152],
  thyme:[.278,.447,.217],water:[.036,.341,.405],iron:[.087,.086,.092]
};
const c='anse';
const integer=(n:number,lo:number,hi:number)=>{
 if(!Number.isSafeInteger(n)||n<lo||n>hi)throw Error('Expected integer in '+lo+'..'+hi);
 return n;
};
export function settlementCommands(params:Village={}):Edit[]{
 if(!params||Object.keys(params).some(k=>!['houses','seed','trees'].includes(k)))throw Error('Unknown settlement parameter');
 const houses=integer(params.houses??3,1,5),seed=integer(params.seed??1847,0,0xffffffff),trees=integer(params.trees??5,0,8);
 const half=houses*2.61+2.9,commands:Edit[]=[],data=new Set<string>();
 const push=(op:string,args:Record<string,unknown>)=>commands.push({op,args});
 const group=(id:string,name:string,position:number[],meta:Record<string,unknown>,parent_id=c)=>
    push('create_object',{id,name,position,kind:'group',metadata:{generator:'anse/1',...meta},...(id===c?{}:{parent_id})});
 const component=(host:string,part:string,material:keyof typeof palette,label:string,key:string,make:()=>Surface)=>{
    const id=host+'.'+part,mesh_id='mesh.anse.'+key;
    const args={id,name:label,material_id:'anse.'+material,mesh_id,parent_id:host};
    if(data.has(key)){push('create_object',{...args,kind:'mesh'});return;}
    const {vertices,faces,uvs}=make();
    push('create_mesh',{...args,vertices,faces,uvs});data.add(key);
 };
 for(const [id,rgb] of Object.entries(palette))push('create_material',{id:'anse.'+id,name:'Anse / '+id,base_color:[...rgb,1],
   roughness:id==='water'?.27:id==='pane'?.18:.79,metallic:id==='iron'?.68:0});
 group(c,'Anse des Pins',[0,0,0],{houses,seed,trees,half});
 component(c,'quay','stone','Limestone seawall','quay',()=>{
    const g=new Forms().box([0,-.76,-2.4],[half*2,1.52,11.2],.041);
    for(let j=0;j<houses*2+3;j++)g.box([((j+.5)/(houses*2+3)-.5)*half*2,-.292,3.225],
      [half*2/(houses*2+3)-.015,.57,.27],.021);
    return g;
 });
 component(c,'lane','chalk','Quayside lane / scored paving','lane',()=>{
    const g=new Forms(),n=houses*4+5;
    for(let row=0;row<3;row++)for(let j=0;j<n;j++)g.box([((j+.5)/n-.5)*half*2,.011,.53+.84*row],
      [half*2/n-.022,.022,.82]);
    return g;
 });
 component(c,'water','water','Rippling inlet','sea',()=>new Forms().sheet(40,20,
  (u:number,v:number)=>[(u-.5)*(half*2+11),-.76+.025*Math.sin(14*u+48*v)+.02*Math.cos(19*u-37*v),3.2+18*v],[0,-.8,0]));
 component(c,'limestone','mist','Layered coastal headland','cape',()=>{
    const g=new Forms();
    for(const sign of [-1,1])g.sheet(10,20,(u:number,v:number)=>[sign*(half+4*u+Math.max(0,v-.56)*3),
        -.12+u*(3.8-v*4.2)+.17*Math.sin(v*41+seed*.0001)+.19*Math.cos(u*22-v*15)-Math.max(0,v-.73)*4,-10+24*v],[0,-2.5,0]);
    return g.sheet(27,8,(u:number,v:number)=>[(u-.5)*(half*2+8),.125+v*(4.81+1.27*Math.sin(15*u+seed)+.47*Math.cos(41*u)),-8-8*v],[0,-3.2,0]);
 });
 component(c,'pier','oak','Narrow oak landing and rubbing posts','pier',()=>{
   const g=new Forms();
   for(let k=0;k<17;k++)g.box([1.28,.003,3.52+.27*k],[1.54,.091,.255],.012);
   for(const x of [.63,1.93]) {
     g.box([x,-.113,5.71],[.12,.161,4.64]);
     for(const z of [3.86,5.7,7.54])g.beam([x,-1.46,z],[x,.374,z],.094,10);
   }
   return g;
 });
 component(c,'iron','iron','Quay bollards','bits',()=>{
   const g=new Forms();
   for(const fraction of [-.79,-.34,.45,.81]){
     const x=fraction*half;
     g.beam([x,.012,2.84],[x,.47,2.84],.132,10,.098);
     for(const h of [.012,.411])g.beam([x,h,2.84],[x,h+.066,2.84],.172,10);
   } return g;
 });
 const colours=['chalk','peach','mist'] as const;
 for(let i=0;i<houses;i++){
   const id='anse.house.'+i,random=rand((seed+Math.imul(i,1013))>>>0);
   const tint=colours[(i+Math.floor(random()*2))%3],lantern=random()>.42;
   group(id,'Maison '+(i+1),[(i-(houses-1)*.5)*5.22,0,-.248],{tint,lantern,slot:i});
   // Storeys are real shells, not closed boxes. A cutaway can hide only
   // the street facade to inspect the staircase, mezzanine and workbench.
   component(id,'shell',tint,'Bearing walls','shell',()=>{
     const g=new Forms().box([0,2.88,-5.17],[4.93,5.76,.18]);
     for(const x of [-2.39,2.39])g.box([x,2.88,-2.52],[.17,5.76,5.04]);
     return g;
   });
   component(id,'front',tint,'Street facade with recessed doorway','front',()=>{
     const g=new Forms().box([0,3.98,-.09],[4.6,3.56,.18]);
     for(const x of [-1.47,1.47])g.box([x,1.1,-.09],[1.66,2.2,.18]);
     return g;
   });
   component(id,'floor','oak','Mezzanine / open stairwell','floor',()=>new Forms()
     .box([-.538,2.821,-2.623],[3.48,.16,4.88])
     .box([1.745,2.821,-4.6445],[1.063,.16,.837]));
   component(id,'steps','oak','Fifteen-riser staircase with rail','stair',()=>{
     const g=new Forms();
     for(let j=0;j<15;j++){
       const y=(j+1)*2.901/15,z=-.415-j*.263;
       g.box([1.754,y-.041,z],[1.043,.082,.26],.008);
       if(j%2===0)g.beam([1.31,y,z],[1.31,y+.746,z],.029);
     }
     for(const x of [1.346,2.094])g.beam([x,.04,-.415],[x,2.854,-4.294],.076,6);
     return g.beam([1.31,.93,-.415],[1.31,3.656,-4.097],.049);
   });
   component(id,'table','oak','Joinery bench','table',()=>{
     const g=new Forms().box([-.99,.82,-2.15],[1.92,.091,.97],.021);
     for(const x of [-1.84,-.15])for(const z of [-2.54,-1.745])g.box([x,.389,z],[.121,.778,.119]);
     return g;
   });
   component(id,'windows','pane','Arched first storey windows','windows',()=>new Forms()
      .arch(-1.142,3.35,.002,.911,1.896,.047).arch(1.142,3.35,.002,.911,1.896,.047));
   component(id,'shutters','shutters','Panelled casements','shutters',()=>{
     const g=new Forms();
     for(const x of [-1.142,1.142])for(const sign of [-1,1]){
       g.box([x+sign*.726,4.034,.051],[.453,1.368,.089],.018);
       for(let k=0;k<5;k++)g.box([x+sign*.726,3.517+k*.259,.114],[.406,.092,.035]);
     }
     return g;
   });
   component(id,'trim','chalk','Cornice and glazing bars','trim',()=>{
     const g=new Forms().box([0,5.735,-2.63],[5.113,.193,5.48],.029);
     for(const x of [-1.142,1.142])g.box([x,3.287,.083],[1.226,.128,.297],.018)
       .box([x,4.263,.084],[.061,1.829,.061]).box([x,4.631,.084],[.913,.053,.061]);
     return g;
   });
   component(id,'roof','terracotta','Two-pitch pan tiles','roof',()=>{
     const g=new Forms();
     for(const s of [1,-1])g.sheet(34,4,(u:number,v:number)=>[(u-.5)*5.172,
       6.926-1.031*v+.051*Math.cos(17*TAU*u),-2.63+s*(.021+2.814*v)],[0,-.117,0]);
     return g.beam([-2.592,6.923,-2.63],[2.592,6.923,-2.63],.139,10);
   });
   if(lantern)component(id,'awning','terracotta','Recessed portico','awning',()=>{
     const g=new Forms().box([0,2.359,.421],[2.188,.119,.869],.021);
     for(const x of [-.881,.881])g.beam([x,.015,.716],[x,2.319,.716],.085);
     return g;
   });
 }
 for(let i=0;i<trees;i++){
   const id='anse.tree.'+i,r=rand((seed+Math.imul(i,6919))>>>0),side=i%2?1:-1;
   const h=2.2+1.01*r(),lean=.38*(r()-.5);
   group(id,'Umbrella pine '+(i+1),[side*(half-1.192),0,-.796-Math.floor(i/2)*2.034],{h,lean,slot:i});
   component(id,'trunk','oak','Pine trunk and branches','trunk.'+i,()=>{
     const g=new Forms().beam([0,0,0],[lean,h,0],.135,7,.068);
     for(const d of [-1,1])g.beam([lean*.74,h*.748,0],[lean+d*.61,h*.948,d*.327],.051,6,.026);
     return g;
   });
   component(id,'needles',i%3?'pine':'thyme','Crown','leaves.'+i,()=>{
     const g=new Forms();
     for(const d of [-1,0,1]){
       const z=d*.337,x=lean+d*.559,y=h+(d?-.099:.154);
       g.loft([[.27,-.21],[.641,.067],[.481,.276],[.179,.417]].map(([radius,dy])=>
        Array.from({length:9},(_,k)=>[x+radius*Math.cos(TAU*k/9),y+dy,z+radius*Math.sin(TAU*k/9)])));
     }
     return g;
   });
 }
 push('create_camera',{id:'anse.view',name:'View from the inlet',position:[half*.513,6.924,half*1.763],metadata:{target:[0,2.423,0],fov:44,near:.06,far:250,active:true}});
 push('create_camera',{id:'anse.stair',name:'Carpentry loft',position:[(1-houses)*2.61+.35,1.7,-.53],metadata:{target:[(1-houses)*2.61+.6,1.522,-3.744],fov:72,near:.05,far:90}});
 push('create_light',{id:'anse.sun',name:'Morning sun',position:[-17,24,23],metadata:{target:[0,0,0],type:'directional',color:[1,.93,.86],intensity:2.249}});
 return commands;
}
