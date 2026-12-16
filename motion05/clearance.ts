/** Finger-by-finger signed separation from the contact boards.
 * Read the actual skin weights from the bound default sailor; avoid loading
 * the world or evaluating unrelated limbs. Dimensions are in metres. */
import type {ScenePacket,ViewObject} from '../viewport/contracts';
import {animateScene} from '../animation/runtime';
import {makeSailor} from '../character05';
import {bindSailor,enhanceClip} from '../rig05';
import {harbourMotion} from './index';
import {harbour05 as h} from '../world05/contract';
import type {V} from '../animation/runtime';
export function handSurvey(){
  const body=makeSailor();
  const actor=bindSailor(body),{clip}=harbourMotion(actor);
  const pieces=body.parts.filter(p=>/\.(palm|thumb|index|middle|ring|pinky|forearm|trousers)[LR]$/.test(p.id));
  const rig={...actor.rig,skins:actor.rig.skins.filter(k=>pieces.some(p=>p.id===k.target))};
  if(pieces.length!==16||rig.skins.length!==16)throw Error('Recheck component ids before running survey');
  const tr=(position:V=[0,0,0])=>({position,rotation:[0,0,0] as V,scale:[1,1,1] as V});
  const objects:ViewObject[]=[{id:actor.id,name:'Sailor',kind:'group',transform:tr()},
    {id:h.cargo.id,name:'Cargo',kind:'group',transform:tr([...h.cargo.from])},
    ...actor.joints.map(j=>({id:actor.id+'.'+j.name,name:j.name,kind:'group',
       parent_id:j.parent?actor.id+'.'+j.parent:actor.id,transform:tr(j.local)})),
    ...pieces.map(p=>({id:p.id,name:p.id,kind:'mesh',parent_id:actor.id,mesh_id:p.mesh_id,transform:tr()}))];
  const corrected=enhanceClip(actor,clip);
  const scene:ScenePacket={objects,id:'p05_survey',name:'Limb and hand probes',revision:1,materials:[],
    meshes:pieces.map(p=>({id:p.mesh_id,positions:p.positions,indices:[]})),
    metadata:{animation:{version:1,active:clip.id,clips:[corrected],rigs:[rig]}}};
  const closest:Record<string,{crate:number;when:number;table:number;tableAt:number}>={};
  for(let f=120;f<=480;f++){
    const packet=animateScene(scene,f/60);
    const [x,y,z]=packet.objects[0].transform.position,[a,b,c]=packet.objects[1].transform.position;
    if(packet.objects[0].transform.rotation.some(Boolean))throw Error('Use complete matrix if root turns');
    for(let i=0;i<pieces.length;i++){
      const m=packet.meshes[i].positions,key=pieces[i].id.slice(11,-1);
      const entry=closest[key]??={crate:10,when:0,table:10,tableAt:0};
      for(let j=0;j<m.length;j+=3){
        const u=m[j]+x,w=m[j+1]+y,k=m[j+2]+z;
        const gap=Math.max(Math.abs(u-a)-.2,Math.abs(w-b)-.17,Math.abs(k-c)-.152);
        const tab=Math.max(Math.abs(u-.15)-.935,Math.abs(w-.591)-.029,Math.abs(k-.512)-.194);
        if(gap<entry.crate){entry.crate=gap;entry.when=f/60}
        if(tab<entry.table){entry.table=tab;entry.tableAt=f/60}
      }
    }
  }
  return closest;
}
if(import.meta.main){
  const probes=handSurvey();
  console.log(JSON.stringify(probes,null,2));
  if(Bun.argv.includes('--write'))await Bun.write(new URL('clearance.json',import.meta.url),JSON.stringify({
    units:"m and seconds",scope:"Minimum signed vertex / board box separations on 361 posed frames 2–8s. Exterior is positive; gaps use largest axis distance, not Euclidean distance. Endpoints, skin vertices only; excludes protruding hardware and interframe collisions.", probes
  },null,2)+'\n')
}
