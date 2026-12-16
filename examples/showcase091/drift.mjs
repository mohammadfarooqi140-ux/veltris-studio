import { Workshop, pose, TAU, rad, trig, series } from './workshop.mjs';

// Small engraved strokes, not a raster plate or external font.
const strokes={
  D:[[[0,0],[0,1],[.49,1],[.68,.77],[.68,.23],[.49,0],[0,0]]],
  R:[[[0,0],[0,1],[.53,1],[.68,.84],[.68,.62],[.53,.5],[0,.5]],[[.27,.5],[.68,0]]],
  I:[[[.35,1],[.35,0]]], F:[[[0,0],[0,1],[.68,1]],[[0,.53],[.55,.53]]],
  T:[[[0,1],[.7,1]],[[.35,1],[.35,0]]],
  3:[[[0,1],[.65,1],[.65,0],[0,0]],[[.15,.5],[.65,.5]]],
  5:[[[.65,1],[0,1],[0,.51],[.65,.51],[.65,0],[0,0]]]
};
function lettering(a,line,base,size) {
  const [x,y,z]=base;
  for(let i=0;i<line.length;i++)for(const path of strokes[line[i]]??[]) {
    const p=path.map(([u,v])=>[x+(u+i*1.06)*size,y+v*size,z]);
    for(let j=1;j<p.length;j++)a.beam(p[j-1],p[j],size*.066,6);
  }
}
function controls(b,body) {
  for(const [id,x,r,y] of [['rewind',-50,13,84],['advance',51,13.8,84],['meter',-24,8.3,84]]) {
    const wheel=b.group(id,id,body,pose([x,y,-2]));
    b.shape(wheel,id+'_base','ebony',a=>a.drum([0,1,0],r+.7,2));
    b.shape(wheel,id+'_rim','champagne',a=>a.drum([0,5,0],r,6));
    b.shape(wheel,id+'_flutes','brass',a=>{
      for(let i=0;i<40;i++)a.tick([0,5,0],TAU*i/40,r,.74,.66,4.4);
    });
    b.shape(wheel,id+'_top','ebony',a=>a.drum([0,8.2,0],r*.84,.6));
    b.shape(wheel,id+'_ticks','ivory',a=>{
      for(let i=0;i<16;i++)a.tick([0,8.5,0],TAU*i/16,r*.69,.44,i%4?1.3:2.6,.22);
    });
    b.shape(wheel,id+'_hub','brass',a=>a.drum([0,8.72,0],r*.35,1.1));
    b.shape(wheel,id+'_slot','ebony',a=>a.box([0,9.31,0],[r*.57,.25,.8]));
  }
  b.shape(body,'release_collar','brass',a=>a.drum([31,85,10],6.6,3));
  b.shape(body,'release_spindle','chrome',a=>a.drum([31,88,10],3.5,3));
  b.shape(body,'release_button','oxide',a=>a.drum([31,90,10],5.2,2.8));
  b.shape(body,'shoe_bed','ebony',a=>a.box([3,85.6,-4],[21,3,19],.55));
  b.shape(body,'shoe_guides','chrome',a=>{
    for(const x of [-7,13])a.box([x,87.7,-4],[3.8,2.2,19],.36);
    a.box([3,87.3,-4],[10,.8,13]);
  });
}
function lens(b,body) {
  const lens=b.group('objective','Drift 35 | optics',body,pose([6,36,20]));
  const disk=(id,m,z,r,d)=>b.shape(lens,id,m,a=>a.drum([0,0,z],r,d,true,72));
  const ring=(id,m,z,r,bore,d,e=.32)=>b.shape(lens,id,m,a=>a.ring([0,0,z],r,bore,d,true,72,e));
  disk('lens_mount','ebony',2,33,5);
  ring('bayonet','chrome',5,32.6,27,4,.75);
  ring('mount_gasket','oil',7,31,25,1.5);
  disk('aperture_dial','brass',10.5,29.6,6);
  disk('focus_core','ebony',24,29,24);
  ring('distance_bevel','champagne',15,30,28,2.4);
  ring('focus_grip','oil',24.8,30.2,28.5,15,.8);
  ring('focus_rim','chrome',33.7,30,27.5,2);
  b.shape(lens,'focus_knurl','ebony',a=>{
    for(let i=0;i<80;i++)a.tick([0,0,24.8],TAU*i/80,30.25,1.26,.8,13,true);
  });
  b.shape(lens,'meter_divisions','patina',a=>{
    for(let i=0;i<44;i++)a.tick([0,0,11.2],TAU*i/44,29.62,.48,.19,i%4?2.1:4.1,true);
  });
  ring('front_lip','ebony',38.3,29,21,6.1,.86);
  ring('thin_brass_inlay','brass',40.8,28.95,28.13,1);
  ring('index_face','oil',41.4,27.4,21.4,.9);
  ring('element_seat','champagne',41.11,21.51,20.95,.65);
  ring('retainer','ebony',38,21.08,18.5,5);
  ring('filter_rim','brass',40.44,19.65,19.25,.57);
  b.shape(lens,'index_marks','ivory',a=>{
    for(let i=0;i<64;i++)if(i<10||i>22&&i<44||i>52)
      a.tick([0,0,41.91],i*TAU/64,24.5,i%8?.36:.77,i%8?1.15:2.65,.19,true);
    lettering(a,'DRIFT',[-7.65,22.6,41.94],3.16);
    lettering(a,'35',[-2.7,-26,41.94],3.12);
  });
  b.shape(lens,'registration','oxide',a=>a.drum([0,29.87,8.1],1.6,.8,true,18));
  disk('glass_back','obsidian',34.8,19.9,.72);
  // Layered, dished optical surfaces leave the aperture visible at the centre.
  b.shape(lens,'coated_element','optical',a=>a.turn([0,0,0],
    [[35,7],[35,18.9],[36.1,18.9],[37.5,16],[38.4,12],[39,7.5],[39,7]],72,true));
  ring('pupil_edge','green_coating',38.9,8.2,7,.36,.1);
  disk('pupil','obsidian',38.5,7,.6);
  ring('rear_bounce','indigo',38.91,4.7,4.3,.29);
  b.shape(lens,'iris','iris',a=>{
    for(let i=0;i<11;i++){
      const angle=TAU*i/11;
      a.tick([0,0,39.09],angle,6.75,2.67,1.43,.19,true);
    }
  });
  // Two softboxes reflected in the coating, modeled as visible curved slivers.
  for(const [id,mat,r,start,end,w,z] of [
    ['sky','green_coating',16.9,80,152,1.4,38.1],
    ['rim','softbox',16.65,119,147,.72,38.4],
    ['inner','indigo',13.5,204,289,1.43,38.76],
    ['blue','green_coating',14.8,304,338,.85,38.45],
    ['glint','softbox',10.6,113,134,.93,39.1],
    ['point','green_coating',3.1,119,145,.48,39.5]
  ]) b.shape(lens,'reflection_'+id,mat,a=>{
    const curve=series(21,i=>{
      const [x,y]=trig(rad(start+(end-start)*i/20));
      return [r*x,r*y,z];
    });
    a.sweep(curve,series(21,i=>w*(.06+.76*Math.sin(Math.PI*i/20))),6);
  });
}
export function drift() {
  const b=new Workshop();
  const body=b.studio('drift','Drift 35');
  b.color('leather','#262425','fabric',.04,.72);
  b.color('optical','#0A434A','glass',.69,.16,.045);
  b.color('green_coating','#36B9A7','glass',.45,.16,.36);
  b.color('softbox','#A4FAEB','glass',.17,.2,.56);
  b.color('obsidian','#030819','metal',.91,.19);
  b.color('iris','#12323D','metal',.55,.37);
  b.color('indigo','#456696','metal',.35,.25,.18);
  b.shape(body,'casting','ebony',a=>a.shell([0,41.7,0],[140,83.4,43],13,1.3));
  b.shape(body,'base_plate','brass',a=>a.shell([0,3,0],[141,6,44],13,1));
  b.shape(body,'seal','champagne',a=>a.shell([0,7,0],[140,1.3,44],13,.26));
  b.shape(body,'leatherette','leather',a=>a.shell([0,36,0],[141,55.3,44],13,.79));
  b.shape(body,'joint','ebony',a=>a.shell([0,64,0],[141,1.8,44],13,.32));
  b.shape(body,'top_plate','champagne',a=>a.shell([0,74.6,0],[141,19.2,44],13,1.26));
  b.shape(body,'belt','brass',a=>a.shell([0,65,0],[141.3,1.7,44.23],13,.38));
  b.shape(body,'wood_grip','walnut',a=>a.shell([-50,35.7,21.3],[25,53,15],7,2.3));
  b.shape(body,'grip_inlay','patina',a=>{
    for(let i=0;i<4;i++)a.box([-55+i*3,36,28.81],[.56,46,.38],.08);
  });
  b.shape(body,'name','ebony',a=>lettering(a,'DRIFT',[-27,71.35,22.27],5.63));
  for(const [n,x,w] of [['meter_window',-44,14],['finder',40,26]]){
    b.shape(body,n+'_rim','brass',a=>a.shell([x,74.3,22.6],[w+2,14.6,3],2.5,.67,true));
    b.shape(body,n+'_recess','ebony',a=>a.shell([x,74.3,23.9],[w,12.8,3],2,.58,true));
    b.shape(body,n+'_glass','optical',a=>a.shell([x,74.3,25.46],[w-4,9.3,.55],1.4,0,true));
    b.shape(body,n+'_coating','green_coating',a=>a.box([x,77.8,25.79],[w-5,.45,.19]));
  }
  b.shape(body,'meter_grille','chrome',a=>{
    for(let i=0;i<4;i++)a.box([-47+i*2,74.3,25.93],[.53,8.5,.32]);
  });
  b.shape(body,'timer_rim','brass',a=>a.drum([48,44,23],6.4,3,true));
  b.shape(body,'timer_knob','oxide',a=>a.drum([48,44,25],4.5,2,true));
  b.shape(body,'timer_arm','champagne',a=>a.beam([48,44,26],[55,31,26],1.1,12,2.35));
  for(const x of [-54,16,55]) {
    b.shape(body,'fastener_'+x,'brass',a=>a.drum([0,0,0],1.5,.7,true,16),[x,74,22.1],[0,0,0],'screw');
    b.shape(body,'slot_'+x,'patina',a=>a.box([0,0,0],[2.2,.44,.24]),[x,74,22.46],[0,0,.064*x],'slot');
  }
  for(const s of [-1,1]) {
    b.shape(body,'anchor_'+s,'brass',a=>a.box([s*71.5,57,0],[6,9,7],1));
    b.shape(body,'eyelet_'+s,'chrome',a=>a.ring([s*76,57,0],5.5,3.75,2,true,24,.43));
  }
  controls(b,body);
  lens(b,body);
  return b;
}
