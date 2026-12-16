/** Deterministic native commands for open, Y-up, metre landscape meshes.
 * Curvature-guided rectilinear refinement: adjacent strips share a complete
 * edge (no T-junctions). Environment authoring, not dynamic terrain LOD. */
import {Forms,TAU,rand} from '../examples/forms.mjs';
import type {Args,Vector} from '../app/contracts';
export type TerrainOptions={
 id:string;seed:number;width:number;depth:number;relief:number;
 shape:'coastal'|'upland';roughness:number;tolerance:number;
 density:number;spacing:number;avoid?:{x:number;z:number;r:number}[];
};
export type LandscapeEdit={op:string;args:Args};
type UV=[number,number];
type Surface={vertices:Vector[];faces:number[][];normals?:Vector[];uvs:UV[]};
type Ground=ReturnType<typeof sampleGrid>;
const lerp=(a:number,b:number,t:number)=>a+(b-a)*t;
const clamp=(x:number,a=0,b=1)=>Math.max(a,Math.min(b,x));
const smooth=(x:number)=>x*x*(3-2*x);
const normal=(x:number,y:number,z:number):Vector=>{const l=Math.hypot(x,y,z);return [x/l,y/l,z/l]};
const sub=(a:Vector,b:Vector):Vector=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const cross=(a:Vector,b:Vector):Vector=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
export const soil={
 sand:[.512,.38,.242,1],dry:[.407,.348,.186,1],grass:[.208,.284,.12,1],
 scrub:[.156,.239,.112,1],rock:[.35,.351,.297,1],grey:[.45,.443,.377,1],
 bark:[.157,.102,.058,1],pine:[.04,.115,.054,1],olive:[.111,.207,.09,1],bud:[.171,.273,.106,1],
 water:[.043,.237,.272,1],
} as const;
export function check(o:TerrainOptions){
  if(!/^[a-z][a-z0-9_]{0,31}$/.test(o.id)||!Number.isSafeInteger(o.seed)||o.seed<0||o.seed>0xffffffff||!['coastal','upland'].includes(o.shape)
    ||!between(o.width,12,180)||!between(o.depth,12,180)||!between(o.relief,1,40)||!between(o.roughness,0,1)
    ||!between(o.tolerance,.02,2)||!Number.isInteger(o.density)||!between(o.density,0,72)||!between(o.spacing,.8,14)
    ||(o.avoid?.length??0)>24||o.avoid?.some(p=>!between(p.x,-o.width/2,o.width/2)||!between(p.z,-o.depth/2,o.depth/2)||!between(p.r,.1,12)))
    throw new RangeError('Invalid terrain controls; see core06/LANDSCAPE.md');
}
const between=(n:number,min:number,max:number)=>Number.isFinite(n)&&n>=min&&n<=max;
export function heightField(o:TerrainOptions,old=false){
  check(o);
  const r=rand(o.seed),a=r()*TAU,b=r()*TAU,c=r()*TAU,d=r()*TAU;
  return (x:number,z:number)=>{
    const u=x/o.width+.5,v=z/o.depth+.5;
    const coastal=o.shape==='coastal';
    const ridge=(coastal?.26:.24)+(old?0:.068*Math.sin(u*6+a)+.034*Math.sin(u*16+b));
    const crest=old?.7+.23*Math.cos(u*6):.64+.235*Math.cos(u*6+a)+.125*Math.cos(u*18+c);
    const k=coastal?7.2:6.5,setback=Math.exp(-(((v-ridge)*k)**2));
    const spur=Math.exp(-(((u-.21)*4.8)**2+((v-.38)*5.7)**2));
    const saddle=Math.exp(-(((u-.81)*5.5)**2+((v-.38)*7.5)**2));
    const face=old?0:o.roughness*(.103*Math.sin(u*37+v*12+a)*Math.cos(v*17-u*5+b)+.044*Math.cos(u*82+v*26+c)*Math.sin(v*38+d));
    const base=coastal?-.54+(1-smooth(clamp((v-.55)/.44)))*1.04:.46+.54*Math.sin(u*6+a)*Math.sin(v*5+b);
    return base+o.relief*(setback*(crest+face)+.24*spur+.26*saddle)+(old?0:o.roughness*.47*Math.sin(u*21+a)*Math.sin(v*15+b));
  };
}
/** Refine an axis wherever sampled cross-strip sections deviate from a chord.
 * A fixed cap makes even extreme valid controls cheap. Residual is reported,
 * not guaranteed invisible at arbitrary cameras or zoom. */
