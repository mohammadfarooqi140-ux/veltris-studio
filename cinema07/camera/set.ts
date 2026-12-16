/** West Pier | Original editable Mediterranean stage. Metres, Y up.
 * A set, not a full vessel. Geometry-grouping follows physical assemblies
 * to keep instance count low. Reuse surfacePlan for decks and stone quays. */
import {Forms,rand,TAU} from '../../examples/forms.mjs'
import type {Args,Vector as V} from '../../app/contracts'
import {cameraArgs,cutList,keyAt,studyCamera} from './lens'
type G=InstanceType<typeof Forms>
export interface Edit {op:string;args:Args}
export interface StageStyle {detail?:'eco'|'full';seed?:number;plain?:boolean}
interface Paint {color:V;metal?:number;rough?:number;glow?:V}
const oak:Paint[]=[
  {color:[.326,.161,.072]},{color:[.388,.203,.102]},
  {color:[.290,.126,.055]},{color:[.398,.223,.109]},
  {color:[.34,.171,.093]}]
const iron={color:[.042,.075,.076],metal:.58,rough:.47} as Paint
const rope={color:[.57,.325,.15]} as Paint
const pitch={color:[.041,.025,.018]} as Paint
const brass={color:[.63,.305,.082],metal:.68,rough:.34} as Paint
const washed={color:[.46,.34,.205]} as Paint
const red={color:[.39,.076,.03]} as Paint
const sea={color:[.038,.22,.308],metal:.19,rough:.32} as Paint
const white={color:[.74,.66,.46]} as Paint
/** Resolve nonplanar sweep/loft quads into triangles before native validation. */
function tris(g:G){
  return (g.faces as number[][]).flatMap(f=>f.length===3?[f]:
    Array.from({length:f.length-2},(_,j)=>[f[0],f[j+1],f[j+2]]))
}
class Parts{
  plan:Edit[]=[]; seen=new Map<Paint,string>()
  group(id:string,name:string,position:V,parent?:string){
    this.plan.push({op:'create_object',args:{id,name,kind:'group',position,...(parent?{parent_id:parent}:{})}})
  }
  make(host:string,part:string,name:string,paint:Paint,g:G){
    if(!g.vertices.length)return
    const id=host+'_'+part
    let mat=this.seen.get(paint)
    if(!mat){
      mat='m_'+id;this.seen.set(paint,mat)
      this.plan.push({op:'create_material',args:{id:mat,name:'West Pier / '+name,base_color:[...paint.color,1],
        roughness:paint.rough??.78,metallic:paint.metal??0,...(paint.glow?{emissive:paint.glow}:{})}})
    }
    this.plan.push({op:'create_mesh',args:{id,name,parent_id:host,material_id:mat,
       mesh_id:'g_'+id,vertices:g.vertices,faces:tris(g),uvs:g.uvs}})
  }
}
export type SurfacePlan={
  id:string;origin:V;columns:number;width:number;length:number;span:number;
  depth:number;gap:number;roll:number;seed:number;style:'plank'|'paving'
  fine?:boolean;plain?:boolean
}
/** Dimensioned running bond. Depth/thickness is below the intended walk plane;
 * top contacts remain exactly fixed when detail changes or the seed varies. */
