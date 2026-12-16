// Three bays per house. Linked geometry for every row, separate addressable
// frames, glass, shutters, balconies; every landing is relative to its own datum.
import { Forms,series } from './forms.mjs';
import { pose } from './builder.mjs';
const bays=[-2.17,0,2.17];
const floorY=r=>3.15+(r-1)*2.65;
export const houseHeight=rows=>floorY(rows+1)+.18;
export const floorKeys=['panes','blades','frames','rebates','balcony','balustrade'];
export function windows(b,index,row,colours,balcony=false) {
  const point='house.'+index+'.r'+row;
  const group=b.group(point,'Level '+row+' • casements','house.'+index,pose([0,floorY(row),0]));
  const part=(suffix,name,key,material,add)=>{
    b.part(group,group+'.'+suffix,name,key,material,()=>{
      const g=new Forms();for(const x of bays) add(g,x);return g;
    });
  };
  part('reveal','Recessed shadows','rebates','shadow',(g,x)=>g.box([x,1.28,.015],[1.035,1.72,.04]));
  part('glass','Glazing • row '+row,'panes','glazing',(g,x)=>g.box([x,1.28,.056],[.88,1.54,.025]));
  part('shutters','Painted shutters','blades',colours,(g,x)=>{
    for(const s of [-1,1]) {
      const X=x+s*.78;
      g.box([X,1.27,.098],[.45,1.72,.12]);
      for(let i=0;i<5;i++) g.box([X,.68+i*.29,.172],[.39,.062,.049]);
    }
  });
  part('trim','Sills and mullions','frames','chalk',(g,x)=>{
    g.box([x,2.19,.11],[1.28,.14,.23]).box([x,.37,.13],[1.23,.11,.28]);
    g.box([x,1.28,.09],[.053,1.57,.04]).box([x,1.28,.09],[.91,.058,.04]);
  });
  if(!balcony)return;
  b.part(group,group+'.landing','Stone balcony','balcony','stone',()=>new Forms()
    .box([0,.25,.43],[6.36,.18,1.04],.042)
    .box([-2.45,.084,.3],[.3,.22,.51]).box([2.45,.084,.3],[.3,.22,.51]));
  b.part(group,group+'.railing','Forged balusters','balustrade','iron',()=>{
    const g=new Forms().box([0,1.25,.85],[6.16,.085,.082]).box([0,.52,.85],[6.16,.046,.046]);
    for(let i=0;i<=20;i++) g.box([-3+i*.3,.785,.85],[.048,.91,.048]);
    for(const s of [-3,3]) g.box([s,1.25,.425],[.08,.085,.85]);
    return g;
  });
}
function arcade(b,house,accent) {
  const place=(suffix,name,key,colour,action)=>b.part(house,house+'.'+suffix,name,key,colour,()=>{
    const g=new Forms();for (const x of bays) action(g,x);return g;
  });
  place('stone','Carved archivolts','portalFrames','stone',(g,x)=>g.arch(x,0,.003,1.97,2.94,.15));
  place('doors','Arched shopfront','portals','shadow',(g,x)=>g.arch(x,0,.154,1.66,2.78,.035));
  place('jambs','Timber paneling','portalPanels','strake',(g,x)=>{
    g.box([x,.48,.205],[1.58,.94,.05]);
    for(const s of [-.62,0,.62])g.box([x+s,1.42,.226],[.065,2.49-.25*Math.abs(s),.068]);
    g.box([x,1.94,.238],[1.61,.088,.039]);
  });
  if (!accent) return;
  for(let band=0;band<2;band++){
    const mat=band?accent:'sail';
    b.part(house,house+'.cloth'+band,'Sloping canvas awning','awning'+band,mat,()=>{
      const g=new Forms();
      for(let i=band;i<12;i+=2) {
        const x=-3.12+.52*i;
        g.sheet(1,3,(u,v)=>[x+.52*u,2.93-.55*v-.115*Math.sin(Math.PI*v),.15+1.27*v],[0,-.045,0]);
        g.box([x+.26,2.265,1.395],[.52,.21,.05]);
      }return g;
    });
  }
}
function roof(b,house,h,material) {
  const top=b.group(house+'.roof','Pantile roof',house,pose([0,h,0]));
  b.part(top,top+'.fascia','Limestone cornice','roofCornice','chalk',()=>new Forms()
    .box([0,0,-3.3],[6.96,.25,7.23],.055)
    .box([0,-.21,-3.3],[6.87,.17,6.99]));
  b.part(top,top+'.gable','Gable and ridge','roofGable',material,()=>{
    const g=new Forms();
    g.loft([-3.38,3.38].map(x=>[[x,.12,-6.64],[x,.12,.04],[x,1.17,-3.30]]));
    return g;
  });
  b.part(top,top+'.tiles','Fluted clay courses','roofTiles','tile',()=>{
    const g=new Forms();
    for(const s of [-1,1]){
      // Scalloped arrangement with rows stepped towards eaves.
      g.sheet(60,6,(u,v)=>[-3.47+6.94*u,1.27-1.055*v+.07*Math.cos(Math.PI*30*u),-3.3+s*3.66*v],[0,-.12,0]);
      for(let j=1;j<7;j++) g.box([0,1.27-1.055*j/6,-3.3+s*3.66*j/6],[6.94,.153,.047]);
    }
    return g.beam([-3.47,1.33,-3.3],[3.47,1.33,-3.3],.127,10);
  });
  const stacks=b.group(top+'.flue','Chimney',top,pose([1.86,0,-4.27]));
  b.part(stacks,stacks+'.base','Flue stack','chimney','stone',()=>new Forms()
    .box([0,1.38,0],[.71,1.59,.77]).box([0,2.14,0],[.87,.17,.9],.048));
  b.part(stacks,stacks+'.pots','Terracotta pots','pots','sienna',()=>new Forms()
    .beam([-.18,2.15,0],[-.18,2.6,0],.138,8,.104).beam([.18,2.15,0],[.18,2.6,0],.138,8,.104));
}
export function housing(b) {
  b.group('street','Rue du Port • merchants’ quarters',null,pose([0,1.34,-13.2]));
  const blocks=[
    [3,'rose','sage',0,1,'blue'],[4,'linen','slate',-.3,2,null],
    [2,'ochre','sage',0,1,'rust'],[3,'rose','shutters',.18,1,'blue'],
    [4,'linen','slate',-.09,2,null],[3,'ochre','sage',.18,1,'rust'],
    [3,'linen','slate',0,2,'blue'],[4,'rose','sage',-.42,1,null],[2,'ochre','slate',0,1,'rust']
  ];
  blocks.forEach(([rows,finish,paint,depth,landing,awning],i)=>{
    const h=houseHeight(rows);
    const id=b.group('house.'+i,'Maison '+String(i+1).padStart(2,'0')+' • '+finish,'street',pose([(i-4)*6.78,0,depth]));
    b.part(id,id+'.wall','Masonry shell','wall',finish,()=>new Forms().box([0,.5,-3.3],[6.776,1,6.6]),pose(undefined,undefined,[1,h,1]));
    b.part(id,id+'.base','String course','baseStone','stone',()=>new Forms().box([0,3.1,0],[6.75,.17,.48],.028));
    arcade(b,id,awning);
    for(let r=1;r<=rows;r++) windows(b,i,r,paint,r===landing);
    roof(b,id,h,finish);
  });
}
