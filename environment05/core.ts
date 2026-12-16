/** Port Sainte-Aube, c. 1860. Metres, right-handed Y-up. Native command plans only. */
import {Forms,rand,TAU} from '../examples/forms.mjs';
import type {Args,Vector} from '../app/contracts';
export {Forms,rand,TAU};
export type Edit={op:string;args:Args};
export type V=Vector;
export type Geometry=InstanceType<typeof Forms>;
export const palette={
  lime:[.883,.768,.581],honey:[.834,.517,.221],coral:[.745,.337,.193],celadon:[.492,.653,.58],
  limestone:[.61,.56,.46],chalk:[.934,.87,.718],brine:[.382,.359,.301],slate:[.173,.235,.243],
  ochre:[.667,.259,.112],sienna:[.469,.111,.052],clay:[.819,.347,.149],iron:[.052,.082,.086],
  umber:[.177,.072,.035],oak:[.393,.18,.076],teak:[.547,.307,.141],tar:[.027,.049,.066],
  wine:[.442,.05,.034],marine:[.022,.203,.212],blue:[.037,.134,.221],glass:[.04,.112,.154],
  amber:[.914,.552,.173],linen:[.97,.832,.576],pine:[.05,.173,.11],sage:[.206,.322,.159],
  olive:[.426,.498,.181],near:[.249,.397,.399],far:[.412,.562,.604],foam:[.53,.801,.76],sea:[.026,.203,.246]
} as const;
export type Tint=keyof typeof palette;
export interface District {
  seed?:number;detail?:'eco'|'full';dynamicSea?:boolean;weather?:'clear'|'haze'|'overcast';hour?:number;
  /** Number of 4.8 m bays to include along the waterfront. */
  bays?:number;houses?:'arcade'|'merchant'|'mixed';vegetation?:boolean;
}
export function settings(input:District):Required<District>{
 const p={seed:1861,detail:'eco',dynamicSea:false,weather:'clear',hour:15,bays:3,houses:'mixed',vegetation:true,...input} as Required<District>;
 if(!input||Object.keys(p).length!==8||!(Number.isSafeInteger(p.seed)&&p.seed>=0&&p.seed<=0xffffffff)
  ||!['clear','haze','overcast'].includes(p.weather)||!Number.isFinite(p.hour)||p.hour<6||p.hour>18
  ||!Number.isSafeInteger(p.bays)||p.bays<1||p.bays>5||!['eco','full'].includes(p.detail)
  ||!['merchant','arcade','mixed'].includes(p.houses)||typeof p.vegetation!=='boolean'||typeof p.dynamicSea!=='boolean')
   throw RangeError('Unexpected district parameter, invalid seed, daylight hour (6..18) or bays (1..5)');
 return p;
}
export class Port {
 readonly commands:Edit[]=[];private made=new Set<string>();private paints=new Set<string>();
 readonly p:Required<District>;readonly fine:boolean;
 constructor(input:District={}){this.p=settings(input);this.fine=this.p.detail==='full'}
 add(op:string,args:Args){this.commands.push({op,args})}
 group(id:string,name:string,position:V=[0,0,0],yaw=0,metadata:Args={},parent_id?:string){
   this.add('create_object',{kind:'group',id,name,position,rotation:[0,yaw,0],metadata:{author:'sainte-aube/1',...metadata},...(parent_id?{parent_id}:{})});return id
 }
 color(t:Tint){
   const id='p05_env_'+t;
   if(!this.paints.has(t)){
    const m=this.p.weather==='overcast'?.20:this.p.weather==='haze'?.34:0;
    const haze=t==='far'?m:t==='near'?m*.57:0;
    const base=palette[t].map((x,i)=>x*(1-haze)+[.79,.806,.773][i]*haze);
    this.add('create_material',{id,name:'Port / '+t,base_color:[...base,1],
     metallic:t==='iron'?.68:t==='amber'?.42:0,roughness:t==='glass'?.18:t==='sea'?.3:t==='iron'?.45:.81});
    this.paints.add(t);
   }
   return id
 }
 piece(host:string,part:string,name:string,t:Tint,make:()=>Geometry,key?:string,position?:V){
   const id=host+'_'+part,mesh_id='geo_'+(key?'p05_'+key:id),material_id=this.color(t);
   const args={id,name,material_id,mesh_id,parent_id:host,...(position?{position}:{})};
   if(this.made.has(mesh_id)){this.add('create_object',{...args,kind:'mesh'});return}
   const {vertices,faces,uvs}=make();
   if(!vertices.length)throw Error('Empty component '+id);
   this.made.add(mesh_id);this.add('create_mesh',{...args,vertices,faces,uvs});
 }
}
