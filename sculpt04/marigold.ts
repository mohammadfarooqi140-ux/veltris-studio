/** Marigold • a botanical study. Metres, Y up. No external assets.
 * The fruit is one closed cage. Sculpting is applied to that cage and
 * the stalk/tendril remain distinct editable native components. */
import {loft, sweep, diagnose} from '../modeling';
import {at,bounds,integer,scalar,type Vec,type Mesh,type Packed} from '../modeling/basis';
import {sculpt,type Recipe} from './index';

export function winterSquash(ribs=11,sides=110,rings=34): Mesh {
  integer(ribs,6,15,'rib count');integer(sides,8*ribs,160,'ring sectors');integer(rings,12,64,'ring count');
  const p:number[]=[0,.017,0],idx:number[]=[];
  const id=(i:number,j:number)=>1+(i-1)*sides+j%sides;
  for(let i=1;i<rings;i++){
    const f=i/rings, t=f*Math.PI, h=-Math.cos(t),s=Math.sin(t);
    for(let j=0;j<sides;j++){
      const a=j*2*Math.PI/sides;
      const theta=a+.026*Math.sin(2*a+.62)+.008*Math.cos(4*a-1.1)+.049*h+.019*Math.cos(3*t);
      const groove=(.5+.5*Math.cos(theta*ribs))**2.3;
      const bulge=1+.033*Math.sin(3*a+.18-1.2*f)+.012*Math.sin(5*a+.2);
      const rib=.996-.12*groove+.006*Math.cos(theta*ribs*2+.2);
      const furrow=.0008*Math.cos(33*theta+Math.sin(t*9))+.00055*Math.sin(44*theta+t*2.1);
      const r=.124*(s**.81)*bulge*rib*(1-.07*h)+s*furrow;
      const y=.075+.075*h+(h<0?.017:-.026)*Math.exp(-15*s*s)
        +.0047*s*(1-h)/2*groove-.009*s*h*groove+.0035*s*Math.sin(a-.4)*Math.max(0,h);
      p.push(r*Math.cos(a)+.0029*s*h,y,r*Math.sin(a)*.95);
    }
  }
  const end=p.length/3;p.push(0,.124,0);
  for(let j=0;j<sides;j++){
    idx.push(0,id(1,j),id(1,j+1));
    for(let i=1;i<rings-1;i++){
      const a=id(i,j),b=id(i+1,j),c=id(i+1,j+1),d=id(i,j+1);
      if((i+j)%2)idx.push(a,b,c,a,c,d);else idx.push(a,b,d,b,c,d);
    }
    idx.push(id(rings-1,j),end,id(rings-1,j+1));
  }
  return {positions:p,indices:idx};
}

export function botanical(){
  const cage=winterSquash();
  const c=at(cage.positions,1+23*110+21),d=at(cage.positions,1+15*110+37);
  const recipe:Recipe={steps:[
    {op:'adapt',center:c,radius:.044,target:.0048,maxSplits:1000},
    {op:'stroke',brush:'clay',strength:.29,center:c,radius:.035,normal:[.28,.68,.78],frontOnly:true},
    {op:'stroke',brush:'wrinkle',strength:.31,center:c,radius:.04,direction:[1,0,.25],cycles:3.2},
    {op:'stroke',brush:'crease',strength:.31,center:d,radius:.023},
    {op:'stroke',brush:'smooth',strength:.09,center:c,radius:.045}
  ]};
  const start=performance.now();
  const {mesh,report}=sculpt(cage,recipe);
  const sculptMs=performance.now()-start;
  const stalk=loft([
    {center:[.000,.119,0],radius:.015,roll:0},
    {center:[.000,.128,0],radius:.019,roll:.07},
    {center:[.001,.138,0],radius:.014,roll:.16},
    {center:[-.002,.151,.001],radius:.010,roll:.29},
    {center:[-.011,.165,.003],radius:.009,roll:.45},
    {center:[-.012,.183,.006],radius:.0078,roll:.63},
    {center:[-.005,.193,.008],radius:.0072,roll:.76},
    {center:[-.004,.195,.008],radius:.006,roll:.78}
  ],{follow:true,steps:4,profile:Array.from({length:42},(_,i)=>{
    const t=i*Math.PI/21,r=1-.13*Math.sin(t*7)+.035*Math.cos(14*t);
    return [Math.cos(t)*r,Math.sin(t)*r];
  })});
  const vine:Vec[]=[[0,.149,-.001],[.011,.154,.001],[.021,.165,.006],[.038,.17,.011]];
  for(let i=0;i<=43;i++){
    const f=i/43,theta=Math.PI*.5-2*Math.PI*1.77*f;
    const r=.016-.013*f;
    vine.push([.053+r*Math.cos(theta),.1575+r*Math.sin(theta),.016+.009*f]);
  }
  const tendril=sweep(vine,.00155,{steps:2,sides:12,reference:[0,0,1]});
  const parts=[
    {id:'marigold.body',name:'Marigold | hand folded rind',mesh,material_id:'marigold.amber',meta:{generator:'winterSquash',version:1,ribs:11,sides:110,rings:34,recipe}},
    {id:'marigold.stem',name:'Marigold | cork stem',mesh:stalk,material_id:'marigold.cork',meta:{construction:stalk.recipe}},
    {id:'marigold.coil',name:'Marigold | corkscrew tendril',mesh:tendril,material_id:'marigold.vine',meta:{construction:tendril.recipe}}
  ];
  const quality=parts.map(({id,mesh})=>({id,...diagnose(mesh)}));
  for(const q of quality) {
    if(!q.indexedClosed||q.signedVolume<=0||q.selfIntersections||q.truncated||q.invalidNormals||q.reversedNormals)
      throw Error('Inspect '+q.id+': '+JSON.stringify(q));
  }
  const floor=bounds(mesh.positions)[0][1];
  const material=(id:string,color:Vec,roughness:number)=>({op:'create_material',args:{id:'marigold.'+id,name:'Marigold '+id,base_color:[...color,1],roughness,metallic:0}});
  const commands=[
    material('amber',[.81,.168,.019],.46),
    material('cork',[.185,.087,.032],.86),
    material('vine',[.115,.195,.038],.63),
    ...parts.map(({id,name,material_id,mesh,meta})=>{
      const {positions,indices,uvs,normals}=mesh;
      return {op:'create_mesh',args:{id,name,material_id,position:[0,-floor,0],positions,indices,...(uvs.length?{uvs}:{}),normals,metadata:meta}};
    })
  ];
  return {commands,report,quality,sculptMs};
}

if(import.meta.main) {
  const m=botanical();
  console.log(JSON.stringify({report:m.report,ms:m.sculptMs,quality:m.quality,bytes:JSON.stringify(m.commands).length},null,2));
}
