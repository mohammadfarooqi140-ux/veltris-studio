/** E05-03. Reproduce and retest on actual saved, independently decoded GLBs.
 * The 252 P05 coordinates are unchanged; extra probes cover every public bay. */
import {environmentCommands,observationCommands} from '../environment05';
import {coastalDaylight} from '../environment05/atmosphere';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {Mesh,Raycaster,DoubleSide,Vector3} from 'three';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import type {Scene} from '../app/contracts';
import assert from 'node:assert/strict';
import {scratch,Engine,call,reopen,save,validate,geometry,evidence,record,hash,location,ms,digest} from './harness';
export async function inspect(data:Uint8Array,all=false){
  const {scene}=await new GLTFLoader().parseAsync(new Uint8Array(data).buffer,'');
  scene.updateMatrixWorld(true);
  const meshes:Mesh[]=[];const down=new Vector3(0,-1,0),up=new Vector3(0,1,0);
  scene.traverse(o=>{
    if(o instanceof Mesh){for(const mat of Array.isArray(o.material)?o.material:[o.material])mat.side=DoubleSide;meshes.push(o)}
  });
  function flight(bay:number,upper:boolean){
    let minimum=Infinity,maximumSurfaceError=0,samples=0,centreDiagnostics=0;
    const issues:{tread:number;offset:number;ahead:number;errorMm:number}[]=[];
    for(let j=0;j<14;j++)for(const offset of [-.18,0,.18])for(const ahead of [-.085,0,.085]){
      const x=upper?1.735:-1.735,z=(upper?-3.929+j*.25:-.408-j*.25)+ahead;
      const y=upper?2.688+(j+1)*2.46/14:(j+1)*.192;
      const origin=new Vector3(4.304-z,y+.145,2.85-4.8*bay+x+offset);
      const hit=(d:Vector3)=>new Raycaster(origin,d).intersectObjects(meshes,false)[0]?.distance;
      const foot=hit(down),ceiling=hit(up);
      assert(Number.isFinite(foot)&&Number.isFinite(ceiling),'Missing surface or ceiling');
      const error=.145-foot;minimum=Math.min(minimum,ceiling+.145);
      maximumSurfaceError=Math.max(maximumSurfaceError,Math.abs(error));
      if(Math.abs(error)>.001){
        if(!ahead)centreDiagnostics++;
        issues.push({tread:j+1,offset,ahead,errorMm:Math.round(10000*error)/10});
      }
      samples++;
    }
    return {bay,name:upper?'upper':'lower',samples,minimumHeadroomM:minimum,maximumSurfaceErrorM:maximumSurfaceError,centreDiagnostics,issues}
  }
  const flights=[flight(0,false),flight(0,true)];
  const extra=all?[1,2,3].map(i=>flight(i,false)):[];
  const checks=flights.concat(extra);
  const deck=(x:number,z:number,y:number)=>{
    const p=new Vector3(x,3,z);
    const top=new Raycaster(p,down).intersectObjects(meshes,false)[0]?.point.y;
    assert(Math.abs(y-top)<.001,'Unexpected public surface at '+x+', '+z+' '+top);
  };
  for(let j=0;j<=36;j++)deck(0,-5+.3*j,0);
  for(let i=0;i<6;i++)deck(0,6+(i+.5)*.32,.16*(i+1));
  deck(0,8,.96);
  for(const mesh of meshes)mesh.geometry.dispose();
  return {glb:hash(data),area:'Private loft 0, both flights',thresholdM:.001,flights,otherLowerFlights:extra,
    headroomClear:checks.every(f=>f.minimumHeadroomM>2),treadsClear:checks.every(f=>!f.issues.length),publicSurfaceSamples:44};
}
if(import.meta.main){
  const start=performance.now(),root=scratch(),old=join(location,'environment05','evidence','Port Sainte Aube');
  const before=await inspect(readFileSync(old+'.glb'));
  assert.equal(before.flights.reduce((n,f)=>n+f.issues.length,0),20);
  const options={detail:'full',hour:15.3,bays:4} as const;
  const commands=[...environmentCommands(options),...observationCommands(options)];
  const engine=new Engine(root),name='Port Restored';
  let scene:Scene,source:Buffer,model:Buffer;
  try{
    const {revision}=await call<{revision:number}>(engine,'session_create',{name:'p06loft',brief:{request:'Restore two loft flights without changing the quay, treads, surroundings or walking surface.'}});
    const tx=await call<{revision:number}>(engine,'transaction',{commands},revision);
    scene=await call<Scene>(engine,'query_scene');
    const saved=await save(root,engine,name,tx.revision);
    source=saved.source;model=saved.model!;
  }finally{engine.close()}
  const opened=await reopen(root,name);
  assert.equal(geometry(opened),geometry(scene));
  const current=JSON.parse(source.toString()),previous=JSON.parse(readFileSync(old+'.veltris.json','utf8'));
  const unchanged=(s:any)=>digest({objects:s.objects,materials:s.materials,meshes:s.meshes.filter((m:any)=>!m.id.startsWith('geo_p05_lot_stair_'))});
  assert.equal(unchanged(previous),unchanged(current),'Unexpected non-stair geometry changes');
  const result=await inspect(model,true);
  assert(result.treadsClear&&result.headroomClear);
  const validator=await validate(model,process.argv[2]);
  const t=performance.now(),shot=coastalDaylight(opened,'p05_port_loft',736,472,options);
  const inspectionMs=ms(t);
  evidence(name+'.veltris.json',source);evidence(name+'.glb',model);evidence('loft.png',shot.bytes);
  const report={...result,source:hash(source),before,unchangedNonStairDigest:unchanged(current),reopened:true,validator,
    inspection:{backend:'CPU raster, legacy P05 matched PNG',...shot.stats,inspectionMs},totalMs:ms(start)};
  record('loft-check.json',report);
  console.log(JSON.stringify({...result,validator,totalMs:report.totalMs}));
}
