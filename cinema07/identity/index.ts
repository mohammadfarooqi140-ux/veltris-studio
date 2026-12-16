/** Native, editable actor authoring. The bind source is compatible with rig05.
 * Exact recipe in group metadata; keep private guide use in memory only. */
import type {Vector as V,Args} from '../../app/contracts'
import {resolveBody,landmarks,bindNormals,type Sailor,type SailorOptions,type CharacterCommand} from '../../character05'
import {Surface,type Factory} from '../../character05/surfaces'
import {costume} from '../../character05/costume'
import {sculpt,type Sculpt} from './portrait'
import {createHash} from 'node:crypto'

export interface Actor07Options extends SailorOptions,Partial<Sculpt>{
  wardrobe?:'harbour'|'winter'|'racing'
  /** Scene-linear swatches. */
  skin?:V; hairColor?:V; iris?:V
}
const palette={
  harbour:{indigo:0x194459,piping:0xbd8d4a,sash:0x9e3328,neckcloth:0xc0442c,linen:0xefe3ca,cuff:0xd6c4a5,canvas:0x373e46,turnup:0x56555a},
  winter:{indigo:0x382b3e,piping:0x906b57,sash:0x344452,neckcloth:0x377482,linen:0xb7ccda,cuff:0x97adbd,canvas:0x332937,turnup:0x454251},
  racing:{indigo:0x893320,piping:0xe0a744,sash:0x21374f,neckcloth:0x107d7a,linen:0xffefc5,cuff:0xd8bda1,canvas:0x192737,turnup:0x343546}
}
const linear=(n:number):V=>[16,8,0].map(s=>{const x=((n>>s)&255)/255;return +((x<=.04045?x/12.92:((x+.055)/1.055)**2.4)).toFixed(6)}) as V
function tint(v:V,r:number,g=r,b=g){
  return v.map((x,i)=>+Math.min(1,x*[r,g,b][i]).toFixed(6)) as V
}
function swatch(v:V){
  if(!Array.isArray(v)||v.length!==3||!v.every(x=>Number.isFinite(x)&&x>=0&&x<=1))throw RangeError('Invalid scene-linear swatch')
  return [...v] as V
}
function signed(n:number){if(!Number.isFinite(n)||Math.abs(n)>1)throw RangeError('Sculpt range is -1 to 1');return n}
function collection(v:Actor07Options){
  const hair=v.hair??'wave',wardrobe=v.wardrobe??'harbour'
  if(!['wave','sweep','crop'].includes(hair)||!Object.hasOwn(palette,wardrobe))throw RangeError('Unknown look')
  const o:Sculpt={hair,jawWidth:signed(v.jawWidth??0),tipProjection:signed(v.tipProjection??0),cheekDepth:signed(v.cheekDepth??0)}
  const b=resolveBody({id:'remy',height:1.75,identity:.18,facialHair:'none',footwear:'shoes',...v})
  const skin=swatch(v.skin??tint(linear(0xc78662),1+.28*b.measures.identity))
  const locks=swatch(v.hairColor??linear(0x35211b))
  const iris=swatch(v.iris??linear(0x386764))
  const {facialHair,footwear,...body}=b.measures
  const recipe={version:'07.1/2',...body,...o,skin,hairColor:locks,iris}
  const identity=createHash('sha256').update(JSON.stringify(recipe)).digest('hex')
  const fabrics=palette[wardrobe]
  const paints:Record<string,[V,number,number?]>={
    skin:[skin,.74],lip:[tint(skin,.81,.57,.62),.75],mouth:[linear(0x5b2b26),.88],
    shadow:[tint(skin,.28,.22,.23),.86],ear:[tint(skin,1.01,.86,.86),.78],
    ivory:[linear(0xe9e1d4),.43],iris:[iris,.4],pupil:[linear(0x100e12),.39],
    rim:[tint(locks,.58),.8],glint:[[1,.995,.97],.2],
    hair:[locks,.75],hairlight:[tint(locks,1.28,1.22,1.17),.7],
    brass:[linear(0xe1ad64),.35,.68],leather:[linear(0x55342b),.57],welt:[linear(0x281f21),.81]
  }
  for(const [key,c] of Object.entries(fabrics))paints[key]=[linear(c),key==='neckcloth'?.64:.84]
  return {b,o,paints,identity,recipe:{...recipe,facialHair,footwear,wardrobe}}
}
export const identityKey07=(v:Actor07Options={})=>collection(v).identity
export function makeActor07(v:Actor07Options={}):Sailor{
  const {b,o,paints,identity,recipe}=collection(v)
  const {id,origin,yaw,measures}=b,anchors=landmarks(b),shapes:Surface[]=[]
  const make:Factory=(key,mat,region,side)=>{
    const mesh=new Surface(b,key,mat,region,side);shapes.push(mesh);return mesh
  }
  // Preserve the tested sole, grip and deformation control. Garment details
  // sit on the torso and use its own continuously varying influence field.
  costume(b,make)
  const coat=shapes.find(s=>s.key==='waistcoat')!
  const edge=shapes.find(s=>s.key==='welt')!
  const knot=shapes.find(s=>s.key==='knot')!
  for(const d of [-1,1]){
    coat.sweep([[.074*d,1.398,.112],[.089*d,1.421,.101],[.11*d,1.454,.067],
      [.107*d,1.463,.021],[.093*d,1.451,-.043]],[.009,.014,.015,.012,.005],.6,10)
    // Wrapped front lip on the slanted watch pocket.
    if(d===-1){
      coat.sweep([[-.057,1.204,.113],[-.087,1.199,.104],[-.121,1.191,.083],[-.136,1.187,.067]],
        [.007,.009,.008,.004],.65,9)
      edge.sweep([[-.057,1.208,.118],[-.087,1.204,.108],[-.121,1.195,.087],[-.136,1.19,.069]],
        [.001,.002,.002,.001],1,7)
    }
    knot.sweep([[.01*d,1.414,.141],[.025*d,1.425,.143],[.049*d,1.443,.13],[.069*d,1.454,.103],
      [.068*d,1.466,.078]],[.006,.008,.008,.007,.004],.6,8)
  }
  sculpt(b,make,o)
  const commands:CharacterCommand[]=[{op:'create_object',args:{id,name:'Remy / harbour watch',kind:'group',
    position:origin,rotation:[0,yaw,0],metadata:{generator:'cinema07/identity',identityKey:identity,recipe,
      facing:'+Z',anatomical_left:'+X',measures,anchors}}}]
  const parts=shapes.map(g=>g.finish())
  if(parts.length>64||parts.reduce((n,p)=>n+p.positions.length/3,0)>30000)throw Error('Exceeded native skin budget')
  if(new Set(parts.map(p=>p.id)).size!==parts.length)throw Error('Repeated actor component')
  const seen=new Set<string>()
  for(const [i,p] of parts.entries()){
    const {key,material, v:vertices}=shapes[i]
    if(!seen.has(material)){
      const [color,roughness,metallic=0]=paints[material]
      commands.push({op:'upsert_material',args:{id:p.material_id,name:'Remy / '+material,base_color:[...color,1],roughness,metallic,
        ...(material==='glint'?{emissive:[.48,.47,.45]}:{})}})
      seen.add(material)
    }
    const args:Args={id:p.id,name:'Remy / '+key,parent_id:id,mesh_id:p.mesh_id,material_id:p.material_id,
      vertices,faces:p.faces,uvs:p.uvs,normals:bindNormals(p),metadata:{region:p.region,side:p.side??'centre',recipe:key}}
    commands.push({op:'create_mesh',args})
  }
  return {id,commands,parts,anchors,measures}
}