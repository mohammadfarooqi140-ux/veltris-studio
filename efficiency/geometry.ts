/**
 * Alpha.6 efficiency: content-addressed geometry cache + instancing planner.
 *
 * Pure TypeScript over optimise/mesh OptMesh. No three.js, no native core,
 * no filesystem. Two safety rules throughout:
 *  - Malformed input is rejected (validateMesh + finite-transform checks),
 *    never silently repaired or cached.
 *  - A hash only picks a bucket. Cache hits and instancing groups are
 *    confirmed by exact canonical-byte comparison, so a hash collision can
 *    cost time but can never return or merge the wrong geometry.
 * Cached/planned geometry is cloned on the way in and out: callers mutating
 * a mesh they handed us, or one we handed back, cannot poison the cache.
 */
import {cloneMesh,triCount,validateMesh,vertCount,type OptMesh,type Vec3} from '../optimise/mesh';

/** Canonical little-endian bytes: u32 section counts, f64 positions/normals/
 * uvs (bulk typed-array copies — per-value DataView writes measured ~40x
 * slower), u32 indices, length-prefixed face materials. -0 is normalised
 * to 0 so sign-of-zero twins share an entry; NaN/Infinity never reach here
 * (validateMesh). Layout is internal to this module, not a file format. */
export function canonicalGeometryBytes(mesh:OptMesh):Uint8Array{
  validateMesh(mesh);
  const mats=mesh.faceMaterials??[];
  // validateMesh checks length only. Non-string entries would be coerced by
  // TextEncoder (123 and '123' canonicalise identically -> wrong-geometry
  // merge), and unbounded strings blow the cache byte budget accounting.
  for(const m of mats)if(m!==null&&(typeof m!=='string'||m.length>1024))
    throw new Error('faceMaterials entries must be strings <= 1024 characters or null');
  const enc=new TextEncoder();
  const matBytes=mats.map(m=>m===null?null:enc.encode(m));
  const floats=mesh.positions.length+(mesh.normals?.length??0)+(mesh.uvs?.length??0);
  let size=24+floats*8+mesh.indices.length*4; // 5 u32 counts + 4 pad for f64 alignment
  for(const b of matBytes)size+=4+(b?.length??0);
  const out=new Uint8Array(size);
  const counts=new Uint32Array(out.buffer,0,5);
  counts[0]=mesh.positions.length;counts[1]=mesh.normals?.length??0;
  counts[2]=mesh.uvs?.length??0;counts[3]=mesh.indices.length;counts[4]=mats.length;
  let o=24;
  for(const xs of [mesh.positions,mesh.normals,mesh.uvs]){
    if(!xs?.length)continue;
    new Float64Array(out.buffer,o,xs.length).set(xs.map(x=>x===0?0:x));
    o+=xs.length*8;
  }
  new Uint32Array(out.buffer,o,mesh.indices.length).set(mesh.indices);
  o+=mesh.indices.length*4;
  const view=new DataView(out.buffer);
  for(const b of matBytes){
    view.setUint32(o,b===null?0xffffffff:b.length,true);o+=4;
    if(b){out.set(b,o);o+=b.length;}
  }
  return out;
}
/** Two seeded FNV-1a 32-bit hashes over u32 words. Bucket key only — hits
 * are confirmed by exact byte comparison, so collisions cannot corrupt. */
export function geometryBucket(bytes:Uint8Array):string{
  const words=new Uint32Array(bytes.buffer,bytes.byteOffset,Math.floor(bytes.length/4));
  let h1=0x811c9dc5,h2=0x01000193^0x9e3779b9;
  for(let i=0;i<words.length;i++){
    h1=Math.imul(h1^words[i],0x01000193);
    h2=Math.imul(h2^(words[i]+i),0x85ebca6b);
  }
  for(let i=words.length*4;i<bytes.length;i++){
    h1=Math.imul(h1^bytes[i],0x01000193);
    h2=Math.imul(h2^bytes[i],0x85ebca6b);
  }
  return (h1>>>0).toString(16).padStart(8,'0')+(h2>>>0).toString(16).padStart(8,'0')+':'+bytes.length;
}
const bytesEqual=(a:Uint8Array,b:Uint8Array)=>{
  if(a.length!==b.length)return false;
  const aw=new Uint32Array(a.buffer,a.byteOffset,Math.floor(a.length/4));
  const bw=new Uint32Array(b.buffer,b.byteOffset,Math.floor(b.length/4));
  for(let i=0;i<aw.length;i++)if(aw[i]!==bw[i])return false;
  for(let i=aw.length*4;i<a.length;i++)if(a[i]!==b[i])return false;
  return true;
};
/** Stored-geometry byte estimate: canonical bytes are the honest measure. */
export const geometryBytes=(mesh:OptMesh)=>canonicalGeometryBytes(mesh).length;

export interface CacheStats{hits:number;misses:number;evictions:number;derivedEvictions:number;rejections:number;entries:number;bytes:number;maxBytes:number}
/** Derived values are not byte-accounted, so kinds per entry are capped;
 * oldest kind evicts first. Without this the 'bounded' cache was not. */
