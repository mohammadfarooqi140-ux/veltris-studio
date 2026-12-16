import { Forms,series } from './forms.mjs';
import { pose } from './builder.mjs';

// 21.8 × 5.8 m wooden trader. Local +X points forward. Every topside strake
// uses the same hull offsets as the deck, cap rail, rubbing band and gunwale.
const deckY=2.25;
const stations=series(21,i=>i/20);
const sheer=t=>.68*Math.pow(1-t,4)+.87*Math.pow(t,5);
const beam=t=>2.9*Math.pow(1-Math.pow(Math.abs(1.835*t-.84),2),.53);
function hullPt(t,y,side,r=1) {
  const free=Math.min(1,Math.max(0,(y+1.35)/3.6));
  return [-10.68+21.8*t+(1-free)*(.95-2.3*t),y+sheer(t)*free,beam(t)*r*side];
}
function hullMesh() {
  return new Forms().loft(stations.map(t=>
    [[-1.35,-.095],[-.91,-.62],[-.22,-.89],[.66,-1],[deckY,-1],[deckY,1],
     [.66,1],[-.22,.89],[-.91,.62],[-1.35,.095]].map(([y,s])=>hullPt(t,y,s))
  ),([x,y,z])=>[x*.27,y*.8+z*.13]);
}
function band(g,low,high,r1,r2) {
  for(const s of [-1,1])g.loft(stations.map(t=>[
    hullPt(t,low,s,r1),hullPt(t,low,s,r2),hullPt(t,high,s,r2),hullPt(t,high,s,r1)
  ]));
  return g;
}
function deckHouse(b) {
  const c=b.group('ship.cabin','Aft deckhouse','ship',pose([-7.5,2.45,0]));
  b.part(c,c+'.shell','Companionway','cabin','strake',()=>new Forms().box([0,.66,0],[3.24,1.41,3.05],.11));
  b.part(c,c+'.roof','Roof and bench','cabinRoof','deck',()=>new Forms().box([0,1.41,0],[3.59,.19,3.39],.068));
  b.part(c,c+'.windows','Cabin glazing','cabinGlass','glazing',()=>{
    const g=new Forms();
    for(const side of [-1,1])for(let i=-1;i<2;i++)g.box([.88*i,.84,1.532*side],[.65,.55,.074]);
    return g;
  });
  b.part(c,c+'.trim','Cabin mullions','cabinTrim','brass',()=>{
    const g=new Forms();
    for(const s of [-1,1]){
      for(let i=-3;i<=3;i++) g.box([.44*i,.84,1.59*s],[.056,.62,.045]);
      for(const y of [.52,1.14])g.box([0,y,1.59*s],[2.76,.058,.044]);
    }return g;
  });
  for(const [k,x] of [1.05,6.57].entries()) {
    const h=b.group('ship.hatch'+k,'Hatch '+(k+1),'ship',pose([x,2.28+sheer((x+10.68)/21.8),0]));
    b.part(h,h+'.body','Cargo coaming','coaming','hull',()=>new Forms().box([0,.12,0],[1.79,.39,1.96],.066));
    b.part(h,h+'.grating','Grating','grating','oak',()=>{
      const g=new Forms();for(let i=-4;i<=4;i++) g.box([i*.18,.34,0],[.11,.082,1.84]);
      return g;
    });
  }
}
// A square sail bent around its yard. Half-width widens towards the clew,
// the foot sags and the luff is billowed forward. Cloth and bolt ropes share
// exactly the same parametric surface, including at the four corner blocks.
function sailAt(u,v,yard,drop,w) {
  const across=(u-.5)*w*(.84+.16*v),edge=Math.sin(Math.PI*u),depth=Math.sin(Math.PI*v);
  const billow=depth*(.32+1.05*edge+.04*Math.cos(12*Math.PI*u))+.17*v;
  return [.628*across+.778*billow,yard-.09-drop*v-.44*edge*v,-.778*across+.628*billow];
}
function mast(b,id,desc,x,height) {
  const base=deckY+sheer((x+10.68)/21.8);
  const m=b.group('ship.'+id,desc,'ship',pose([x,base-.08,0]),{role:'mast',pivot:'deck',spar_height_m:height});
  b.part(m,m+'.spar','Stepped mast','spar.'+id,'oak',()=>new Forms()
    .sweep([[0,0,0],[0,height*.56,0],[0,height,0]],[.21,.155,.092],12));
  b.part(m,m+'.hoops','Masthead and bands','hoops.'+id,'iron',()=>{
    const g=new Forms().beam([0,height*.535,0],[0,height*.565,0],.76,12,.92);
    for(const t of [.06,.11,.42,.78,.97])g.beam([0,t*height,0],[0,t*height+.13,0],.247-t*.105);
    return g;
  });
  b.part(m,m+'.shrouds','Shrouds and ratlines','rig.'+id,'cord',()=>{
    const g=new Forms();
    for(const s of [-1,1]){
      const point=(p,v)=>[-(.71+.72*p)*(1-v),.53+(height*.54-.53)*v,s*(2.59-2.42*v)];
      for(let p=0;p<4;p++)g.beam(point(p/3,0),point(p/3,1),.033,5,.023);
      for(let j=1;j<=12;j++)g.beam(point(0,j/15),point(1,j/15),.017,4);
      g.beam([-1.45,.65,2.54*s],[0,height*.91,0],.028,5);
    }
    return g;
  });
  for(const [name,top,fall,width] of [['course',height*.534,height*.335,7.65],['topsail',height*.86,height*.271,6.02]]) {
    const key=id+'.'+name,g=b.group('ship.'+key,name==='course'?'Course':'Topsail',m,pose([.18,0,.1]));
    const at=(u,v)=>sailAt(u,v,top,fall,width);
    b.part(g,g+'.yard','Yardarm','yard.'+key,'strake',()=>new Forms()
      .beam([-.334*width,top,.414*width],[.334*width,top,-.414*width],.092,8));
    b.part(g,g+'.sail','Billowed linen','canvas.'+key,'sail',()=>new Forms().sheet(12,6,at,[-.018,0,-.015]));
    b.part(g,g+'.trim','Bolt ropes and braces','ropes.'+key,'cord',()=>{
      const f=new Forms();
      for(const s of [0,1]) {
        f.sweep(series(7,j=>at(s,j/6)),.025,4);
        f.beam(at(s,0),[0,top+1.54,0],.031,5);
        f.beam(at(s,1),[(s-.5)*2,.46,(.5-s)*4.81],.03,5);
      }
      return f.sweep(series(13,j=>at(j/12,1)),.031,5);
    });
  }
}
function stays(b,x0,x1) {
  b.part('ship','ship.sprit','Bowsprit','sprit','oak',()=>new Forms().beam([8,2.7,0],[14.1,4.6,0],.185,10,.078));
  const foreTop=2.17+sheer((x1+10.68)/21.8)+11.75;
  const mainTop=2.17+sheer((x0+10.68)/21.8)+13.2;
  b.part('ship','ship.stays','Forestay and running rigging','stays','cord',()=>new Forms()
    .beam([x1,foreTop,0],[14,4.6,0],.05,6)
    .beam([x1,foreTop-.18,0],[x0,mainTop-.5,0],.047,5)
    .beam([x0,mainTop-.82,0],[-10,3.34,0],.045,5));
  // Jib with tapered head and a curved foot.
  b.part('ship','ship.jib','Flying jib','jib','sail',()=>new Forms().sheet(9,8,(u,v)=>{
    const h=12.34-7.8*v;
    return [x1+1.28+v*2.15+u*(.46+v*5.02),h+.19*v*u-.43*Math.sin(Math.PI*u)*v,
      -.34+.83*Math.sin(Math.PI*u)*Math.sin(v*Math.PI*.74)];
  },[0,0,-.028]));
  // French ensign above aft deckhouse, sewn panels with a continuous wind field.
  b.part('ship','ship.staff','Ensign staff','staff','oak',()=>new Forms().beam([-9.92,2.8,0],[-10.22,6.28,0],.062,6));
  for(const [j,colour] of ['blue','sail','rust'].entries()) {
    b.part('ship','ship.flag'+j,'Ensign • panel '+(j+1),'flag'+j,colour,()=>new Forms()
      .sheet(4,2,(u,v)=>{const t=(j+u)/3;return [-10.2+v*.12-2.15*t,6.19-1.39*v-.26*t,.3*Math.sin(8*t)]},[0,0,.022]));
  }
}
export function merchant(b) {
  const s=b.group('ship','L’Églantine • merchant brig',null,pose([0,0,-1.29],[0,-.057,0]),
    {role:'merchant brig',period:'19th century',length_m:21.8,beam_m:5.8});
  b.part(s,'ship.hull','Carvel-built hull','hull','hull',hullMesh);
  b.part(s,'ship.planks','Topsides','topsides','strake',()=>band(band(new Forms(),.7,1.57,.981,1.016),1.93,2.21,.981,1.016));
  b.part(s,'ship.wale','Painted wale','wale','chalk',()=>band(new Forms(),1.49,1.81,.984,1.028));
  b.part(s,'ship.deck','Sheered timber deck','deck','deck',()=>new Forms().loft(stations.map(t=>
    [hullPt(t,2.22,-1),hullPt(t,2.29,-1),hullPt(t,2.29,1),hullPt(t,2.22,1)]),([x,y,z])=>[x*.13,z*.42]));
  b.part(s,'ship.plank_seams','Deck caulking','seams','strake',()=>{
    const f=new Forms(); for(let j=-5;j<=5;j++) f.sweep(stations.map(t=>hullPt(t,2.291,j*.169)),.013,4);
    return f;
  });
  b.part(s,'ship.rail','Gunwale and stanchions','bulwark','hull',()=>{
    const g=band(band(new Forms(),2.25,2.63,.949,1.014),2.95,3.056,.943,1.019);
    for(const t of stations)for(const s of [-1,1])g.beam(hullPt(t,2.54,s,.982),hullPt(t,3.02,s,.982),.045,5);
    return g;
  });
  b.part(s,'ship.gold','Sheer stripe','sheer','brass',()=>band(new Forms(),2.48,2.583,.952,1.039));
  b.part(s,'ship.lights','Hull lights','portholes','iron',()=>{
    const g=new Forms();
    for(let j=2;j<15;j++){
      const t=j/16;
      for(const s of [-1,1])g.beam(hullPt(t,1.24,s,1.006),hullPt(t,1.24,s,1.051),.135,9);
    }return g;
  });
  deckHouse(b);mast(b,'main','Mainmast',-2.8,13.2);mast(b,'fore','Foremast',4.29,11.75);stays(b,-2.8,4.29);
}
