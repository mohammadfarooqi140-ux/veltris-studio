import { Workshop, pose, trig, TAU, series, rad } from './workshop.mjs';
import { rand } from '../forms.mjs';

function palette(b) {
  for(const [id,hex,preset] of [
    ['lime','#FFF0D6','aged_plaster'],['salt','#FFF9E0','limestone'],
    ['stucco','#D8BC99','aged_plaster'],['shadow','#263945','wood'],
    ['paint','#1F7879','wood'],['stone','#AF8265','limestone'],
    ['paving','#E7C69F','limestone'],['roof','#A24026','terracotta'],
    ['tile','#D66936','terracotta'],['ochre','#DD9456','terracotta'],
    ['cloud','#FFF9E8','fabric'],['bronze','#63432D','wood'],
    ['sail','#FFECD9','fabric'],['spray','#B0E3DB','fabric'],
    ['cliff','#A37966','limestone'],['bedrock','#776261','limestone'],
    ['ridge','#967E72','limestone'],['blue','#648497','limestone'],
    ['haze','#90A3AD','limestone'],['pine','#204B40','aged_plaster'],
    ['leaf','#497142','aged_plaster'],['olive','#879448','aged_plaster'],
    ['pink','#D13E4A','aged_plaster'],['flower','#F3805E','aged_plaster']
  ])b.color(id,hex,preset,0,.86);
  b.color('sea_blue','#0E8291','water',.04,.44);
  b.color('copper','#CD8546','metal',.7,.31);
  b.color('verde','#22777A','metal',.5,.39);
  b.color('dark_glass','#0B344D','glass',.53,.19);
}
function island(b,parent,id,point,size,mat,rng,rings=6,n=9){
  const [x,y,z]=point,[w,h,d]=size;
  b.shape(parent,id,mat,a=>{
    a.loft(series(rings,j=>{
      const u=j/(rings-1), f=Math.pow(1-u*.99,mat==='blue'||mat==='haze'?1.13:.52);
      return series(n,i=>{
        const [c,s]=trig(TAU*i/n+.1*u),k=f*(.87+.28*rng());
        return [x+w*(k*c+.23*u),y+h*(u+.06*rng()),z+d*k*s];
      });
    }));
  });
}
function cypress(b,parent,i,x,y,z,h,rng) {
  const tree=b.group('cypress_'+i,'Cypress',parent,pose([x,y,z]));
  b.shape(tree,'trunk_'+i,'bronze',a=>a.beam([0,0,0],[0,h*.67,0],h*.031,7,h*.015));
  for(let layer=0;layer<2;layer++)b.shape(tree,'foliage_'+i+'_'+layer,layer?'leaf':'pine',a=>{
    for(let k=0;k<(layer?5:7);k++) {
      const [u,v]=trig(TAU*k/7+layer*.41);
      const q=.13+.4*rng(), tall=layer?.46:.74;
      const spread=layer?.072:.054;
      const base=layer?q:.14+.08*rng();
      a.loft(series(7,j=>{
        const s=j/6, r=h*(layer?.044:.068)*(.025+Math.sin(Math.PI*(.12+.87*s))**.67)*(1.12-.4*s);
        return series(7,t=>{
          const [c,d]=trig(TAU*t/7+.12*j),gain=.8+.42*rng();
          return [h*spread*u*(1-s*s)+r*c*gain,h*(base+tall*s),h*spread*v*(1-s*s)+r*d*gain];
        });
      }));
    }
  });
}
function planters(b,root,rng){
  for(const [i,[x,z,r]] of [[-4.2,2.1,.45],[1.28,1.75,.48],[2.38,1.77,.29],[-5.82,3.4,.41],[3.28,.13,.42]].entries()) {
    const id='pot_'+i, group=b.group(id,'Hand thrown pot',root,pose([x,1.02,z],[0,0,0],[r,r,r]));
    b.shape(group,id+'_urn',i%2?'paint':'tile',a=>a.turn([0,0,0],
      [[0,.06],[0,.58],[.12,.69],[1,.97],[1.34,.86],[1.51,.74],[1.54,.91],[1.7,.91],[1.7,.71],[1.54,.61],[1.44,.06]],22));
    b.shape(group,id+'_lip','salt',a=>a.ring([0,1.58,0],.92,.87,.079,false,22));
    b.shape(group,id+'_soil','bronze',a=>a.drum([0,1.54,0],.7,.08,false,20));
    for(const mat of ['pine','leaf','olive']) b.shape(group,id+'_'+mat,mat,a=>{
      for(let k=0;k<7;k++){
        const [u,v]=trig(TAU*rng()),l=.57+.89*rng();
        a.sweep([[u*.3,1.48,v*.3],[u*.6,2.14,v*.6],[u*l,1.67+l*.55,v*l]],[.09,.22,.026],5);
      }
    });
  }
}
function bays(b,root){
  const hall=b.group('hall','Limewashed observation hall',root);
  b.shape(hall,'nave','lime',a=>a.box([-2,2.84,-1.15],[7.5,3.72,4.44],.046));
  b.shape(hall,'terrace','paving',a=>a.box([-1.235,.834,-.15],[11.95,.37,8.02],.06));
  b.shape(hall,'terrace_cap','salt',a=>a.box([-1.235,.919,-.15],[12.06,.091,8.07],.019));
  b.shape(hall,'cornice','stucco',a=>{
    a.box([-2,4.36,-1.15],[7.85,.21,4.72],.03);
    a.box([-2,1.22,-1.15],[7.68,.39,4.58],.03);
    a.box([-2,4.6,-1.15],[8,.18,4.91],.04);
  });
  b.shape(hall,'moulding','salt',a=>{
    a.box([-2,4.45,-1.15],[7.94,.085,4.85],.02);
    a.box([-2,1.46,-1.15],[7.69,.09,4.62],.01);
  });
  for(const [i,x] of [-4.46,-2,.46].entries()){
    const frame=b.group('window_'+i,'Arched bay',hall,pose([x,1.02,1.15]));
    b.shape(frame,'arch_'+i,'salt',a=>a.arch(0,0,0,1.84,3.12,.13,16),undefined,undefined,'outer_arch');
    b.shape(frame,'alcove_'+i,'shadow',a=>a.arch(0,0,.126,1.53,2.99,.052,16),undefined,undefined,'inner_arch');
    b.shape(frame,'glass_'+i,'dark_glass',a=>a.arch(0,0,.17,1.37,2.92,.05,16),undefined,undefined,'glazing');
    b.shape(frame,'frame_'+i,'paint',a=>{
      a.box([0,1.08,.24],[.1,2.16,.07]);
      for(const s of [-1,1])a.box([s*.67,1.09,.24],[.093,2.18,.1]);
      for(const h of [.7,1.46,2.14])a.box([0,h,.252],[1.44,.086,.08]);
      for(let j=1;j<6;j++){
        const [u,v]=trig(Math.PI*j/6);
        a.beam([0,2.14,.245],[u*.714,2.14+v*.714,.245],.029,6);
      }
    },undefined,undefined,'teal_mullions');
    if(i===1){
      b.shape(frame,'door_panels','paint',a=>{
        for(let j=0;j<6;j++)a.box([-.527+j*.21,1.044,.243],[.193,2.05,.046]);
      });
      b.shape(frame,'handles','copper',a=>{
        for(const d of [-1,1])a.beam([.12*d,.92,.28],[.12*d,1.27,.28],.039,8);
      });
    } else {
      b.shape(frame,'sills_'+i,'stucco',a=>a.box([0,.38,.22],[1.61,.76,.32],.037));
      b.shape(frame,'cap_'+i,'salt',a=>a.box([0,.81,.24],[1.8,.125,.48],.017));
    }
    b.shape(frame,'keystone_'+i,'stucco',a=>a.box([0,3.027,.17],[.26,.31,.16],.026));
  }
  for(let i=0;i<2;i++){
    const side=b.group('louver_'+i,'Side shutters',hall,pose([1.76,1.81,-i*2.02-.04],[0,Math.PI/2,0]));
    b.shape(side,'side_frame_'+i,'shadow',a=>a.box([0,1,.06],[1.46,2,.12]));
    b.shape(side,'laths_'+i,'paint',a=>{
      for(let j=0;j<12;j++)a.box([0,.14+.155*j,.13],[1.34,.128,.09],.014);
      for(const s of [-1,1])a.box([.69*s,1,.13],[.1,1.99,.1]);
      a.box([0,1,.157],[.095,1.99,.13]);
    });
    b.shape(side,'side_cap_'+i,'salt',a=>a.box([0,-.07,.143],[1.68,.16,.32],.03));
  }
  b.shape(hall,'tiled_eaves','roof',a=>a.box([-2,4.71,-1.15],[8.03,.14,5.02]));
  for(let j=0;j<2;j++) b.shape(hall,'tiles_'+j,j?'tile':'ochre',a=>{
    for(let i=j;i<44;i+=2) a.beam([-5.94+.183*i,4.72,1.44],[-5.94+.183*i,4.76,-3.61],.096,8);
  });
  b.shape(hall,'side_eaves','tile',a=>{
    for(let i=0;i<26;i++)a.beam([1.89,4.81,1.3-.19*i],[2.106,4.77,1.3-.19*i],.102,7);
  });
}

