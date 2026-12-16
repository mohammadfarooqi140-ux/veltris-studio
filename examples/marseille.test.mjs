import {test} from 'bun:test';
import assert from 'node:assert/strict';
import {marseilleCommands,marseilleEdits,marseilleManifest as m} from './marseille.mjs';
import {validateMaterial} from '../materials/index.mjs';
const cmd=marseilleCommands(), objects=new Map(), materials=new Map(),meshes=new Map();
for (const {op,args:a} of cmd) {
  if (op==='upsert_material') materials.set(a.id,validateMaterial(a));
  else {
    if(a.parent_id) assert(objects.has(a.parent_id),'Missing parent '+a.parent_id);
    if(a.material_id) assert(materials.has(a.material_id),'Unknown material '+a.material_id);
    if(op==='create_mesh'){assert(!meshes.has(a.mesh_id));meshes.set(a.mesh_id,a)}
    if(a.mesh_id) assert(meshes.has(a.mesh_id),'Unknown mesh '+a.mesh_id);
    assert(!objects.has(a.id),'Duplicate object id '+a.id); objects.set(a.id,a);
  }
}
test('Marseille: deterministic authoring, preset coverage and shared geometry',()=>{
 assert.equal(JSON.stringify(cmd),JSON.stringify(marseilleCommands()));
 assert.equal(new Set([...materials.values()].map(m=>m.preset)).size,8);
 assert(objects.size>=270&&meshes.size>=50);
 const linked=[...objects.values()].filter(c=>c.mesh_id).length;
 assert(linked>2*meshes.size);
 for(const id of ['ship.main','ship.fore','ship.deck','ship.jib','ship.stays','basin','house.1.roof.tiles','crate.1.planks','cask.2.hoops','quay.pavers2']) assert(objects.has(id),id);
});
test('Marseille: positive-area triangles, finite UVs, paired directed edges',()=>{
 let v=0,f=0,t=0; const cost=new Map();
 for (const [id,{vertices,faces,uvs}] of meshes) {
   const edges=new Map(),seen=new Set();
   assert.equal(vertices.length,uvs.length);
   assert(uvs.every(p=>p.length===2&&p.every(Number.isFinite)));
   assert(vertices.every(p=>p.length===3&&p.every(Number.isFinite)));
   const tris=faces.reduce((n,face)=>n+face.length-2,0);
   v+=vertices.length; f+=faces.length; t+=tris; cost.set(id,tris);
   for(const face of faces){
     assert(face.length>=3);
     for(let i=0;i<face.length;i++){
       const a=face[i],b=face[(i+1)%face.length],key=a+':'+b;
       assert(a!==b&&a<vertices.length&&a>=0&&Number.isInteger(a),id);
       assert(!seen.has(key),'Duplicate directed edge in '+id+' '+key);
       seen.add(key);
       if(!edges.delete(b+':'+a))edges.set(key,1);
       if(i>=2) {
         const p=vertices[face[0]],u=vertices[face[i-1]].map((n,k)=>n-p[k]),w=vertices[a].map((n,k)=>n-p[k]);
         const area=Math.hypot(u[1]*w[2]-u[2]*w[1],u[2]*w[0]-u[0]*w[2],u[0]*w[1]-u[1]*w[0])*.5;
         assert(area>1e-10,'Degenerate fan in '+id+' '+face);
       }
     }
   }
   assert.equal(edges.size,0,'Open edges in '+id);
 }
 const visible=[...objects.values()].reduce((n,c)=>n+(cost.get(c.mesh_id)||0),0);
 console.log(JSON.stringify({objects:objects.size,materials:materials.size,meshes:meshes.size,vertices:v,polygons:f,uniqueTriangles:t,expandedTriangles:visible,commandBytes:new TextEncoder().encode(JSON.stringify(cmd)).length}));
 assert(visible<=120000,'Exceeds default Eco scene budget');
});
test('Marseille: design edits target the intended IDs and do not replace unrelated geometry',()=>{
 const edits=marseilleEdits(),byId=new Map(edits.map(({args})=>[args.id,args]));
 assert.equal(objects.get(m.shutter).material_id,m.shutterMaterial);
 assert.notDeepEqual(materials.get(m.shutterMaterial).base_color,byId.get(m.shutterMaterial).base_color);
 for(const id of [m.mast,m.building]) assert(byId.get(id).transform.scale[1]>objects.get(id).transform.scale[1]);
 assert(!objects.has(m.addedWindows));
 assert.equal(byId.get(m.addedWindows).mesh_id,objects.get('house.3.r2.glass').mesh_id);
 assert.notEqual(byId.get(m.crate).material_id,objects.get(m.crate).material_id);
 for(const id of [m.camera,m.light]) assert.notDeepEqual(byId.get(id).transform.position,objects.get(id).transform.position);
 assert(objects.has(m.sentinel)&&!byId.has(m.sentinel));
 assert(edits.every(({op})=>op!=='create_mesh'));
});