export const MAX_DERIVED_KINDS=16;
/**
 * Bounded LRU geometry cache. `getOrCompute` is for derived work keyed by
 * geometry identity (normals, stats, LODs): the factory runs once per unique
 * geometry until eviction. Entries larger than the whole budget are computed
 * and returned but never stored.
 */
type CacheEntry={bytes:Uint8Array;mesh:OptMesh;derived:Map<string,unknown>};
export class GeometryCache{
  private buckets=new Map<string,CacheEntry[]>();
  // LRU -> MRU by Map insertion order; delete+set touch is O(1). The old
  // array order[] scanned with byte comparisons per hit (812 ms for 5000
  // hits on the oldest of 5000 entries).
  private order=new Map<CacheEntry,string>();
  private bytesUsed=0;private hits=0;private misses=0;private evictions=0;private derivedEvictions=0;private rejections=0;
  constructor(private maxBytes=64*1024*1024){
    if(!Number.isSafeInteger(maxBytes)||maxBytes<1024)throw new Error('GeometryCache maxBytes must be an integer >= 1024');
  }
  private find(mesh:OptMesh){
    let bytes:Uint8Array;
    try{bytes=canonicalGeometryBytes(mesh);}catch(e){this.rejections++;throw e;}
    const bucket=geometryBucket(bytes);
    const entry=(this.buckets.get(bucket)??[]).find(e=>bytesEqual(e.bytes,bytes));
    return {bytes,bucket,entry};
  }
  private touch(entry:CacheEntry){
    const bucket=this.order.get(entry);if(bucket===undefined)return;
    this.order.delete(entry);this.order.set(entry,bucket);
  }
  /** Returns a clone of the cached twin, or undefined. */
  get(mesh:OptMesh):OptMesh|undefined{
    const {entry}=this.find(mesh);
    if(!entry){this.misses++;return undefined;}
    this.hits++;this.touch(entry);
    return cloneMesh(entry.mesh);
  }
  /** Stores a clone. Returns false when the entry alone exceeds the budget. */
  put(mesh:OptMesh):boolean{
    const {bytes,bucket,entry}=this.find(mesh);
    return this.putCanonical(bytes,bucket,entry,mesh);
  }
  private putCanonical(bytes:Uint8Array,bucket:string,entry:CacheEntry|undefined,mesh:OptMesh):boolean{
    if(entry){this.touch(entry);return true;}
    if(bytes.length>this.maxBytes)return false;
    const fresh:CacheEntry={bytes,mesh:cloneMesh(mesh),derived:new Map()};
    const list=this.buckets.get(bucket)??[];
    list.push(fresh);
    this.buckets.set(bucket,list);this.order.set(fresh,bucket);this.bytesUsed+=bytes.length;
    while(this.bytesUsed>this.maxBytes&&this.order.size>1){
      const victim=this.order.keys().next().value as CacheEntry;
      const vl=this.buckets.get(this.order.get(victim)!)!;
      const vi=vl.indexOf(victim);
      if(vi>=0){this.bytesUsed-=victim.bytes.length;vl.splice(vi,1);this.evictions++;}
      if(!vl.length)this.buckets.delete(this.order.get(victim)!);
      this.order.delete(victim);
    }
    return true;
  }
  /**
   * Derived-value cache: factory receives a clone of the canonical mesh and
   * its result is stored under `kind`. Results are returned as stored —
   * treat them as immutable, or clone in the factory's return value.
   */
  getOrCompute<T>(mesh:OptMesh,kind:string,factory:(mesh:OptMesh)=>T):{value:T;cached:boolean}{
    if(typeof kind!=='string'||!kind||kind.length>64)throw new Error('derived kind must be 1..64 characters');
    const {bytes,bucket,entry}=this.find(mesh);
    if(entry?.derived.has(kind)){this.hits++;this.touch(entry);const v=entry.derived.get(kind);entry.derived.delete(kind);entry.derived.set(kind,v);return {value:v as T,cached:true};}
    this.misses++;
    const value=factory(cloneMesh(mesh));
    // putCanonical, not put: find() already canonicalised once; put() would
    // validate + re-encode the whole mesh a second time on every miss.
    if(this.putCanonical(bytes,bucket,entry,mesh)){
      const stored=(this.buckets.get(bucket)??[]).find(e=>bytesEqual(e.bytes,bytes));
      if(stored){
        stored.derived.delete(kind);stored.derived.set(kind,value);
        while(stored.derived.size>MAX_DERIVED_KINDS){
          stored.derived.delete(stored.derived.keys().next().value as string);this.derivedEvictions++;
        }
      }
    }
    return {value,cached:false};
  }
  clear(){this.buckets.clear();this.order.clear();this.bytesUsed=0;}
  stats():CacheStats{
    return {hits:this.hits,misses:this.misses,evictions:this.evictions,derivedEvictions:this.derivedEvictions,rejections:this.rejections,
      entries:this.order.size,bytes:this.bytesUsed,maxBytes:this.maxBytes};
  }
}