function observatory(b,root){
  const dome=b.group('cupola','Oxidized copper dome and slit',root,pose([-1.9,4.72,-1.13]));
  b.shape(dome,'tower','lime',a=>a.drum([0,.59,0],2.21,1.18,false,56));
  b.shape(dome,'apron','stucco',a=>a.drum([0,.24,0],2.33,.3,false,56));
  b.shape(dome,'belt','salt',a=>a.drum([0,1.2,0],2.36,.23,false,56));
  b.shape(dome,'turntable','copper',a=>a.drum([0,1.35,0],2.32,.16,false,56));
  b.shape(dome,'crown','verde',a=>a.loft(series(13,j=>{
    const [u,v]=trig(j/12*1.52);
    return series(56,i=>{
      const [c,s]=trig(TAU*i/56);
      return [2.25*c*u,1.41+2.24*v,2.25*s*u];
    });
  })));
  b.shape(dome,'seams','copper',a=>{
    for(let i=0;i<15;i++){
      const [u,v]=trig(i*TAU/15);
      a.sweep(series(13,k=>{
        const [c,s]=trig(k/12*1.49);
        return [u*c*2.25,1.41+s*2.25,v*c*2.25];
      }),.029,6);
    }
  });
  b.shape(dome,'collar','copper',a=>a.drum([0,3.647,0],.23,.075,false,28));
  b.shape(dome,'ports','dark_glass',a=>{
    for(let i=0;i<21;i++)a.tick([0,.788,0],i*TAU/21,2.19,.24,.082,.5);
  });
  const slot=b.group('aperture','Shutter rails',dome,pose([0,1.41,0],[0,.88,0]));
  b.shape(slot,'slit','shadow',a=>a.sheet(1,17,(u,v)=>[(u-.5)*.87,2.291*Math.sin(v*1.67),2.291*Math.cos(v*1.67)],[0,-.08,-.08]));
  b.shape(slot,'tracks','copper',a=>{
    for(const s of [-1,1])a.sweep(series(17,i=>[.443*s,2.297*Math.sin(i*.104),2.297*Math.cos(i*.104)]),.063,6);
  });
  const optic=b.group('scope','Horizon telescope',slot,pose([0,0,0],[-.486,0,0]));
  b.shape(optic,'telescope','copper',a=>a.drum([0,0,2.73],.28,1.4,true,30));
  b.shape(optic,'aperture_bands','shadow',a=>{
    for(const z of [2.39,2.68,3.42])a.ring([0,0,z],.323,.247,.114,true,32,.019);
  });
  b.shape(optic,'glass','dark_glass',a=>a.drum([0,0,3.44],.257,.036,true,32));
}
function coastRoad(b,root,rng){
  b.shape(root,'base','cliff',a=>a.box([-1.23,-1.05,-.22],[11.83,3.6,7.9],.36));
  // Crag layers, not a flat ground plane. Local axes follow the curved edge.
  for(let i=0;i<14;i++) {
    const bend=i<9?[i*1.29-6.64,3.3]:[4.35,3.2-(i-8)*1.43];
    const [x,z]=bend;
    island(b,root,'buttress_'+i,[x,-3.1,z],[1.37+rng()*.4,3.73-rng()*.48,1.1+rng()*.4],i%3?'cliff':'ridge',rng,5,7);
    island(b,root,'boulder_'+i,[x+(i<9?0:1),-3.1,z+(i<9?1.2:0)],[1.51,1.67+rng()*1.26,1.53],i%2?'bedrock':'ridge',rng,5,6);
  }
  b.shape(root,'walls','lime',a=>{
    for(const x of [-4.89,2.041])a.box([x,1.36,3.55],[4.52,.69,.44],.045);
    a.box([4.38,1.36,-.2],[.48,.69,7.97],.04);
  });
  b.shape(root,'parapets','ochre',a=>{
    for(const x of [-4.89,2.041])a.box([x,1.75,3.55],[4.69,.15,.55],.029);
    a.box([4.38,1.75,-.27],[.59,.15,7.72],.034);
  });
  b.shape(root,'posts','salt',a=>{
    for(const x of [-6.72,-2.68,-.24,4.4]) {
      a.box([x,1.57,3.55],[.68,1.14,.63],.038);
      a.box([x,2.16,3.55],[.79,.15,.74],.027);
    }
  });
  b.shape(root,'stairs','paving',a=>{
    for(let i=0;i<12;i++)a.box([-1.46,.897-.214*i,3.93+.339*i],[2.46,.23,.412],.025);
  });
  b.shape(root,'cheeks','stucco',a=>{
    for(const s of [-1,1])a.beam([-1.46+1.27*s,1.36,3.64],[-1.46+1.27*s,-1.64,8.23],.278,5);
  });
  for(let i=0;i<26;i++){
    const goal=i%2?-4.99:2.59, x=goal+(rng()-.5)*3.49;
    const z=3.87+rng()*.39, h=.88+.74*rng();
    island(b,root,'scrub_'+i,[x,.08,z],[.52,h,.48],i%3?'leaf':'olive',rng,4,6);
    if(i%3) b.shape(root,'flowers_'+i,i%4?'pink':'flower',a=>{
      for(let j=0;j<9;j++){
        const angle=TAU*j/9, size=.078+.034*rng();
        const dx=x+.33*Math.cos(angle), dz=z+.24+.16*Math.sin(angle);
        a.loft(series(3,t=>series(5,k=>{
          const width=size*(t===1?1:.47);
          return [dx+width*Math.cos(TAU*k/5),h-.29+.127*Math.cos(angle)+size*t,dz+width*Math.sin(TAU*k/5)];
        })));
      }
    });
  }
}
function bay(b,root,rng){
  b.shape(root,'sea','sea_blue',a=>a.sheet(32,16,(u,v)=>[(u-.5)*140,-2.59+.09*Math.sin(12*u+65*v)+.045*Math.cos(72*u),10-95*v],[0,-.14,0]));
  b.shape(root,'ripples','spray',a=>{
    for(let i=0;i<95;i++) {
      const x=3+rng()*35, z=6-rng()*42;
      a.box([x,-2.46,z],[.15+rng()*1.24,.016,.04+rng()*.15]);
    }
  });
  for(let j=0;j<2;j++) for(let i=0;i<7;i++){
    const x=-58+i*21+2*j, z=-58+j*26+4*rng();
    const height=j?2.91+rng()*3:4.73+rng()*6.81;
    island(b,root,'island_'+i+'_'+j,[x,-4,z],[15+5*rng(),height,8],j?'blue':'haze',rng,7,11);
  }
  for(let j=0;j<2;j++){
    const boat=b.group('craft_'+j,'Lateen sailboat',root,pose(j?[12.64,-2.59,-16]:[7.43,-2.59,-8.73],
      [0,j?.45:-.16,0],j?[.7,.7,.7]:[1,1,1]));
    b.shape(boat,'hull_'+j,'bronze',a=>a.loft([[-.21,1.09,.32],[.31,1.52,.48]].map(([y,r,d])=>series(11,i=>{
      const [c,s]=trig(TAU*i/11); return [c*r,y+.19*(c**4),s*d];
    }))));
    b.shape(boat,'mast_'+j,'bronze',a=>a.beam([0,0,0],[0,3.98,0],.037,6));
    b.shape(boat,'sails_'+j,'sail',a=>{
      a.sheet(4,4,(u,v)=>[-.08-u*1.68*(1-.968*v),.72+v*3,-.08+.25*Math.sin(u*Math.PI)*(1-v)],[0,0,-.045]);
      a.sheet(4,4,(u,v)=>[.12+u*1.23*(1-.962*v),.7+v*2.5,.1+.16*Math.sin(u*Math.PI)*(1-v)],[0,0,-.034]);
    });
  }
}
export function cala(){
  const b=new Workshop(),rng=rand(49217),root=b.group('cala','Cala | coastal observatory');
  palette(b);
  bay(b,root,rng);
  coastRoad(b,root,rng);
  bays(b,root);
  observatory(b,root);
  planters(b,root,rng);
  for(const [i,[x,z,h]] of [[-6.19,1.77,6.1],[-6.63,-.19,7.85],[-6.08,-1.86,5.3],
    [2.92,-1.92,4.94],[3.76,-2.9,3.7]].entries())cypress(b,root,i,x,1,z,h,rng);
  return b;
}
