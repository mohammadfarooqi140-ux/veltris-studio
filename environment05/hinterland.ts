import {Forms,Port,TAU,rand,type V} from './core';
/** A freestanding customs belfry. No billboard silhouettes. */
export function belfry(c:Port){
 const id=c.group('p05_belfry','Customs clock and lookout',[.49,.96,16.6]);
 c.piece(id,'shaft','Limewash tower','honey',()=>new Forms().box([0,4,0],[3.16,8,3.16]));
 c.piece(id,'arch','Customs office entry and high apertures','umber',()=>{
   const g=new Forms().arch(0,.218,-1.662,1.38,2.567,.098,10)
    .arch(0,3.187,-1.653,.578,1.37,.086,8);
   for(const x of [-1.614,1.614])for(const z of [-.719,.719])
    g.box([x,3.547,z],[.085,1.861,.452]);
   return g
 });
 c.piece(id,'masonry','Rusticated quoins and archivolt','lime',()=>{
   const g=new Forms();for(const [x,z] of [[1.534,1.534],[1.534,-1.534],[-1.534,1.534],[-1.534,-1.534]])
     for(let i=0;i<17;i++)g.box([x,.475+.438*i,z],[i%2?.215:.342,.421,i%2?.342:.215]);
   for(const s of [-1,1])g.box([s*.784,1.081,-1.637],[.174,2.154,.208]);
   const p=Array.from({length:14},(_,i)=>[.785*Math.cos(Math.PI*i/13),2.085+.785*Math.sin(Math.PI*i/13),-1.637]);
   return g.sweep(p,.104,7)
 });
 c.piece(id,'stage','Cornices and open belfry','chalk',()=>{
  const g=new Forms();for(const y of [.16,5.09,8,10.32])g.box([0,y,0],[3.425,.224,3.425],.032);
  for(const x of [-1.293,1.293])for(const z of [-1.293,1.293])g.box([x,9.148,z],[.315,2.133,.315]);
  for(const s of [-1,1]){
    const arch=Array.from({length:17},(_,j)=>[1.29*Math.cos(j*TAU/32),9.141+1.143*Math.sin(j*TAU/32),1.29*s]);
    g.sweep(arch,.155,6).sweep(arch.map(([x,y,z])=>[z,y,x]),.155,6);
    g.beam([0,6.566,s*1.55],[0,6.566,s*1.644],1.053,24);
    g.beam([s*1.55,6.566,0],[s*1.644,6.566,0],1.053,24);
  }
  return g
 });
 c.piece(id,'dials','Painted numerals and brass hands','iron',()=>{
  const g=new Forms();
  for(let i=0;i<4;i++){
    const a=i*TAU/4;
    const at=(x:number,y:number)=>[Math.sin(a)*1.663+Math.cos(a)*x,y+6.566,Math.cos(a)*1.663-Math.sin(a)*x];
    for(let t=0;t<12;t++){
     const x=Math.cos(TAU*t/12),y=Math.sin(TAU*t/12);
     g.beam(at(x*.816,y*.816),at(x*.941,y*.941),.029,5)
    }
    g.beam(at(0,0),at(-.374,.272),.048,6).beam(at(0,0),at(.281,.707),.033,6)
  }return g
 });
 c.piece(id,'bell','Foundry bell and weathervane','amber',()=>new Forms()
    .sweep([8.537,8.64,8.87,9.341,9.53,9.61,10.26].map(y=>[0,y,0]),[.622,.642,.434,.386,.227,.059,.059],12)
    .beam([0,12,0],[0,12.92,0],.034,5)
    .beam([0,12.84,0],[0,13.012,0],.104,8,.029));
 c.piece(id,'roof','Verdigris canopy','marine',()=>new Forms().loft([[10.433,1.716],[10.676,1.499],[11.578,.356],[12.19,.084]]
   .map(([y,r])=>[[-r,y,-r],[r,y,-r],[r,y,r],[-r,y,r]])));
}
export function coast(c:Port){
 const r=rand(c.p.seed),id=c.group('p05_hinterland','Cap des Vents');
 for(const d of [0,1]){
   const seed=r()*TAU;
   c.piece(id,'cape'+d,d?'Far limestone massif':'Coastal ridge',d?'far':'near',()=>{
    const g=new Forms();
    for(const [az0,az1] of [[-1.44,1.41],[1.41,3.47]]){
     g.sheet(c.fine?52:29,7,(u:number,v:number)=>{
      const a=az0+(az1-az0)*u,rad=25+d*29+v*24+3.3*Math.sin(9*a+seed);
      const h=1.25+7*d+2.1*Math.cos(4*a-seed)+1.42*Math.sin(18*a)+.81*Math.cos(a*37)+4.6*Math.sin(a*2+.73)**2;
      return [rad*Math.sin(a),-2.41+Math.sin(v*Math.PI)*(h+3.46+.56*Math.sin(6*v+19*a)),rad*Math.cos(a)];
     },[0,-4,0]);
    }
    return g
   });
 }
 c.piece(id,'slope','Hillside terraces','sage',()=>new Forms().sheet(9,20,(u:number,v:number)=>
    [12.8+u*28,-.3+(8.23+1.431*Math.sin(v*18))*u,-20+v*44],[0,-3,0]));
 c.piece(id,'foreshore','Wave-cut limestone','brine',()=>{
  const g=new Forms();for(let j=0;j<(c.fine?23:12);j++){
   const x=-1.11-r()*6.4,z=17.78+r()*6.65,w=1.33*r()+.48,h=1+r()*2.2;
   g.loft([[1,-1.78],[.863,-1.46+.58*h],[.58,-1.45+h]].map(([radius,y])=>Array.from({length:7},(_,k)=>
    [x+w*radius*Math.cos(k*TAU/7),y,z+w*radius*Math.sin(k*TAU/7)])));
  }return g
 });
 if(!c.p.vegetation)return;
 const spots:V[]=[[1.263,.96,12.94],[6.5,.96,9.55],[5.46,.96,9.87],[1.18,0,-8.11],[1.68,0,-10.46],
  [10.21,0,-4.03],[10.01,0,1.26],[10.88,0,-9.7],[10.93,.96,10.94],[12,.96,11.66]];
 for(const [i,p] of spots.entries()){
   const tree=c.group('p05_grove_'+i,i%3?'Pencil cypress':'Stone pine',p,r()*TAU,{slot:i},id);
   const t=i%3?'cypress':'pine';
   c.piece(tree,'trunk','Bark','umber',()=>{
     const g=new Forms().beam([0,0,0],[0,t==='cypress'?2:3.251,0],.109,7,.062);
     if(t==='pine')for(const s of [-1,1])g.beam([0,2.01,0],[s*.75,3.07,s*.366],.062,7,.033);
     return g
   },'bark'+t);
   c.piece(tree,'leaves','Evergreen crown',i%2?'pine':'sage',()=>{
    const g=new Forms();for(const j of t==='cypress'?[0]:[-1,0,1]){
     const profile=t==='cypress'?[[.58,.126],[1.143,.407],[2.62,.381],[4.56,.137],[4.98,.031]]:
      [[2.87,.35],[3.246,1.036],[3.618,.969],[3.922,.317]];
     g.loft(profile.map(([h,w])=>Array.from({length:8},(_,k)=>[
      j*.741+w*Math.cos(k*TAU/8),h+(j?0:.193),j*.366+w*Math.sin(k*TAU/8)])));
    }return g
   },'foliage'+t);
 }
 c.piece(id,'grass','Fescue clumps on terrace edge','olive',()=>{
  const g=new Forms();for(let i=0;i<(c.fine?60:21);i++){
   const x=9.61+r()*2.4,z=-12+r()*17.92,h=.07+r()*.24;
   g.beam([x,0,z],[x+.037,h,z+.068],.037,3,.004)
  }return g
 });
}