function breaks(half:number,other:number,f:(x:number,z:number)=>number,eps:number,old:boolean){
  const width=2*half,n=old?10:16,x=[-half];
  function emit(a:number,b:number,depth:number){
    let split=false;
    if(!old&&depth<2)for(let v=0;v<=12&&!split;v++){
      const y=(v/6-1)*other;
      for(const t of [.25,.5,.75]){
        if(Math.abs(f(lerp(a,b,t),y)-lerp(f(a,y),f(b,y),t))>eps){split=true;break}
      }
    }
    if(split){const m=(a+b)/2;emit(a,m,depth+1);emit(m,b,depth+1)}
    else x.push(b);
  }
  for(let i=0;i<n;i++)emit(-half+i*width/n,-half+(i+1)*width/n,0);
  return x;
}
export function sampleGrid(o:TerrainOptions,old=false){
  const h=heightField(o,old);
  const xs=breaks(o.width/2,o.depth/2,h,o.tolerance,old);
  const zs=breaks(o.depth/2,o.width/2,(z,x)=>h(x,z),o.tolerance,old);
  const ys=zs.map(z=>xs.map(x=>h(x,z)));
  const locate=(v:number,a:number[])=>{
    if(v<=a[0])return [0,0];
    let l=0,r=a.length-1;
    while(r-l>1){let m=(r+l)>>1;if(v>=a[m])l=m;else r=m}
    return [l,clamp((v-a[l])/(a[l+1]-a[l]))];
  };
  function surface(x:number,z:number){
    const [i,u]=locate(x,xs),[j,v]=locate(z,zs);
    const a=ys[j][i],b=ys[j][i+1],c=ys[j+1][i],d=ys[j+1][i+1];
    return u+v<=1?a+u*(b-a)+v*(c-a):d+(1-u)*(c-d)+(1-v)*(b-d);
  }
  const slope=(x:number,z:number)=>Math.atan(Math.hypot(h(x+.04,z)-h(x-.04,z),h(x,z+.04)-h(x,z-.04))/.08);
  return {h,xs,zs,ys,surface,slope};
}
function terrain(o:TerrainOptions,g:Ground,old:boolean){
  const colors=new Map<keyof typeof soil,Surface>(),counts=new Map<keyof typeof soil,Map<number,number>>();
  const n=g.xs.length,w=g.zs.length;
  const positions:Vector[]=g.zs.flatMap((z,j)=>g.xs.map((x,i)=>[x,g.ys[j][i],z] as Vector));
  const fieldNormals=positions.map(([x,_y,z])=>normal(g.h(x-.01,z)-g.h(x+.01,z),.02,g.h(x,z-.01)-g.h(x,z+.01)));
  for(let j=0;j<w-1;j++)for(let i=0;i<n-1;i++){
    const k=j*n+i;
    for(const ids of [[k,k+n,k+1],[k+1,k+n,k+n+1]]){
      const x=ids.reduce((p,id)=>p+positions[id][0]/3,0),z=ids.reduce((p,id)=>p+positions[id][2]/3,0);
      const y=g.h(x,z),s=g.slope(x,z);
      const noise=Math.sin(2.6*x/o.width*TAU+z*.31+o.seed*.021)*Math.sign(Math.cos(z*.13+x*.21));
      const kind=o.shape==='coastal'&&y<.84?'sand':old?'grass':s>.74&&y>2?(noise>.36?'grey':'rock'):
        y>o.relief*.6&&noise>-.4?'dry':noise+s*.62>.58?'scrub':'grass';
      if(!colors.has(kind)){colors.set(kind,{vertices:[],faces:[],normals:old?undefined:[],uvs:[]});counts.set(kind,new Map())}
      const out=colors.get(kind)!,map=counts.get(kind)!;
      out.faces.push(ids.map(id=>{
        if(!map.has(id)){
          map.set(id,out.vertices.length);out.vertices.push(positions[id]);out.normals?.push(fieldNormals[id]);
          const [px,,pz]=positions[id];out.uvs.push([px/o.width+.5,pz/o.depth+.5]);
        }
        return map.get(id)!;
      }));
    }
  }
  return colors;
}
export type Plant={x:number;y:number;z:number;size:number;yaw:number;type:'cypress'|'pine';variant:number};
function planting(o:TerrainOptions,g:Ground,old:boolean){
  const r=rand(o.seed^0xaa16dcb3),plants:Plant[]=[];
  // Cluster nuclei are in normalized coordinates, not tied to one shore shape.
  const knots=Array.from({length:7},()=>[lerp(-.45,.45,r())*o.width,lerp(-.27,.43,r())*o.depth]);
  for(let i=0;i<o.density*48&&plants.length<o.density;i++){
    const q=knots[i%knots.length],a=r()*TAU,rad=Math.sqrt(r());
    const columns=Math.ceil(Math.sqrt(o.density)),row=Math.floor(i/columns)%columns,col=i%columns;
    const x=old?o.width*((col+.7)/columns-.5):q[0]+Math.cos(a)*rad*o.width*.16;
    const z=old?o.depth*((row+1)/(columns+1)-.46):q[1]+Math.sin(a)*rad*o.depth*.18;
    const y=g.surface(x,z),s=g.slope(x,z);
    if(old){
      if(i>=columns**2)break;
      if(o.shape==='coastal'&&y<.775)continue;
    }else if(Math.abs(x)>o.width*.45||Math.abs(z)>o.depth*.44||s>.67||y>o.relief*.86||o.shape==='coastal'&&y<.72
      ||o.avoid?.some(b=>Math.hypot(b.x-x,b.z-z)<b.r+1.22)
      ||plants.some(b=>Math.hypot(b.x-x,b.z-z)<o.spacing))continue;
    plants.push({x,y,z,size:old?.83:lerp(.61,1.19,r())*(.98-.28*s),yaw:r()*TAU,
      type:old?'cypress':r()<.57?'pine':'cypress',variant:old?0:Math.floor(r()*6)});
  }
  return plants;
}
function averageNormals(s:Surface){
  const n=s.vertices.map(()=>[0,0,0] as Vector);
  for(const f of s.faces)for(let i=2;i<f.length;i++){
    const j=[f[0],f[i-1],f[i]],a=s.vertices[j[0]],b=s.vertices[j[1]],c=s.vertices[j[2]];
    const v=cross(sub(b,a),sub(c,a));
    for(const k of j)for(let q=0;q<3;q++)n[k][q]+=v[q];
  }
  s.normals=n.map(([x,y,z])=>Math.hypot(x,y,z)>1e-10?normal(x,y,z):[0,1,0]);
  return s;
}
export function treeModel(type:Plant['type'],variant:number,old=false){
  const r=rand(3467+3559*variant+(type==='pine'?123456:0));
  const bark=new Forms(),leaf=new Forms(),bud=new Forms();
  const pine=type==='pine',h=(old?4.4:pine?3.35:4.26)*(old?1:lerp(.87,1.14,r()));
  const sway=old?0:lerp(-.5,.53,r()),turn=TAU*r(),u=old?0:Math.cos(turn)*sway,w=old?0:Math.sin(turn)*sway;
  const stand=(t:number):Vector=>[u*t*t,h*t,w*t*t];
  bark.sweep([-.28/h,0,.23,.57,.86,1].map(stand),[.166,.16,.122,.081,.05,.036],old?6:9);
  const branches:{base:Vector;fork:Vector;tip:Vector;crown:Vector}[]=[];
  function crown(g:InstanceType<typeof Forms>,p:Vector,rx:number,ry:number,rz:number,wave:number){
    const n=old?6:12,sh=TAU*r(),prof=old?[[-1,.18],[-.62,.92],[.13,.83],[.92,.18]]:
      [[-.94,.21],[-.73,.63],[-.42,.92],[.01,1],[.32,.9],[.66,.63],[.92,.19]];
    g.loft(prof.map(([a,k],j)=>Array.from({length:n},(_,i)=>{
      const t=i/n*TAU+sh,edge=k*(1+wave*(Math.sin(3*t+j*.34)+.48*Math.sin(5*t+j*.67+sh)));
      return [p[0]+rx*edge*Math.cos(t)+a*.12*rx,p[1]+a*ry+wave*ry*.34*Math.sin(4*t),p[2]+rz*edge*Math.sin(t)]
    })),([x,y,z]:Vector)=>[(x+z*.467)*.61+y*.09,y*.43+z*.58]);
  }
  if(old)crown(leaf,[0,2.8,0],.62,1.87,.62,0);
  else for(let i=0;i<(pine?7:11);i++){
    const t=(pine?.56:.28)+i*(pine?.059:.057),a=turn+i*2.399963+lerp(-.24,.18,r());
    const p=stand(t),l=(pine?lerp(.46,1.21,r()):lerp(.19,.47,r())*Math.pow(1-t,.41)+.21);
    const dx=Math.cos(a)*l,dz=Math.sin(a)*l,rise=pine?.39+.29*r():.35+.3*r();
    const fork:Vector=[p[0]+.47*dx,p[1]+rise*.47,p[2]+.47*dz];
    const tip:Vector=[p[0]+dx,p[1]+rise,p[2]+dz],center:Vector=[tip[0],tip[1]+.261,tip[2]];
    bark.sweep([p,fork,tip],[pine?.075:.049,pine?.048:.036,.012],7);
    branches.push({base:p,fork,tip,crown:center});
    const size=pine?lerp(.515,.84,r()):lerp(.38,.58,r());
    crown(i%3===1?bud:leaf,center,size,pine?.405+.18*r():.59+.12*r(),size*lerp(.8,1.19,r()),.10+.04*r());
    if(pine||i%2===0){
      const out:Vector=[tip[0]+.28*Math.cos(a+.96),tip[1]+.16,tip[2]+.28*Math.sin(a+.96)];
      bark.beam(fork,out,.039,6,.011);
      crown(i%2?bud:leaf,[out[0],out[1]+.254,out[2]],size*.7,.36,size*.7,.15);
    }
  }
  if(!old)crown(leaf,[u,h+.107,w],pine?.65:.29,pine?.418:.53,pine?.61:.302,.069);
  // Smooth curves only; hard-edged architecture is not touched.
  return {bark:bark as Surface,leaf:old?leaf as Surface:averageNormals(leaf as Surface),bud:old?bud as Surface:averageNormals(bud as Surface),branches};
}
export function landscapeCommands(o:TerrainOptions,legacyStudy=false){
  const g=sampleGrid(o,legacyStudy),plans:LandscapeEdit[]=[],plants=planting(o,g,legacyStudy);
  const add=(op:string,args:Args)=>plans.push({op,args});
  const prefix=o.id+'_',master=o.id+'_land',materials=new Set<string>(),assets=new Set<string>();
  const mat=(c:keyof typeof soil)=>{
    const id=prefix+c;
    if(!materials.has(c)){
      materials.add(c);add('create_material',{id,name:'Landscape / '+c,base_color:soil[c],metallic:0,roughness:c==='water'?.28:.84});
    }
    return id;
  };
  const piece=(parent_id:string,id:string,name:string,meshId:string,hue:keyof typeof soil,newGeo:()=>Surface)=>{
    const mesh_id=prefix+'geo_'+meshId,base={id,parent_id,name,mesh_id,material_id:mat(hue)};
    if(assets.has(mesh_id))add('create_object',{...base,kind:'mesh'});
    else{
      const mesh=newGeo();if(!mesh.vertices.length)return;
      assets.add(mesh_id);add('create_mesh',{...base,...mesh});
    }
  };
  add('create_object',{id:master,kind:'group',name:legacyStudy?'Coarse baseline':'Graded landscape',metadata:{seed:o.seed,shape:o.shape,terrainOptions:o,proofBaseline:legacyStudy}});
  for(const [name,mesh] of terrain(o,g,legacyStudy))piece(master,prefix+'ground_'+name,'Terrain / '+name,'ground_'+name,name,()=>mesh);
  if(o.shape==='coastal')piece(master,prefix+'water','Still water level (geometry only)','water','water',()=>new Forms().box([0,-.169,o.depth*.292],[o.width*1.2,.027,o.depth*.48]) as Surface);
  const bouquet=new Map<string,ReturnType<typeof treeModel>>();
  for(const [i,p] of plants.entries()){
    const id=prefix+'tree'+i,key=p.type+p.variant;
    if(!bouquet.has(key))bouquet.set(key,treeModel(p.type,p.variant,legacyStudy));
    const parts=bouquet.get(key)!;
    add('create_object',{id,kind:'group',name:p.type==='pine'?'Open-crown pine':'Narrow cypress',parent_id:master,
      position:[p.x,p.y,p.z],rotation:[0,p.yaw,0],scale:[p.size,p.size,p.size],metadata:{flora:true,species:p.type,variant:p.variant,branchCount:parts.branches.length}});
    piece(id,id+'_bark','Trunk and branches',key+'bark','bark',()=>parts.bark);
    piece(id,id+'_leaf','Branch foliage',key+'leaf',i%3?'pine':'olive',()=>parts.leaf);
    if(parts.bud.vertices.length)piece(id,id+'_bud','Sunlit growth',key+'bud','bud',()=>parts.bud);
  }
  return {commands:plans,grid:g,plants,variants:[...bouquet.keys()],terrainTriangles:(g.xs.length-1)*(g.zs.length-1)*2,
    treeTriangles:plants.reduce((n,p)=>{
      const m=bouquet.get(p.type+p.variant)!;
      return n+[m.bark,m.leaf,m.bud].reduce((a,s)=>a+s.faces.reduce((k,f)=>k+f.length-2,0),0);
    },0)};
}
