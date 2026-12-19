/**
 * Minimal GLB writer for LOD + collision delivery (Alpha.4).
 * One node per mesh; node names carry the conventions engines read
 * (Godot `-colonly`, `_LOD1` suffixes are informational — Godot's own LOD
 * is generated at import; the chain here is for engines/pipelines that
 * select levels themselves). Materials: one flat material per distinct
 * faceMaterials entry, split into primitives. No textures/animation —
 * scene-level export stays with world/glb.ts.
 */
import { type OptMesh, triCount, vertCount, computeNormals, at, validateMesh } from './mesh';

/** Thrown instead of silently writing a garbage/empty GLB (Alpha.5-9 adversarial finding 1). */
export class GlbWriteError extends Error {
  readonly code = 'GLB_WRITE_INVALID_MESH' as const;
  constructor(message: string, readonly meshIndex?: number) {
    super(message); this.name = 'GlbWriteError';
  }
}

function assertWritable(meshes: OptMesh[]): void {
  if (!Array.isArray(meshes) || meshes.length === 0)
    throw new GlbWriteError('writeGlb requires at least one mesh; refusing to write an empty GLB');
  meshes.forEach((mesh, i) => {
    try { validateMesh(mesh); }
    catch (e) { throw new GlbWriteError(`writeGlb mesh[${i}]${mesh?.name ? ` "${mesh.name}"` : ''}: ${(e as Error).message}`, i); }
    // Finite float64 can still overflow float32 in the accessor payload.
    for (const [label, arr] of [['position', mesh.positions], ['normal', mesh.normals], ['uv', mesh.uvs]] as const)
      if (arr) for (const x of arr)
        if (!Number.isFinite(Math.fround(x)))
          throw new GlbWriteError(`writeGlb mesh[${i}]${mesh?.name ? ` "${mesh.name}"` : ''}: ${label} value ${x} overflows float32`, i);
  });
}

export function writeGlb(meshes: OptMesh[], opts: { generator?: string } = {}): Uint8Array {
  assertWritable(meshes);
  const binChunks: Uint8Array[] = [];
  const bufferViews: object[] = []; const accessors: object[] = [];
  const materials: object[] = []; const materialIndex = new Map<string, number>();
  let binLength = 0;
  const addBuffer = (data: Uint8Array, target: number) => {
    const pad = (4 - (binLength % 4)) % 4;
    if (pad) { binChunks.push(new Uint8Array(pad)); binLength += pad; }
    const view = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset: binLength, byteLength: data.length, target });
    binChunks.push(data); binLength += data.length;
    return view;
  };
  const addAccessor = (view: number, componentType: number, count: number, type: string, min?: number[], max?: number[]) => {
    const id = accessors.length;
    accessors.push({ bufferView: view, componentType, count, type, ...(min ? { min, max } : {}) });
    return id;
  };
  const materialFor = (name: string | null) => {
    const key = name ?? '(default)';
    if (!materialIndex.has(key)) {
      materialIndex.set(key, materials.length);
      materials.push({ name: key, pbrMetallicRoughness: { baseColorFactor: [0.8, 0.8, 0.8, 1], roughnessFactor: 0.85, metallicFactor: 0 } });
    }
    return materialIndex.get(key)!;
  };
  const gltfMeshes: object[] = []; const nodes: object[] = [];
  for (const mesh of meshes) {
    const normals = mesh.normals ?? computeNormals(mesh);
    const posData = new Float32Array(mesh.positions);
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < vertCount(mesh); i++) { const p = at(mesh.positions, i); for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], p[k]); max[k] = Math.max(max[k], p[k]); } }
    const posAcc = addAccessor(addBuffer(new Uint8Array(posData.buffer), 34962), 5126, vertCount(mesh), 'VEC3', min, max);
    const normAcc = addAccessor(addBuffer(new Uint8Array(new Float32Array(normals).buffer), 34962), 5126, vertCount(mesh), 'VEC3');
    let uvAcc: number | undefined;
    if (mesh.uvs) uvAcc = addAccessor(addBuffer(new Uint8Array(new Float32Array(mesh.uvs).buffer), 34962), 5126, vertCount(mesh), 'VEC2');
    // Group triangles by material into primitives.
    const byMaterial = new Map<string | null, number[]>();
    for (let t = 0; t < triCount(mesh); t++) {
      const key = mesh.faceMaterials?.[t] ?? null;
      (byMaterial.get(key) ?? byMaterial.set(key, []).get(key)!).push(mesh.indices[t * 3], mesh.indices[t * 3 + 1], mesh.indices[t * 3 + 2]);
    }
    const primitives = [...byMaterial.entries()].map(([material, indices]) => {
      const use32 = vertCount(mesh) > 65535;
      const idxData = use32 ? new Uint32Array(indices) : new Uint16Array(indices);
      const idxAcc = addAccessor(addBuffer(new Uint8Array(idxData.buffer), 34963), use32 ? 5125 : 5123, indices.length, 'SCALAR');
      return {
        attributes: { POSITION: posAcc, NORMAL: normAcc, ...(uvAcc !== undefined ? { TEXCOORD_0: uvAcc } : {}) },
        indices: idxAcc, material: materialFor(material), mode: 4,
      };
    });
    gltfMeshes.push({ name: mesh.name ?? 'mesh', primitives });
    nodes.push({ name: mesh.name ?? 'mesh', mesh: gltfMeshes.length - 1 });
  }
  const gltf = {
    asset: { version: '2.0', generator: opts.generator ?? 'veltris-studio optimise (alpha.4)' },
    scene: 0, scenes: [{ nodes: nodes.map((_, i) => i) }],
    nodes, meshes: gltfMeshes, materials, accessors, bufferViews,
    buffers: [{ byteLength: binLength }],
  };
  const json = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonPad = (4 - (json.length % 4)) % 4;
  const binPad = (4 - (binLength % 4)) % 4;
  const total = 12 + 8 + json.length + jsonPad + 8 + binLength + binPad;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, json.length + jsonPad, true); dv.setUint32(16, 0x4e4f534a, true);
  out.set(json, 20); out.fill(0x20, 20 + json.length, 20 + json.length + jsonPad);
  const binStart = 20 + json.length + jsonPad;
  dv.setUint32(binStart, binLength + binPad, true); dv.setUint32(binStart + 4, 0x004e4942, true);
  let o = binStart + 8;
  for (const chunk of binChunks) { out.set(chunk, o); o += chunk.length; }
  return out;
}
