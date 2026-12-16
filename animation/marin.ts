import type { Bone, Rig, Skin, V } from './runtime';

export type Command={op:string;args:Record<string,unknown>};
type Influence=string|[string,string,number];
type Row=[number,number,number,number?,number?]; // y, profile radii x/z, offsets x/z
export const sides=['L','R'] as const;
export const round=(v:number)=>Math.round(v*1e6)/1e6;
const rgb=(hex:number)=>[16,8,0].map(shift=>{
  const c=((hex>>shift)&255)/255;
  return round(c<=.04045?c/12.92:((c+.055)/1.055)**2.4);
});
const swatches={
  coat:[0x24486b,'Indigo waterman jacket'],pants:[0x65574c,'Canvas trousers'],
  shirt:[0xf7e1ae,'Sailcloth shirt'],skin:[0xc98964,'Sun warmed skin'],
  boots:[0x3c2921,'Waxed leather boots'],hair:[0x372622,'Chestnut beard'],
  sash:[0xc43b2d,'Vermilion sash'],brass:[0xe3ad47,'Brass buttons'],
  cap:[0x182f45,'Felt cap and piping']
} as const;
class Tailor {
  vertices:V[]=[];
  faces:number[][]=[];
  uvs:number[]=[];
  joints:number[]=[];
  weights:number[]=[];
  constructor(private jointIndex:Map<string,number>){}
  private index(key:string){
    const i=this.jointIndex.get(key);
    if(i===undefined)throw Error('Unknown joint '+key);
    return i;
  }
  loft(rows:Row[],influence:Influence|((y:number)=>Influence),sides=10){
    const first=this.vertices.length;
    for(const [y,rx,rz,dx=0,dz=0] of rows){
      const row=typeof influence==='function'?influence(y):influence;
      const [a,b,w]=typeof row==='string'?[row,row,0]:row;
      for(let i=0;i<sides;i++){
        const phi=i*2*Math.PI/sides;
        const x=dx+rx*Math.cos(phi),z=dz+rz*Math.sin(phi);
        this.vertices.push([round(x),round(y),round(z)]);
        this.uvs.push(round(x+.35*z),round(y));
        this.joints.push(this.index(a),w?this.index(b):0,0,0);
        this.weights.push(round(1-w),round(w),0,0);
      }
    }
    // The lower (+x towards +z) and upper caps have opposite winding.
    this.faces.push(Array.from({length:sides},(_,i)=>first+i));
    this.faces.push(Array.from({length:sides},(_,i)=>this.vertices.length-i-1));
    for(let row=1;row<rows.length;row++)for(let i=0;i<sides;i++){
      const a=first+(row-1)*sides+i,b=first+(row-1)*sides+(i+1)%sides;
      this.faces.push([a,a+sides,b+sides],[a,b+sides,b]);
    }
  }
  oval(center:V,size:V,bone:string,sides=8) {
    const [x,y,z]=center,[a,b,c]=size;
    this.loft([-.92,-.6,0,.6,.92].map(h=>{
      const f=Math.sqrt(1-h*h);
      return [y+b*h,a*f,c*f,x,z] as Row;
    }),bone,sides);
  }
}
export function tailor(origin:V,yaw:number) {
  const commands:Command[]=[],bones:Bone[]=[],skins:Skin[]=[];
  const index=new Map<string,number>();
  const push=(op:string,args:Record<string,unknown>)=>commands.push({op,args});
  push('create_object',{id:'marin',name:'Marin - Marseille dockhand',kind:'group',
    position:origin,rotation:[0,yaw,0],metadata:{period:'19th century',facing:'+X',height_m:1.78}});
  function joint(key:string,parent:string,position:V,name:string,min:V=[-1.2,-1.6,-2.8],max:V=[1.2,1.6,2.8]){
    const id='marin.'+key;
    index.set(key,bones.length);
    bones.push({id,min,max});
    push('create_object',{id,name,kind:'group',parent_id:parent?'marin.'+parent:'marin',position,metadata:{role:'joint'}});
  }
  joint('path','',[0,0,0],'Root motion',[-1,-6.4,-1],[1,6.4,1]);
  joint('hips','path',[0,.936,0],'Pelvis');
  joint('chest','hips',[0,.238,0],'Ribcage');
  joint('head','chest',[0,.324,0],'Neck and head',[-.46,-1.23,-.58],[.46,1.23,.58]);
  joint('brow','head',[.094,.138,0],'Eyebrows');
  joint('jaw','head',[.035,.079,0],'Jaw');
  for(const s of sides){
    const sign=s==='L'?-1:1;
    joint('thigh'+s,'hips',[0,0,sign*.099],'Hip '+s);
    joint('shin'+s,'thigh'+s,[0,-.438,0],'Knee '+s,[-.06,-.06,-2.72],[.06,.06,.01]);
    joint('foot'+s,'shin'+s,[0,-.416,0],'Ankle '+s,[-.46,-.65,-1.1],[.46,.65,2.2]);
    joint('arm'+s,'chest',[0,.27,sign*.202],'Shoulder '+s);
    joint('elbow'+s,'arm'+s,[0,-.292,0],'Elbow '+s,[-.25,-.25,-.02],[.25,.25,2.62]);
    joint('hand'+s,'elbow'+s,[0,-.237,0],'Wrist '+s);
  }
  const work=Object.fromEntries(Object.keys(swatches).map(k=>[k,new Tailor(index)])) as Record<keyof typeof swatches,Tailor>;
  const {coat,pants,shirt,skin,boots,hair,sash,brass,cap}=work;
  // Profiles lofted in bind space. Blended weights soften belt, knees and elbows.
  const torso=(y:number):Influence=>y>1.24?'chest':y<1.06?'hips':['hips','chest',(y-1.06)/.18];
  coat.loft([[.942,.123,.17],[.973,.133,.173],[1.09,.115,.15],[1.17,.112,.154],
    [1.31,.139,.181],[1.394,.135,.203],[1.451,.112,.202],[1.491,.073,.08]],torso,14);
  pants.loft([[.842,.084,.142],[.878,.115,.163],[.932,.123,.17],[.977,.11,.155]],'hips');
  sash.loft([[1.006,.132,.178],[1.022,.136,.175],[1.065,.127,.17],[1.079,.124,.165]],torso,14);
  shirt.loft([[1.288,.012,.011,.135],[1.39,.018,.052,.128],[1.443,.025,.099,.106],[1.48,.022,.059,.085]],'chest');
  cap.loft([[1.43,.094,.106],[1.464,.101,.111],[1.49,.089,.104],[1.501,.074,.086]],'chest',12);
  for(let i=0;i<4;i++)brass.oval([.123+i*.005,1.106+i*.052,.018],[.009,.011,.011],i===0?'hips':'chest',6);
  skin.loft([[1.448,.064,.058],[1.5,.062,.059],[1.562,.063,.065]],y=>y<1.5?'chest':'head');
  skin.loft([[1.507,.055,.051,.037],[1.544,.083,.073,.029],[1.601,.106,.085,.012],
    [1.644,.103,.085,.006],[1.693,.081,.069],[1.724,.048,.041]],'head',12);
  hair.loft([[1.501,.039,.039,.057],[1.515,.078,.058,.047],[1.534,.079,.073,.04],
    [1.559,.069,.077,.037]],'jaw',10);
  skin.oval([.114,1.594,0],[.026,.024,.018],'head');
  for(const side of [-1,1]){
    skin.oval([.002,1.59,side*.08],[.019,.029,.015],'head');
    hair.oval([-.026,1.637,side*.068],[.057,.051,.021],'head');
    hair.oval([.107,1.618,side*.036],[.009,.009,.007],'head',6);
    hair.oval([.104,1.637,side*.038],[.009,.007,.025],'brow',6);
    hair.oval([.117,1.567,side*.018],[.012,.007,.023],'jaw',6);
  }
  hair.oval([-.06,1.635,0],[.063,.086,.088],'head');
  cap.loft([[1.664,.116,.097,-.005],[1.689,.127,.112,-.006],[1.704,.122,.11,-.007]],'head',14);
  cap.loft([[1.673,.084,.079,.092],[1.684,.079,.077,.091]],'head',12);
  coat.loft([[1.697,.125,.114,-.007],[1.716,.142,.12,-.009],[1.746,.127,.096,-.012],[1.757,.034,.033,-.015]],'head',14);
  sash.oval([-.01,1.759,0],[.029,.024,.028],'head');
  for(const s of sides){
    const sign=s==='L'?-1:1,z=.099*sign,arm=.202*sign;
    pants.loft([[.144,.062,.061,0,z],[.188,.079,.068,0,z],[.326,.072,.07,-.008,z],
      [.422,.063,.061,0,z],[.466,.069,.066,.006,z],[.497,.074,.07,.012,z],
      [.528,.076,.072,.006,z],[.568,.074,.069,0,z],[.706,.089,.081,0,z],
      [.81,.095,.093,0,z],[.887,.105,.092,0,z],[.941,.094,.08,0,z]],
      y=>y>.90?['thigh'+s,'hips',.6]:y>.57?'thigh'+s:y<.42?'shin'+s:['shin'+s,'thigh'+s,(y-.42)/.15]);
    boots.loft([[0,.131,.059,.048,z],[.021,.14,.064,.048,z],[.058,.135,.065,.045,z],
      [.084,.093,.057,.016,z],[.122,.073,.062,0,z],[.178,.073,.062,0,z]],
      y=>y<.083?'foot'+s:y<.14?['foot'+s,'shin'+s,.6]:'shin'+s);
    cap.loft([[.159,.074,.065,0,z],[.173,.084,.07,0,z],[.188,.082,.069,0,z]],'shin'+s,10);
    coat.loft([[.976,.046,.051,0,arm],[1.024,.057,.052,0,arm],[1.092,.059,.057,0,arm],
      [1.125,.054,.056,0,arm],[1.152,.056,.058,-.004,arm],[1.18,.06,.063,0,arm],
      [1.227,.067,.064,0,arm],[1.364,.074,.073,0,arm],[1.433,.074,.072,0,arm],
      [1.479,.05,.049,0,arm-sign*.02]],
      y=>y>1.45?['arm'+s,'chest',.3]:y>1.20?'arm'+s:y<1.10?'elbow'+s:['elbow'+s,'arm'+s,(y-1.1)/.10]);
    shirt.loft([[.933,.044,.044,0,arm],[.955,.05,.047,0,arm],[1.0,.051,.052,0,arm]],'elbow'+s,8);
    skin.loft([[.797,.026,.018,.016,arm],[.819,.04,.024,.016,arm],
      [.866,.049,.03,.008,arm],[.916,.037,.03,0,arm],[.95,.037,.033,0,arm]],'hand'+s,8);
    skin.oval([.043,.867,arm-sign*.018],[.021,.043,.022],'hand'+s,6);
  }
  for(const key of Object.keys(work) as (keyof typeof swatches)[]){
    const g=work[key],id='marin.'+key,material_id='fabric.'+key;
    const [hex,name]=swatches[key];
    push('upsert_material',{id:material_id,name,base_color:[...rgb(hex),1],metallic:key==='brass'?.8:0,roughness:key==='brass'?.32:.81});
    push('create_mesh',{id,name,parent_id:'marin',mesh_id:'body.'+key,material_id,
      vertices:g.vertices,faces:g.faces,uvs:g.uvs,metadata:{skin:'marin.rig'}});
    skins.push({target:id,joints:g.joints,weights:g.weights});
  }
  const rig:Rig={id:'marin.rig',root:'marin',bones,skins};
  return {commands,rig};
}
