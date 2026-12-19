/**
 * Alpha.6 WASM prototype loader. Host-agnostic: pass the .wasm bytes
 * (Bun.file / fetch / fs) — this module itself touches no filesystem, DOM or
 * network, so the browser prototype and bun tests share it verbatim.
 * EXPERIMENTAL: not wired into Engine/Broker; meshStats in optimise/mesh
 * remains the production path until a separate approval.
 */
import {validateMesh,type OptMesh,type Vec3} from '../../optimise/mesh';

export interface WasmMeshStats{
  boundsMin:Vec3;boundsMax:Vec3;surfaceArea:number;signedVolume:number;
  degenerateTriangles:number;triangles:number;
}
const MAX_VERTS=4_000_000,MAX_TRIS=8_000_000,PAGE=65536;
type Exports={
  memory:WebAssembly.Memory;
  veltris_mesh_stats:(pos:number,verts:number,idx:number,tris:number,out:number)=>number;
  veltris_abi_version:()=>number;
};
export class WasmMeshStatsKernel{
  private constructor(private ex:Exports){}
  static async create(bytes:ArrayBuffer|Uint8Array):Promise<WasmMeshStatsKernel>{
    if(bytes.byteLength<8||bytes.byteLength>1024*1024)throw new Error('wasm module size out of bounds');
    const {instance}=await WebAssembly.instantiate(bytes as BufferSource,{}) as unknown as WebAssembly.WebAssemblyInstantiatedSource;
    const ex=instance.exports as unknown as Exports;
    if(typeof ex.veltris_mesh_stats!=='function'||typeof ex.veltris_abi_version!=='function'||!ex.memory)
      throw new Error('wasm module is missing the veltris mesh-stats ABI');
    if(ex.veltris_abi_version()!==1)throw new Error('unsupported wasm ABI version');
    return new WasmMeshStatsKernel(ex);
  }
  stats(mesh:OptMesh):WasmMeshStats{
    validateMesh(mesh); // malformed input dies here, before any wasm call
    const verts=mesh.positions.length/3,tris=mesh.indices.length/3;
    if(verts>MAX_VERTS||tris>MAX_TRIS)throw new Error('mesh exceeds wasm prototype budget');
    // Positions cross as f32: finite f64 beyond f32 range would become
    // Infinity in linear memory. Reject here with a clear reason instead
    // of an opaque kernel rc.
    for(const x of mesh.positions)if(Math.abs(x)>3.4028235e38)
      throw new Error('position outside f32 range for wasm prototype');
    const posBytes=verts*3*4,idxBytes=tris*3*4,outBytes=10*8;
    const posPtr=1024,idxPtr=posPtr+posBytes,outPtr=Math.ceil((idxPtr+idxBytes)/8)*8; // f64 alignment
    const needed=outPtr+outBytes,have=this.ex.memory.buffer.byteLength;
    if(needed>have)this.ex.memory.grow(Math.ceil((needed-have)/PAGE));
    // Views must be taken after any grow (grow detaches the old buffer).
    new Float32Array(this.ex.memory.buffer,posPtr,verts*3).set(mesh.positions);
    new Uint32Array(this.ex.memory.buffer,idxPtr,tris*3).set(mesh.indices);
    const rc=this.ex.veltris_mesh_stats(posPtr,verts,idxPtr,tris,outPtr);
    if(rc!==0)throw new Error('wasm mesh-stats rejected input (rc '+rc+')');
    const o=new Float64Array(this.ex.memory.buffer,outPtr,10);
    return {boundsMin:[o[0],o[1],o[2]],boundsMax:[o[3],o[4],o[5]],
      surfaceArea:o[6],signedVolume:o[7],degenerateTriangles:o[8],triangles:o[9]};
  }
}
