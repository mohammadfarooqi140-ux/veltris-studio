/** A non-destructive parametric derivation of the existing hand-authored Marin.
 * No template files, face images or external model weights are required. */
import {tailor,type Command} from '../animation/marin';
import {harbourClips} from '../animation/actions';
import type {V,Track} from '../animation/runtime';
import {toLinear} from '../materials/index.mjs';
import type {Scene} from '../app/contracts';
import {valid,fields,identifier,label,vec,num,round,timeline} from './common';
export type Character={
  id:string;name?:string;origin?:V;yaw?:number;height?:number;build?:number;head?:number;
  coat?:string;skin?:string;hair?:string;expression?:'neutral'|'curious'|'surprised';
  action?:'walk'|'run'|'idle'|'reach'|'look'|'turn'
};
export function character(input:Character,scene:Scene){
  fields(input,'id name origin yaw height build head coat skin hair expression action');
  const id=identifier(input.id),origin=vec(input.origin??[0,0,0],'origin'),name=label(input.name??id);
  const yaw=num(input.yaw??0,-6.29,6.29,'yaw'),height=num(input.height??1.78,1,2.3,'height');
  const h=height/1.78,build=num(input.build??1,.72,1.4,'build'),head=num(input.head??1,.86,1.14,'head');
  const expression=input.expression??'neutral';
  valid(['neutral','curious','surprised'].includes(expression),'invalid expression');
  const {commands,rig}=tailor(origin,yaw),action=input.action??'idle';
  const clip=harbourClips().find(c=>c.id===action);valid(clip,'unknown action');
  const remap=(s:string)=>s==='marin'?id:s.startsWith('marin.')?id+s.slice(5):id+'.'+s;
  const stock=new Set([...scene.objects,...scene.meshes,...scene.materials].map(a=>a.id));
  const before=new Map<string,V>(),after=new Map<string,V>();
  const rest=(v:V,frame:string):V=>{
    const [x,y,z]=v;
    if(frame==='marin.brow'||frame==='marin.jaw')return [x*h*head,y*h*head,z*h*head];
    return [x*h,y*h,z*h*build];
  };
  // Custom geometry and weighted surfaces remain in the same bind coordinate system.
  // Head, neck, width and stature vary in mesh space instead of scaling posed bones.
  function adapt([x,y,z]:V):V{
    const f=Math.min(1,Math.max(0,(y-1.454)/.064));
    const sx=1+.45*(build-1)+(head-1-.45*(build-1))*f;
    const sz=build+(head-build)*f;
    return [round(x*h*sx),round((y+(y-1.498)*(head-1)*f)*h),round(z*h*sz)];
  }
  let vertices=0;
  for(const {op,args:a} of commands){
    const old=a.id as string;
    if(op==='create_object'){
      if(old==='marin'){
        a.name=name;a.metadata={source:'Marin v1',facing:'+X',nominalHeight:height,build,head,expression};
      }else{
        const pos=a.position as V;
        before.set(old,pos);after.set(old,rest(pos,old));
        a.position=after.get(old)!.map(round);
      }
    }
    if(op==='upsert_material'){
      const key=old.slice(7);
      if(key==='coat'||key==='skin'||key==='hair'){
        const c=input[key];
        if(c!==undefined){valid(typeof c==='string','provide hex colours');a.base_color=[...toLinear(c),1];a.name=name+' '+key}
      }
    }
    if(op==='create_mesh'){
      a.vertices=(a.vertices as V[]).map(adapt);vertices+=(a.vertices as V[]).length;
      a.metadata={skin:remap(rig.id)};
    }
    for(const k of ['id','parent_id','material_id','mesh_id'])if(typeof a[k]==='string'){
      a[k]=remap(a[k]);
      valid(!stock.has(a[k] as string),'existing character resource '+a[k]);
    }
  }
  rig.id=remap(rig.id);rig.root=id;
  for(const bone of rig.bones)bone.id=remap(bone.id);
  for(const skin of rig.skins)skin.target=remap(skin.target);
  clip.id=id+'.'+action;clip.name=label((name+' '+action).slice(0,90));
  for(const track of clip.tracks){
    const old=track.target;
    if(track.channel==='position')for(const k of track.keys)k.value=rest(k.value,old).map(round) as V;
    track.target=remap(old);
  }
  if(expression!=='neutral'){
    const wide=expression==='surprised';
    const face=(target:string,channel:'rotation'|'position',d:V,base:V)=>{
      const out:Track={target:remap(target),channel,interpolation:'smooth',keys:[]};
      for(const [at,strength] of [[0,0],[.18,.02],[.31,1],[.47,.89],[.7,.63],[.84,.1],[1,0]]){
        out.keys.push({time:round(clip.duration*at),value:base.map((b,i)=>round(b+strength*d[i])) as V});
      }
      clip.tracks=clip.tracks.filter(t=>t.target!==out.target||t.channel!==out.channel);
      clip.tracks.push(out);
    };
    face('marin.jaw','rotation',[0,0,wide?-.27:-.06],[0,0,0]);
    face('marin.brow','position',[0,(wide?.014:.009)*h*head,0],after.get('marin.brow')!);
    if(!wide)face('marin.brow','rotation',[.08,0,0],[0,0,0]);
  }
  const animation=timeline(scene,clip,false,rig);
  commands.push({op:'set_animation',args:{animation}} as Command);
  return {commands,report:{id,source:'Marin procedural tailor',action,expression,vertices,bones:rig.bones.length,
    skins:rig.skins.length,clip:clip.id,limits:'Stature and bind proportions, not arbitrary human generation. Existing wardrobe topology and hair. Nominal standing height includes cap. Check reach after proportion edits.'}};
}
