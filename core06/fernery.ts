/** An authored request, not an engine command or a special-case renderer.
 * "Give the botanic garden a timber fernery, hinged clerestory lights, tiled
 * aisle, stone beds, distinct planted specimens and a working potting bench."
 * Physical dimensions in metres; front opens to +Z. */
import {Forms,rand,TAU} from '../examples/forms.mjs';
import type {Vector,Scene,Args} from '../app/contracts';
import assert from 'node:assert/strict';
type Plan={op:string;args:Args};
type Shape=InstanceType<typeof Forms>;
const angle=Math.atan(.55);
const palette={
 cedar:[.046,.145,.116],jade:[.097,.29,.202],saffron:[.945,.423,.051],bronze:[.63,.345,.091],
 stone:[.765,.629,.441],pale:[.946,.864,.692],tile:[.538,.15,.081],sand:[.498,.359,.248],
 glass:[.19,.573,.666,.26],soil:[.104,.061,.04],brick:[.46,.185,.092],copper:[.722,.285,.116],
 spruce:[.034,.185,.042],sorrel:[.156,.436,.057],lime:[.389,.598,.092],mist:[.29,.41,.296]
} as const;
type Hue=keyof typeof palette;
const at=(x:number,y:number,z:number):Vector=>[x,y,z];
export function nursery(bays=6,seed=1903){
  assert(Number.isInteger(bays)&&bays>=4&&bays<=9);
  assert(Number.isSafeInteger(seed)&&seed>=0&&seed<=0xffffffff);
  const commands:Plan[]=[],models=new Set<string>(),R=rand(seed);
  const add=(op:string,args:Args)=>commands.push({op,args});
  const group=(id:string,name:string,position:Vector=[0,0,0],rotation:Vector=[0,0,0],parent_id='nursery',metadata:Args={})=>{
    add('create_object',{kind:'group',id,name,position,rotation,parent_id,metadata});return id;
  };
  const piece=(parent_id:string,id:string,name:string,hue:Hue,model:()=>Shape,key=id,position?:Vector,rotation?:Vector)=>{
    const mesh_id='nursery_'+key;
    const args={id,name,mesh_id,material_id:'paint_'+hue,parent_id,position,rotation};
    if(models.has(key)){add('create_object',{...args,kind:'mesh'});return}
    const {vertices,faces,uvs}=model();
    assert(vertices.length>0);
    models.add(key);add('create_mesh',{...args,vertices,faces,uvs});
  };
  for(const [hue,value] of Object.entries(palette)){
    add('create_material',{id:'paint_'+hue,name:'Fernery / '+hue,
      base_color:value.length===4?value:[...value,1],
      metallic:hue==='bronze'?.62:0,roughness:hue==='glass'?.15:hue==='bronze'?.32:.79});
  }
  add('create_object',{kind:'group',id:'nursery',name:'Alderwick fernery',metadata:{bays,seed,width:6,depth:bays*1.4,unit:'m'}});
  const end=bays*.7,span=2*end,seat=4.31,edge=seat-(3-.14)*.55;
  const floor=group('floor','Garden and tiled entrance');
  piece(floor,'ground','Sunken lawn','mist',()=>new Forms().box([0,-.387,0],[164,.25,164]));
  piece(floor,'footing','Dressed sandstone foundation','sand',()=>new Forms().box([0,-.143,0],[6.55,.24,span+.58],.032));
  piece(floor,'entry','Broad entrance step','stone',()=>new Forms().box([0,-.184,end+.515],[2.77,.157,.61],.022)
    .box([0,-.211,end+3.07],[1.82,.102,4.54]));
  piece(floor,'paving','Chamfered limestone floor','stone',()=>new Forms().box([0,-.013,0],[6.32,.025,span+.27],.015));
  for(const band of [0,1])piece(floor,'tiles'+band,'Glazed checker tiles',band?'tile':'pale',()=>{
    const g=new Forms(),count=4*bays;
    for(let j=4;j<count;j++)for(let i=0;i<4;i++)if((i+j)%2===band)
      g.box([(i-1.5)*.35,.008,-end+(j+.5)*.35],[.344,.014,.344]);
    return g;
  });
  const skeleton=group('structure','Timber ribs and ridge lantern');
  piece(skeleton,'ribs','Bolted trusses','cedar',()=>{
    const g=new Forms();
    for(let j=0;j<=bays;j++){
      const z=-end+1.4*j;
      for(const s of [-1,1]){
        g.box([s*3,edge/2,z],[.12,edge,.108]);
        g.beam([s*3,edge,z],[0,4.387,z],.075,6);
        g.beam([s*3,edge-.64,z],[s*2.22,edge,z],.046,6);
        g.beam([0,edge,z],[s*1.63,edge+.746,z],.035,6);
      }
      g.box([0,edge,z],[6.14,.098,.083]);
      g.box([0,3.547,z],[.076,1.56,.076]);
    }
    return g.box([0,4.39,0],[.185,.116,span+.34]);
  });
  piece(skeleton,'plates','Gilded mounting collars and transom','bronze',()=>{
    const g=new Forms();
    for(let j=0;j<=bays;j++){
      const z=-end+1.4*j;
      for(const s of [-1,1])for(const y of [.78,edge-.13])
        g.box([s*3,y,z],[.157,.112,.151],.01);
      g.sweep([4.41,4.54,4.59,4.66,4.77].map(y=>[0,y,z]),[.089,.043,.083,.074,.012],8);
    }
    return g;
  });
  for(const s of [-1,1]){
    const side=s===1?'east':'west',wall=group(side,side+' elevation');
    piece(wall,side+'_wall','Brick plinth','brick',()=>{
      const g=new Forms();
      for(let k=0;k<3;k++)for(let j=0;j<3*bays;j++)g.box([s*3,.112+k*.224,-end+(j+.5)*1.4/3],[.21,.22,.458],.012);
      return g;
    });
    piece(wall,side+'_lip','Limestone coping and eaves','stone',()=>new Forms().box([s*3,.706,0],[.296,.084,span+.14],.012)
      .box([s*3,edge+.025,0],[.208,.115,span+.27]));
    piece(wall,side+'_light','Teal side lights','glass',()=>new Forms().box([s*3,1.72,0],[.014,1.96,span]));
    piece(wall,side+'_posts','Timber mullions','jade',()=>{
      const g=new Forms().box([s*3,1.985,0],[.08,.072,span]);
      for(let j=0;j<bays;j++)g.box([s*3,1.74,-end+1.4*j+.7],[.064,2,.057]);
      return g;
    });
    for(let j=0;j<bays;j++){
      const z=-end+1.4*j+.7,hinge=at(s*.14,seat,z),tilt=at(0,0,-s*angle);
      const id=side+'_vent_'+j;
      const vent=group(id,side+' ridge vent '+(j+1),hinge,tilt,wall,{hinged:true,exposure:side,sequence:j});
      piece(vent,id+'_frame','Hinged vent frame','jade',()=>{
        const g=new Forms();
        for(const dx of [.036,.942])g.box([s*dx,0,0],[.072,.079,1.285]);
        for(const dz of [-.614,0,.614])g.box([s*.489,0,dz],[.841,.055,.054]);
        return g;
      },side+'_frame');
      piece(vent,id+'_pane','Clerestory pane','glass',()=>new Forms().box([s*.489,0,0],[.85,.011,1.197]),side+'_pane');
      const outer=group(side+'_roof_'+j,'Fixed roof bay',hinge,tilt,wall);
      const last=(3.07-.14)/Math.cos(angle),start=.99;
      piece(outer,outer+'_frame','Pitched sash and rail','cedar',()=>new Forms()
        .box([s*(last+start)/2,0,0],[last-start,.054,.053])
        .box([s*1.024,0,0],[.068,.076,1.4]).box([s*2.162,0,0],[.055,.058,1.4]),side+'_sash');
      piece(outer,outer+'_pane','Fixed glass roof','glass',()=>new Forms().box([s*(last+start)/2,0,0],[last-start,.015,1.34]),side+'_roof');
    }
  }
  for(const s of [-1,1]){
    const suffix=s===1?'front':'rear',z=s*end,host=group(suffix,'Gable '+suffix,[0,0,z]);
    piece(host,suffix+'_arches','Radial fanlight','jade',()=>{
      const g=new Forms();
      for(const x of [-2.05,-1,1,2.05])g.box([x,edge/2,0],[.095,edge,.096]);
      for(const u of [-1,1]){
        g.box([u*2,.535,0],[2,.11,.15]).box([u*2,1.88,0],[2,.083,.093]);
        for(let a=1;a<4;a++){
          const x=a*.72*u;
          g.beam([0,edge,0],[x,4.387-Math.abs(x)*.55,0],.028,6);
        }
      }
      return g;
    });
    piece(host,suffix+'_glass','Glazed ends','glass',()=>{
      const g=new Forms();
      for(const u of [-1,1])g.box([u*2,1.596,0],[1.98,2.14,.014]);
      if(s===-1)g.box([0,1.35,0],[2,2.68,.014]);
      return g.loft([-.01,.01].map(d=>[[-2.93,edge,d],[2.93,edge,d],[0,4.36,d]]));
    });
    piece(host,suffix+'_base','Entry skirt','brick',()=>{
      const g=new Forms();
      for(const u of [-1,1])g.box([u*2,.245,0],[2,.49,.16]);
      if(s===-1)g.box([0,.245,0],[2,.49,.16]);
      return g;
    });
  }
  for(const s of [-1,1]){
    const door=group(s>0?'rightdoor':'leftdoor','Open Dutch leaf',[s*.99,0,0],[0,s*1.305,0],'front');
    piece(door,door+'_wood','Panelled door','cedar',()=>new Forms()
      .box([-s*.48,.38,0],[.938,.716,.073])
      .box([-s*.045,1.35,0],[.081,2.65,.092]).box([-s*.918,1.35,0],[.081,2.65,.092])
      .box([-s*.48,2.601,0],[.936,.089,.083]).box([-s*.48,1.79,0],[.936,.063,.061]));
    piece(door,door+'_glass','Door light','glass',()=>new Forms().box([-s*.48,1.66,0],[.836,1.848,.01]));
    piece(door,door+'_bronze','Brass pull','bronze',()=>new Forms().beam([-s*.92,1.06,.091],[-s*.92,1.34,.091],.025,7)
      .beam([-s*.92,1.08,0],[-s*.92,1.08,.091],.023,7).beam([-s*.92,1.32,0],[-s*.92,1.32,.091],.023,7));
  }
  const garden=group('garden','Fern beds and potting station');
  for(const s of [-1,1]){
    const len=span-2.5,bed=group(s>0?'bed1':'bed2','Stone raised fern border',[s*1.904,0,.37],[0,0,0],garden);
    piece(bed,bed+'_stone','Raised sandstone bed','stone',()=>new Forms().box([0,.213,0],[1.549,.426,len],.039)
      .box([0,.451,0],[1.623,.087,len+.07],.022),'planter');
    piece(bed,bed+'_soil','Potting earth','soil',()=>new Forms().box([0,.499,0],[1.438,.02,len-.105]),'earth');
    for(let j=0;j<2*bays-3;j++){
      const p=at((j%2?.237:-.283)+.08*R(),.508,(j+.5)/(2*bays-3)*len-len/2);
      const root=group(bed+'_f'+j,'Specimen '+(j+1),p,[0,R()*TAU,0],bed);
      const form=(j+(s===1?1:0))%4;
      for(let layer=0;layer<2;layer++)piece(root,root+'_frond'+layer,'Arched fronds',
        layer?(j%3?'sorrel':'lime'):'spruce',()=>fronds(form,layer),'fronds'+form+'_'+layer);
    }
  }
  const bench=group('bench','Propagation bench',[0,0,-end+.648],[0,0,0],garden);
  piece(bench,'bench_top','Reclaimed oak slab','brick',()=>new Forms().box([0,.866,0],[4.65,.083,.91],.015));
  piece(bench,'bench_legs','Braced legs','cedar',()=>{
    const g=new Forms();
    for(const x of [-2.155,0,2.155])for(const z of [-.36,.36])g.box([x,.4125,z],[.115,.824,.114]);
    return g.box([0,.32,0],[4.49,.065,.793]);
  });
  for(let i=0;i<7;i++){
    const row=group('pot'+i,'Fluted terracotta pot',[(i-3)*.613,.908,-.055],[0,.8*i,0],bench);
    piece(row,'pot'+i+'_body','Wheel thrown planter',i%2?'copper':'saffron',()=>new Forms().sweep(
      [0,.044,.256,.265,.32].map(v=>[0,v,0]),[.141,.142,.185,.206,.206],12),'terracotta');
    piece(row,'pot'+i+'_green','Planting','sorrel',()=>fronds(3,1,.44),'potplant',[0,.313,0]);
  }
  // Courtyard: geometry, not a backdrop. Wrapped garden wall, independent
  // topiaries and clipped perimeter beds. Keep a full-width entry clear.
  const court=group('court','Botanic garden court');
  piece(court,'perimeter','Garden enclosure','sand',()=>{
    const g=new Forms().box([0,.455,-end-5.75],[24,1.434,.42]);
    for(const s of [-1,1])g.box([s*11.8,.455,-1],[.42,1.434,span+8.67]);
    return g;
  });
  piece(court,'wall_cap','Garden parapet','stone',()=>{
    const g=new Forms().box([0,1.228,-end-5.75],[24.16,.114,.566]);
    for(const s of [-1,1])g.box([s*11.8,1.228,-1],[.566,.114,span+8.67]);
    return g;
  });
  for(const x of [-1,1]){
    const k=x===1?'right':'left';
    const parterre=group('court_'+k,'Clipped box garden',[x*2.63,0,end+1.246],[0,0,0],court);
    piece(parterre,k+'_bed','Border kerb','stone',()=>new Forms().box([0,-.127,0],[2.405,.27,1.365],.026),'border');
    piece(parterre,k+'_hedge','Pleached box','spruce',()=>{
      const g=new Forms();
      for(let i=0;i<4;i++)for(let j=0;j<2;j++){
        const y=.374+.04*Math.sin(i*17+j);
        g.box([-.851+.566*i,.008+y/2,(j-.5)*.571],[.584,y,.593],.102);
      }
      return g;
    },'hedge');
    for(let j=0;j<4;j++){
      const tree=group('hedge_'+k+j,'Cypress tree',[x*(5.2+(j%2)*.715),-.262,(-end-2.54)+j*2.943],[0,R()*TAU,0],court);
      piece(tree,tree+'_trunk','Trunk','brick',()=>new Forms().beam([0,0,0],[0,.58,0],.137,8,.089),'trunk');
      const h=3.06+R()*1.93;
      piece(tree,tree+'_foliage','Evergreen',j%2?'jade':'spruce',()=>new Forms().sweep(
        [.39,.62,1.12,h*.64,h*.89,h].map(y=>[.04*y,y,0]),[.202,.437,.514,.399,.202,.022],9));
    }
    piece(court,'side_path_'+k,'Side parterre','sorrel',()=>{
      const g=new Forms();
      for(let j=0;j<bays;j++){
        const h=.547+.14*Math.sin(j);
        g.box([x*4.062,-.262+h/2,-end+.7+j*1.4],[.743,h,1.422],.106);
      }
      return g;
    },'bank_'+k);
  }
  piece(court,'orchard','Clipped trees beyond the wall','spruce',()=>{
    const g=new Forms();
    for(let j=0;j<15;j++){
      const x=-11.76+j*1.68,h=2.52+R()*2.774;
      g.sweep([-.262,.88,h*.68,h*.91,h].map(y=>[x,y,-end-6.83]),[.399,1.17,.916,.541,.056],9);
    }
    return g;
  });
  add('create_light',{id:'morning',name:'Southeast sun',position:[8,12,7],
    metadata:{target:[0,0,0],type:'directional',color:[1,.866,.686],intensity:2.67}});
  for(const [id,position,target,fov] of [
    ['exterior',at(9.373,6.68,end+8.205),at(0,1.8,.384),43],
    ['hall',at(.05,1.68,end+.35),at(0,1.56,-end+.5),70],
    ['ridge',at(4.755,5.17,end+.87),at(.32,3.68,1.026),49]
  ] as const)add('create_camera',{id,name:'Fernery '+id,position,metadata:{target,fov,near:.036,far:125,active:id==='exterior'}});
  return commands;
}
function fronds(form:number,layer:number,scale=1){
  const g=new Forms(),r=rand(721*form+179*layer);
  for(let k=0;k<7;k++){
    const a=TAU*(k+.31*layer)/7+.4*r();
    const span=(layer?.46:.588)*scale*(.84+r()*.34),height=(layer?.846:.427)*scale*(.79+form*.094+.37*r());
    const dx=Math.cos(a),dz=Math.sin(a),width=(.081+.037*r())*scale;
    g.sheet(2,6,(u:number,t:number)=>{
      const side=(2*u-1)*width*(.076+Math.sin(Math.PI*t));
      const reach=span*t*t;
      const lift=height*(1.68*t-.815*t*t)+(.016*scale*Math.sin(Math.PI*t))*(u===.5?1:0);
      return [dx*reach-dz*side,lift,dz*reach+dx*side];
    },[0,-.007*scale,0]);
  }
  return g;
}
export function ventRevision(scene:Scene):Plan[]{
  const result:Plan[]=[];
  for(const vent of scene.objects.filter(o=>o.metadata.hinged===true&&o.metadata.exposure==='east')){
    const frame=scene.objects.find(o=>o.parent_id===vent.id&&o.id===vent.id+'_frame');
    assert(frame&&!frame.locked&&!vent.locked&&frame.material_id==='paint_jade');
    result.push({op:'transform_object',args:{id:vent.id,rotation:[0,0,.438]}},
      {op:'assign_material',args:{id:frame.id,material_id:'paint_saffron'}});
  }
  return result;
}
