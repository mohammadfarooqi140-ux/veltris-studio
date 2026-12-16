import {makeMaterial,toLinear} from './index.mjs';
// Locally modeled architectural crest. Front faces +Z. Every relief ring,
// chamfer, and petal is actual mesh geometry; no photograph or decal.
function medallion(a,b,depth,profile,petals){
  const vertices=[],faces=[],uvs=[],n=48;
  function vertex(x,y,z){vertices.push([x,y,z]);uvs.push([.5+x/(2*a),.5+y/(2*b)]);}
  vertex(0,0,profile[0][1]);
  const ring=(j,i)=>1+(j-1)*n+(i+n)%n;
  for(let j=1;j<profile.length;j++){
    const [r,z,wave=0]=profile[j];
    for(let i=0;i<n;i++){
      const t=2*Math.PI*i/n;
      vertex(a*r*Math.cos(t),b*r*Math.sin(t),z+wave*Math.cos(petals*t));
    }
    for(let i=0;i<n;i++){
      const v=ring(j,i),next=ring(j,i+1);
      if(j===1)faces.push([0,v,next]);
      else {
        const p=ring(j-1,i),q=ring(j-1,i+1);
        faces.push([p,v,next],[p,next,q]);
      }
    }
  }
  const j=profile.length-1,k=vertices.length;
  for(let i=0;i<n;i++){
    const [x,y]=vertices[ring(j,i)];
    vertex(x,y,-depth);
  }
  const center=vertices.length;vertex(0,0,-depth);
  for(let i=0;i<n;i++) {
    const q=k+(i+1)%n,v=k+i;
    faces.push([ring(j,i+1),ring(j,i),v,q],[center,q,v]);
  }
  return {vertices,faces,uvs};
}
export function ornamentCommands({origin=[0,0,.18],parentId=null,prefix='living.crest'}={}){
  if(!Array.isArray(origin)||origin.length!==3||!origin.every(Number.isFinite)||typeof prefix!=='string'||!/^[\w:.-]{1,120}$/.test(prefix))throw TypeError('Invalid ornament placement');
  const oak=prefix+'.oak',brass=prefix+'.brass';
  const base=(id,name,material_id)=>({id:prefix+'.'+id,parent_id:prefix,name,material_id});
  const material=(preset,id,name,color,roughness)=>({op:'upsert_material',args:makeMaterial(preset,id,{name,base_color:[...toLinear(color),1],roughness})});
  const commands=[
    material('wood',oak,'Crest · chestnut heartwood','#7F4328',.63),
    material('metal',brass,'Crest · aged brass','#EFB35E',.34),
    {op:'create_object',args:{id:prefix,name:'Guild · compass cartouche',parent_id:parentId,position:origin,metadata:{generator:'compass-cartouche',version:1}}},
    {op:'create_mesh',args:{...base('board','Carved oak · elliptical backplate',oak),...medallion(.9,.315,.18,[[0,0],[.4,0],[.91,0],[.945,.012],[.97,.012],[1,-.009]],0)}},
    {op:'create_mesh',args:{...base('rose','Compass rose · eight flutes',brass),...medallion(.251,.251,0.002,[[0,.067],[.13,.055],[.28,.035,.014],[.69,.026,.022],[.91,.018,.007],[1,.008]],8)}},
    {op:'create_primitive',args:{...base('bead','Compass bezel · turned oak',oak),primitive:'torus',rotation:[Math.PI/2,0,0],position:[0,0,.018],radius:.264,minor_radius:.019,segments:48,rings:8}},
  ];
  for(const side of [-1,1]){
    const path=[[.314,-.035],[.405,.064],[.555,.126],[.666,.083],[.71,-.003],[.654,-.088],[.542,-.104],[.481,-.042],[.502,.017],[.568,.038],[.605,.004],[.584,-.029]];
    commands.push({op:'create_curve',args:{...base(side<0?'port':'starboard','Volute · '+(side<0?'port':'starboard'),brass),radius:.014,samples:3,segments:7,points:path.map(([u,v])=>[u*side,v,.011])}});
  }
  return commands;
}