export function surfacePlan(p:SurfacePlan):Edit[]{
  if(!/^[a-zA-Z][a-zA-Z0-9_]{0,31}$/.test(p.id)||!Number.isInteger(p.columns)||p.columns<1||p.columns>90
    ||!Number.isInteger(p.seed)||!['plank','paving'].includes(p.style)||p.origin.length!==3||!p.origin.every(Number.isFinite)
    ||![p.width,p.length,p.span,p.depth,p.gap,p.roll].every(x=>Number.isFinite(x)&&x>0)
    ||p.width<.09||p.depth<.02||p.span<.3||p.length<.5||p.gap>Math.min(p.width,p.span)*.12
    ||p.roll>Math.min(p.width,p.depth)*.25||p.length/p.span*p.columns>900)
    throw Error('Surface dimensions exceed local construction limits')
  const a=new Parts(),r=rand(p.seed),n=p.columns,W=n*p.width,L=p.length
  a.group(p.id,p.style==='plank'?'Caulked oak deck':'Running course / quay',p.origin)
  if(p.plain){a.make(p.id,'plain','Monolithic control',oak[0],new Forms().box([0,-p.depth/2,0],[W,p.depth,L]));return a.plan}
  const woods=oak.map(()=>new Forms()),pegs=new Forms(),grain=new Forms()
  const foot=new Forms().box([0,-p.depth-.013,0],[W,.026,L])
  a.make(p.id,'pitch','Recessed bedding',pitch,foot)
  for(let i=0;i<n;i++){
    const x=(i+.5-n/2)*p.width
    let z=-L/2,j=0
    while(z<L/2-.0001) {
      let end=Math.min(L/2,z+p.span*(j?1:.4+.20*(i%4)))
      if(L/2-end<p.span*.3)end=L/2
      const len=end-z-p.gap,mid=(end+z)/2
      const k=Math.floor(r()*woods.length)
      woods[k].box([x,-p.depth/2,mid],[p.width-p.gap,p.depth,len],p.roll)
      if(p.style==='plank'){
        for(const dir of [-1,1]){
          const px=x+.235*dir*p.width,pz=mid+(len*.5-.038)*dir
          pegs.beam([px,-.007,pz],[px,.00082,pz],.009,p.fine?9:5)
        }
        if(p.fine||Math.abs(x)<1.5)for(let f=0;f<(p.fine?4:1);f++){
          const l=len*(.085+r()*.32),u=x+(r()-.5)*p.width*.66,w=mid+(len-l)*(r()-.5)*.90
          grain.box([u,-.00048,w],[.0017+r()*.0024,.0021,l])
        }
      }
      z=end;j++
    }
  }
  for(const [i,g] of woods.entries()){
    const tint:Paint=p.style==='plank'?oak[i]:{color:[.33+i*.043,.292+i*.032,.239+i*.023]}
    a.make(p.id,'run'+i,'Rounded course '+(i+1),tint,g)
  }
  a.make(p.id,'plugs','Sunken trenails',pitch,pegs)
  a.make(p.id,'grain','Longitudinal abrasion',washed,grain)
  return a.plan
}
function furnishings(a:Parts,t:string,fine:boolean){
  const caps=new Forms(),posts=new Forms(),metal=new Forms(),wire=new Forms(),bolts=new Forms()
  caps.box([0,.89,-1.71],[7.49,.087,.154],.016).box([0,.112,-1.71],[7.49,.19,.106],.009)
  for(let i=-3;i<=3;i++){
    const x=i*1.175-.07
    posts.box([x,.421,-1.71],[.118,.855,.122],.012)
    metal.box([x,.069,-1.71],[.174,.138,.163],.012).box([x,.78,-1.71],[.134,.052,.136],.008)
    bolts.beam([x,.079,-1.64],[x,.079,-1.619],.021,8)
    if(i!==3){
      const pts:V[]=Array.from({length:9},(_,j)=>[x+j*1.175/8,.576-.095*Math.sin(Math.PI*j/8),-1.71])
      wire.sweep(pts,.022,6)
    }
  }
  for(const sign of [-1,1]){
    const x=sign*2.30-.165
    posts.beam([x,0,-1.4],[x,5.4,-1.4],.159,14,.103)
    metal.sweep([0,.06,.1,.254,.293].map(y=>[x,y,-1.4]),[.223,.223,.187,.187,.161],12)
    for(const y of [.33,.395,1.47,2.39,3.12])bolts.beam([x,y,-1.4],[x,y+.042,-1.4],.175-.009*y,12)
    for(const d of [-1,1])wire.beam([x,4.9,-1.4],[x+d*1.12,.92,-1.71],.019,6)
    for(let i=0;i<3;i++)wire.beam([x+.25*sign*(i+1),.92,-1.71],[x+sign*.09*i,3.08,-1.4],.013,6)
    // Coiled hawser around the fairlead, tied down rather than suspended.
    const turns=fine?6:4,n=turns*18
    const pts:V[]=Array.from({length:n+1},(_,i)=>{
      const u=i/n,ang=u*TAU*turns,rad=.071+.16*u
      return [x+.51*sign+rad*Math.sin(ang),.019,-.91+rad*Math.cos(ang)]
    })
    wire.sweep(pts,.017,5)
    // Quay piers and salt band run continuously through the animated waterline.
    for(const z of [-1.62,1.53,4.61]){
      posts.beam([x,-1.7,z],[x,-.096,z],.16,10)
      metal.beam([x,-.85,z],[x,-.56,z],.169,10)
    }
  }
  for(const z of [-1.62,1.53,4.61])posts.box([0,-.211,z],[7.49,.203,.167],.014)
  a.make(t,'cap','Oiled cap rails',oak[1],caps);a.make(t,'posts','Oak shores and round posts',oak[2],posts)
  a.make(t,'shoes','Cast shoe and salt bands',iron,metal);a.make(t,'rope','Hand laid hemp',rope,wire)
  a.make(t,'bands','Straps, keys and bolt heads',brass,bolts)
}
function coast(a:Parts,t:string,fine:boolean,seed:number){
  const r=rand(seed),w=new Forms(),wall=new Forms(),shale=new Forms(),foam=new Forms()
  const bank=new Forms(),clay=new Forms(),stone=new Forms(),ochre=new Forms(),glass=new Forms(),lit=new Forms(),pine=new Forms()
  const levels=(x:number,z:number)=>-.678+.055*Math.sin(1.123*x+.48*z)+.052*Math.cos(2.13*z+.317*x)
  w.sheet(fine?64:30,fine?42:20,(u:number,v:number)=>{
    const x=-34+68*u,z=-25+30*v
    return [x,levels(x,z),z]
  },[0,-.102,0])
  a.make(t,'water','Afternoon chop',sea,w)
  for(let i=0;i<(fine?178:85);i++){
    const x=28*(r()-.65),z=-2.08-r()*12
    foam.box([x,levels(x,z)+.013,z],[.11+r()*.46,.012,.033+r()*.064])
  }
  for(const x of [-2.465,2.135]){
    for(const z of [-1.62,1.53])for(let k=0;k<2;k++){
      const points:V[]=Array.from({length:18},(_,i)=>{
        const s=i*TAU/18,d=.22+k*.115+.016*Math.sin(i*1.4)
        return [x+Math.sin(s)*d,-.617+.016*Math.cos(s),z+Math.cos(s)*d]
      });foam.sweep(points,.014,4)
    }
  }
  a.make(t,'wake','Foam and sun streaks',{color:[.33,.63,.64]},foam)
  // Two independent side bays leave a low route through the composition.
  for(const side of [-1,1]){
    const end=side===1?9:-7
    for(let i=0;i<10;i++){
      const x=end+side*(i*3.65),z=-15-.7*Math.sin(i)
      wall.box([x,-.33,z],[3.71,1.4,3.41])
      bank.box([x,.225,z+1.83],[3.69,.22,.45])
      const h=2+2.9*r(),width=3.25+.38*r()
      const facade=[stone,ochre,stone,clay][i%4]
      facade.box([x,.37+h/2,z],[width,h,3.01])
      const rect=(q:number)=>[[x-width*.53,h+.37,q],[x+width*.53,h+.37,q],[x,h+1.47,q]]
      clay.loft([rect(z-1.59),rect(z+1.59)])
      stone.box([x+.69,h+1.12,z-.62],[.31,1.35,.36])
      for(let j=0;j<3;j++)for(let k=0;k<Math.floor(h/1.38);k++){
        const pane=r()<.22?lit:glass,px=x-1.04+j*1.04,py=1.07+1.38*k
        pane.box([px,py,z+1.524],[.416,.741,.056])
        if(fine)stone.box([px,py-.4,z+1.539],[.556,.073,.143])
      }
      if(i%2===0)pine.beam([x+1.36,.36,z+1.51],[x+1.36,h+1.64,z+1.51],.39,7,.07)
    }
  }
  for(let i=0;i<2;i++){
    const n=fine?130:71,ridge=new Forms()
    const path=(u:number)=>-52+96*u
    const h=(x:number)=>1.1+i*2+Math.max(0,Math.abs(x+4)-3)*.22+
      1.5*Math.sin(.344*x+i*.39)+.47*Math.cos(1.04*x+i)+.09*Math.sin(3*x+.9*i)
    ridge.sheet(n,4,(u:number,v:number)=>[path(u),-1.65+v*(2.1+Math.max(.27,h(path(u)))),-20-i*7-v*3+Math.cos(path(u))*.68],[0,0,-.54])
    a.make(t,'ridge'+i,'Layered limestone coast '+i,{color:i?[.29,.436,.507]:[.152,.304,.328]},ridge)
  }
  // Cut blocks in the near breakwater make the scale visible from the deck.
  for(let i=0;i<29;i++)shale.box([-14+i, -.397, -18.82],[.993,.97,.722])
  a.make(t,'blocks','Mole and breakwater',{color:[.23,.241,.236]},shale)
  a.make(t,'wall','Harbour walls',{color:[.302,.291,.234]},wall)
  a.make(t,'bank','Salt-stained coping',washed,bank)
  a.make(t,'roof','Tiled roof planes',red,clay)
  a.make(t,'house','Plastered gables',{color:[.679,.506,.328]},stone)
  a.make(t,'ochre','Ochre facades',{color:[.579,.275,.096]},ochre)
  a.make(t,'pine','Cypress',{color:[.038,.123,.102]},pine)
  a.make(t,'glass','Shuttered windows',{color:[.045,.09,.118]},glass)
  a.make(t,'lights','Amber glass',{color:[.9,.5,.14],glow:[.48,.166,.018]},lit)
}
function boat(a:Parts,t:string){
  const hull=new Forms(),lines=new Forms(),sail=new Forms(),trim=new Forms()
  for(const [x,z,s] of [[2.7,-8.6,1],[-8.45,-10.88,.74]]){
    const pt=(u:number,v:number,w:number):V=>[x+s*u,-.69+s*v,z+s*w]
    const hullRing=(y:number,k:number)=>[[-2.44,0],[-1.2,-.68],[1.5,-.63],[2.53,0],[1.5,.63],[-1.2,.68]].map(([u,w])=>pt(k*u,y,k*w))
    hull.loft([hullRing(-.37,.61),hullRing(.29,1)])
    trim.loft([hullRing(.291,1.01),hullRing(.418,1.015)])
    lines.beam(pt(.42,.4,0),pt(.42,4.31,0),.049,6,.03)
    lines.beam(pt(-2,.39,0),pt(.42,4.2,0),.019,5)
    lines.beam(pt(2.28,.39,0),pt(.42,4.2,0),.019,5)
    sail.loft([0,.04].map(v=>[pt(-1.86,.64,v),pt(.315,.74,v),pt(.315,3.94,v)]))
    sail.loft([0,.04].map(v=>[pt(.53,.8,v),pt(2.08,.59,v),pt(.53,3.86,v)]))
  }
  a.make(t,'hulls','Background fishing hulls',iron,hull)
  a.make(t,'gunwale','Transom stripe',red,trim)
  a.make(t,'stays','Masts and standing rigging',pitch,lines)
  a.make(t,'sails','Distant linen',white,sail)
}
export function setCommands({seed=177,detail='eco',plain=false}:StageStyle={}):Edit[]{
  const a=new Parts(),t='watch07',fine=detail==='full'
  if(!['full','eco'].includes(detail))throw Error('Unknown detail')
  a.group(t,'West Pier | dusk',[0,0,0])
  a.plan.push(...surfacePlan({id:'watchDeck',origin:[0,0,1.54],columns:34,width:.22,length:6.84,
    span:2.45,depth:.084,gap:.007,roll:.005,seed,style:'plank',plain,fine}))
  furnishings(a,t,fine);coast(a,t,fine,seed);boat(a,t)
  const sun=keyAt(0)
  a.plan.push({op:'create_light',args:{id:'sky07',name:'Late sunlight and beacon return',...sun,metadata:sun}})
  for(const shot of cutList)a.plan.push({op:'create_camera',args:cameraArgs(studyCamera(shot.start,16/9))})
  return a.plan
}
