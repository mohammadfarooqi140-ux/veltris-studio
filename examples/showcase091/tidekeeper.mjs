import { Workshop, pose, series, trig, TAU, rad } from './workshop.mjs';

function hinge(b,parent,id,point) {
  const pivot=b.group(id,id,parent,pose(point));
  const pair=(mat,name,z,r,d,profile='drum')=>{
    b.shape(pivot,id+'_'+name,mat,a=>{
      for(const s of [-1,1]) {
        if(profile==='ring')a.ring([0,0,s*z],r,r*.75,d,true,36,1.1);
        else a.drum([0,0,s*z],r,d,true,36);
      }
    },undefined,undefined,'hinge_'+name);
  };
  b.shape(pivot,id+'_axle','patina',a=>a.drum([0,0,0],9.2,64,true,24),undefined,undefined,'hinge_axle');
  pair('enamel','bearing',25.5,19,9);
  pair('brass','rims',29.5,19.2,4,'ring');
  pair('ebony','face',31.2,13.9,3.6);
  pair('champagne','screw',33.4,8.5,3.5);
  b.shape(pivot,id+'_screw_slot','patina',a=>a.box([0,0,35.23],[11.5,2.4,.8]),undefined,undefined,'hinge_slot');
}
function links(b,parent,length,spread) {
  b.shape(parent,parent+'_bars','enamel',a=>{
    for(const s of [-1,1])a.shell([length/2,0,spread*s],[length+17,24,8],9,1.5,true);
  });
  b.shape(parent,parent+'_inlay','brass',a=>{
    for(const s of [-1,1])a.box([length/2,0,(spread+4)*s],[length-65,2.8,1],.24);
  });
  b.shape(parent,parent+'_lugs','brass',a=>{
    for(const x of [38,length-38]) {
      a.drum([x,0,0],4.9,spread*2+11,true,16);
      for(const s of [-1,1])a.drum([x,0,s*(spread+5.9)],5.8,2,true,16);
    }
  });
  b.shape(parent,parent+'_tension','chrome',a=>{
    const end=length-38, start=end-121;
    a.beam([38,0,0],[64,0,0],1.7,9);
    a.beam([64,0,0],[start,0,0],1.45,9);
    a.sweep(series(145,i=>{
      const t=i/144,[c,s]=trig(t*TAU*13);
      return [start+121*t,6.6*c,6.6*s];
    }),1.62,6);
    for(const x of [start,end])a.beam([x-1.8,0,0],[x+1.8,0,0],7.7,16);
  });
  b.shape(parent,parent+'_band','brass',a=>{
    for(const x of [72,length-82])a.box([x,-.6,0],[8,11,spread*2]);
  });
}
export function tidekeeper() {
  const b=new Workshop(),lamp=b.studio('tidekeeper','Tidekeeper');
  b.color('light','#FFE4AC','glass',0,.37,.62);
  b.color('indigo','#1F465B','fabric',0,.88);
  b.color('paper','#F3DEBA','limestone',0,.91);
  const base=b.group('base','Base and rotary socket',lamp,pose([-100,0,0]));
  b.shape(base,'rubber','oil',a=>a.drum([0,2.4,0],97,4.8,false,56));
  b.shape(base,'lower_rim','brass',a=>a.drum([0,6.3,0],100,3.4,false,56));
  b.shape(base,'ballast','enamel',a=>a.turn([0,0,0],
    [[8,5],[8,98],[12,100],[16,99],[19,92],[20,84],[21,37],[24,29],[27,25],[27,5]],64));
  b.shape(base,'bezel','brass',a=>a.ring([0,19.9,0],88,85,1.1,false,56));
  b.shape(base,'joint_ring','brass',a=>a.drum([0,28,0],27.5,5.4,false,56));
  b.shape(base,'socket','patina',a=>a.drum([0,40.9,0],17,21.5));
  b.shape(base,'yoke','brass',a=>{
    for(const s of [-1,1])a.shell([0,53,s*9],[19,42,6],5,.8,true);
  });
  b.shape(base,'toggle_rim','brass',a=>a.drum([31,22,53],12,6.3));
  b.shape(base,'toggle','ebony',a=>a.drum([31,28,53],9,7.3));
  b.shape(base,'indicator','light',a=>a.drum([31,31.76,53],3.6,.54));
  b.shape(lamp,'flex','oil',a=>a.sweep([[-171,10,-42],[-236,3.6,-96],[-290,3.6,-141],
    [-348,3.6,-152],[-431,3.6,-138],[-532,3.6,-132],[-765,3.6,-201]],3.6,8));
  hinge(b,lamp,'foot_axle',[-100,64,0]);
  const angle=rad(116), reach=302, elbow=[-100+reach*Math.cos(angle),64+reach*Math.sin(angle),0];
  const lower=b.group('lower','Lower linkage',lamp,pose([-100,64,0],[0,0,angle]));
  links(b,lower,reach,17);
  hinge(b,lamp,'elbow_axle',elbow);
  // Exactly one transform controls the upper assembly, including the shade.
  const arm=b.group('elbow','Elbow | raise 35 degrees',lamp,pose(elbow,[0,0,rad(-12)]));
  links(b,arm,380,10);
  hinge(b,arm,'head_axle',[380,0,0]);
  const shade=b.group('shade','Bell and socket',arm,pose([380,0,0],[0,0,rad(19)]));
  b.shape(shade,'neck','brass',a=>a.drum([0,-22,0],9,42));
  b.shape(shade,'nose','ebony',a=>a.drum([0,-40,0],24,17));
  b.shape(shade,'cap','brass',a=>a.ring([0,-43,0],29,18,9,false,44,1.6));
  b.shape(shade,'hood','enamel',a=>a.turn([0,0,0],[
    [-161,102],[-155,103],[-122,86],[-95,67],[-82,55],[-75,43],
    [-67,37],[-48,34],[-45,31],[-45,14],[-65,14],[-76,36],
    [-88,50],[-100,63],[-126,82],[-161,98]],64));
  b.shape(shade,'lining','ivory',a=>a.turn([0,0,0],[
    [-161,99],[-124,82],[-95,62],[-79,38],[-76,21],[-80,21],
    [-101,57],[-128,77],[-161,94]],48));
  b.shape(shade,'lip','brass',a=>a.ring([0,-161,0],105,93.2,6.5,false,64,1.9));
  b.shape(shade,'upper_collar','champagne',a=>a.ring([0,-68,0],40,35,5,false,48,1.4));
  b.shape(shade,'opal','light',a=>a.drum([0,-158.3,0],94,4.8,false,56));
  b.shape(shade,'diffuser','light',a=>a.turn([0,0,0],
    [[-159,3],[-159,87],[-162,86],[-166,68],[-170,38],[-172,3]],48));
  // A closed sketchbook provides scale and a fixed visual landmark.
  const book=b.group('atlas','Tide atlas',lamp,pose([163,0,25],[0,-.24,0]));
  b.shape(book,'binding','indigo',a=>{
    for(const y of [1.7,24.7])a.shell([0,y,0],[220,3.4,146],5,.86);
    a.box([-108,13,0],[5,23,145],1);
  });
  b.shape(book,'pages','paper',a=>a.box([0,13.1,0],[214,19.6,142],1));
  b.shape(book,'foil','brass',a=>{
    a.ring([0,26.49,0],38,36,.33,false,48);
    for(let i=0;i<16;i++)a.tick([0,26.48,0],i*TAU/16,31,.99,i%4?5:9,.4);
    a.tick([0,26.48,0],.45,0,3,44,.38);
  });
  b.shape(book,'bookmark','oxide',a=>a.box([64,12,76],[14,1.5,31]));
  return b;
}
