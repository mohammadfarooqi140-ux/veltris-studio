import {Box3,Vector3,Triangle} from 'three';
import type {Scene,Vector} from '../app/contracts';
import {Stage} from '../viewport/stage';
import {ensure} from '../app/guard';
import type {Edit} from './context';

const round=(x:number)=>Math.round(x*100000)/100000;
const radius=(y:number)=>.36+.081*Math.sin(y*Math.PI/1.12);
type Part='staves'|'hoops'|'top';
// Crown made from indexed rings. Hairline channels between staves are cut
// into the profile. Hoops are hollow metal bands, not stacked solid cylinders.
function cooperage(part:Part) {
  const vertices:Vector[]=[],faces:number[][]=[],uvs:number[][]=[];
  const add=(spec:[number,number][],closed:boolean,fluted:boolean)=>{
    const base=vertices.length;
    const n=fluted?54:36;
    for(const [y,r] of spec){
      for(let i=0;i<n;i++){
        const t=fluted?(Math.floor(i/3)+[0,.045,.955][i%3])/18:i/n;
        const theta=t*2*Math.PI;
        const rr=fluted&&i%3===0?r-.009:r;
        const x=round(rr*Math.cos(theta)),z=round(-rr*Math.sin(theta));
        vertices.push([x,round(y),z]);uvs.push(part==='top'?[x+.5,z+.5]:[round(t),round(y/1.12)]);
      }
    }
    for(let row=0;row<spec.length-(closed?0:1);row++){
      const here=base+row*n,next=base+(row+1)%spec.length*n;
      for(let i=0;i<n;i++){
        const j=(i+1)%n;
        // Triangulation makes narrow conical seams planar and deterministic.
        faces.push([here+i,here+j,next+j],[here+i,next+j,next+i]);
      }
    }
    if(!closed){
      for(const top of [false,true]){
        const center=vertices.length,start=base+(top?spec.length-1:0)*n;
        vertices.push([0,spec[top?spec.length-1:0][0],0]);uvs.push([.5,.5]);
        for(let i=0;i<n;i++){
          const a=start+i,b=start+(i+1)%n;
          faces.push(top?[center,a,b]:[center,b,a]);
        }
      }
    }
  };
  if(part==='staves')add([0,.055,.12,.25,.34,.53,.68,.82,.96,1.06,1.12].map(y=>[y,radius(y)]),false,true);
  if(part==='hoops')for(const y of [.09,.35,.775,1.03]){
    const a=y-.028,b=y+.028;
    add([[a,radius(a)+.016],[b,radius(b)+.016],[b,radius(b)-.005],[a,radius(a)-.005]],true,false);
  }
  if(part==='top')add([[1.12,.341],[1.138,.341],[1.144,.336]],false,false);
  return {vertices,faces,uvs};
}
const at=(x:number,y:number,z:number):Vector=>[round(x),round(y),round(z)];
function box(p:Vector) {
  return new Box3(new Vector3(p[0]-.47,p[1]+.003,p[2]-.47),new Vector3(p[0]+.47,p[1]+1.154,p[2]+.47));
}
export function barrelCommands(scene:Scene,count:number,iterations:number) {
  ensure(Number.isInteger(count)&&count>0&&count<=6,'Choose between one and six barrels.','ai_limit');
  const roots=new Set(scene.objects.map(o=>o.id));
  const quay=roots.has('quay')&&roots.has('quay.pavement');
  const stage=new Stage();
  // A coastline or building can have a kilometre-wide bounding box but an empty
  // interior. Narrow phase checks triangles only on broad intersections.
  const occupied:Array<{bounds:Box3,hit:(probe:Box3)=>boolean}>=[];
  try{
    stage.set(scene as Parameters<Stage['set']>[0]);
    for(const n of stage.drawn) {
      const local=stage.geometry(n).boundingBox;
      if(!local)continue;
      const mesh=stage.geometry(n),pos=mesh.getAttribute('position'),indices=mesh.index;
      const tri=new Triangle();
      const matrix=n.matrixWorld.clone();
      const vertex=(p:Vector3,i:number)=>p.fromBufferAttribute(pos,indices?indices.getX(i):i).applyMatrix4(matrix);
      occupied.push({bounds:local.clone().applyMatrix4(matrix),hit:(probe:Box3)=>{
        // Closed obstacles entirely enclosing the candidate remain blocked.
        if(n.userData.id!=='coast.promontory')return true;
        for(let i=0;i<(indices?.count??pos.count);i+=3){
          vertex(tri.a,i);vertex(tri.b,i+1);vertex(tri.c,i+2);
          if(probe.intersectsTriangle(tri))return true;
        }
        return false;
      }});
    }
  }finally{stage.clear();}
  const origins:Vector[]=[],corrections:string[]=[];
  const x0=quay?16.0:-1.02*(Math.min(count,3)-1)*.5;
  const z0=quay?-8.1:0;
  const y=quay?1.348:0;
  for(let i=0;i<count;i++){
    const base=at(x0+(i%3)*1.05,y,z0-1.08*Math.floor(i/3));
    let candidate=base;
    const clear=(p:Vector)=>{
      const probe=box(p);
      return !occupied.some(b=>b.bounds.intersectsBox(probe)&&b.hit(probe));
    };
    for(let turn=1;turn<=iterations&&!clear(candidate);turn++){
      // Never rely on a hand-authored free slot. Probe a widening ring of
      // nearby table cells, preserving the clear walking lane and quay edge.
      const attempts:Vector[]=[];
      for(let a=-turn;a<=turn;a++)for(let b=-turn;b<=turn;b++){
        if(Math.max(Math.abs(a),Math.abs(b))!==turn)continue;
        const p=at(base[0]+a*1.05,y,base[2]+b*1.08);
        if(!quay||p[0]>=14.3&&p[0]<=19.85&&p[2]>=-10.9&&p[2]<=-6.99)attempts.push(p);
      }
      const hit=attempts.find(clear);
      if(hit){candidate=hit;corrections.push('Barrel '+(i+1)+': bounds occupied at '+base.join(', ')+'. Chose '+hit.join(', ')+' on pass '+turn+'.');}
    }
    ensure(clear(candidate),'No safe placement within the requested correction limit. Move cargo or raise iterations.','ai_collision');
    occupied.push({bounds:box(candidate),hit:()=>true});origins.push(candidate);
  }
  let generation=1;
  while(roots.has('studio.cooper.'+generation))generation++;
  const group='studio.cooper.'+generation,commands:Edit[]=[];
  commands.push({op:'create_object',args:{id:group,name:'Cooperage '+generation,kind:'group',metadata:{generator:'cooperage.v1',count}}});
  const mats= new Set(scene.materials.map(m=>m.id));
  const assets= new Set(scene.meshes.map(m=>m.id));
  const surfaces=[
    ['studio.chestnut','Oiled chestnut staves','wood',[.43,.19,.066,1],.61,.02],
    ['studio.band','Riveted iron bands','metal',[.125,.153,.171,1],.37,.81],
    ['studio.endgrain','Planed oak head','wood',[.56,.306,.12,1],.77,0]
  ] as const;
  for(const [id,name,preset,base_color,roughness,metallic] of surfaces)if(!mats.has(id))
    commands.push({op:'create_material',args:{id,name,preset,base_color,roughness,metallic}});
  for(const [i,p] of origins.entries()){
    const id=group+'.'+(i+1);
    commands.push({op:'create_object',args:{id,parent_id:group,position:p,rotation:[0,.27*i,0],name:'Coopered barrel '+(i+1),kind:'group'}});
    for(const [k,part] of (['staves','hoops','top'] as const).entries()){
      const mesh_id='studio.cooper.v1.'+part;
      const args={id:id+'.'+part,parent_id:id,name:['Carved chestnut staves','Four forged hoops','Quarter sawn lid'][k],mesh_id,material_id:surfaces[k][0]};
      if(assets.has(mesh_id))commands.push({op:'create_object',args:{...args,kind:'mesh'}});
      else{commands.push({op:'create_mesh',args:{...args,...cooperage(part)}});assets.add(mesh_id);}
    }
  }
  return {commands,corrections,origins,group};
}
