import {Forms,Port,TAU,rand,type Geometry,type Tint,type V} from './core';
const paint=['marine','wine','blue'] as const;
const wash=['lime','coral','honey','celadon'] as const;
/** Independent lot RNG; inserting a neighbour cannot change existing bay choices. */
export function fenestration(seed:number,lot:number){
 const r=rand((seed+Math.imul(0x9e3779b1,lot+1))>>>0);
 return {wall:wash[(lot+Math.floor(r()*wash.length))%wash.length],shutters:paint[(lot+Math.floor(r()*paint.length))%paint.length],arcade:r()>.46,loft:r()>.63}
}
export function arcade(c:Port,lot:number,position:V,yaw:number,rear=false){
 const style=fenestration(c.p.seed,lot),casement=c.p.houses==='mixed'?style.arcade:c.p.houses==='arcade';
 const tall=style.loft&&!rear,h=tall?7.89:5.43;
 const id=c.group('p05_lot_'+lot,(casement?'Loggia':'Merchant house')+' '+(lot+1),position,yaw,
  {lot,seed:c.p.seed,shutter:style.shutters,wash:style.wall,storeys:tall?3:2,front:'+Z',interior:!rear});
 const dims=(tall?'t':'s'),k=(casement?'a':'b')+dims;
 const part=(p:string,n:string,t:Tint,make:()=>Geometry,key=k)=>c.piece(id,p,n,t,make,'lot_'+p+'_'+key);
 part('envelope','Rendered side and rear walls',style.wall,()=>new Forms()
 .box([-2.285,h/2,-2.17],[.17,h,4.34]).box([2.285,h/2,-2.17],[.17,h,4.34])
 .box([0,h/2,-4.26],[4.4,h,.16]),dims);
 // Upper-level apertures are real gaps. Front leaf is separate, facing +Z.
 part('front','Pier and spandrel masonry',style.wall,()=>{
   const g=new Forms();
   for(const s of [-1,1])g.box([s*1.424,1.085,-.092],[1.552,2.17,.184]);
   g.box([0,2.429,-.092],[4.4,.518,.184]);
   for(const y of tall?[2.688,5.148]:[2.688]){
    g.box([0,y+.243,-.092],[4.4,.486,.184]);
    for(const s of [-1,1])g.box([s*1.893,y+1.235,-.092],[.614,1.498,.184]);
    g.box([0,y+1.235,-.092],[1.268,1.498,.184]);
    const cap=y>3||!tall?.758:.476;
    g.box([0,y+1.984+cap/2,-.092],[4.4,cap,.184]);
   }return g
 },dims);
 part('door','Open oak door leaf and surround','umber',()=>new Forms()
  .box([.62,1.061,-.772],[.062,2.112,1.151]).box([0,2.15,-.063],[1.386,.093,.213])
  .box([-.648,1.051,-.063],[.093,2.102,.213]).box([.648,1.051,-.063],[.093,2.102,.213]),'common');
 part('windows','Inset panes','glass',()=>{
  const g=new Forms();for(const y of tall?[3.92,6.38]:[3.92])for(const s of [-1,1])g.box([1.11*s,y,-.108],[.955,1.5,.037]);return g
 },dims);
 part('stone','Sills, glazing bars and string courses','chalk',()=>{
   const g=new Forms().box([0,h-.096,-2.176],[4.77,.194,4.58]).box([0,2.635,-.024],[4.718,.126,.244]);
   for(const y of tall?[3.92,6.38]:[3.92])for(const x of [-1.11,1.11])
    g.box([x,y,-.037],[.052,1.502,.073]).box([x,y+.216,-.034],[.963,.051,.072])
     .box([x,y-.796,.018],[1.193,.103,.312]).box([x,y+.79,.005],[1.122,.083,.193]);
   return g
 },dims);
 part('shutters','Painted louvred shutters',style.shutters,()=>{
  const g=new Forms();for(const y of tall?[3.92,6.38]:[3.92])for(const x of [-1.11,1.11])for(const s of [-1,1]){
    g.box([x+s*.746,y,.054],[.424,1.46,.108]);
    for(let i=0;i<(c.fine?9:3);i++)g.box([x+s*.746,y-.56+i*1.12/(c.fine?8:2),.111],[.357,.054,.038]);
  }return g
 },dims);
 part('roof','Double pitch canal tiles',lot%2?'ochre':'sienna',()=>{
  const g=new Forms();
  for(const s of [-1,1])g.sheet(c.fine?60:12,1,(u:number,v:number)=>[
   (u-.5)*4.79,h+.897-.804*v+(c.fine?.024:.007)*Math.cos(TAU*(c.fine?20:6)*u),-2.17+s*2.532*v
  ],[0,-.094,0]);
  return g.beam([-2.4,h+.91,-2.17],[2.4,h+.91,-2.17],.089,8);
 },dims);
 part('gable','Gable closure and flue',style.wall,()=>{
   const g=new Forms().box([1.557,h+.677,-2.883],[.423,1.314,.493]);
   for(const s of [-1,1])g.loft([2.186,2.37].map(d=>[[s*d,h,-4.34],[s*d,h+.807,-2.17],[s*d,h,0]]));
   return g
 },dims);
 part('flue','Chimney cap','chalk',()=>new Forms().box([1.557,h+1.365,-2.883],[.534,.106,.596]),dims);
 if(casement){
  part('loggia','Three-bay arcade and gallery','lime',()=>{
   const g=new Forms().box([0,2.608,.419],[4.704,.16,1.048]);
   for(const x of [-2.072,-.78,.78,2.072]){
    g.sweep([0,.16,.22,1.463,1.55,1.59].map(y=>[x,y,.734]),[.168,.168,.12,.112,.157,.157],8);
   }
   for(const [x,w] of [[-1.426,.646],[0,.78],[1.426,.646]]){
    const p=Array.from({length:13},(_,k)=>[x+w*Math.cos(k*Math.PI/12),1.59+.867*Math.sin(k*Math.PI/12),.734]);
    g.sweep(p,.104,6)
   }return g
  },'arc');
  part('gallery','Gallery rails','iron',()=>{
   const g=new Forms().box([0,3.436,.89],[4.622,.047,.055]).box([0,2.794,.89],[4.61,.041,.049]);
   for(let j=0;j<=16;j++)g.box([-2.3+j*.2875,3.061,.89],[.028,.749,.027]);
   for(const x of [-2.3,2.3])g.box([x,3.436,.45],[.046,.047,.894]);return g
  },'arc');
 }else{
   for(const band of [0,1])part('shade'+band,'Sailcloth market shade',band?'linen':style.shutters,()=>{
    const g=new Forms();for(let j=band;j<9;j+=2)
     g.sheet(1,3,(u:number,v:number)=>[-1.716+(j+u)*.381,2.527-.371*v-.087*Math.sin(Math.PI*v),.073+1.146*v],[0,-.033,0])
      .box([-1.716+(j+.5)*.381,2.075,1.218],[.381,.141,.03]);
    return g
   },'stall');
   part('arms','Awning brackets','iron',()=>{
    const g=new Forms();for(const s of [-1,1])g.beam([s*1.627,1.446,0],[s*1.627,2.13,1.215],.033,6);return g
   },'stall');
 }
 part('sign','Chandler shop front boards',style.shutters,()=>{
   const g=new Forms();
   for(const x of [-1.416,1.416]){
     g.box([x,1.286,.031],[.829,1.169,.068]);
     for(let i=0;i<3;i++)g.box([x,1.013+i*.265,.092],[.716,.052,.078]);
   }
   return g
 },'board');
 part('stocktrim','Stone plinth and shop sign frames','chalk',()=>{
   const g=new Forms();
   for(const x of [-1.416,1.416]){
    g.box([x,.092,.038],[1.5,.184,.093]).box([x,.675,.061],[.986,.114,.187]).box([x,1.892,.06],[.941,.088,.149]);
   }
   return g
 },'frame');
 if(!rear){
  part('stair','Loft floor with stairwell and timber treads','oak',()=>{
    const g=new Forms().box([.465,2.617,-2.168],[3.47,.142,3.966]).box([-1.735,2.617,-3.967],[.929,.142,.368]);
    // A continuous inclined cylinder used to emerge through the trailing
    // edge of each tread. Cut a stepped timber spine instead. Successive
    // sections share a vertical face and bear against the tread underside;
    // the first section rests on the actual floor. No collider offsets.
    const flight=(x:number,base:number,rise:number,start:number,run:number)=>{
      const thickness=.078;
      for(let j=0;j<14;j++){
        const top=base+(j+1)*rise,z=start+j*run;
        g.box([x,top-thickness/2,z],[.928,thickness,.25]);
        const seat=top-thickness,foot=j<2?base:base+(j-1)*rise-thickness;
        g.box([x,(seat+foot)/2,z],[.172,seat-foot,.25]);
      }
    };
    if(tall){
      g.box([-.465,5.078,-2.168],[3.47,.14,3.966]).box([1.735,5.078,-.3695],[.929,.14,.369]);
      flight(1.735,2.688,2.46/14,-3.929,.25);
    }
    flight(-1.735,0,.192,-.408,-.25);
    return g
   },dims);
  part('pots','Apothecary jars','ochre',()=>{
    const g=new Forms();
    for(const [x,y,z] of [[-.216,.719,-3.925],[.106,.719,-3.925],[.801,1.203,-3.925],[1.068,1.203,-3.925],[.754,.838,-2.965],[.973,.838,-2.761]]){
     g.sweep([0,.052,.178,.234,.27,.311].map(h=>[x,y+h,z]),[.076,.102,.107,.052,.049,.066],7);
    }
    return g
   },'ceramic');
  part('stock','Carpentry bench and shelves','teak',()=>{
    const g=new Forms().box([.562,.784,-2.832],[1.757,.107,.828]);
    for(const x of [-.188,1.312])for(const z of [-3.155,-2.517])g.box([x,.366,z],[.094,.732,.094]);
    for(const y of [.69,1.174,1.658,2.142])g.box([.282,y,-3.996],[2.432,.058,.391]);
    return g
   },'bench');
 }
}
