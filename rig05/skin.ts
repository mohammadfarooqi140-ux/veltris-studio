/** Region-aware automatic binding. Smooth roll-off across anatomical sections,
 * using identical spatial fields at garment overlaps. No mesh-id lookup table. */
import type {Skin,V} from '../animation/runtime';
import {skeleton,nativeBones,check,unit,digits,sub,validV,type Actor,type Skeleton,type Zone,type Part,type Anatomy} from './model';
export type Paint=[string,number][];
const smooth=(lo:number,hi:number,v:number)=>{const u=unit((v-lo)/(hi-lo));return u*u*(3-2*u)};
const pair=(a:string,b:string,u:number):Paint=>[[a,1-u],[b,u]];
const one=(a:string):Paint=>[[a,1]];
function project(v:V,a:V,b:V){
  const d=sub(b,a),p=sub(v,a);
  return p.reduce((sum,q,i)=>sum+q*d[i],0)/d.reduce((sum,q)=>sum+q*q,0);
}
/** Select a normalized, quantized top four. Largest remainder prevents drift. */
export function pack(s:Skeleton,p:Paint){
  const sum=new Map<number,number>();
  for(const [name,w] of p){
    const i=s.index.get(name);
    check(i!==undefined&&Number.isFinite(w)&&w>=0,'invalid influence '+name);
    if(w>0)sum.set(i,(sum.get(i)??0)+w);
  }
  const rows=[...sum].sort((u,v)=>v[1]-u[1]||u[0]-v[0]).slice(0,4);
  const den=rows.reduce((n,r)=>n+r[1],0);
  check(den>0&&Number.isFinite(den),'zero or invalid weight total');
  const joints=[0,0,0,0],weights=[0,0,0,0],scaled=rows.map(([,w])=>w/den*10000);
  let remainder=10000;
  scaled.forEach((w,i)=>{weights[i]=Math.floor(w);remainder-=weights[i]});
  const order=scaled.map((_,i)=>i).sort((a,b)=>(scaled[b]-weights[b])-(scaled[a]-weights[a]));
  for(let i=0;i<remainder;i++)weights[order[i]]++;
  rows.forEach(([j],i)=>{if(weights[i])joints[i]=j;weights[i]/=10000});
  return {joints,weights};
}
export function weightAt(s:Skeleton,z:Zone,v:V):Paint{
  const a=s.anchors,r=z.region,b=z.side,d=(n:string)=>n+b;
  const [x,y,depth]=v;
  const h=a.hips[1]/.946;
  const cheek=x>=0?'L':'R',lip=a['lip'+cheek],k=a.eyeL[0]/.033;
  const upper=a.upperLip[1], lower=a.lowerLip[1];
  if(r==='head'){
    // Skin only anterior lower chin to the mandible. Keep nostrils and skull stationary.
    const chin=smooth(upper,lower-.026*k,y)*smooth(.023*k,.073*k,depth);
    const w=unit(1-Math.hypot((Math.abs(x)-Math.abs(lip[0]))/(.032*k),(y-lip[1])/(.028*k),(depth-lip[2])/(.025*k)));
    return [['head',(1-chin)*(1-w)],['jaw',chin*(1-w)],['lip'+cheek,w]];
  }
  if(r==='neck')return y<=a.neck[1]?pair('chest','neck',smooth(a.neck[1]-.046*h,a.neck[1],y)):pair('neck','head',smooth(a.neck[1],a.head[1]+.012*h,y));
  if(r==='upperLip'||r==='lowerLip'||r==='lip'){
    const corner=smooth(.003*k,.025*k,Math.abs(x));
    return pair(r==='lip'?(y<(upper+lower)*.5?'lowerLip':'upperLip'):r,'lip'+cheek,corner);
  }
  if(r==='jaw')return one('jaw');
  if(r==='torso'){
    const u=(a.chest[1]-a.spine[1])/.177;
    if(y<a.spine[1])return pair('hips','spine',smooth(a.hips[1]+.042*u,a.spine[1],y));
    if(y<a.chest[1])return pair('spine','chest',smooth(a.spine[1],a.chest[1],y));
    return pair('chest','clavicle'+cheek,smooth(a.chest[1],a.armL[1],y)*smooth(.08,.19,Math.abs(x)));
  }
  if(r==='pelvis')return one('hips');
  if(r==='sash')return one('hips');
  if(r==='drape')return one('drape');
  check(b==='L'||b==='R','missing side on '+r);
  if(r==='eye'||r==='lid'||r==='brow')return one(d(r));
  if(digits.some(n=>n===r)){
    const u=project(v,a[d(r)],a[d(r+'Tip')]);
    if(u<.24)return pair(d('hand'),d(r),smooth(-.05,.21,u));
    if(u<.6||r==='thumb')return pair(d(r),d(r+'Mid'),smooth(.29,r==='thumb'?.73:.57,u));
    return pair(d(r+'Mid'),d(r+'End'),smooth(.60,.87,u));
  }
  // The turned hem is a folded band, thicker and substantially stiffer
  // than the sleeve. A varying radial elbow weight folded the roll inside
  // itself under load. Share one blend across the entire bound section.
  if(r==='armRoll')return pair(d('arm'),d('armFold'),.62);
  if(r==='hand')return one(d('hand'));
  if(r==='boot')return pair(d('foot'),d('toe'),smooth(a[d('toe')][2]-.02*h,a[d('toe')][2]+.045*h,depth));
  check(r==='arm'||r==='leg','unrecognized region '+r);
  const arm=r==='arm',u=d(arm?'arm':'thigh'),m=d(arm?'elbow':'shin'),e=d(arm?'hand':'foot');
  const top=a[u],mid=a[m],end=a[e],l=top[1]-mid[1],lowerLength=mid[1]-end[1];
  const t=(top[1]-y)/l;
  if(t<.34){
    if(arm){
      // A wide chest-to-sleeve blend buckled the top of a raised arm.
      // Treat the sleeve head as a set-in cap carried by the humerus,
      // with only a shallow roll back to the collar at the inner seam.
      const seam=1-smooth(.64,1.15,Math.abs(x/top[0]));
      const cap=1-(.045+.065*seam)*(1-smooth(-.06,.30,t));
      return [[u,cap],[d('clavicle'),(1-cap)*.88],['chest',(1-cap)*.12]];
    }
    return pair('hips',u,smooth(-.04,.245,t));
  }
  const p=(mid[1]-y)/lowerLength;
  if(p>.32){
    if(!arm)return pair(m,e,smooth(.80,1.015,p));
    const wrist=smooth(.83,1.04,p),twist=smooth(.32,.93,p);
    return [[m,(1-wrist)*(1-twist)],[d('twist'),(1-wrist)*twist],[e,wrist]];
  }
  const mix=smooth(-.235,.235,p);
  // A moving half-angle support bone carries the actual cross-section.
  // This avoids the radius collapse of a simple linear hinge at high flexion.
  const outer=(arm?-1:1)*(depth-mid[2]);
  const radius=arm?.052:.073;
  const support=.97*(1-smooth(.022+.094*smooth(0,radius*h,outer),.264,Math.abs(p)));
  return [[u,(1-mix)*(1-support)],[m,mix*(1-support)],[d(arm?'armFold':'kneeFold'),support]];
}
export function skinPart(s:Skeleton,part:Part,override?:Map<number,Paint>):Skin{
  const {positions:p,regions}=part,skin:Skin={target:part.id,joints:[],weights:[]};
  check(p.length>0&&p.length%3===0,'malformed part '+part.id);
  let next=0;
  const loose=part.region==='sash'&&p.some((v,i)=>i%3===1&&v<s.anchors.hips[1]*.94);
  for(const region of regions??[{...part,region:loose?'drape':part.region,start:0,count:p.length/3}]){
    check(region.start===next&&Number.isInteger(region.count)&&region.count>0&&(next+region.count)*3<=p.length,'invalid part region range');
    next+=region.count;
    for(let i=region.start;i<next;i++){
      const v=p.slice(3*i,3*i+3) as V;
      check(validV(v),'invalid vertex '+part.id);
      const {joints,weights}=pack(s,override?.get(i)??weightAt(s,region,v));
      skin.joints.push(...joints);skin.weights.push(...weights);
    }
  }
  check(next*3===p.length,'part coverage');
  if(override)for(const key of override.keys())check(Number.isInteger(key)&&key>=0&&key<next,'invalid paint vertex');
  return skin;
}
export function bindSailor(src:Anatomy,paint:Map<string,Map<number,Paint>>=new Map()):Actor{
  const s=skeleton(src),{bones,commands}=nativeBones(s);
  const ids=new Set(src.parts.map(p=>p.id));
  check(ids.size===src.parts.length&&ids.size>0&&ids.size<=64,'duplicate mesh or 64 skin limit');
  check(src.parts.reduce((n,p)=>n+p.positions.length/3,0)<=30000,'30,000 skinned vertex limit');
  check(!bones.some(b=>ids.has(b.id)),'bone and mesh names collide');
  for(const k of paint.keys())check(ids.has(k),'unknown paint part '+k);
  const rig={id:s.id+'.rig',root:s.id,bones,skins:src.parts.map(p=>skinPart(s,p,paint.get(p.id)))};
  return {...s,commands:[...src.commands,...commands],rig,parts:src.parts};
}
