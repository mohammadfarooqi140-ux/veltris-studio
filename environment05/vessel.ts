import {Forms,Port,type V} from './core';
/** Lines plan: 7.2 m fishing barque. Local origin at the waterline. */
export const moorings={
 mast:[-3.2,4.30,-.90],aft:[-3.2,-.10,-4.10],bow:[-2.96,-.10,2.0],bollard:[-.90,.3,2.5],
 sail:[[-3.2,2.1,-3.35],[-3.2,4.12,1.1],[-3.2,.4,1.1]]
} as const;
export function barque(c:Port){
 const id=c.group('p05_boat_root','Esperance | lateen barque',[-3.2,-.84,-.9],0,
    {draft:.55,deck:.66,loa:7.2,beam:2.4,fixtures:moorings});
 const stations=[[-3.6,.34],[-3.2,.738],[-2.4,1.039],[-1.3,1.183],[0,1.2],[1.3,1.12],[2.3,.81],[2.94,.498],[3.6,.052]];
 const band=(y:number,h:number,a:number,b:number)=>new Forms().loft(stations.map(([z,w])=>[
   [-a*w,y,z],[a*w,y,z],[b*w,y+h,z],[-b*w,y+h,z]
 ]));
 c.piece(id,'keel','Tucked oak hull','tar',()=>new Forms().loft(stations.map(([z,w])=>[
  [-w*.09,-.55+.083*z*z/3,z],[w*.09,-.55+.083*z*z/3,z],[w*.51,-.31+.05*z*z/3,z],
  [w*.844,.058,z],[-w*.844,.058,z],[-w*.51,-.31+.05*z*z/3,z]
 ])));
 c.piece(id,'tumble','Painted topsides','marine',()=>band(.058,.438,.844,.979));
 c.piece(id,'wale','Hand painted wale','ochre',()=>band(.496,.093,.985,1));
 c.piece(id,'deck','Deck boards','teak',()=>band(.589,.071,1,1));
 c.piece(id,'trim','White rubbing strake','chalk',()=>band(.409,.037,.976,1.002));
 c.piece(id,'rail','Gunwale and bulwarks','umber',()=>{
   const g=new Forms();
   for(const s of [-1,1]){
    const p=stations.map(([z,w])=>[s*w,.716+.009*z*z,z]);
    if(s<0){
     g.sweep(p,.051,7);
     for(const [x,y,z] of p)g.beam([x,.615,z],[x,y,z],.033,5);
    }else{
     // A hawse break, not a rope cutting through the wood. Replace the support
     // at z=2.94 with two jambs on either side of the working mooring line.
     const stern=[...p.slice(0,7),[.577,.786,2.778]];
     const bow=[[.368,.802,3.134],p[8]];
     g.sweep(stern,.051,7).sweep(bow,.051,7);
     for(const [x,y,z] of stern.concat(bow))g.beam([x,.615,z],[x,y,z],.033,5)
    }
   }
   g.beam([-.335,.829,-3.6],[.335,.829,-3.6],.047,7);
   g.beam([0,.56,3.51],[0,1.16,3.82],.083,7,.043);
   return g
 });
 c.piece(id,'spars','Fir mast and lateen yard','oak',()=>new Forms()
  .beam([0,.66,0],[0,5.19,0],.102,11,.054)
  .beam([0,2.826,-2.703],[0,5.073,2.25],.053,8,.037)
  .beam([0,.66,-3.2],[0,.75,-3.2],.059)
  .beam([.24,.66,2.9],[.24,.74,2.9],.043)
  .beam([.128,.74,2.9],[.352,.74,2.9],.029));
 c.piece(id,'fittings','Mast collars and pair of lifting eyes','amber',()=>{
   const g=new Forms();for(const [h,r] of [[.66,.142],[1.04,.109],[3.948,.082],[5.09,.075]])g.beam([0,h,0],[0,h+.089,0],r,10);
   return g
 });
 c.piece(id,'shrouds','Lateral stays','umber',()=>{
   const g=new Forms();for(const s of [-1,1])g.beam([0,4.42,0],[s*1.168,.72,-1.32],.014,5);return g
 });
 c.piece(id,'hatch','Forward hatch and stern locker','blue',()=>new Forms()
  .box([0,.721,1.73],[1.074,.122,1.17],.029).box([0,.841,-2.23],[1.331,.362,.683],.035));
 c.piece(id,'grate','Hatch lattice and locker lid','oak',()=>{
   const g=new Forms().box([0,1.042,-2.23],[1.362,.039,.716]);
   for(let i=-4;i<=4;i++)g.box([.118*i,.8,1.73],[.06,.041,1.08]);
   return g
 });
 if(c.p.dynamicSea)return;
 c.piece(id,'canvas','Reefed lateen canvas | static rest','linen',()=>{
  // Tapered trapezoid avoids the collapsed tip of a triangular grid.
  return new Forms().sheet(6,7,(u:number,v:number)=>[
   -.103-.407*Math.sin(Math.PI*u)*Math.sin(Math.PI*v),2.94+2.02*u-(.03+3.69*u)*v,-2.45+4.45*u
  ],[-.015,0,0])
 });
 c.piece(id,'aft','Backstay','umber',()=>new Forms().beam([0,5.14,0],[0,.74,-3.2],.012,6));
 c.piece(id,'mooring','Hemp warp to quayside','umber',()=>new Forms()
  .sweep(Array.from({length:13},(_,i)=>{const t=i/12;return [.24+2.06*t,.74+.4*t-.205*Math.sin(Math.PI*t),2.9+.5*t]}),.023,6));
 const w=c.group('p05_bay','Rippling inlet');
 c.piece(w,'water','Inner basin','sea',()=>new Forms().sheet(c.fine?35:21,c.fine?30:17,(u:number,v:number)=>
    [-1.2-u*25,-.84+.032*Math.sin(42*u+32*v)+.025*Math.sin(18*u-39*v),v*49-24], [0,-.195,0]));
 c.piece(w,'outer','Offshore','blue',()=>new Forms().box([-123,-1.48,0],[193.6,1.26,280])
   .box([-13.7,-1.48,-82],[25,1.26,116]).box([-13.7,-1.48,82.5],[25,1.26,115]));

}
