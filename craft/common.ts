import type {Animation, Clip, V} from '../animation/runtime';
import type {Scene} from '../app/contracts';
export type Row=Record<string,unknown>;
export function valid(test:unknown,message:string):asserts test {
  if(!test) throw new RangeError('craft: '+message);
}
export function fields(value:unknown,list:string):asserts value is Row {
  valid(!!value && typeof value==='object' && !Array.isArray(value) &&
    Object.getPrototypeOf(value)===Object.prototype,'expected plain JSON record');
  const allowed=list.split(' ');
  for(const k of Object.keys(value)) valid(allowed.includes(k),'unexpected key '+k);
}
export function num(n:number,low:number,high:number,name:string){
  valid(Number.isFinite(n)&&n>=low&&n<=high,name+' must be in '+low+'..'+high);return n;
}
export function integer(n:number,low:number,high:number,name:string){
  valid(Number.isSafeInteger(n),name+' must be an integer');return num(n,low,high,name);
}
export function vec(v:V,name:string,limit=1e4):V{
  valid(Array.isArray(v)&&v.length===3&&v.every(x=>Number.isFinite(x)&&Math.abs(x)<=limit),'invalid '+name+' vector');
  return [...v];
}
export function identifier(id:string){
  valid(typeof id==='string'&&/^[A-Za-z0-9_.:-]{1,96}$/.test(id)&&!['__proto__','constructor','prototype'].includes(id),'expected stable ID');
  return id;
}
export function label(name:string){
  valid(typeof name==='string'&&name.trim().length>0&&!/[\x00-\x1f\x7f]/.test(name)&&Buffer.byteLength(name)<=128,'invalid display name');
  return name;
}
export const round=(n:number)=>Math.round(n*1e8)/1e8;
export const bounded=(n:number)=>Math.max(0,Math.min(1,n));
export function timeline(scene:Scene,clip:Clip,replace=false,rig?:Animation['rigs'][number]):Animation {
  valid(typeof replace==='boolean','replace must be boolean');
  const old=scene.metadata.animation as Animation|undefined;
  const clips=old?.clips.slice()??[];
  const i=clips.findIndex(c=>c.id===clip.id);
  if(i>=0){valid(replace,'clip already exists; set replace:true to revise it');clips[i]=clip}
  else clips.push(clip);
  const rigs=old?.rigs.slice()??[];
  if(rig)rigs.push(rig);
  const out:Animation={version:1,active:clip.id,rigs,clips};
  checkBudget(out);
  return out;
}
export function checkBudget(a:Animation){
  let keys=0;
  for(const c of a.clips){
    valid(c.tracks.length>0&&c.tracks.length<=512,'clip needs 1..512 tracks');
    for(const t of c.tracks)keys+=t.keys.length;
  }
  valid(a.rigs.length<=16&&a.clips.length<=64&&keys<=24000&&Buffer.byteLength(JSON.stringify(a))<=1572864,
    'native animation budget exceeded; reduce sample rate, parts or duration');
}
