import type {Vector as V, Args} from '../app/contracts';
export type Side = 'L'|'R';
export const sides: Side[]=['L','R'];
export const digits=['thumb','index','middle','ring','pinky'] as const;
export const round=(v:number)=>Math.round(v*1e6)/1e6;
export type Part={
  id:string; positions:number[]; region:string; side?:Side;
  mesh_id:string; material_id:string; faces:number[][]; uvs:number[]
};
export type CharacterCommand={op:string;args:Args};
export type Muscles={deltoid:number,pectorals:number,forearm:number,quadriceps:number,calf:number};
export type SailorOptions={
  id?:string; origin?:V; yaw?:number;
  height?:number; build?:number; identity?:number; stylization?:number;
  shoulderWidth?:number; hipWidth?:number; legRatio?:number;
  muscles?:Partial<Muscles>; facialHair?:'moustache'|'none'; footwear?:'shoes'|'bare';
};
export function resolveBody(input:SailorOptions={}){
  function bounded(k:string,v:number,min:number,max:number){
    if(!Number.isFinite(v)||v<min||v>max)throw Error('character05: '+k+' must be '+min+' to '+max);
    return v;
  }
  const id=input.id??'sailor';
  if(!/^[a-zA-Z][a-zA-Z0-9_.-]{0,28}$/.test(id))throw Error('Invalid character ID');
  const origin:V=input.origin??[0,0,0];
  if(!Array.isArray(origin)||origin.length!==3||!origin.every(Number.isFinite))throw Error('Invalid origin');
  const yaw=bounded('yaw',input.yaw??0,-6.284,6.284);
  const identity=bounded('identity',input.identity??0,-1,1);
  const build=bounded('build',input.build??0,-1,1);
  const stylization=bounded('stylization',input.stylization??0,0,1);
  const height=bounded('height',input.height??1.75,1.49,2.05);
  const shoulderWidth=bounded('shoulderWidth',input.shoulderWidth??1,.92,1.1);
  const hipWidth=bounded('hipWidth',input.hipWidth??1,.94,1.08);
  const legRatio=bounded('legRatio',input.legRatio??1,.94,1.06);
  const muscles={} as Muscles;
  for(const k of ['deltoid','pectorals','forearm','quadriceps','calf'] as const)
    muscles[k]=bounded(k,input.muscles?.[k]??0,-1,1);
  const facialHair=input.facialHair??'moustache',footwear=input.footwear??'shoes';
  if(!['moustache','none'].includes(facialHair)||!['shoes','bare'].includes(footwear))throw Error('Unknown wardrobe option');
  const measures={identity,build,stylization,height,shoulderWidth,hipWidth,legRatio,muscles,facialHair,footwear};
  const k=height/1.75,head=1+stylization*.2,hips=.946*legRatio,stack=1.75-.25*head;
  const waist=(1+build*.095)*hipWidth,shoulder=(1+build*.085+stylization*.035)*shoulderWidth;
  // A continuous stature map keeps shared landmarks coincident even as leg and face proportions change.
  const heightOf=(y:number)=>y<=.946?y*legRatio:y<1.5?hips+(y-.946)*(stack-hips)/.554:stack+(y-1.5)*head;
  const armX=(x:number)=>x+Math.sign(x)*.206*(shoulder-1);
  const point=([x,y,z]:V,region:string):V=>{
    let w=waist,d=1+.085*build;
    if(region==='neck'){w=d=(1+.055*build)*Math.sqrt(head)}
    else if(['head','eye','lid','brow','jaw','lip','upperLip','lowerLip'].includes(region))w=d=head;
    else if(['hand','arm','armRoll','thumb','index','middle','ring','pinky','clavicle'].includes(region)){
      x=armX(x); w=1;d=1+.055*build;
    }else if(['torso','spine','chest'].includes(region)){
      w=waist+(shoulder-waist)*Math.min(1,Math.max(0,(y-1.07)/.29));
    }else if(region==='boot'){x+=Math.sign(x)*.105*(waist-1);w=d=1}
    return [round(x*k*w),round(heightOf(y)*k),round(z*k*d)];
  };
  return {id,origin,yaw,measures,point,armX};
}
export type Body=ReturnType<typeof resolveBody>;
export const baseDigits = [
  // metacarpal pad x y z ; finger tip x y z ; girth
  [.271,.846,.078,.244,.786,.118,.013],
  [.281,.801,.091,.254,.722,.078,.0106],
  [.281,.794,.068,.251,.701,.052,.011],
  [.281,.794,.045,.251,.71,.026,.0101],
  [.28,.797,.024,.251,.735,.004,.0086]
];
export function landmarks(b:Body){
  const a:Record<string,V>={};
  function add(key:string,v:V,region=key){a[key]=b.point(v,region)}
  add('hips',[0,.946,0]);add('spine',[0,1.096,0]);add('chest',[0,1.273,0]);
  add('neck',[0,1.465,0]);add('head',[0,1.55,0]);add('jaw',[0,1.591,.014]);
  add('upperLip',[0,1.566,.106]);add('lowerLip',[0,1.554,.106]);
  for(const s of sides){
    const d=s==='L'?1:-1;
    function joint(name:string,x:number,y:number,z:number,region=name){add(name+s,[x*d,y,z],region)}
    joint('clavicle',.043,1.414,0);joint('arm',.206,1.426,0);joint('elbow',.263,1.125,-.018,'arm');
    joint('hand',.285,.88,.04);joint('grip',.258,.79,.065,'hand');
    joint('thigh',.094,.946,0,'leg');joint('shin',.105,.501,.021,'leg');
    joint('foot',.105,.083,0,'boot');joint('toe',.105,.028,.124,'boot');
    joint('lip',.025,1.559,.099);joint('brow',.034,1.65,.099);
    joint('eye',.033,1.627,.09);joint('lid',.033,1.627,.09);
    digits.forEach((name,i)=>{const [x,y,z,tx,ty,tz]=baseDigits[i];
      joint(name,x,y,z);joint(name+'Tip',tx,ty,tz,name)});
  }
  return a;
}
export type Sailor={
  id:string; commands:CharacterCommand[]; parts:Part[]; anchors:Record<string,V>; measures:Body['measures'];
};
export const sailorAnchors=(options:SailorOptions={})=>landmarks(resolveBody(options));
