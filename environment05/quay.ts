import {Forms,Port,rand,TAU} from './core';
export function publicWorks(c:Port){
 const q=c.group('med05_quay','Pointe de la Corderie',[0,0,0],0,{route:{from:[0,0,-5],to:[0,0,6],width:1.64},coping:-1.2});
 const run=6*.32,last=6+run;
 c.piece(q,'wall','Tidal retaining wall and street bed','brine',()=>new Forms()
  .box([10.47,-.991,-4.5],[23.06,1.80,21]).box([10.47,-.534,14.96],[23.06,2.82,14.08])
  .box([10.47,-1.025,6.96],[23.06,1.824,run]));
 c.piece(q,'courses','Running bond ashlar','limestone',()=>{
  const g=new Forms();
  for(const [a,b,h] of [[-15,6,0],[last,22,.96]])for(let j=0;j<(h?5:3);j++){
   const n=Math.round((b-a)/1.3)+j%2,dz=(b-a)/n;
   for(let i=0;i<n;i++)g.box([-1.122,h-.11-(j+.5)*.396,a+dz*(i+.5)],[.156,.389,dz-.011]);
  }
  return g
 });
 // Flush paving at y=0, no step at the seams. Recessed bedding hidden beneath.
 c.piece(q,'street','Ferry road with flush joints','limestone',()=>{
  const g=new Forms().box([10.47,-.046,-4.5],[23.06,.09,21]);
  for(let i=0;i<7;i++){
   const n=(c.fine?20:14)+(i%2);
   for(let j=0;j<n;j++)g.box([-1.2+.70*(i+.5),-.049,-15+(j+.5)*21/n],[.70,.098,21/n]);
  }
  return g
 });
 c.piece(q,'coping','Seawall coping','chalk',()=>{
  const g=new Forms();
  for(let j=0;j<12;j++)g.box([-1.12,-.0775,-15+(j+.5)*1.75],[.16,.059,1.742]);
  return g
 });
 c.piece(q,'treads','Six limestone steps to the square','lime',()=>{
   const g=new Forms();
   for(let i=0;i<6;i++){
    const h=.16*(i+1);
    g.box([0,(h-.14)/2,6+.32*(i+.5)],[2,h+.14,.32]);
   }
   for(const x of [-1.1,1.1])g.box([x,.45,6.96],[.2,1.16,run]);
   return g
 });
 c.piece(q,'piazza','Belvedere and fountain apron','limestone',()=>new Forms()
   .box([10.4,.913,14.96],[23.2,.094,14.08])
   .box([11.6,.414,6.96],[20.8,1.092,1.92]));
 c.piece(q,'steps','Stone stair nosings','chalk',()=>{
    const g=new Forms();
    for(let i=0;i<6;i++)g.box([0,.16*(i+1)-.025,5.99+.32*i],[2,.05,.02]);
    return g
 });
 c.piece(q,'bitts','Mooring bitts / fairlead 02','iron',()=>{
   const g=new Forms();
   for(const z of [-9,-4.9,2.5,5.4])g.sweep([0,.051,.081,.271,.277,.344].map(h=>[-.90,h,z]),
     [.163,.15,.093,.092,.134,.13],10);
   return g
 });
 const s=c.group('p05_bench','Fishmongers bench',[1.45,0,2.4],0,{seatY:.45,facing:'+Z'},q);
 c.piece(s,'seat','Elm seat boards','teak',()=>new Forms().box([0,.413,-.168],[1.64,.074,.16],.009).box([0,.413,0],[1.64,.074,.16],.009)
  .box([0,.413,.168],[1.64,.074,.16],.009).box([0,.772,-.24],[1.62,.196,.048],.008));
 c.piece(s,'legs','Cast-iron bench ends','iron',()=>{
   const g=new Forms();
   for(const x of [-.65,.65]){
    for(const z of [-.194,.194])g.beam([x,0,z],[x,.377,z*.77],.039,6);
    g.box([x,.343,0],[.078,.066,.498]).beam([x,.319,-.188],[x,.883,-.213],.029,7);
   }
   return g
 });
 c.piece(q,'lamp','Wrought oil lantern posts','iron',()=>{
   const g=new Forms();
   for(const [x,z,y] of [[2.72,-5.8,0],[2.72,5.3,0],[-.71,9,.96]]){
     g.sweep([0,.14,.22,2.24,2.25,2.34].map(h=>[x,y+h,z]),[.135,.135,.076,.052,.114,.13],8);
     g.sweep([[x,y+2.74,z],[x,y+2.773,z],[x,y+2.941,z]],[.224,.221,.022],4);
     for(let j=0;j<4;j++)g.beam([x+.105*Math.sin(j*TAU/4),y+2.34,z+.105*Math.cos(j*TAU/4)],
       [x+.175*Math.sin(j*TAU/4),y+2.74,z+.175*Math.cos(j*TAU/4)],.018,5)
   }return g
 });
 c.piece(q,'lampglobes','Amber glass','amber',()=>{
  const g=new Forms();for(const [x,z,y] of [[2.72,-5.8,0],[2.72,5.3,0],[-.71,9,.96]])
    g.beam([x,y+2.34,z],[x,y+2.74,z],.101,4,.171);
  return g
 });
 const plaza=c.group('p05_cistern','Mariners fountain',[3,.96,11.3],0,{waterLevel:.396},q);
 c.piece(plaza,'well','Octagonal fountain and spout','chalk',()=>{
  const g=new Forms().beam([0,0,0],[0,.33,0],1.15,8,1.1)
    .sweep([.31,.49,.65,1.36,1.46,1.63,1.82].map(h=>[0,h,0]),[.31,.31,.165,.165,.39,.42,.075],8);
  for(let j=0;j<8;j++)g.beam([Math.cos(j*TAU/8),.402,Math.sin(j*TAU/8)],[Math.cos((j+1)*TAU/8),.402,Math.sin((j+1)*TAU/8)],.11,8)
  return g
 });
 c.piece(plaza,'water','Basin','sea',()=>new Forms().beam([0,.33,0],[0,.396,0],.966,8));
 const rng=rand(c.p.seed);
 for(let j=0;j<(c.fine?6:4);j++){
   const [x,z]=[[1.8,-4.67],[2.53,-4.4],[2.22,-3.89],[2.88,4.39],[2.55,3.87],[2.1,4.48]][j];
   const id=c.group('p05_cask_'+j,'Wine cask '+(j+1),[x,0,z],rng()*TAU,{},q);
   c.piece(id,'stave','Staves and head',j%2?'teak':'oak',()=>new Forms().sweep([0,.1,.38,.69,.79].map(h=>[0,h,0]),[.239,.264,.282,.264,.239],12),'cask');
   c.piece(id,'iron','Hoops','iron',()=>{
    const g=new Forms();for(const [h,r] of [[.078,.272],[.244,.288],[.548,.288],[.705,.272]])g.beam([0,h-.019,0],[0,h+.019,0],r,12);
    return g
   },'hoops');
 }
}
