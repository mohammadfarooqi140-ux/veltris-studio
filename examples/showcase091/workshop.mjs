// Brass & Tides: a small set of workshop profiles on the existing native Composer.
// Local dimensions in the camera and lamp are mm; at their root we scale to metres.
import { Composer, pose } from '../builder.mjs';
import { Forms, f, series, TAU, delta } from '../forms.mjs';
import { toLinear } from '../../materials/index.mjs';
export { Forms, pose, series, TAU };
export const rad = deg => deg * Math.PI / 180;
export const trig = t => [Math.cos(t), Math.sin(t)];
const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const unit = a => {
  const d=Math.hypot(...a);
  if(!(d>0)) throw Error('Empty normal');
  return a.map(x=>x/d);
};
function faceNormal([a,b,c],v) {
  const [x,y,z]=delta(v[b],v[a]), [p,q,r]=delta(v[c],v[a]);
  return unit([y*r-z*q,z*p-x*r,x*q-y*p]);
}
// Sharp creases have coincident vertices. Average the *unit* normals within a
// smooth fan: a broad flat wall must not swamp a tiny fillet. A skew planar
// projection is for surface grain, not chart packing or baked lightmaps.
function finish(form) {
  const {vertices:v,faces:polys}=form;
  const fans=v.map(()=>[]);
  const refs=polys.map(face=>{
    const n=faceNormal(face,v);
    return face.map(i=>{
      let group=fans[i].find(g=>dot(g.seed,n)>.640);
      if(!group) fans[i].push(group={seed:n,sum:[0,0,0]});
      for(let j=0;j<3;j++)group.sum[j]+=n[j];
      return group;
    });
  });
  const vertices=[],normals=[],uvs=[],faces=[];
  const [dx,dy,dz]=[0,1,2].map(k=>{
    const values=v.map(p=>p[k]);return Math.max(...values)-Math.min(...values);
  });
  const d=Math.max(dx,dy,dz,1e-5);
  for(let i=0;i<v.length;i++) for(const group of fans[i]){
    const [x,y,z]=v[i];
    group.index=vertices.length;
    vertices.push(v[i]); normals.push(unit(group.sum).map(x=>Math.round(x*1e7)/1e7));
    uvs.push([(x+.31319*z)/d,(y+.72347*z)/d].map(x=>Math.round(x*1e7)/1e7));
  }
  for(const face of refs)for(let j=2;j<face.length;j++)faces.push([face[0].index,face[j-1].index,face[j].index]);
  return {vertices,faces,uvs,normals};
}
export class Stock extends Forms {
  // Revolve a closed profile of paired axial distance and radius. The axis
  // is Y, or +Z for front-facing dials. Nonzero inner radius => a clear bore.
  turn(center,profile,n=48,front=false) {
    const v=[],faces=[];
    for(const [h,r] of profile) {
      if(!(r>0))throw Error('Lathe needs a strictly positive radius');
      for(let i=0;i<n;i++){
        const [x,y]=trig(TAU*i/n);
        const p=front?[x*r,y*r,h]:[x*r,h,y*r];
        v.push(center.map((a,j)=>a+p[j]));
      }
    }
    for(let j=0;j<profile.length;j++){
      const a=j*n, b=((j+1)%profile.length)*n;
      for(let i=0;i<n;i++) {
        const k=(i+1)%n;
        faces.push([a+i,a+k,b+k,b+i]);
      }
    }
    return this.part(v,faces);
  }
  drum(center,r,depth,front=false,n=40) {
    const [x,y,z]=center, d=depth*.5;
    return this.loft([-d,d].map(h=>series(n,i=>{
      const [a,b]=trig(TAU*i/n);
      return front?[x+r*a,y+r*b,z+h]:[x+r*a,y+h,z+r*b];
    })));
  }
  ring(center,r,inner,depth,front=false,n=48,b=0) {
    const d=depth/2;
    if(r<=inner)throw Error('Inverted ring');
    const e=Math.min(b,d*.9,(r-inner)*.45);
    return this.turn(center,e?
      [[-d,inner],[-d,r-e],[-d+e,r],[d-e,r],[d,r-e],[d,inner]]:
      [[-d,inner],[-d,r],[d,r],[d,inner]],n,front);
  }
  // Rounded corners in the footprint, plus inset edge rolls at top and bottom.
  shell(center,size,r,e=0,front=false,steps=6) {
    const [w,h,d]=size,[x,y,z]=center;
    const m=w/2, a=(front?h:d)/2, b=(front?d:h)/2;
    if(r<=e||e>=b||r>=Math.min(m,a))throw Error('Invalid shell profile: '+size);
    const rings=e?[[-b,e],[-b+e*.32,e*.29],[-b+e,0],[b-e,0],[b-e*.32,e*.29],[b,e]]:[[-b,0],[b,0]];
    return this.loft(rings.map(([offset,inset])=>series(4*(steps+1),i=>{
      const quadrant=Math.floor(i/(steps+1));
      const [c,s]=trig((quadrant+(i%(steps+1))/steps)*Math.PI/2);
      const u=(quadrant===1||quadrant===2?-1:1)*(m-r)+(r-inset)*c;
      const v=(quadrant<2?1:-1)*(a-r)+(r-inset)*s;
      return front?[x+u,y+v,z+offset]:[x+u,y+offset,z+v];
    })));
  }
  // Radial milling marks, driven by one reusable pitch circle.
  tick(center,angle,radius,width,length,depth,front=false) {
    const [c,s]=trig(angle);
    return this.loft([-depth/2,depth/2].map(h=>
      [[-1,-1],[1,-1],[1,1],[-1,1]].map(([k,j])=>{
        const r=radius+k*length/2, q=j*width/2, u=r*c-q*s,v=r*s+q*c;
        const p=front?[u,v,h]:[u,h,v];
        return center.map((a,t)=>a+p[t]);
      })
    ));
  }
}
const identity=[0,0,0];
export class Workshop extends Composer {
  color(id,hex,preset='metal',metallic=.1,roughness=.48,glow=0) {
    this.material(id,preset,id.replaceAll('_',' '),hex,{
      metallic,roughness,emissive:toLinear(hex).map(n=>f(n*glow)),
      texture_scale:[1,1],
    });
    // This small raster showcase uses opaque optical coatings, not a
    // transmissive solver. The clear aperture is physically open instead.
    this.commands.at(-1).args.base_color[3]=1;
  }
  shape(parent,id,mat,build,position=identity,rotation=identity,key=id,scale=[1,1,1]){
    const transform=pose(position,rotation,scale);
    const mesh_id='mesh.'+key;
    const common={material_id:mat,mesh_id};
    const name=id.replaceAll('_',' ');
    if(this.geometries.has(key))this.object('create_object',id,name,parent,transform,{kind:'mesh',...common});
    else{
      const raw=new Stock();
      build(raw);
      this.object('create_mesh',id,name,parent,transform,{...common,...finish(raw)});
      this.geometries.add(key);
    }
    return id;
  }
  studio(id,name) {
    this.color('slate','#24323B','limestone',0,.88);
    this.color('ebony','#12171D','metal',.62,.34);
    this.color('oil','#111820','fabric',0,.87);
    this.color('brass','#F3BE77','metal',.83,.26);
    this.color('champagne','#F2DBAE','metal',.8,.31);
    this.color('patina','#754E33','metal',.76,.46);
    this.color('chrome','#D3D6CE','metal',.86,.24);
    this.color('walnut','#874424','wood',.02,.56);
    this.color('enamel','#126167','metal',.32,.29);
    this.color('ivory','#FFF0CC','aged_plaster',0,.62);
    this.color('oxide','#C53F20','terracotta',.1,.5);
    const root=this.group(id,name,null,pose(identity,identity,[.001,.001,.001]));
    const size=id==='drift'?660:2400;
    this.shape(null,'worktop','slate',a=>a.box([0,-.015,0],[size/1000,.03,size/1000]));
    return root;
  }
  stage(eye,target,fov,sun,coast=false) {
    this.object('create_camera','hero_camera','Hero camera',null,pose(eye),{
      metadata:{target,fov,active:true,near:coast?.15:.01,far:coast?180:8}
    });
    this.object('create_light','sun','Key',null,pose(sun),{
      metadata:{type:'directional',target:identity,intensity:coast?3:2.65,
        color:coast?[1,.86,.66]:[1,.96,.89]}
    });
  }
}
// The preview and native master consume the SAME triangle buffers and hierarchy.
// Emit only data understood by the Veltris Stage. No external scene interpreter.
export function packet(id,name,commands) {
  const scene={id,name,revision:1,objects:[],meshes:[],materials:[]};
  for(const {op,args:a} of commands) {
    if(op==='upsert_material') {scene.materials.push(a);continue;}
    const {vertices,faces,uvs,normals,...o}=a;
    if(vertices)scene.meshes.push({id:a.mesh_id,positions:vertices.flat(),indices:faces.flat(),
      uvs:uvs.flat(),normals:normals.flat()});
    o.kind??=op.slice(7);
    scene.objects.push(o);
  }
  return scene;
}