export interface InstancePlacement{
  mesh:OptMesh;
  /** Row-major 4x4, or translation+uniform scale shorthand. Finite only. */
  matrix?:number[];translate?:Vec3;scale?:number;material?:string|null;
}
export interface InstancingPlan{
  /** Unique geometries to store once (clones). */
  geometries:OptMesh[];
  instances:{geometry:number;matrix:number[];material:string|null;name:string}[];
  report:{
    placements:number;uniqueGeometries:number;instancedPlacements:number;
    trianglesStored:number;trianglesPlaced:number;
    bytesStored:number;bytesIfDuplicated:number;bytesSaved:number;savingRatio:number;
  };
}
function placementMatrix(p:InstancePlacement):number[]{
  if(p.matrix!==undefined){
    if(!Array.isArray(p.matrix)||p.matrix.length!==16||p.matrix.some(x=>!Number.isFinite(x)))
      throw new Error('instance matrix must be 16 finite numbers');
    const m=p.matrix;
    // Affine only, and non-singular: scale:0 was already rejected, but an
    // all-zero matrix slipped through and would instance invisible geometry.
    if(Math.abs(m[12])>1e-9||Math.abs(m[13])>1e-9||Math.abs(m[14])>1e-9||Math.abs(m[15]-1)>1e-9)
      throw new Error('instance matrix must be affine (last row 0,0,0,1)');
    const det=m[0]*(m[5]*m[10]-m[6]*m[9])-m[1]*(m[4]*m[10]-m[6]*m[8])+m[2]*(m[4]*m[9]-m[5]*m[8]);
    if(!Number.isFinite(det)||det===0)throw new Error('instance matrix must be non-singular');
    return m.slice();
  }
  const t=p.translate??[0,0,0],s=p.scale??1;
  if(!Array.isArray(t)||t.length!==3||t.some(x=>!Number.isFinite(x)))throw new Error('instance translate must be a finite vec3');
  if(!Number.isFinite(s)||s===0)throw new Error('instance scale must be finite and non-zero');
  return [s,0,0,t[0],0,s,0,t[1],0,0,s,t[2],0,0,0,1];
}
/**
 * Group placements by exact geometry identity. Only exact twins instance —
 * same-shape-under-transform detection stays in optimise findRepeatedGeometry
 * (its quantised hash is advisory); this planner's byte comparison makes the
 * grouping exact, which is the precondition for safe GPU/GLB instancing.
 * Material is per-instance, so one geometry can serve many materials.
 */
export function planInstancing(placements:InstancePlacement[]):InstancingPlan{
  if(!Array.isArray(placements)||!placements.length)throw new Error('planInstancing: no placements');
  if(placements.length>100000)throw new Error('planInstancing: placement budget 100000 exceeded');
  const groups:{bytes:Uint8Array;mesh:OptMesh;count:number}[]=[];
  // Same object reference placed many times canonicalises once. Safe: this
  // call is synchronous with no caller callbacks, so the object cannot
  // mutate between placements. Distinct-but-equal objects still encode.
  const byRef=new Map<OptMesh,Uint8Array>();
  const byBucket=new Map<string,number[]>();
  const instances:InstancingPlan['instances']=[];
  let bytesIfDuplicated=0,trianglesPlaced=0;
  placements.forEach((p,i)=>{
    if(!p||typeof p!=='object')throw new Error('placement '+i+' is not an object');
    let bytes=byRef.get(p.mesh);
    if(!bytes){bytes=canonicalGeometryBytes(p.mesh);byRef.set(p.mesh,bytes);} // validates; throws on malformed
    const matrix=placementMatrix(p);
    if(p.mesh.name!==undefined&&(typeof p.mesh.name!=='string'||p.mesh.name.length>180))
      throw new Error('placement mesh name must be a string <= 180 characters');
    if(p.material!==undefined&&p.material!==null&&(typeof p.material!=='string'||p.material.length>180))
      throw new Error('instance material must be a string <= 180 characters or null');
    bytesIfDuplicated+=bytes.length;trianglesPlaced+=triCount(p.mesh);
    const bucket=geometryBucket(bytes);
    const candidates=byBucket.get(bucket)??[];
    let gi=candidates.find(g=>bytesEqual(groups[g].bytes,bytes));
    if(gi===undefined){
      gi=groups.length;groups.push({bytes,mesh:cloneMesh(p.mesh),count:0});
      candidates.push(gi);byBucket.set(bucket,candidates);
    }
    groups[gi].count++;
    instances.push({geometry:gi,matrix,material:p.material??null,name:p.mesh.name??('placement-'+i)});
  });
  const bytesStored=groups.reduce((s,g)=>s+g.bytes.length,0);
  const trianglesStored=groups.reduce((s,g)=>s+triCount(g.mesh),0);
  return {
    geometries:groups.map(g=>g.mesh),instances,
    report:{
      placements:placements.length,uniqueGeometries:groups.length,
      instancedPlacements:groups.reduce((s,g)=>s+(g.count>1?g.count:0),0),
      trianglesStored,trianglesPlaced,bytesStored,bytesIfDuplicated,
      bytesSaved:bytesIfDuplicated-bytesStored,
      savingRatio:bytesIfDuplicated?1-bytesStored/bytesIfDuplicated:0,
    },
  };
}
export {triCount,vertCount};
