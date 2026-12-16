/** Uniform XZ cells, bounded on-disk payloads, lossless shared geometry pages.
 * Read-only static inspection views. Never saves over the native document. */
import {Box3,Vector3,Frustum} from 'three';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';
import {writeFileSync,readFileSync,mkdirSync,lstatSync,realpathSync} from 'node:fs';
import {hierarchy} from '../viewport/mesh';
import type {Scene,Entity,Vector} from '../app/contracts';
const digest=(s:Uint8Array|string)=>createHash('sha256').update(s).digest('hex');
const MiB=1024*1024;
type Part={id:string;sha:string;plain:number;bytes:number;kind:'mesh'|'material'};
type Record05={base:Omit<Scene,'meshes'|'materials'>;parts:Part[];boxes:[string,Vector,Vector][];cell:number;version:1};
function check(ok:unknown,msg:string):asserts ok{if(!ok)throw Error(msg)}
function workspace(path:string){
 check(!lstatSync(path).isSymbolicLink()&&lstatSync(path).isDirectory()&&realpathSync(path)===path,'Require a canonical local directory')
}
function read(path:string,limit:number){
 const st=lstatSync(path);
 check(st.isFile()&&st.nlink===1&&st.size<=limit&&realpathSync(path)===path,'Unexpected page path or size');
 return readFileSync(path);
}
/** Build from a validated static scene. A new, empty destination is mandatory. */
export function packPort(source:Scene,folder:string,cell=6){
 check(Number.isFinite(cell)&&cell>=1&&cell<=100&&source.objects.length<=16000,'Malformed cell size or object count');
 check(!source.metadata.animation,'Evaluate pose, then explicitly save a static inspection copy first');
 workspace(require('node:path').dirname(folder));mkdirSync(folder);workspace(folder);
 const record:Record05={base:{name:source.name,id:source.id,revision:source.revision,schema_version:source.schema_version,
  metadata:{derived:'static-stream',revision:source.revision},objects:source.objects},version:1,parts:[],cell,boxes:[]};
 const {nodes,root}=hierarchy(source.objects),visible=new Set<string>();
 root.traverseVisible(n=>{if(n!==root)visible.add(n.userData.id)});
 const local=new Map<string,Box3>();
 let raw=0,disk=0;
 const files=new Set<string>();
 for(const kind of ['mesh','material'] as const){
  for(const item of kind==='mesh'?source.meshes:source.materials){
   if('positions' in item)local.set(item.id,new Box3().setFromArray(item.positions));
   const data=Buffer.from(JSON.stringify(item));
   check(data.length<=8*MiB&&(raw+=data.length)<=96*MiB,'Static packing byte budget');
   const blob=gzipSync(data,{level:3}),sha=digest(blob);
   if(!files.has(sha)){writeFileSync(join(folder,sha+'.gz'),blob,{flag:'wx'});files.add(sha);disk+=blob.length}
   record.parts.push({kind,id:item.id,sha,bytes:blob.length,plain:data.length});
  }
 }
 for(const obj of source.objects){
  if(!obj.mesh_id||!visible.has(obj.id))continue;
  const box=local.get(obj.mesh_id)!.clone().applyMatrix4(nodes.get(obj.id)!.matrixWorld);
  record.boxes.push([obj.id,box.min.toArray(),box.max.toArray()]);
 }
 const manifest=Buffer.from(JSON.stringify(record));
 check(manifest.length<=8*MiB,'Index too large');
 writeFileSync(join(folder,'port.json'),manifest,{flag:'wx'});
 return {files:files.size,raw,disk,indexBytes:manifest.length,sha256:digest(manifest)}
}
/** Caller asserts this is an opaque world-space rectangle normal to Z.
 * All eight rays must cross the interior of one rectangle before the box.
 * This gives a conservative perspective test, not a depth-pyramid renderer. */
