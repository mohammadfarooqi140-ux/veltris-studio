/** Reproducible native standalone port, readback and CPU inspection views. */
import {workspace,authorStudy,writeEvidence,hash} from '../world05/native';
import {environmentCommands,observationCommands} from './index';
import {exportGlb} from '../world/glb';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {Mesh} from 'three';
import {coastalDaylight} from './atmosphere';
import {join} from 'node:path';
import {mkdirSync,lstatSync,realpathSync} from 'node:fs';
import assert from 'node:assert/strict';

const dir=join(import.meta.dir,'evidence');
mkdirSync(dir,{recursive:true});
assert(!lstatSync(dir).isSymbolicLink()&&realpathSync(dir)===dir);
const {root}=workspace();
const published=(name:string,data:Uint8Array|string)=>writeEvidence(dir,name,data);
let start=performance.now();
const options={detail:'full',hour:15.3,bays:4} as const;
const commands=()=>environmentCommands(options).concat(observationCommands(options));
const build=commands();
const cpuPlanMs=performance.now()-start;
assert.equal(hash(JSON.stringify(build)),hash(JSON.stringify(commands())));
const {scene,project,log}=await authorStudy(root,build,'Port Sainte Aube');
published('Port Sainte Aube.veltris.json',project);
const elapsed:Record<string,number>={},captures:Record<string,unknown>={};
const first=hash(JSON.stringify(scene));
for(const name of ['hero','roof','loft','square','quay']){
 start=performance.now();
 const shot=coastalDaylight(scene,'p05_port_'+name,name==='hero'?1096:736,name==='hero'?668:472,options); captures[name]=shot.stats;
 elapsed[name]=performance.now()-start;
 published(name+'.png',shot.bytes);
}
const glb=exportGlb(scene,'game');published('Port Sainte Aube.glb',glb.bytes);
assert.equal(hash(JSON.stringify(scene)),first);
let validator:unknown='Not supplied. Set explicit local validator index file as first argument.';
if(process.argv[2]){
 const v=await import(require('node:url').pathToFileURL(require('node:path').resolve(process.argv[2])).href);
 const report=await (v.default??v).validateBytes(new Uint8Array(glb.bytes),{maxIssues:2000});
 assert(!report.issues.truncated);validator={...report.issues,messages:report.issues.messages.filter((m:any)=>m.severity<2)};
 console.log(JSON.stringify(validator).slice(0,1100));
 assert.equal(report.issues.numErrors+report.issues.numWarnings,0)
}
const parsed=await new GLTFLoader().parseAsync(new Uint8Array(glb.bytes).buffer,'');
const readback={meshes:0,triangles:0,cameras:parsed.cameras.length};
parsed.scene.traverse(o=>{if(o instanceof Mesh){
 readback.meshes++;
 readback.triangles+=(o.geometry.index?.count??o.geometry.attributes.position.count)/3
}});
assert.equal(readback.cameras,5);assert.equal(readback.triangles,glb.stats.triangles);assert.equal(readback.meshes,glb.stats.draws);
const result={readback,options,cpuPlanMs,commands:build.length,objects:scene.objects.length,meshes:scene.meshes.length,
 materials:scene.materials.length,draws:scene.objects.filter(o=>o.mesh_id).length,native:log,
 renderedMs:elapsed,captures,backend:'CPU raster, depth fog and directional PCF shadow map',glb:{...glb.stats,sha256:hash(glb.bytes),validator},sourceUnchanged:true};
published('native.json',JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result).slice(0,1450));
