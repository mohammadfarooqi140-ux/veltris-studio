/** Independent check for the specific four-bay Port Sainte Aube GLB in demo.ts.
 * Run after rebuilding. Records defects rather than disguising this as a green test. */
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {Mesh,Raycaster,DoubleSide,Vector3} from 'three';
import {readFileSync,realpathSync,lstatSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {hash,writeEvidence} from '../world05/native';
const dir=join(import.meta.dir,'evidence');
assert.equal(realpathSync(dir),dir);assert(!lstatSync(dir).isSymbolicLink());
const data=readFileSync(join(dir,'Port Sainte Aube.glb'));
const {scene}=await new GLTFLoader().parseAsync(new Uint8Array(data).buffer,'');
scene.updateMatrixWorld(true);const meshes:Mesh[]=[];
scene.traverse(o=>{
 if(o instanceof Mesh){for(const mat of Array.isArray(o.material)?o.material:[o.material])mat.side=DoubleSide;meshes.push(o)}
});
const flights=[false,true].map(upper=>{
 let minimum=Infinity,maximumSurfaceError=0,samples=0,centreDiagnostics=0;
 const issues:{tread:number;offset:number;ahead:number;errorMm:number}[]=[];
 for(let j=0;j<14;j++)for(const offset of [-.18,0,.18])for(const ahead of [-.085,0,.085]){
  const x=upper?1.735:-1.735,z=(upper?-3.929+j*.25:-.408-j*.25)+ahead;
  const y=upper?2.688+(j+1)*2.46/14:(j+1)*.192;
  const origin=new Vector3(4.304-z,y+.145,2.85+x+offset);
  const hit=(dy:number)=>new Raycaster(origin,new Vector3(0,dy,0)).intersectObjects(meshes,false)[0]?.distance;
  const foot=hit(-1),ceiling=hit(1);
  assert(Number.isFinite(foot)&&Number.isFinite(ceiling),'Missing surface or ceiling');
  const error=.145-foot;
  minimum=Math.min(minimum,ceiling+.145);
  maximumSurfaceError=Math.max(maximumSurfaceError,Math.abs(error));
  if(Math.abs(error)>.001){
   if(ahead===0)centreDiagnostics++;
   issues.push({tread:j+1,offset,ahead,errorMm:Math.round(10000*error)/10})
  }
  samples++
 }
 return {name:upper?'upper':'lower',samples,minimumHeadroomM:minimum,maximumSurfaceErrorM:maximumSurfaceError,centreDiagnostics,issues}
});
const result={glb:hash(data),area:'Private loft 0, both flights; not the public stairs',thresholdM:.001,flights,
 headroomClear:flights.every(f=>f.minimumHeadroomM>2),treadsClear:flights.every(f=>!f.issues.length)};
writeEvidence(dir,'loft-check.json',JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result))
