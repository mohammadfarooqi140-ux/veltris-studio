/** Technical evidence, not a classifier of taste or semantic correctness. */
import {randomBytes} from 'node:crypto';
import type {Broker} from '../app/broker';
import type {Scene,Args} from '../app/contracts';
import {ensure,Fault,only,record} from '../app/guard';
import {phrase,integer} from '../intelligence/context';
import {diagnose} from '../modeling/diagnose';
import {inspectScene,decodePng,type InspectionMetadata,type InspectionOptions} from '../inspection/index';
import {sha,safeRead,type Ledger} from './ledger';
type Box={min:number[];max:number[]};
const extent=(a:Box)=>a.max.map((x,k)=>x-a.min[k]);
const overlap=(a:Box,b:Box)=>a.min.every((v,k)=>Math.min(a.max[k],b.max[k])-Math.max(v,b.min[k])>1e-5);
const line=(x:unknown)=>{
  ensure(typeof x==='number'&&Number.isFinite(x)&&Math.abs(x)<=1e8,'Expected a bounded numeric value.');return x;
};
function triple(v:unknown){
  ensure(Array.isArray(v)&&v.length===3,'Expected [x,y,z].');
  return v.map(line);
}
function collection(value:unknown){
  if(value===undefined)return [];
  ensure(Array.isArray(value)&&value.length<=64,'Expected an array of up to 64 constraints.');
  return value as unknown[];
}
async function native<T>(broker:Broker,op:string,args:Args,expected_revision:number){
  const r=await broker.run({id:0,op,args,expected_revision});
  if(!r.ok)throw new Fault(r.error!.code,r.error!.message);
  return r.result as T;
}
const boxMap=(m:InspectionMetadata)=>new Map(m.objects.map(o=>[o.id,o.bounds]));
export async function audit(broker:Broker,l:Ledger,scene:Scene,args:Args){
  const faults:Args[]=[],cautions:Args[]=[];
  const requireAnimation=args.require_animation??false;
  ensure(typeof requireAnimation==='boolean','Expected require_animation boolean.');
  const rev=scene.revision;
  const stats=await native<{unique_triangles:number;valid:boolean}>(broker,'validate_scene',{},rev);
  const checks:Args={native_schema:stats.valid,unique_triangles:stats.unique_triangles};
  if(args.max_triangles!==undefined&&stats.unique_triangles>integer(args.max_triangles,0,4_000_000,'max_triangles'))
    faults.push({code:'triangle-budget',count:stats.unique_triangles});
  const materials=new Set(scene.materials.map(m=>m.id));
  const objectMap=new Map(scene.objects.map(o=>[o.id,o]));
  const required=collection(args.required??(l.entries[0].detail.brief as Args).components).map(id=>phrase(id,96));
  for(const id of required)if(!objectMap.has(id))faults.push({code:'missing-component',id});
  const drawables=scene.objects.filter(o=>o.mesh_id);
  if(!drawables.length)faults.push({code:'no-mesh-instances'});
  for(const o of drawables)if(!o.material_id||!materials.has(o.material_id))faults.push({code:'missing-material',id:o.id});
  let checked=0,triangles=0,pairs=0,truncated=0;
  for(const m of scene.meshes){
    if(checked>=128||triangles+m.indices.length/3>180000){truncated++;continue}
    try{
      const q=diagnose({positions:m.positions,indices:m.indices,normals:m.normals,uvs:m.uvs},
        {maxPairs:Math.max(0,Math.min(100000,1000000-pairs))});
      checked++;triangles+=q.triangles;pairs+=q.candidatePairs;
      if(q.truncated)truncated++;
      for(const key of ['nonManifoldEdges','degenerateFaces','duplicateFaces','windingErrors','invalidNormals','selfIntersections'] as const)
        if(q[key])faults.push({code:key,mesh:m.id,count:q[key]});
      for(const key of ['boundaryEdges','isolatedVertices','reversedNormals','degenerateUVs'] as const)
        if(q[key])cautions.push({code:key,mesh:m.id,count:q[key]});
      if(!q.validNormals)cautions.push({code:'missing-normals',mesh:m.id});
    }catch{truncated++;cautions.push({code:'diagnostic-limit',mesh:m.id})}
  }
  checks.geometry={checked,total:scene.meshes.length,triangles,pairs,truncated,topology:'indexed mesh; boundaries can be seams'};
  if(truncated)cautions.push({code:'bounded-diagnostic',count:truncated});
  const clips=record(scene.metadata.animation)&&Array.isArray(scene.metadata.animation.clips)?scene.metadata.animation.clips.length:0;
  checks.animation={clips,native_schema:stats.valid,motion_review:'not evaluated by structural checks'};
  if(requireAnimation&&!clips)faults.push({code:'animation-required'});
  const view=args.camera_id!==undefined?'camera':phrase(args.view??'front',32);
  let metadata:InspectionMetadata|undefined;
  if(drawables.length){
    try{
      metadata=inspectScene(scene,{views:[view],modes:['object-id'],width:320,height:320,
        cameraId:args.camera_id===undefined?undefined:phrase(args.camera_id,96)}).metadata;
    }catch(e){faults.push({code:'inspection-unavailable',message:String(e).slice(0,240)})}
  }
  const boxes=metadata?boxMap(metadata):new Map<string,Box>();
  if(metadata){
    const seen=metadata.views[0].coverage;
    const counts=new Map(seen.map(c=>[c.id,c.pixels]));
    checks.visibility={view,samples:seen.length,visible:seen.filter(c=>c.pixels>0).length,preview_sha256:metadata.images[0].sha256};
    for(const id of required)if(objectMap.get(id)?.mesh_id&&!(counts.get(id)??0))faults.push({id,code:'not-visible',view});
    for(const i of metadata.issues)if(i.code==='edge-clipped'||(i.code==='not-visible'&&!required.includes(i.id)))cautions.push(i);
  }
  const measurements:Args[]=[];
  for(const request of collection(args.proportions)){
    ensure(record(request),'Expected a proportion check.');only(request,['id','min','max']);
    const id=phrase(request.id,96),lo=triple(request.min),hi=triple(request.max),box=boxes.get(id);
    ensure(lo.every((v,i)=>v>=0&&v<=hi[i]),'Bad minimum or maximum dimensions.');
    if(!box){faults.push({code:'bounds-missing',id});continue}
    const dims=extent(box);measurements.push({id,dims});
    if(dims.some((v,i)=>v<lo[i]-1e-5||v>hi[i]+1e-5))faults.push({code:'proportion',id,dims,lo,hi});
  }
  for(const request of collection(args.contacts)){
    ensure(record(request),'Expected a floor contact check.');only(request,['id','ground','tolerance']);
    const id=phrase(request.id,96),ground=line(request.ground??0),tol=line(request.tolerance??0.001),box=boxes.get(id);
    ensure(tol>=0,'Negative contact tolerance.');
    if(!box){faults.push({code:'bounds-missing',id});continue}
    const gap=box.min[1]-ground;
    measurements.push({id,gap});
    if(Math.abs(gap)>tol)faults.push({code:gap>0?'floating':'penetrating',id,gap});
  }
  for(const pair of collection(args.no_overlap)){
    ensure(Array.isArray(pair)&&pair.length===2&&pair[0]!==pair[1],'Expected two distinct object IDs.');
    const [a,b]=pair.map(id=>phrase(id,96)),x=boxes.get(a),y=boxes.get(b);
    if(!x||!y)faults.push({code:'bounds-missing',a,b});
    else if(overlap(x,y))faults.push({code:'possible-overlap',a,b});
  }
  checks.measurements=measurements.slice(0,64);
  const exported=l.entries.findLast(e=>e.ok&&['export_asset','export_living_glb'].includes(e.op)&&e.detail.revision===rev);
  checks.export={scope:'not exported at this revision; validate GLB separately'};
  if(exported)try{
    const data=safeRead(broker.files.file(exported.detail.artifact,'glb'),128*1048576);
    const header=data.length>20&&data.toString('ascii',0,4)==='glTF'&&data.readUInt32LE(4)===2&&data.readUInt32LE(8)===data.length;
    const same=sha(data)===exported.detail.sha256;
    checks.export={step:exported.step,header,sha256_matches:same,scope:'GLB v2 header/length and digest only; run independent validator'};
    if(!same||!header)faults.push({code:'export-mismatch'});
  }catch{faults.push({code:'export-unreadable'})}
  return {revision:rev,checks,defects:faults.slice(0,40),defect_count:faults.length,cautions:cautions.slice(0,24),caution_count:cautions.length,
    decision:faults.length?'repair':cautions.length?'inspect':'passed-requested-checks',visual_review:'required separately'};
}

