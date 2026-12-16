/** Original geometry studies, millimetres at authoring time, SI metres on the wire. */
import type {Scene,Vector,Args} from '../app/contracts';
import {type Edit,type Turning,attributes,compileGeometry,type GeometryRecipe,shadeMesh} from './index';
import {material,upgradeOriole,type Surface} from '../materials04';
import type {Pair} from '../modeling/basis';
const unit=.001,xyz=(v:Vector)=>v.map(x=>x*unit) as Vector;
const TAU=2*Math.PI,C=Math.cos,S=Math.sin;
const up:Vector=[-Math.PI/2,0,0];
function maker(){
 const cmds:Edit[]=[],add=(op:string,args:Args)=>cmds.push({op,args});
 function piece(id:string,m:string,pos:Vector,recipe:GeometryRecipe,rotation:Vector=[0,0,0]){
   const packed=compileGeometry(recipe);
   add('create_mesh',{id,name:id.replaceAll('.',' '),material_id:m,position:xyz(pos),rotation,
     ...attributes(packed),metadata:{geometry04:recipe}});
 }
 function lathe(id:string,m:string,pos:Vector,path:Pair[],closed=false,sides=48,rotation:Vector=[0,0,0],flute?:[number,number]){
   const recipe:Turning={shape:'turn',sides,closed,profile:path.map(([r,z])=>[r*unit,z*unit]),shade:{creaseAngle:.85}};
   if(flute)recipe.flutes={count:flute[0],depth:flute[1]*unit};
   piece(id,m,pos,recipe,rotation)
 }
 function disk(id:string,m:string,pos:Vector,r:number,h:number,sides=48,b=.12,rot:Vector=[0,0,0]){
   const a=Math.min(h*.38,b,r*.25);
   lathe(id,m,pos,[[r-a,0],[r,a],[r,h-a],[r-a,h]],false,sides,rot);
 }
 function rim(id:string,m:string,pos:Vector,r:number,w:number,h:number,sides=72,b=.1){
   const a=Math.min(b,w*.36,h*.38);
   lathe(id,m,pos,[[r,0],[r,h-a],[r-a,h],[r-w+a,h],[r-w,h-a],[r-w,0]],true,sides);
 }
 function tick(id:string,m:string,pos:Vector,size:Vector,angle=0){
   add('create_primitive',{id,name:id.replaceAll('.',' '),primitive:'box',position:xyz(pos),size:xyz(size),rotation:[0,0,angle],material_id:m})
 }
 function plate(id:string,m:string,pos:Vector,pts:Pair[],h:number,angle=0){
   const n=pts.length,positions:number[]=[],indices:number[]=[],uvs:number[]=[];
   const X=Math.max(...pts.map(p=>Math.abs(p[0]))),Y=Math.max(...pts.map(p=>Math.abs(p[1])));
   for(const z of [0,h])for(const [x,y] of pts){positions.push(...xyz([x,y,z]));uvs.push(.5+.5*x/X,.5+.5*y/Y)}
   for(let i=0;i<n;i++){const b=(i+1)%n;indices.push(i,b,b+n,i,b+n,i+n)}
   for(let i=1;i<n-1;i++)indices.push(0,i+1,i,n,n+i,n+i+1);
   const mesh=shadeMesh({positions,indices,uvs},{creaseAngle:.5});
   add('create_mesh',{id,name:id,position:xyz(pos),rotation:[0,0,angle],material_id:m,...attributes(mesh)});
 }
 function metal(id:string,kind:Surface['kind'],color:string,roughness:number){
   const spec:Surface={id,kind,color,roughness,repeat:[1,1],relief:.08,dust:0,wear:0};
   add('create_material',material(spec));
 }
 return {cmds,add,piece,lathe,disk,rim,tick,plate,metal};
}
/** Only for a fork of the original; never run on Experiment A or a saved master. */
export function enhanceOriole(scene:Scene):Edit[]{
 const {cmds,add,lathe,rim,disk,tick,plate}=maker();
 const upgraded=upgradeOriole(scene);
 for(const m of upgraded.materials)add('upsert_material',m as unknown as Args);
 function remove(id:string){
   const obj=scene.objects.find(o=>o.id===id);
   if(!obj?.mesh_id||obj.locked||scene.objects.some(o=>o!==obj&&o.mesh_id===obj.mesh_id))throw Error('Oriole revision mismatch '+id);
   add('delete_object',{id});add('delete_mesh',{id:obj.mesh_id})
 }
 for(const o of scene.objects)if(/^(optic\.|shine\.|finder\.glint\.)/.test(o.id))remove(o.id);
 // Aperture leaves sit just forward of the old barrel face, under the glass.
 add('create_material',material({id:'glass.front',kind:'lens',color:'#b8dcfa',ior:1.59,roughness:.032,optics:{transmission:.948,thickness:.003}}));
 disk('inner.stop','deep',[1,-6,50.27],18.25,.20,72,.04);
 rim('groove.iris','ink',[1,-6,50.44],18.26,1.18,.48,84);
 for(let j=0;j<9;j++){
   const a=j*TAU/9;
   // Nine-sided central opening made from nine overlapping stamped graphite leaves.
   plate('diaphragm.'+j,j%2?'ink':'black',[1,-6,50.49+j*.029],[[7.7,-2.8],[15,-7.5],[16.7,-2.6],[16.4,3.5],[12.8,10.6],[7.7,3.75]],.024,a);
 }
 rim('optic.retainer','chrome',[1,-6,50.99],18.25,.42,.48,80);
 const bulge:Pair[]=[[17.41,0],[17.58,.16],[17.58,.52]];
 for(let j=0;j<12;j++){const r=17.45-j*1.55;bulge.push([r,.56+2.69*(1-(r/17.45)**2)])}
 lathe('optic.crown','glass.front',[1,-6,51.06],bulge,false,80);
 // Thin stepped, serrated brass retaining rings. Groove lands actually touch the metal.
 for(let i=0;i<2;i++)rim('optic.thread.'+i,'black',[1,-6,51.57+i*.24],18.68,.61,.18,80,.04);
 // Concentric graduated focus scale, raised on the barrel between two cut rings.
 rim('focus.bearing','gold',[1,-6,39.14],26.48,.79,.4,88);
 rim('focus.land','black',[1,-6,39.62],26.56,.66,1.15,88);
 for(let i=0;i<48;i++){
   const a=TAU*i/48,major=i%6===0;
   tick('focus.scale.'+i,i===0?'orange':major?'cream':'chrome',[1-26.56*S(a),-6+26.56*C(a),40.19],[major?.66:.22,.16,major?.97:.45],a);
 }
 for(const j of [0,1,2]){
   const x=[-45,43,-15][j],R=[13,14,8][j];
   lathe('dial.shank.'+j,'gold',[x,47.57,0],[[R*.33,0],[R*.35,.05],[R*.35,.27],[R*.32,.39],[R*.27,.39],[R*.26,0]],true,40,up);
   add('create_primitive',{id:'dial.fitting.'+j,primitive:'box',position:xyz([x,47.72,0]),size:xyz([R*.37,.12,.37]),material_id:'ink',rotation:[0,-.47,0]});
 }
 // Two captive strap screws and a ridged release button.
 for(const [i,x] of [[0,-48],[1,49]]){
   disk('case.fix.'+i,'chrome',[x,12.2,21],1.7,.68,24);
   tick('case.slot.'+i,'ink',[x,12.2,21.672],[2.25,.31,.07],i?.8:-.42)
 }
 lathe('release.band','gold',[38,7,23.58],[[4.22,0],[4.22,.38],[4.09,.48],[3.76,.48],[3.7,0]],true,48,[0,0,0],[12,.14]);
 // Rebuild the two frame shells with tighter profile sampling and rounded shoulders.
 for(const [label,y,depth,b,mat] of [['case.foot',-35.7,7.2,1.4,'cream'],['case.shoulder',29.5,20,1.8,'cream']] as const){
    remove(label);
    const positions:number[]=[],indices:number[]=[],uvs:number[]=[];
    const N=4*17;
    for(let j=0;j<10;j++){
      const a=(j<5?j-4:j-5)*Math.PI/8;
      const z=(j<5?-1:1)*(depth/2-b)+b*S(a),R=16-b*(1-C(a));
      for(let k=0;k<N;k++){
        const quadrant=Math.floor(k/17),t=(quadrant+(k%17)/16)*Math.PI/2;
        const x=(quadrant===0||quadrant===3?51:-51)+R*C(t),v=(quadrant<2?5.5:-5.5)+R*S(t);
        positions.push(...xyz([x,v,z]));uvs.push((x+67)/134,(v+21.5)/43);
        if(j){const q=(j-1)*N+k,u=(j-1)*N+(k+1)%N;indices.push(q,u,u+N,q,u+N,q+N)}
      }
    }
    for(let j=0;j<2;j++){
      const a=positions.length/3;positions.push(0,0,(j?1:-1)*depth/2000);uvs.push(.5,.5);
      for(let k=0;k<N;k++){const p=j*9*N+k,q=j*9*N+(k+1)%N;if(j)indices.push(a,p,q);else indices.push(a,q,p)}
    }
    const shell=shadeMesh({positions,indices},{creaseAngle:.67});
    add('create_mesh',{id:label,name:label,position:xyz([0,y,0]),rotation:up,material_id:mat,...attributes(shell),metadata:{finish04:'rounded 4-step quarter shoulders, 16 samples per corner'}});
 }
 return cmds;
}

