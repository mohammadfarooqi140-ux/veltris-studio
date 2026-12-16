import { Forms,series,rand } from './forms.mjs';
import { pose } from './builder.mjs';
function stonework(b) {
  const quay=b.group('quay','Quai des marchands',null,pose([0,0,-5.95]));
  b.part(quay,'quay.fill','Bed mortar','fill','mortar',()=>new Forms().box([0,.02,-8.11],[68,2.52,15.99]));
  b.part(quay,'quay.pavement','Cut paving','paving','paver',()=>new Forms().box([0,1.276,-8.24],[68,.105,15.68]));
  for(let i=-5;i<=5;i++) {
    b.part(quay,'quay.course'+(i+5),'Stone course '+(i+6),'course','stone',()=>{
      const g=new Forms();
      for(let j=0;j<3;j++)for(let k=0;k<5;k++)g.box(
        [-2.4+1.2*k+(j%2)*.6,.108+j*.48,.03],[1.176,.467,.33]);
      return g;
    },pose([i*6,0,0]));
    b.part(quay,'quay.cap'+(i+5),'Coping '+(i+6),'cap','chalk',()=>{
      const g=new Forms();for(let j=0;j<4;j++)g.box([-2.25+j*1.5,1.256,-.12],[1.487,.208,.81],.028);
      return g;
    },pose([i*6,0,0]));
  }
  const r=rand(841);
  for(let i=-3;i<=3;i++) {
    b.part(quay,'quay.pavers'+(i+3),'Staggered cobbles '+(i+4),'cobbles','paver',()=>{
      const g=new Forms();
      for(let j=0;j<9;j++) for(let k=0;k<8;k++){
        const x=-2.84+.76*k+.38*(j%2), z=-.92-j*.54, top=1.337+r()*.012;
        // Irregular, short taper. Ground supports props even at a mortar joint.
        g.loft([1.3,top].map((y,row)=>[[-1,-1],[1,-1],[1,1],[-1,1]].map(([a,c])=>
          [x+a*(.375-row*.022+r()*.006),y,z+c*(.269-row*.016+r()*.004)])));
      }
      return g;
    },pose([i*6.08,0,0]));
  }
  for(let i=-4;i<=4;i++) {
    b.part(quay,'quay.post'+(i+4),'Cast bollard '+(i+5),'post','iron',()=>new Forms()
      .sweep([1.335,1.42,1.49,1.81,1.84,1.92].map(y=>[0,y,0]),[.26,.26,.149,.149,.21,.21],10),pose([6*i,0,-.21]));
  }
  b.part(quay,'quay.lines','Mooring hawsers','hawsers','cord',()=>{
    const g=new Forms();
    for(const s of [-1,1]) {
      const a=s>0?[8.09,3.36,3.23]:[-8.8,3.46,2.1];
      g.sweep(series(13,i=>{const t=i/12;return [a[0]*(1-t)+s*12*t,a[1]*(1-t)+1.62*t-.83*Math.sin(t*Math.PI),a[2]*(1-t)-.21*t]}),.049,6);
    }return g;
  });
}
function cargo(b) {
  b.group('cargo','Dockside chandlery',null,pose([0,1.348,0]));
  const crates=[[10,-8.5,.14,0],[11.42,-8.56,.12,0],[12.9,-8.66,-.11,0],[11.42,-8.56,-.01,1.13],[-7,-7,-.28,0],[-8.53,-7.3,.15,0],[-7.45,-8.62,.12,0]];
  crates.forEach(([x,z,yaw,y],i)=>{
    const id=b.group('crate.'+i,'Packing case '+(i+1),'cargo',pose([x,y,z],[0,yaw,0]));
    b.part(id,id+'.planks','Slatted case','case','deck',()=>{
      const g=new Forms();for(let k=0;k<5;k++)g.box([0,.119+.222*k,0],[1.13,.212,1.08]);
      return g;
    });
    b.part(id,id+'.braces','Braces and corner posts','brace','strake',()=>{
      const g=new Forms();
      for(const s of [-1,1]){
        for(const h of [.071,1.059])g.box([0,h,.58*s],[1.222,.141,.096]);
        for(const t of [-1,1])g.box([s*.567,.565,t*.565],[.119,1.13,.132]);
        g.loft([-.047,.047].map(d=>[[-.505,.143,.636*s+d],[.505,.88,.636*s+d],[.505,.993,.636*s+d],[-.505,.255,.636*s+d]]));
      }return g;
    });
  });
  const barrels=[[8.65,-8],[7.6,-8.3],[8.16,-9.29],[13.1,-7.33],[-5.72,-7.47],[-6.21,-8.69],[-12.84,-9.38],[2.34,-8.42],[3.31,-8.24]];
  barrels.forEach(([x,z],i)=>{
    const id=b.group('cask.'+i,'Wine barrel '+(i+1),'cargo',pose([x,0,z]));
    b.part(id,id+'.body','Curved staves','barrel','oak',()=>new Forms()
      .sweep([0,.28,.63,.98,1.26].map(y=>[0,y,0]),[.385,.456,.477,.455,.385],14));
    b.part(id,id+'.hoops','Forged hoops','barrelHoops','iron',()=>{
      const g=new Forms();
      for(const y of [.116,.44,.82,1.144]) {
        const r=y<.2||y>1?.439:.483;
        g.beam([0,y-.04,0],[0,y+.04,0],r,14);
      }return g;
    });
  });
}
function environment(b) {
  b.part(null,'basin','Vieux Port • wave field','sea','sea',()=>{
    const water=(u,v)=>[-46+92*u,.064*Math.sin(79*u+53*v)+.043*Math.sin(129*v-34*u),-6.55+41*v];
    return new Forms().sheet(51,42,water,[0,-.25,0]);
  });
  const r=rand(636);
  b.group('coast','Distant headlands');
  b.part('coast','coast.ridge','Limestone headlands','hills','hills',()=>{
    const g=new Forms();
    for(let i=0;i<14;i++) {
      const x=-54+i*8.3,h=12+7*r(),z=-41-r()*5;
      g.loft([[-2,12],[.56*h,10],[.85*h,7],[h,2]].map(([y,s])=>
        series(9,j=>[x+s*Math.cos(j*Math.PI/4.5)+.24*y,y,z+s*Math.sin(j*Math.PI/4.5)])));
    }
    return g;
  });
  b.part('coast','coast.skyline','Old town skyline','skyline','far',()=>{
    const city=new Forms();
    for(let i=0;i<33;i++){
      const h=9+r()*8;
      city.box([-46+i*2.9,h*.5,-27-r()*4],[3.3+r(),h,4.5]);
    }return city;
  });
}
export function waterfront(b){environment(b);stonework(b);cargo(b);beacon(b)}
// Harbour-mouth mole and a tapered stone navigation beacon. The rails on the
// lantern gallery are actual sweeps, independently selectable from the tower.
function beacon(b) {
  const root=b.group('beacon','Feu du môle',null,pose([-21.6,0,-.52]));
  b.part(root,'beacon.foundation','Breakwater','mole','mortar',()=>new Forms()
    .box([0,.26,-1.4],[6,1.85,7.9],.35));
  b.part(root,'beacon.cap','Limestone coping','moleCap','stone',()=>new Forms()
    .box([0,1.26,-1.4],[6.18,.28,8.14],.12));
  b.part(root,'beacon.shaft','Battered masonry','shaft','chalk',()=>new Forms()
    .sweep([1.37,1.81,2.01,7.7,7.95,8.2].map(h=>[0,h,0]),[1.52,1.52,1.36,.96,1.21,1.29],18));
  b.part(root,'beacon.stripe','Red daymark','stripe','rust',()=>new Forms()
    .beam([0,5.1,0],[0,6.35,0],1.17,18,1.082));
  b.part(root,'beacon.windows','Lantern glass','lantern','glazing',()=>new Forms()
    .beam([0,8.24,0],[0,9.62,0],.746,12));
  b.part(root,'beacon.cupola','Domed lantern roof','dome','sienna',()=>new Forms()
    .sweep([9.57,9.7,9.92,10.1,10.21].map(h=>[0,h,0]),[.97,.97,.75,.43,.082],12));
  b.part(root,'beacon.rails','Gallery and mullions','gallery','iron',()=>{
    const g=new Forms().beam([0,8.19,0],[0,8.35,0],1.41,16).beam([0,10.18,0],[0,10.76,0],.055,5);
    const p=(j,y,r)=>[r*Math.cos(j*Math.PI/6),y,r*Math.sin(j*Math.PI/6)];
    for(let j=0;j<12;j++)g.beam(p(j,8.34,.75),p(j,9.62,.75),.04,4)
      .beam(p(j,8.32,1.34),p(j,9.05,1.34),.033,4)
      .beam(p(j,9.05,1.34),p(j+1,9.05,1.34),.037,4);
    return g;
  });
  b.part('coast','coast.promontory','Seaward headland','promontory','hills',()=>{
    const g=new Forms(),r=rand(49);
    for(const side of [-1,1])for(let i=0;i<7;i++) {
      const x=side*(39+r()*5),h=3.32+5.2*r(),z=-22+i*5.9;
      g.loft([[-2,9],[h*.33,6],[h*.82,4],[h,.87]].map(([y,w])=>
        series(8,j=>[x+w*Math.cos(j*Math.PI/4),y,z+w*Math.sin(j*Math.PI/4)])));
    }
    return g;
  });
}