type Packet=ReturnType<typeof inspectScene>;
type Receipt={folder:string;artifacts:{file:string;sha256:string}[]};
function remaining(scene:Scene,id:string){
  return sha(JSON.stringify({...scene,revision:0,objects:scene.objects.filter(o=>o.id!==id)}));
}
function overlapIds(m:InspectionMetadata,id:string){
  const boxes=boxMap(m),target=boxes.get(id);
  ensure(target,'Target is not a visible mesh in this scene.');
  return [...boxes].filter(([name,b])=>name!==id&&overlap(target,b)).map(([name])=>name);
}
function compare(a:Packet,b:Packet){
  const x=decodePng(a.images[0].bytes).pixels,y=decodePng(b.images[0].bytes).pixels;
  let changed=0;
  for(let i=0;i<x.length;i+=4)if(x[i]!==y[i]||x[i+1]!==y[i+1]||x[i+2]!==y[i+2])changed++;
  return changed;
}
function metric(m:InspectionMetadata,id:string,ground:number){
  const c=m.views[0].coverage.find(o=>o.id===id),box=boxMap(m).get(id);
  ensure(c&&box,'Target not available to the inspection camera.');
  return {visible_pixels:c.pixels,bounds:c.bounds,clipped:c.touchesBorder,gap:box.min[1]-ground};
}
export async function refine(broker:Broker,l:Ledger,s:Scene,a:Args){
  const id=phrase(a.object_id,96),subject=s.objects.find(o=>o.id===id);
  ensure(subject&&subject.mesh_id&&subject.visible&&!subject.locked&&!subject.parent_id&&!s.objects.some(o=>o.parent_id===id),
    'Automatic translation is limited to unlocked standalone leaf meshes. Use a scoped native edit.','session_scope');
  const animation=s.metadata.animation;
  if(animation)ensure(!JSON.stringify(animation).includes(JSON.stringify(id)),'An animated target needs pose-aware editing.','session_scope');
  const rev=s.revision,goal=a.goal,view=phrase(a.view??'front',20),threshold=integer(a.min_pixels??100,1,100000,'min_pixels');
  ensure(goal==='contact'||goal==='visibility','Expected contact or visibility.');
  ensure(['front','right','top','isometric'].includes(view),'Unsupported correction view.');
  const ground=line(a.ground??0);
  const options:InspectionOptions={views:[view],modes:['beauty','object-id'],width:320,height:320};
  const layout=inspectScene(s,options),objects=layout.metadata.objects;
  const subjectBox=boxMap(layout.metadata).get(id);
  ensure(subjectBox,'Target has no inspected surface.');
  const dims=extent(subjectBox);
  const bmin=[Infinity,Infinity,Infinity],bmax=[-Infinity,-Infinity,-Infinity];
  for(const obj of objects)for(let k=0;k<3;k++){
    bmin[k]=Math.min(bmin[k],obj.bounds.min[k]);
    bmax[k]=Math.max(bmax[k],obj.bounds.max[k]);
  }
  const start=metric(layout.metadata,id,ground),pos=subject.transform.position;
  const base={object_id:id,goal,view,ground,min_pixels:threshold,revision:rev};
  const good=(m:typeof start)=>!m.clipped&&
    (goal==='contact'?Math.abs(m.gap)<=1e-4&&m.visible_pixels>0:m.visible_pixels>=threshold);
  if(good(start))return {...base,before:start,decision:'already-satisfied',applied:false};
  const distance=Math.max(.01,(view==='right'?dims[2]:dims[0])*1.2);
  const auto=goal==='contact'?[[0,-start.gap,0]]:
    [-1,1,-1.65,1.65].map(x=>view==='right'?[0,0,x*distance]:[x*distance,0,0]);
  const raw=collection(a.offsets??auto);
  ensure(raw.length>=1&&raw.length<=6,'Try one through six alternatives.');
  const offsets=raw.map(triple);
  const key=sha(JSON.stringify({...base,offsets}));
  const prior=l.entries.filter(e=>e.op==='session_refine'&&e.detail.base_sha256===l.head.sha256&&e.detail.object_id===id&&e.detail.goal===goal&&e.detail.decision==='escalate');
  ensure(!prior.some(e=>e.detail.attempt_key===key)&&prior.length<3,
    'This approach failed before or exhausted three plans. Change constraints or use a different edit algorithm.','approach_exhausted');
  // Hold camera and framing constant across candidate renders, including room
  // for the target. A distant candidate cannot pass by auto-cropping a scene.
  const corner=boxMap(layout.metadata).get(id)!;
  const extentMax=Math.max(.01,...bmax.map((v,k)=>v-bmin[k]));
  for(const d of offsets)for(let k=0;k<3;k++){
    ensure(Math.abs(d[k])<=extentMax*3,'Limit local shifts to three scene extents.');
    bmin[k]=Math.min(bmin[k],corner.min[k]+d[k]);
    bmax[k]=Math.max(bmax[k],corner.max[k]+d[k]);
  }
  options.frameBounds={min:bmin,max:bmax};
  const pre=inspectScene(s,options),before=metric(pre.metadata,id,ground);
  const preserve=remaining(s,id),hadOverlap=new Set(overlapIds(pre.metadata,id));
  const beforeOthers=pre.metadata.views[0].coverage.filter(o=>o.id!==id&&o.pixels>=20);
  const attempted=new Set<string>(),attempts:Args[]=[];
  const folder='refine-'+l.name.slice(0,22)+'-'+randomBytes(5).toString('hex');
  const save=async(when:string,r:number,packet:Packet)=>{
    const result=await native<Receipt>(broker,'inspect_views',{...options,folder:folder+'-'+when},r);
    ensure(result.artifacts.length===packet.images.length&&result.artifacts.every((f,i)=>f.sha256===sha(packet.images[i].bytes)),
      'Published inspection did not match the measured render.','session_integrity');
    return {folder:result.folder,artifacts:result.artifacts.map(x=>({file:x.file,sha256:x.sha256}))};
  };
  const original=await save('before',rev,pre);
  const context={...base,attempt_key:key,before,original,attempts,unrelated_before:preserve};
  for(const offset of offsets){
    const signature=JSON.stringify(offset);
    if(attempted.has(signature)){attempts.push({offset,decision:'duplicate-skipped'});continue}
    attempted.add(signature);
    const position=pos.map((x,i)=>x+offset[i]);
    const commands=[{op:'transform_object',args:{id,position}}];
    const staged=await native<Scene>(broker,'preview_transaction',{commands},rev);
    ensure(remaining(staged,id)===preserve,'Preview was not selective.','session_scope');
    const candidate=inspectScene(staged,options),after=metric(candidate.metadata,id,ground);
    const intersect=overlapIds(candidate.metadata,id).filter(n=>!hadOverlap.has(n));
    const byId=new Map(candidate.metadata.views[0].coverage.map(o=>[o.id,o]));
    const damage=beforeOthers.filter(o=>!byId.has(o.id)||byId.get(o.id)!.pixels<o.pixels*.9||
      (!o.touchesBorder&&byId.get(o.id)!.touchesBorder)).map(o=>o.id);
    const changed=compare(pre,candidate);
    const reason=intersect.length?'new-overlap':damage.length?'other-object-occluded':
      !changed?'no-visible-change':!good(after)?'threshold-not-met':
      goal==='visibility'&&after.visible_pixels<=before.visible_pixels?'no-gain':
      goal==='contact'&&after.visible_pixels<before.visible_pixels*.6?'target-occluded':null;
    attempts.push({offset,after,changed_pixels:changed,overlap:intersect.slice(0,12),damage:damage.slice(0,12),decision:reason??'accepted'});
    if(reason)continue;
    await native(broker,'transaction',{name:'Refine '+goal,commands},rev);
    const actual=await native<Scene>(broker,'query_scene',{},rev+1);
    const untouched=remaining(actual,id);
    ensure(untouched===preserve,'Other components unexpectedly changed.','session_integrity');
    const corrected=await save('after',rev+1,candidate);
    return {...context,revision:rev+1,decision:'technical-improvement',applied:true,after,corrected,
      unrelated_after:untouched,changed_pixels:changed,position,visual_review:'required separately'};
  }
  return {...context,decision:'escalate',applied:false,escalation:'No candidate cleared the acceptance and regression checks. Review the before image. Change placement or framing rather than repeating the same offsets.'};
}