/** The Pelorus no. 7: functional-style pocket compass with a 72-mark rose and suspension bow. */
export function hardSurface():Edit[]{
 const {cmds,add,piece,lathe,rim,disk,tick,plate,metal}=maker();
 metal('brass','brass','#d9a55d',.29);
 metal('champagne','brass','#f9d790',.21);
 metal('steel','steel','#b8c9cf',.205);
 metal('ocean','enamel','#103843',.29);
 metal('night','rubber','#101923',.55);
 metal('vermilion','enamel','#ec4025',.27);
 metal('ivory','enamel','#fff0c6',.43);
 const origin:Vector=[0,0,0];
 lathe('case.housing','brass',origin,[[37,-8],[39,-7.8],[41,-6.9],[42,-5.8],[42,-4.9],[41.2,-4.3],[41.2,3],[42,3.2],[42,4],[41.6,4.5],[39,4.5],[38,3.5],[37.55,1.4]],false,88);
 lathe('band.turned','ocean',[0,0,-4.6],[[42,0],[42.5,.45],[42.5,7.1],[42.15,7.56],[40.96,7.5],[40.96,.04]],true,84);
 lathe('bezel.flutes','brass',[0,0,3.9],[[42,0],[43,.55],[43,2.95],[42.4,3.6],[41,3.6],[40.5,0]],true,240,[0,0,0],[60,.35]);
 rim('bezel.bright','champagne',[0,0,6.95],42.2,2.5,.92,96);
 rim('bezel.enamel','ocean',[0,0,4.1],39.94,4.38,3.03,88);
 rim('bezel.liner','champagne',[0,0,3.85],35.65,.71,2.95,96);
 disk('face','ivory',[0,0,1.38],37.65,2.69,96);
 rim('track.outer','brass',[0,0,4.04],31.5,.32,.13,96,.02);
 rim('track.inner','brass',[0,0,4.04],21.45,.35,.15,96,.03);
 rim('track.orbit','ocean',[0,0,4.04],18.6,.34,.13,80,.02);
 disk('rose.medallion','ocean',[0,0,4.04],9.34,.29,60);
 rim('rose.gild','champagne',[0,0,4.19],8.85,.48,.24,72,.03);
 for(let i=0;i<72;i++){
   const a=i*TAU/72,R=i%3===0?37.7:33.46,major=i%3===0;
   tick('index.'+i,major?(i===0?'vermilion':'champagne'):'night',[-R*S(a),R*C(a),major?7.13:4.11],[major?.64:.29,major?2.74:1.68,.15],a);
 }
 for(let j=0;j<16;j++){
   const a=TAU*j/16,L=j%4===0?22.7:j%2===0?19.8:16.55,w=j%2===0?2.14:1.71;
   plate('rose.shadow.'+j,'ocean',[0,0,4.13],[[0,9.71],[w,10.88],[0,L]],.125,a);
   plate('rose.light.'+j,'brass',[0,0,4.13],[[-w,10.88],[0,9.71],[0,L]],.125,a);
 }
 const glyphs:number[][][]=[
   [[-1.8,-2.5,-1.8,2.5],[-1.8,2.5,1.8,-2.5],[1.8,-2.5,1.8,2.5]],
   [[-2.5,2.45,-1.2,-2.38],[-1.2,-2.38,0,.4],[0,.4,1.2,-2.38],[1.2,-2.38,2.5,2.45]],
   [[-1.5,2.3,1.5,2.3],[-1.5,2.3,-1.5,0],[-1.5,0,1.5,0],[1.5,0,1.5,-2.3],[1.5,-2.3,-1.5,-2.3]],
   [[-1.5,-2.3,-1.5,2.3],[-1.5,2.3,1.5,2.3],[-1.5,0,1.1,0],[-1.5,-2.3,1.5,-2.3]]
 ];
 for(let j=0;j<4;j++)for(const [k,[x,y,X,Y]] of glyphs[j].entries()){
   const a=TAU*j/4;
   tick('bearing.'+j+'.'+k,j===0?'vermilion':'ocean',[-26.7*S(a)+(x+X)/2,26.7*C(a)+(y+Y)/2,4.137],[Math.hypot(X-x,Y-y)+.38,.72,.14],Math.atan2(Y-y,X-x));
 }
 // Two profiled half-needles and a curved, weighted bronze jewel cap.
 disk('pivot.stack','steel',[0,0,4.26],4.55,1.92,36);
 for(const i of [0,1]){
   const a=-.59+Math.PI*i;
   plate('hand.'+i,i?'steel':'vermilion',[0,0,6.06],[[0,-1.82],[3.22,3.18],[0,32.14],[-3.22,3.18]],.64,a);
   plate('hand.flute.'+i,'ivory',[0,0,6.69],[[-.27,5.25],[.27,5.25],[0,26.2]],.14,a);
 }
 disk('jewel.seat','brass',[0,0,6.46],4.05,1.2,48);
 rim('jewel.setting','champagne',[0,0,7.56],3.53,.67,.59,48);
 lathe('jewel','vermilion',[0,0,7.54],[[2.87,0],[2.86,.31],[2.68,.58],[2.16,.99],[1.24,1.27],[.18,1.36]],false,48);
 // Fine double wire hand-grip, opposite facets on the case screws.
 for(let k=0;k<4;k++){
   const t=TAU*(k+.5)/4,p:Vector=[37.61*C(t),37.61*S(t),7.03];
   disk('bezel.clamp.'+k,'steel',p,1.48,.46,20);
   tick('bezel.slot.'+k,'night',[p[0],p[1],7.467],[1.98,.31,.07],t+.2)
 }
 lathe('bow.stem','brass',[0,41,-.9],[[5,0],[5,.9],[4.2,1.85],[3,2.25],[3,6.4],[4.65,6.8],[4.65,8],[4.12,8.47]],false,40,up);
 lathe('bow.collar','ocean',[0,43.5,-.9],[[4.51,0],[5.4,.7],[5.4,3.13],[4.8,3.75]],false,64,up,[16,.45]);
 lathe('bow.eye','brass',[0,57,-1],[[10.15,-1.7],[10.6,-1.27],[10.6,1.27],[10.15,1.7],[8.05,1.7],[7.5,1.27],[7.5,-1.27],[8.05,-1.7]],true,64);
 rim('bow.trim','champagne',[0,57,.58],9.86,.71,.25,72);
 // A distinct curved enamel plaque across the lower face, rational spline surface.
 piece('keel','ocean',[0,-13,4.31],{shape:'nurbs',net:[
    [[-.005,.001,0],[0,-.003,.0003],[.005,.001,0]],
    [[-.005,.00155,0],[0,-.0022,.00032],[.005,.00155,0]]
 ],steps:[16,1]});
 add('create_camera',{id:'hero',position:[.105,.046,.258],target:[0,.009,0],near:.001,far:10,fov:27});
 return cmds;
}
