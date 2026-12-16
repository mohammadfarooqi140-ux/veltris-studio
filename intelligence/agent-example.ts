/**
 * Replay a bounded external agent plan against a disposable in-memory project.
 * Source = external-structured, not an embedded model. No network, save, or export.
 * An approved integration test harness, NOT an auto-approval policy for user scenes.
 */
import {resolve,join} from 'node:path';
import {strict as assert} from 'node:assert';
import {Broker} from '../app/broker';
import type {Args,Scene,Vector} from '../app/contracts';
import type {Edit} from './context';

const point=(n:number)=>Number(n.toFixed(5));
function turn(stations:[number,number][]){
  const count=24,vertices:Vector[]=[],faces:number[][]=[];
  for(const [height,radius] of stations)for(let i=0;i<count;i++){
    const angle=i*2*Math.PI/count;
    vertices.push([point(radius*Math.cos(angle)),height,point(-radius*Math.sin(angle))]);
  }
  const last=(stations.length-1)*count;
  const base=vertices.push([0,stations[0][0],0])-1,top=vertices.push([0,stations.at(-1)![0],0])-1;
  for(let i=0;i<count;i++){
    const j=(i+1)%count;
    faces.push([base,j,i],[top,last+i,last+j]);
    for(let k=0;k<last;k+=count)faces.push([k+i,k+j,k+j+count,k+i+count]);
  }
  return {vertices,faces};
}
const root='agent.capstan';
const create:Edit[]=[
  {op:'create_object',args:{id:root,name:'Quayside warping post',kind:'group',position:[15.51,1.36,-6.08]}},
  {op:'create_material',args:{id:'agent.iron',name:'Graphite iron',preset:'metal',
    roughness:.53,metallic:.88,base_color:[.042,.062,.071,1]}},
  {op:'create_mesh',args:{id:root+'.drum',name:'Bell foot and rope bed',parent_id:root,
    mesh_id:'agent.drum.mesh',material_id:'agent.iron',...turn([[0,.31],[.035,.31],[.062,.285],[.1,.246],[.17,.19],[.38,.16],[.51,.187],[.55,.242],[.57,.278],[.64,.278],[.665,.24]])}}
];
const revise:Edit[]=[
  {op:'create_material',args:{id:'agent.brass',name:'Polished brass',preset:'metal',
    roughness:.42,metallic:.83,base_color:[.68,.39,.086,1]}},
  {op:'create_mesh',args:{id:root+'.crown',name:'Brass cap',parent_id:root,
    mesh_id:'agent.crown.mesh',material_id:'agent.brass',
    ...turn([[.665,.236],[.671,.239],[.688,.218],[.694,.193]])}},
  ...[0,1,2,3].map((i):Edit=>{
    const theta=(i+.5)*Math.PI/2;
    const args={id:root+'.bolt'+i,name:'Foot bolt '+(i+1),parent_id:root,
      position:[point(.275*Math.cos(theta)),.062,point(.275*Math.sin(theta))],
      material_id:'agent.brass',mesh_id:'agent.bolt.mesh'};
    return i===0?{op:'create_mesh',args:{...args,...turn([[0,.018],[.025,.018],[.031,.014]])}}:
      {op:'create_object',args:{...args,kind:'mesh'}};
  })
];
const b=new Broker(resolve(import.meta.dir,'..'));
let id=0;
const run=async(op:string,args:Args={},expected_revision?:number)=>{
  const r=await b.run({id:++id,op,args,expected_revision});
  if(!r.ok)throw new Error(op+': '+r.error?.code+' '+r.error?.message);
  return r.result as any;
};
async function proposal(intent:string,steps:string[],commands:Edit[],key:string){
  const c=await run('ai_context',{query:'quay'});
  const p=await run('ai_propose',{intent,steps,commands,mode:'Balanced',focus_id:root},c.revision);
  assert.equal(p.source,'external-structured');
  const verified=await run('ai_review',{proposal_id:p.proposal_id});
  assert.equal(verified.digest,p.digest);
  assert.equal((await run('ai_context')).revision,c.revision);
  assert.deepEqual(verified.commands.slice(0,-1),commands);
  assert.equal(verified.commands.at(-1).op,'update_metadata');
  assert.ok(verified.feedback.changedPixels>30,'Visible change required in the review camera');
  const reply=await run('ai_apply',{proposal_id:p.proposal_id,approve:true,digest:verified.digest},c.revision);
  const updated=await run('ai_context',{query:root});
  assert.equal(updated.revision,c.revision+1);
  assert.equal(updated.history.at(-1).sha256,p.planHash);
  const files=[key+'-before.png',key+'-after.png'];
  if(Bun.argv.includes('--proof'))for(const [i,file] of files.entries())
    await Bun.write(join(import.meta.dir,file),Buffer.from([p.before,p.after][i].base64,'base64'));
  return {intent,source:p.source,base:c.revision,revision:updated.revision,planHash:p.planHash,steps,
    name:reply.name,changes:p.diff,feedback:p.feedback,cost:p.cost,files};
}
try{
  await run('open_project',{name:'Marseille'});
  const baseline:Scene=await run('query_scene');
  assert.ok(baseline.objects.some(o=>o.id==='quay.cap8'));
  const proof=[await proposal('Turn a graphite warping post on the eastern quay cap.',
    ['Fit the casting to the stone edge, clear of the existing post.','Turn a flared foot and a recessed rope bed.'],create,'post')];
  const first:Scene=await run('query_scene');
  proof.push(await proposal('Separate the flat dark top from the background with a contrasting brass crown and four foot bolts.',
    ['Keep the iron casting, capstone and quay unchanged.','Add a beveled crown and four shared fasteners.'],revise,'brass'));
  const result:Scene=await run('query_scene');
  assert.deepEqual(first.objects.find(o=>o.id===root+'.drum'),result.objects.find(o=>o.id===root+'.drum'));
  assert.equal(result.objects.filter(o=>o.mesh_id==='agent.bolt.mesh').length,4);
  const byId=new Map(result.objects.map(o=>[o.id,o]));
  for(const o of baseline.objects)assert.deepEqual(byId.get(o.id),o);
  const evidence={method:'External agent authored the structured input; this script is a deterministic native replay, not live inference.',baseline:baseline.id,
    preservedObjectRecords:baseline.objects.length,proof};
  if(Bun.argv.includes('--proof'))await Bun.write(join(import.meta.dir,'agent-proof.json'),JSON.stringify(evidence,null,2)+'\n');
  console.log(JSON.stringify(evidence,null,2));
}finally{b.close();}