export type Screen05={z:number;min:[number,number];max:[number,number]};
export function covered(eye:Vector,wall:Screen05,b:Box3){
 for(const z of [b.min.z,b.max.z]){
  const t=(wall.z-eye[2])/(z-eye[2]);if(!(t>0&&t<1))return false;
  for(const x of [b.min.x,b.max.x])for(const y of [b.min.y,b.max.y]){
   const u=eye[0]+t*(x-eye[0]),v=eye[1]+t*(y-eye[1]);
   if(!(u>wall.min[0]&&u<wall.max[0]&&v>wall.min[1]&&v<wall.max[1]))return false;
  }
 }
 return true
}
type Page={item:Scene['meshes'][number]|Scene['materials'][number];charge:number};
export type Selection05={eye:Vector;radius:number;detail?:number;maxDraws?:number;maxBytes?:number;frustum?:Frustum;walls?:Screen05[]};
export class PortStream{
 private manifest:Record05;
 private parts=new Map<string,Part>();
 private cells=new Map<string,string[]>();
 private big:string[]=[];
 private bounds=new Map<string,Box3>();
 private objects=new Map<string,Entity>();
 private cache=new Map<string,Page>();
 private retained=0;
 readonly count={diskReads:0,diskBytes:0,evictions:0,hits:0,textureReads:0};
 constructor(private folder:string,expectedSHA256:string,private cacheBytes=2*MiB){
  workspace(folder);const data=read(join(folder,'port.json'),8*MiB);
  check(digest(data)===expectedSHA256,'Static manifest hash mismatch');
  const m:Record05=this.manifest=JSON.parse(data.toString('utf8'));
  check(m.version===1&&Number.isFinite(m.cell)&&m.cell>=1&&m.cell<=100&&Number.isSafeInteger(cacheBytes)&&cacheBytes>=0&&cacheBytes<=128*MiB,'Bad page index or cache budget');
  for(const p of m.parts){
   check(/^[a-f0-9]{64}$/.test(p.sha)&&p.bytes<=9*MiB&&p.plain<=8*MiB&&p.plain>0,'Malformed page');
   this.parts.set(p.kind+':'+p.id,p)
  }
  for(const o of m.base.objects)this.objects.set(o.id,o);
  for(const [id,lo,hi] of m.boxes){
   const b=new Box3(new Vector3(...lo),new Vector3(...hi));this.bounds.set(id,b);
   const x=Math.floor(lo[0]/m.cell),z=Math.floor(lo[2]/m.cell),X=Math.floor(hi[0]/m.cell),Z=Math.floor(hi[2]/m.cell);
   check([...lo,...hi].every(t=>Number.isFinite(t)&&Math.abs(t)<1e7),'Unsupported world bound');
   if((X-x+1)*(Z-z+1)>64)this.big.push(id);
   else for(let i=x;i<=X;i++)for(let j=z;j<=Z;j++){
    const k=i+','+j;if(!this.cells.has(k))this.cells.set(k,[]);this.cells.get(k)!.push(id)
   }
  }
 }
 private get(p:Part){
  let page=this.cache.get(p.sha);
  if(!page){
   workspace(this.folder);
   const data=read(join(this.folder,p.sha+'.gz'),p.bytes);
   check(data.length===p.bytes&&digest(data)===p.sha,'Page hash mismatch');
   const body=gunzipSync(data,{maxOutputLength:p.plain});
   check(body.length===p.plain,'Truncated page');
   const item=JSON.parse(body.toString('utf8'));
   check(item.id===p.id,'Payload identity mismatch');
   page={item,charge:p.plain};
   this.count.diskReads++;this.count.diskBytes+=p.bytes;
   if(p.kind==='material'&&(item.master_base||item.embedded_base))this.count.textureReads++;
   if(p.plain<=this.cacheBytes){
    while(this.retained+p.plain>this.cacheBytes){
     const key=this.cache.keys().next().value!;
     this.retained-=this.cache.get(key)!.charge;this.cache.delete(key);this.count.evictions++
    }
    this.cache.set(p.sha,page);this.retained+=p.plain
   }
  }else{
   this.count.hits++;this.cache.delete(p.sha);this.cache.set(p.sha,page)
  }
  return structuredClone(page.item)
 }
 view({eye,radius,detail=radius,maxDraws=1000,maxBytes=8*MiB,frustum,walls=[]}:Selection05){
  check(eye.length===3&&eye.every(v=>Number.isFinite(v)&&Math.abs(v)<1e7)&&Number.isFinite(radius)&&radius>=0&&radius<=500&&
   Number.isFinite(detail)&&detail>=0&&detail<=radius&&Number.isInteger(maxDraws)&&maxDraws>=0&&maxDraws<=16000&&
   Number.isSafeInteger(maxBytes)&&maxBytes>=0&&maxBytes<=96*MiB&&walls.length<=32,'Invalid static query');
  const c=this.manifest.cell,E=new Vector3(...eye),candidates=new Set(this.big),start={...this.count};
  const range=(x:number)=>[Math.floor((x-radius)/c),Math.floor((x+radius)/c)];
  const [x,X]=range(eye[0]),[z,Z]=range(eye[2]);
  check((X-x+1)*(Z-z+1)<=50000,'Use a larger cell for this radius');
  for(let i=x;i<=X;i++)for(let j=z;j<=Z;j++)for(const id of this.cells.get(i+','+j)??[])candidates.add(id);
  const hits:{entity:Entity;distance:number}[]=[];
  let outside=0,occluded=0,culled=0,low=0,budget=0;
  for(const id of candidates){
   const b=this.bounds.get(id)!,distance=b.distanceToPoint(E);
   if(distance>radius){outside++;continue}
   if(frustum&&!frustum.intersectsBox(b)){culled++;continue}
   if(walls.some(w=>covered(eye,w,b))){occluded++;continue}
   // Suppress only authored accessories; preserve physical shells and main structures.
   if(distance>detail&&/_(grass|dials|arms|grate|gallery|fittings|stock|iron|wind|lampglobes|shutters)$/.test(id)){low++;continue}
   hits.push({entity:this.objects.get(id)!,distance})
  }
  hits.sort((a,b)=>a.distance-b.distance||(a.entity.id<b.entity.id?-1:a.entity.id>b.entity.id?1:0));
  let charge=0,draws=0;
  const used=new Map<string,Part>(),ids=new Set<string>(),selected=new Set<string>();
  const keep=(entity:Entity)=>{
   let current:Entity|undefined=entity;
   while(current&&!ids.has(current.id)){ids.add(current.id);current=current.parent_id?this.objects.get(current.parent_id):undefined}
  };
  for(const {entity:o} of hits){
   const keys=['mesh:'+o.mesh_id,...(o.material_id?['material:'+o.material_id]:[])].filter(k=>!used.has(k));
   const cost=keys.reduce((v,k)=>v+this.parts.get(k)!.plain,0);
   if(draws>=maxDraws||charge+cost>maxBytes){budget++;continue}
   charge+=cost;draws++;selected.add(o.id);keep(o);for(const k of keys)used.set(k,this.parts.get(k)!);
  }
  for(const o of this.objects.values())if(['light','camera'].includes(o.kind))keep(o);
  const source=this.manifest.base;
  const scene:Scene={...source,metadata:structuredClone(source.metadata),objects:structuredClone(source.objects.filter(o=>ids.has(o.id))),meshes:[],materials:[]};
  for(const o of scene.objects)if(o.mesh_id&&!selected.has(o.id)){o.kind='group';o.mesh_id=null;o.material_id=null}
  for(const p of used.values()){
   const item=this.get(p);
   if('positions' in item)scene.meshes.push(item);else scene.materials.push(item)
  }
  return {scene,stats:{sourceDraws:this.bounds.size,candidates:candidates.size,draws,outside,culled,occluded,low,budget,charge,retained:this.retained,
   diskReads:this.count.diskReads-start.diskReads,diskBytes:this.count.diskBytes-start.diskBytes,cacheHits:this.count.hits-start.hits}}
 }
}
