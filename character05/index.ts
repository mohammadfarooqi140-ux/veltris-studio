import {resolveBody,landmarks,type Sailor,type SailorOptions,type CharacterCommand} from './anatomy';
import {Surface,type Factory} from './surfaces';
import {costume} from './costume';
import {surface} from '../simulation/waves';
/** Store bind normals so an independent skin importer need not assume flat
 * shading. Posed geometry must still derive fresh surface directions. */
export function bindNormals(p:import('./anatomy').Part){
  const {positions,uvs}=p;
  return surface({id:p.mesh_id,positions,uvs,indices:p.faces.flat()},positions).normals!.map(n=>roundDirection(n));
}
const roundDirection=(v:number)=>Math.round(v*1e7)/1e7;
import {portrait} from './face';
export * from './anatomy';

const pigments:Record<string,[string,number,number,number?]>={
  indigo:['Wool waistcoat, deep blue',0x20506a,.73],linen:['Unbleached linen',0xedd9b5,.8],
  cuff:['Rolled cuffs',0xd4bc94,.77],canvas:['Salt washed canvas trousers',0x514b46,.79],
  turnup:['Reverse twill',0x796a57,.85],neckcloth:['Madder dyed kerchief',0xb13929,.66],
  sash:['Vermilion wool',0xad2925,.79],carmine:['Cardinal cap brim',0x831d20,.81],
  piping:['Ochre braid',0xc7934b,.73],brass:['Worn brass',0xddac57,.38,.76],
  leather:['Waxed leather',0x59382b,.52],welt:['Oak tanned sole',0x332821,.75],
  skin:['Umber complexion',0xbd7854,.61],lip:['Muted rose',0x924638,.6],
  ivory:['Sclera',0xe7d5b5,.33],iris:['Sea green irides',0x43664d,.3],pupil:['Pupil',0x130f0b,.29],
  shadow:['Warm occlusion',0x623223,.76],hair:['Chestnut',0x37211b,.69]
};
function pigment(n:number,identity:number){
  return [16,8,0].map(t=>{
    const c=((n>>t)&255)/255;
    return Math.min(1,+((c<=.04045?c/12.92:((c+.055)/1.055)**2.4)*(1+.36*identity)).toFixed(6));
  });
}
/** Compile local parameter data to native, independently editable bind-space components.
 * Does not initialize a renderer, mutate the supplied scene or run generated code. */
export function makeSailor(options:SailorOptions={}):Sailor{
  const b=resolveBody(options);
  const {id,origin,yaw,measures}=b,anchors=landmarks(b),shapes:Surface[]=[];
  const make:Factory=(key,mat,region,side)=>{
    const g=new Surface(b,key,mat,region,side);shapes.push(g);return g;
  };
  costume(b,make);
  portrait(b,make);
  const commands:CharacterCommand[]=[{op:'create_object',args:{id,name:'Ettore • Mediterranean sailor',kind:'group',
    position:origin,rotation:[0,yaw,0],metadata:{generator:'character05/2',identity:'Ettore',facing:'+Z',
      anatomical_left:'+X',period:'19th century',measures,anchors}}}];
  const parts=shapes.map(g=>g.finish());
  if(parts.length>64||parts.reduce((a,p)=>a+p.positions.length/3,0)>22000)throw Error('Character exceeds native skinning envelope');
  if(new Set(parts.map(p=>p.id)).size!==parts.length)throw Error('Repeated anatomical component');
  const palette=new Set<string>();
  for(const [i,p] of parts.entries()){
    const {key,material}=shapes[i];
    if(!palette.has(material)){
      const [name,c,r,m=0]=pigments[material];
      const tint=material==='skin'||material==='lip'||material==='hair'?measures.identity:0;
      commands.push({op:'upsert_material',args:{id:p.material_id,name,base_color:[...pigment(c,tint),1],roughness:r,metallic:m}});
      palette.add(material);
    }
    commands.push({op:'create_mesh',args:{id:p.id,name:'Ettore / '+key,parent_id:id,mesh_id:p.mesh_id,material_id:p.material_id,
      vertices:shapes[i].v,faces:p.faces,uvs:p.uvs,normals:bindNormals(p),metadata:{region:p.region,side:p.side??'centre',recipe:key}}});
  }
  return {id,commands,parts,anchors,measures};
}
