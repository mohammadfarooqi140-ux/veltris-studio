/**
 * Geometry-processing MCP tools (alpha.4): diagnose / repair / optimise /
 * LOD / collision, wrapping meshrepair/ (Agent 3) and optimise/ (Agent 4).
 *
 * Every tool takes exactly one mesh source:
 *   mesh     inline {name?, positions, indices, normals?, uvs?, faceMaterialIds?} — may be
 *            deliberately broken (duplicate/degenerate/flipped faces, holes,
 *            out-of-range indices); diagnose reports, repair fixes a copy.
 *   project  saved project basename (projects/<name>.veltris.json in the
 *            workspace); mesh_id/object_id select one mesh, otherwise
 *            diagnose/repair cover the whole scene.
 *   glb      workspace-relative path to a .glb file (e.g. exports/x.glb);
 *            primitives are merged with per-face materials preserved and
 *            node world transforms BAKED into the merged coordinates
 *            (QA1 defect 4: merged scene GLBs used to collapse every part
 *            to its local origin).
 *
 * Outputs are always NEW files (never overwrite): exports/geometry/<name>.*
 * with {file, bytes, sha256} receipts, except scene repair, which writes a
 * new projects/<output_name>.veltris.json that project.open can reopen.
 * All file access goes through the workspace guard; no caller-supplied
 * absolute paths, no traversal, no symlinks.
 */
import {
  McpToolError,
  isRecord,
  type JsonObject,
  type JsonSchema,
  type McpToolContext,
  type McpToolDefinition,
} from '../headless/mcp/types';
import type {
  MeshInput, MeshOutput, MeshReport, RepairOptions,
} from '../meshrepair/index';
import type { CollisionKind, OptMesh, PresetName } from '../optimise/index';
import type { BooleanOperation } from '../meshboolean/index';

// Cold start: the meshrepair/optimise/meshboolean implementations
// (~250 KiB of source) are only needed when a geometry.* tool actually
// runs, not to advertise/discover the registry. They load on the first
// geometry call (tool() below awaits loadImpl()); definitions, schemas
// and parseGlbMeshes stay static and unchanged. A broken install now
// fails that first call instead of server startup.
type Meshrepair = typeof import('../meshrepair/index');
type Optimise = typeof import('../optimise/index');
type Meshboolean = typeof import('../meshboolean/index');
let diagnoseMesh: Meshrepair['diagnoseMesh'];
let diagnoseScene: Meshrepair['diagnoseScene'];
let repairMesh: Meshrepair['repairMesh'];
let repairScene: Meshrepair['repairScene'];
let generateCollision: Optimise['generateCollision'];
let generateLods: Optimise['generateLods'];
let optimiseVertices: Optimise['optimiseVertices'];
let shapeToMesh: Optimise['shapeToMesh'];
let simplifyMesh: Optimise['simplifyMesh'];
let writeGlb: Optimise['writeGlb'];
let PRESETS: Optimise['PRESETS'];
let BooleanError: Meshboolean['BooleanError'];
let meshBoolean: Meshboolean['meshBoolean'];
let implReady: Promise<void> | undefined;
function loadImpl(): Promise<void> {
  implReady ??= (async () => {
    const [meshrepair, optimise, meshboolean] = await Promise.all([
      import('../meshrepair/index'), import('../optimise/index'), import('../meshboolean/index'),
    ]);
    ({ diagnoseMesh, diagnoseScene, repairMesh, repairScene } = meshrepair);
    ({ generateCollision, generateLods, optimiseVertices, shapeToMesh, simplifyMesh, writeGlb, PRESETS } = optimise);
    ({ BooleanError, meshBoolean } = meshboolean);
  })();
  return implReady;
}
import type { Scene } from '../app/contracts';
import { applyTransform, type V3 } from './geometry';

const MAX_FILE_BYTES = 32 * 1024 * 1024;
const MAX_TRIANGLES = 1_000_000;
// Literal copy of Object.keys(PRESETS) so the schema needs no impl load;
// mcp/cold-start.test.ts pins it against the real PRESETS keys.
const PRESET_NAMES: PresetName[] = ['max-fidelity', 'balanced', 'game-ready', 'mobile', 'web'];

const basename: JsonSchema = {
  type: 'string', minLength: 1, maxLength: 64,
  pattern: '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$',
  description: 'Output basename (no extension, no path). Existing files are never overwritten.',
};
const numberArray: JsonSchema = { type: 'array', items: { type: 'number' }, maxItems: 3_000_000 };
const sourceProps: Record<string, JsonSchema> = {
  mesh: {
    type: 'object', additionalProperties: false, required: ['positions', 'indices'],
    description: 'Inline mesh. positions = xyz triples (metres), indices = triangle triples.',
    properties: {
      name: { type: 'string', maxLength: 120 },
      positions: numberArray,
      indices: { type: 'array', items: { type: 'integer' }, maxItems: 3_000_000 },
      normals: numberArray,
      uvs: numberArray,
      faceMaterialIds: {
        type: 'array', maxItems: MAX_TRIANGLES, items: { description: 'A material ID string or null.' },
        description: 'One material ID or null per complete triangle, as returned by geometry.repair.',
      },
    },
  },
  project: {
    type: 'string', minLength: 1, maxLength: 80,
    pattern: '^[A-Za-z0-9][A-Za-z0-9 _-]{0,79}$',
    description: 'Saved project basename in workspace projects/ (without .veltris.json).',
  },
  mesh_id: { type: 'string', maxLength: 180, description: 'With project: repair/optimise only this mesh id.' },
  object_id: { type: 'string', maxLength: 180, description: 'With project: use the mesh this object references.' },
  glb: {
    type: 'string', minLength: 1, maxLength: 512,
    description: 'Workspace-relative .glb path, e.g. exports/scene.glb. Absolute paths and .. are rejected.',
  },
};
/** sourceProps with an a_/b_ prefix, for two-operand tools. */
function prefixedSourceProps(prefix: 'a' | 'b'): Record<string, JsonSchema> {
  const out: Record<string, JsonSchema> = {};
  for (const [k, v] of Object.entries(sourceProps))
    out[`${prefix}_${k}`] = { ...v, description: `Operand ${prefix.toUpperCase()}: ${v.description ?? k}` };
  return out;
}

const diagnoseProps: Record<string, JsonSchema> = {
  weld_tolerance: { type: 'number', minimum: 0, maximum: 1, description: 'Duplicate-vertex distance, metres (default 1e-6).' },
  max_triangles: { type: 'integer', minimum: 1, description: 'Triangle budget for the excessive-triangles issue.' },
  require_uvs: { type: 'boolean' },
  require_normals: { type: 'boolean' },
};

interface LoadedMesh {
  mesh: MeshInput & { name: string };
  source: JsonObject;
  warnings: string[];
  scene?: Scene;
  sceneMeshId?: string;
  /** Original saved-project record + whether its meshes use the native
   *  vertices/faces source shape (vs positions/indices), so whole-scene
   *  repair can write back a file project.open can actually reopen. */
  sceneRaw?: Record<string, unknown>;
  sceneSourceShape?: boolean;
}

function fail(code: string, message: string): never {
  throw new McpToolError(code, message);
}

function checkTriangleBudget(indices: ArrayLike<number> | undefined, what: string): void {
  if (!indices) fail('invalid_mesh', `${what} has no index buffer.`);
  if (indices!.length / 3 > MAX_TRIANGLES) {
    fail('result_limit', `${what} has ${Math.floor(indices.length / 3)} triangles; geometry tools accept at most ${MAX_TRIANGLES}. Split the asset first.`);
  }
}

/** Minimal GLB reader: static triangle primitives, embedded BIN chunk only. */
export function parseGlbMeshes(bytes: Buffer): { meshes: (MeshInput & { name: string })[]; warnings: string[] } {
  const warnings: string[] = [];
  if (bytes.length < 20 || bytes.subarray(0, 4).toString('ascii') !== 'glTF') fail('invalid_glb', 'Not a GLB file (bad magic).');
  if (bytes.readUInt32LE(4) !== 2) fail('invalid_glb', 'Only GLB version 2 is supported.');
  if (bytes.readUInt32LE(8) !== bytes.length) fail('invalid_glb', 'GLB declared length does not match the file size.');
  let offset = 12;
  let json: Record<string, any> | null = null;
  let bin: Buffer | null = null;
  while (offset + 8 <= bytes.length) {
    const length = bytes.readUInt32LE(offset);
    const type = bytes.subarray(offset + 4, offset + 8).toString('ascii');
    const chunk = bytes.subarray(offset + 8, offset + 8 + length);
    if (chunk.length !== length) fail('invalid_glb', 'Truncated GLB chunk.');
    if (type === 'JSON') {
      try { json = JSON.parse(chunk.toString('utf8')); } catch { fail('invalid_glb', 'GLB JSON chunk is not valid JSON.'); }
    } else if (type === 'BIN\0') bin = chunk;
    offset += 8 + length;
  }
  if (!json) fail('invalid_glb', 'GLB has no JSON chunk.');
  if (!bin) fail('invalid_glb', 'GLB has no embedded BIN chunk; external buffers are not read.');
  const gltf = json as Record<string, any>;
  const componentSize: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
  const typeCount: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
  const readAccessor = (index: number): number[] => {
    const accessor = gltf.accessors?.[index];
    if (!accessor) fail('invalid_glb', `Missing accessor ${index}.`);
    if (accessor.sparse) fail('invalid_glb', 'Sparse accessors are not supported by geometry tools.');
    const view = gltf.bufferViews?.[accessor.bufferView ?? 0];
    if (!view || (view.buffer ?? 0) !== 0) fail('invalid_glb', 'Only the embedded buffer is supported.');
    const components = typeCount[accessor.type as string] ?? 0;
    const size = componentSize[accessor.componentType as number] ?? 0;
    if (!components || !size) fail('invalid_glb', `Unsupported accessor type ${accessor.type}/${accessor.componentType}.`);
    if (!Number.isInteger(accessor.count) || accessor.count < 0 || accessor.count > 3_000_000)
      fail('invalid_glb', `Accessor ${index} count ${accessor.count} is outside the supported range.`);
    const stride = view.byteStride ?? components * size;
    if (!Number.isInteger(stride) || stride < components * size || stride > 1024)
      fail('invalid_glb', `Accessor ${index} has an invalid byte stride.`);
    const start = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
    if (!Number.isInteger(start) || start < 0 ||
        (accessor.count > 0 && start + (accessor.count - 1) * stride + components * size > bin!.length))
      fail('invalid_glb', 'Accessor reads past the BIN chunk.');
    const out: number[] = [];
    for (let i = 0; i < accessor.count; i++) {
      for (let c = 0; c < components; c++) {
        const at = start + i * stride + c * size;
        if (at + size > bin!.length) fail('invalid_glb', 'Accessor reads past the BIN chunk.');
        let value: number;
        switch (accessor.componentType) {
          case 5126: value = bin!.readFloatLE(at); break;
          case 5125: value = bin!.readUInt32LE(at); break;
          case 5123: value = bin!.readUInt16LE(at); break;
          case 5121: value = bin!.readUInt8(at); break;
          case 5122: value = bin!.readInt16LE(at); break;
          default: value = bin!.readInt8(at);
        }
        if (accessor.normalized) {
          value = accessor.componentType === 5121 ? value / 255
            : accessor.componentType === 5123 ? value / 65535
            : accessor.componentType === 5122 ? Math.max(-1, value / 32767)
            : accessor.componentType === 5120 ? Math.max(-1, value / 127) : value;
        }
        out.push(value);
      }
    }
    return out;
  };
  // Node world transforms are baked into the merged mesh (QA1 defect 4).
  // Matrices are glTF column-major; TRS composes T * R * S.
  type Mat = number[];
  const IDENTITY: Mat = [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
  const mul = (a: Mat, b: Mat): Mat => {
    const out = new Array(16).fill(0);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++)
      for (let k = 0; k < 4; k++) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
    return out;
  };
  const finiteNums = (v: unknown, n: number): v is number[] =>
    Array.isArray(v) && v.length === n && v.every((x) => typeof x === 'number' && Number.isFinite(x));
  const nodeMatrix = (node: any): Mat => {
    if (node.matrix !== undefined) {
      if (!finiteNums(node.matrix, 16)) fail('invalid_glb', `Node "${node.name ?? '?'}" has a malformed matrix.`);
      return [...node.matrix];
    }
    const t = node.translation ?? [0, 0, 0], q = node.rotation ?? [0, 0, 0, 1], sc = node.scale ?? [1, 1, 1];
    if (!finiteNums(t, 3) || !finiteNums(q, 4) || !finiteNums(sc, 3))
      fail('invalid_glb', `Node "${node.name ?? '?'}" has a malformed transform.`);
    const [x, y, z, w] = q as number[];
    const ql = Math.hypot(x!, y!, z!, w!);
    if (!(ql > 0)) fail('invalid_glb', `Node "${node.name ?? '?'}" has a zero rotation quaternion.`);
    const [qx, qy, qz, qw] = [x! / ql, y! / ql, z! / ql, w! / ql];
    const r: Mat = [
      1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy + qz * qw), 2 * (qx * qz - qy * qw), 0,
      2 * (qx * qy - qz * qw), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz + qx * qw), 0,
      2 * (qx * qz + qy * qw), 2 * (qy * qz - qx * qw), 1 - 2 * (qx * qx + qy * qy), 0,
      0, 0, 0, 1,
    ];
    const scaleM: Mat = [sc[0],0,0,0, 0,sc[1],0,0, 0,0,sc[2],0, 0,0,0,1];
    const transM: Mat = [1,0,0,0, 0,1,0,0, 0,0,1,0, t[0],t[1],t[2],1];
    return mul(transM, mul(r, scaleM));
  };
  const applyMat = (m: Mat, v: number[]): [number, number, number] => [
    m[0]! * v[0]! + m[4]! * v[1]! + m[8]! * v[2]! + m[12]!,
    m[1]! * v[0]! + m[5]! * v[1]! + m[9]! * v[2]! + m[13]!,
    m[2]! * v[0]! + m[6]! * v[1]! + m[10]! * v[2]! + m[14]!,
  ];
  // Normal matrix = inverse-transpose of the upper 3x3; null if singular.
  const normalMatrix = (m: Mat): number[] | null => {
    const a = m[0]!, b = m[4]!, c = m[8]!, d = m[1]!, e = m[5]!, f = m[9]!, g = m[2]!, h = m[6]!, i = m[10]!;
    const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
    const det = a * A + b * B + c * C;
    if (!(Math.abs(det) > 0) || !Number.isFinite(det)) return null;
    // inverse-transpose = cofactor matrix / det
    return [A / det, (-(b * i - c * h)) / det, (b * f - c * e) / det,
            B / det, (a * i - c * g) / det, (-(a * f - c * d)) / det,
            C / det, (-(a * h - b * g)) / det, (a * e - b * d) / det];
  };
  const det3 = (m: Mat) =>
    m[0]! * (m[5]! * m[10]! - m[9]! * m[6]!) - m[4]! * (m[1]! * m[10]! - m[9]! * m[2]!) +
    m[8]! * (m[1]! * m[6]! - m[5]! * m[2]!);

  const nodes: any[] = Array.isArray(gltf.nodes) ? gltf.nodes : [];
  const gltfMeshes: any[] = Array.isArray(gltf.meshes) ? gltf.meshes : [];
  if (nodes.length > 10_000 || gltfMeshes.length > 10_000)
    fail('invalid_glb', 'GLB has too many nodes/meshes for geometry tools.');
  const meshes: (MeshInput & { name: string })[] = [];
  let transformsBaked = 0;
  const bakeInstance = (meshIndex: number, world: Mat, nodeName: string) => {
    const gltfMesh = gltfMeshes[meshIndex];
    if (!gltfMesh) fail('invalid_glb', `Node "${nodeName}" references missing mesh ${meshIndex}.`);
    const positions: number[] = [], indices: number[] = [], normals: number[] = [], uvs: number[] = [];
    const faceMaterialIds: (string | null)[] = [];
    let hasNormals = true, hasUvs = true;
    const nm = normalMatrix(world);
    const flip = det3(world) < 0;
    for (const primitive of gltfMesh.primitives ?? []) {
      if ((primitive.mode ?? 4) !== 4) { warnings.push('Skipped a non-triangle primitive.'); continue; }
      if (primitive.attributes?.POSITION === undefined) fail('invalid_glb', 'Primitive has no POSITION attribute.');
      if (primitive.targets?.length) warnings.push(`Mesh "${nodeName}" has morph targets; geometry tools use the base shape.`);
      const pos = readAccessor(primitive.attributes.POSITION);
      const base = positions.length / 3;
      for (let v = 0; v < pos.length; v += 3) positions.push(...applyMat(world, [pos[v]!, pos[v + 1]!, pos[v + 2]!]));
      const idx = primitive.indices !== undefined
        ? readAccessor(primitive.indices)
        : Array.from({ length: pos.length / 3 }, (_, i) => i);
      if (idx.length % 3 !== 0) fail('invalid_glb', 'Primitive index count is not a multiple of 3.');
      for (let t = 0; t < idx.length; t += 3) {
        const tri = [idx[t]!, idx[t + 1]!, idx[t + 2]!];
        if (tri.some((i) => !Number.isInteger(i) || i < 0 || i >= pos.length / 3))
          fail('invalid_glb', 'Primitive index out of range for its POSITION accessor.');
        const ordered = flip ? [tri[0]!, tri[2]!, tri[1]!] : tri;
        indices.push(ordered[0]! + base, ordered[1]! + base, ordered[2]! + base);
      }
      if (primitive.attributes?.NORMAL !== undefined) {
        const raw = readAccessor(primitive.attributes.NORMAL);
        if (raw.length !== pos.length) fail('invalid_glb', 'NORMAL count does not match POSITION count.');
        for (let v = 0; v < raw.length; v += 3) {
          if (!nm) { normals.push(0, 1, 0); continue; }
          const n: [number, number, number] = [
            nm[0]! * raw[v]! + nm[1]! * raw[v + 1]! + nm[2]! * raw[v + 2]!,
            nm[3]! * raw[v]! + nm[4]! * raw[v + 1]! + nm[5]! * raw[v + 2]!,
            nm[6]! * raw[v]! + nm[7]! * raw[v + 1]! + nm[8]! * raw[v + 2]!,
          ];
          const l = Math.hypot(...n);
          normals.push(...(l > 0 ? n.map((x) => x / l) : [0, 1, 0]));
        }
      } else hasNormals = false;
      if (primitive.attributes?.TEXCOORD_0 !== undefined) {
        const rawUv = readAccessor(primitive.attributes.TEXCOORD_0);
        if (rawUv.length !== (pos.length / 3) * 2) fail('invalid_glb', 'TEXCOORD_0 count does not match POSITION count.');
        uvs.push(...rawUv);
      } else hasUvs = false;
      const material = primitive.material !== undefined
        ? String(gltf.materials?.[primitive.material]?.name ?? `material-${primitive.material}`) : null;
      for (let t = 0; t < idx.length / 3; t++) faceMaterialIds.push(material);
    }
    if (indices.length) {
      meshes.push({
        name: nodeName,
        positions, indices,
        ...(hasNormals && normals.length ? { normals } : {}),
        ...(hasUvs && uvs.length ? { uvs } : {}),
        faceMaterialIds,
      });
    }
  };

  const visitedMeshes = new Set<number>();
  const visit = (nodeIndex: number, parent: Mat, stack: Set<number>, depth: number) => {
    if (depth > 128) fail('invalid_glb', 'GLB node hierarchy is too deep.');
    if (stack.has(nodeIndex)) fail('invalid_glb', 'GLB node hierarchy contains a cycle.');
    const node = nodes[nodeIndex];
    if (!node) fail('invalid_glb', `Missing node ${nodeIndex}.`);
    const world = mul(parent, nodeMatrix(node));
    if (typeof node.mesh === 'number') {
      visitedMeshes.add(node.mesh);
      if (node.skin !== undefined)
        warnings.push(`Node "${node.name ?? nodeIndex}" is skinned; geometry tools bake its node transform only (bind pose, no skinning).`);
      const isIdentity = world.every((v, i) => v === IDENTITY[i]);
      if (!isIdentity) transformsBaked++;
      bakeInstance(node.mesh, world, String(node.name ?? gltfMeshes[node.mesh]?.name ?? `mesh-${node.mesh}`));
    }
    stack.add(nodeIndex);
    for (const child of node.children ?? []) {
      if (!Number.isInteger(child)) fail('invalid_glb', 'GLB node child is not an index.');
      visit(child, world, stack, depth + 1);
    }
    stack.delete(nodeIndex);
  };
  const sceneRoots: unknown = gltf.scenes?.[gltf.scene ?? 0]?.nodes;
  if (Array.isArray(sceneRoots) && sceneRoots.length) {
    for (const root of sceneRoots) {
      if (!Number.isInteger(root)) fail('invalid_glb', 'GLB scene root is not a node index.');
      visit(root as number, IDENTITY, new Set(), 0);
    }
  } else {
    const childSet = new Set<number>();
    for (const node of nodes) for (const c of node.children ?? []) if (Number.isInteger(c)) childSet.add(c);
    nodes.forEach((_, i) => { if (!childSet.has(i)) visit(i, IDENTITY, new Set(), 0); });
  }
  // Meshes no node references: keep them (previous behaviour) but say so.
  gltfMeshes.forEach((gltfMesh, meshIndex) => {
    if (visitedMeshes.has(meshIndex)) return;
    warnings.push(`Mesh "${gltfMesh.name ?? meshIndex}" is not referenced by any scene node; included untransformed.`);
    bakeInstance(meshIndex, IDENTITY, String(gltfMesh.name ?? `mesh-${meshIndex}`));
  });
  if (transformsBaked)
    warnings.push(`Baked ${transformsBaked} node world transform(s) into the merged mesh coordinates.`);
  if (!meshes.length) fail('invalid_glb', 'GLB contains no triangle meshes.');
  return { meshes, warnings };
}

const finiteNumbers = (v: unknown): v is number[] =>
  Array.isArray(v) && v.every((x) => typeof x === 'number' && Number.isFinite(x));

/**
 * Load a saved project and normalize its meshes to positions/indices.
 *
 * A real saved project stores the native SOURCE shape per mesh
 * ({vertices: [[x,y,z]...], faces: [[i,j,k(,l)]...], generator, modifiers});
 * only the evaluated query_scene snapshot uses positions/indices. Reading
 * the file as if it were the snapshot gave undefined buffers: single-mesh
 * tools crashed ("indices.length") and whole-scene diagnose/repair silently
 * reported 0 vertices / 0 triangles (QA B). Fan-triangulate polygon faces;
 * keep the raw record so repair can write the source shape back.
 */
function loadScene(ctx: McpToolContext, project: string):
  { scene: Scene; raw: Record<string, unknown>; sourceShape: boolean; warnings: string[] } {
  const bytes = ctx.workspace.readFile(`projects/${project}.veltris.json`, MAX_FILE_BYTES);
  let parsed: unknown;
  try { parsed = JSON.parse(bytes.toString('utf8')); } catch { fail('invalid_project', `projects/${project}.veltris.json is not valid JSON.`); }
  const raw = isRecord(parsed) && isRecord(parsed.scene) ? parsed.scene : parsed;
  if (!isRecord(raw) || !Array.isArray(raw.objects) || !Array.isArray(raw.meshes) || !Array.isArray(raw.materials)) {
    fail('invalid_project', `projects/${project}.veltris.json is not an editable Veltris scene.`);
  }
  const warnings: string[] = [];
  let sourceShape = false;
  const meshes = (raw.meshes as unknown[]).map((entry, at) => {
    if (!isRecord(entry) || typeof entry.id !== 'string')
      fail('invalid_project', `projects/${project}.veltris.json mesh ${at} has no string id.`);
    const m = entry as Record<string, unknown>;
    const normals = finiteNumbers(m.normals) ? m.normals : [];
    const uvs = finiteNumbers(m.uvs) ? m.uvs : [];
    if (finiteNumbers(m.positions) && Array.isArray(m.indices)) {
      if (!(m.indices as unknown[]).every((i) => Number.isInteger(i)))
        fail('invalid_project', `Mesh "${m.id}" indices must be integers.`);
      return { ...m, positions: m.positions, indices: m.indices, normals, uvs };
    }
    if (Array.isArray(m.vertices) && Array.isArray(m.faces)) {
      sourceShape = true;
      const positions: number[] = [];
      for (const v of m.vertices as unknown[]) {
        if (!finiteNumbers(v) || v.length !== 3)
          fail('invalid_project', `Mesh "${m.id}" has a malformed vertex (expected [x,y,z] numbers).`);
        positions.push(v[0]!, v[1]!, v[2]!);
      }
      const indices: number[] = [];
      for (const f of m.faces as unknown[]) {
        if (!Array.isArray(f) || f.length < 3 || !f.every((i) => Number.isInteger(i)))
          fail('invalid_project', `Mesh "${m.id}" has a malformed face (expected >= 3 integer indices).`);
        for (let k = 1; k + 1 < f.length; k++) indices.push(f[0] as number, f[k] as number, f[k + 1] as number);
      }
      const modifiers = Array.isArray(m.modifiers)
        ? (m.modifiers as Record<string, unknown>[]).filter((op) => isRecord(op) && op.enabled !== false)
        : [];
      const topologyOps = modifiers.filter((op) => op.op !== 'project_uv' && op.op !== 'transform_uv');
      if (topologyOps.length)
        warnings.push(`Mesh "${m.id}" has ${topologyOps.length} enabled modifier(s) (${topologyOps.map((op) => String(op.op)).join(', ')}); ` +
          'geometry tools read the saved source geometry, not the modifier-evaluated shape. Export a GLB for the evaluated mesh.');
      else if (modifiers.length && !uvs.length)
        warnings.push(`Mesh "${m.id}" UVs come from a UV modifier and are not in the saved source buffers; UV checks may report missing UVs.`);
      return { ...m, positions, indices, normals, uvs };
    }
    fail('invalid_project', `Mesh "${m.id}" has neither positions/indices nor vertices/faces geometry.`);
  });
  return {
    scene: { ...raw, meshes } as unknown as Scene,
    raw: raw as Record<string, unknown>, sourceShape, warnings,
  };
}

/** Convert a repaired scene back to the saved-project source shape. */
function sceneToSourceShape(
  raw: Record<string, unknown>, repaired: Scene,
): { record: Record<string, unknown>; droppedHistory: string[] } {
  const droppedHistory: string[] = [];
  const rawMeshes = new Map((raw.meshes as Record<string, unknown>[]).map((m) => [String(m.id), m]));
  const meshes = repaired.meshes.map((m) => {
    const original = rawMeshes.get(m.id) ?? { id: m.id };
    const vertices: number[][] = [];
    for (let v = 0; v + 2 < m.positions.length; v += 3)
      vertices.push([m.positions[v]!, m.positions[v + 1]!, m.positions[v + 2]!]);
    const faces: number[][] = [];
    for (let t = 0; t + 2 < m.indices.length; t += 3)
      faces.push([m.indices[t]!, m.indices[t + 1]!, m.indices[t + 2]!]);
    const unchanged = JSON.stringify(original.vertices) === JSON.stringify(vertices)
      && JSON.stringify(original.faces) === JSON.stringify(faces);
    if (!unchanged && (original.generator || (Array.isArray(original.modifiers) && original.modifiers.length)))
      droppedHistory.push(m.id);
    return {
      ...original, id: m.id, vertices, faces,
      uvs: m.uvs ?? [], normals: m.normals ?? [],
      // Repaired buffers no longer match the parametric generator/modifier
      // stack that produced the source; keeping them would re-evaluate
      // over (and undo) the repair on reopen.
      ...(unchanged ? {} : { generator: null, modifiers: [] }),
    };
  });
  return { record: { ...raw, meshes }, droppedHistory };
}

function sceneMeshInput(scene: Scene, meshId: string): MeshInput & { name: string } {
  const mesh = scene.meshes.find((m) => m.id === meshId);
  if (!mesh) fail('not_found', `Project has no mesh "${meshId}". Meshes: ${scene.meshes.map((m) => m.id).slice(0, 40).join(', ')}`);
  const owners = scene.objects.filter((o) => o.mesh_id === meshId);
  return {
    id: mesh!.id, name: mesh!.id,
    positions: mesh!.positions, indices: mesh!.indices,
    normals: mesh!.normals?.length ? mesh!.normals : null,
    uvs: mesh!.uvs?.length ? mesh!.uvs : null,
    materialId: owners.length === 1 ? owners[0]!.material_id : null,
    transform: owners.length === 1 ? owners[0]!.transform : null,
  };
}

/** Bake one project object's world transform (parent chain included) into
 *  a mesh copy. Rotation is radians, native XYZ order (mcp/geometry.ts). */
function bakeProjectTransform(scene: Scene, objectId: string, mesh: MeshInput & { name: string }): MeshInput & { name: string } {
  const chain: { position: V3; rotation: V3; scale: V3 }[] = [];
  const seen = new Set<string>();
  let current: Scene['objects'][number] | undefined = scene.objects.find((o) => o.id === objectId);
  if (!current) fail('not_found', `Project has no object "${objectId}".`);
  while (current) {
    if (seen.has(current.id)) fail('invalid_project', `Object hierarchy cycles at "${current.id}".`);
    seen.add(current.id);
    const t = current.transform;
    const ok = [t?.position, t?.rotation, t?.scale].every(
      (v) => Array.isArray(v) && v.length === 3 && v.every((x) => Number.isFinite(x)));
    if (!ok) fail('invalid_project', `Object "${current.id}" has a malformed transform.`);
    if (t!.scale.some((x) => x === 0)) fail('invalid_project', `Object "${current.id}" has zero scale; cannot bake.`);
    chain.push(t as { position: V3; rotation: V3; scale: V3 });
    current = current.parent_id ? scene.objects.find((o) => o.id === current!.parent_id) : undefined;
    if (chain.length > 128) fail('invalid_project', 'Object hierarchy is too deep.');
  }
  const positions = Array.from(mesh.positions as ArrayLike<number>);
  for (let v = 0; v < positions.length; v += 3) {
    let point: V3 = [positions[v]!, positions[v + 1]!, positions[v + 2]!];
    for (const t of chain) point = applyTransform(point, t);
    positions[v] = point[0]; positions[v + 1] = point[1]; positions[v + 2] = point[2];
  }
  let normals: number[] | null = null;
  if (mesh.normals) {
    normals = Array.from(mesh.normals as ArrayLike<number>);
    for (let v = 0; v < normals.length; v += 3) {
      let n: V3 = [normals[v]!, normals[v + 1]!, normals[v + 2]!];
      for (const t of chain) {
        // Inverse-transpose for scale+rotation: divide by scale, rotate.
        const q: V3 = [n[0] / t.scale[0], n[1] / t.scale[1], n[2] / t.scale[2]];
        for (const i of [2, 1, 0]) {
          const a = (i + 1) % 3, b = (i + 2) % 3;
          const sn = Math.sin(t.rotation[i]!), cs = Math.cos(t.rotation[i]!);
          const qa = q[a]! * cs - q[b]! * sn, qb = q[a]! * sn + q[b]! * cs;
          q[a] = qa; q[b] = qb;
        }
        n = q;
      }
      const l = Math.hypot(...n);
      const unit = l > 0 ? n.map((x) => x / l) : [0, 1, 0];
      normals[v] = unit[0]!; normals[v + 1] = unit[1]!; normals[v + 2] = unit[2]!;
    }
  }
  const indices = Array.from(mesh.indices as ArrayLike<number>);
  const detSign = chain.reduce((sign, t) => sign * Math.sign(t.scale[0] * t.scale[1] * t.scale[2]), 1);
  if (detSign < 0) for (let t = 0; t < indices.length; t += 3) [indices[t + 1], indices[t + 2]] = [indices[t + 2]!, indices[t + 1]!];
  return { ...mesh, positions, indices, normals, transform: null };
}

/** Resolve the single-source argument into one mesh (or a whole scene). */
function loadSource(args: JsonObject, ctx: McpToolContext, opts: { sceneOk: boolean; bakeProjectTransform?: boolean; strictInline?: boolean }): LoadedMesh {
  const kinds = ['mesh', 'project', 'glb'].filter((k) => args[k] !== undefined);
  if (kinds.length !== 1) fail('invalid_arguments', 'Give exactly one mesh source: mesh, project or glb.');
  if (args.project === undefined && (args.mesh_id !== undefined || args.object_id !== undefined))
    fail('invalid_arguments', 'mesh_id/object_id only select within a project source; they are not ignored for mesh/glb sources.');
  if (args.mesh_id !== undefined && args.object_id !== undefined)
    fail('invalid_arguments', 'Give mesh_id or object_id, not both (they can disagree).');
  if (args.mesh !== undefined) {
    const mesh = args.mesh as Record<string, unknown>;
    const indices = mesh.indices as number[];
    checkTriangleBudget(indices, 'Inline mesh');
    if (opts.strictInline) {
      // Diagnose reports malformed arrays; tools that write outputs reject
      // them instead of consuming an output_name on a partial empty mesh.
      const positions = mesh.positions as number[];
      const normals = mesh.normals as number[] | undefined;
      const uvs = mesh.uvs as number[] | undefined;
      if (positions.length % 3 !== 0)
        fail('invalid_arguments', `mesh.positions length ${positions.length} is not a multiple of 3 (xyz triples). Run geometry.diagnose for a full report.`);
      if (indices.length % 3 !== 0)
        fail('invalid_arguments', `mesh.indices length ${indices.length} is not a multiple of 3 (triangle triples). Run geometry.diagnose for a full report.`);
      if (normals !== undefined && normals.length !== positions.length)
        fail('invalid_arguments', `mesh.normals length ${normals.length} must match positions length ${positions.length}.`);
      if (uvs !== undefined && uvs.length !== (positions.length / 3) * 2)
        fail('invalid_arguments', `mesh.uvs length ${uvs.length} must be 2 per vertex (${(positions.length / 3) * 2}).`);
    }
    const faceMaterialIds = mesh.faceMaterialIds;
    if (faceMaterialIds !== undefined && (!Array.isArray(faceMaterialIds) ||
        faceMaterialIds.length !== Math.floor(indices.length / 3) ||
        faceMaterialIds.some(id => id !== null && (typeof id !== 'string' || id.length > 1024)))) {
      fail('invalid_arguments', 'mesh.faceMaterialIds must contain one material ID string (at most 1024 characters) or null per complete triangle.');
    }
    return {
      mesh: {
        name: String(mesh.name ?? 'inline-mesh'),
        positions: mesh.positions as number[], indices,
        ...(faceMaterialIds !== undefined ? { faceMaterialIds: faceMaterialIds as (string | null)[] } : {}),
        normals: (mesh.normals as number[] | undefined) ?? null,
        uvs: (mesh.uvs as number[] | undefined) ?? null,
      },
      source: { kind: 'inline', name: String(mesh.name ?? 'inline-mesh') },
      warnings: [],
    };
  }
  if (args.glb !== undefined) {
    const rel = String(args.glb);
    if (!rel.toLowerCase().endsWith('.glb')) fail('invalid_arguments', 'glb must be a workspace-relative .glb path.');
    const bytes = ctx.workspace.readFile(rel, MAX_FILE_BYTES);
    const { meshes, warnings } = parseGlbMeshes(bytes);
    // Merge primitives/meshes into one working mesh, materials per face.
    const merged: MeshInput & { name: string } = {
      name: meshes.length === 1 ? meshes[0]!.name : 'glb-merged',
      positions: [], indices: [], normals: [], uvs: [], faceMaterialIds: [],
    };
    let hasNormals = true, hasUvs = true;
    for (const part of meshes) {
      const base = (merged.positions as number[]).length / 3;
      (merged.positions as number[]).push(...(part.positions as number[]));
      (merged.indices as number[]).push(...(part.indices as number[]).map((i) => i + base));
      if (part.normals) (merged.normals as number[]).push(...(part.normals as number[])); else hasNormals = false;
      if (part.uvs) (merged.uvs as number[]).push(...(part.uvs as number[])); else hasUvs = false;
      (merged.faceMaterialIds as (string | null)[]).push(
        ...(part.faceMaterialIds ?? Array.from({ length: (part.indices as number[]).length / 3 }, () => null)));
    }
    if (!hasNormals) merged.normals = null;
    if (!hasUvs) merged.uvs = null;
    checkTriangleBudget(merged.indices, rel);
    return {
      mesh: merged,
      source: { kind: 'glb', file: rel, meshes: meshes.map((m) => m.name) },
      warnings,
    };
  }
  const project = String(args.project);
  const { scene, raw: sceneRaw, sourceShape: sceneSourceShape, warnings: sceneWarnings } = loadScene(ctx, project);
  let meshId = typeof args.mesh_id === 'string' ? args.mesh_id : undefined;
  if (!meshId && typeof args.object_id === 'string') {
    const object = scene.objects.find((o) => o.id === args.object_id);
    if (!object) fail('not_found', `Project has no object "${args.object_id}".`);
    if (!object!.mesh_id) fail('invalid_arguments', `Object "${args.object_id}" has no mesh (group/camera/light).`);
    meshId = object!.mesh_id;
  }
  if (!meshId) {
    if (opts.sceneOk) {
      return {
        mesh: { name: project, positions: [], indices: [] },
        source: { kind: 'project', project, meshes: scene.meshes.length },
        warnings: sceneWarnings, scene, sceneRaw, sceneSourceShape,
      };
    }
    if (scene.meshes.length !== 1) {
      fail('invalid_arguments',
        `Project "${project}" has ${scene.meshes.length} meshes; give mesh_id or object_id. Meshes: ${scene.meshes.map((m) => m.id).slice(0, 40).join(', ')}`);
    }
    meshId = scene.meshes[0]!.id;
  }
  let mesh = sceneMeshInput(scene, meshId);
  checkTriangleBudget(mesh.indices, `Mesh ${meshId}`);
  const warnings: string[] = [...sceneWarnings];
  const owners = scene.objects.filter((o) => o.mesh_id === meshId);
  const chosenObject = typeof args.object_id === 'string' ? args.object_id
    : owners.length === 1 ? owners[0]!.id : undefined;
  if (opts.bakeProjectTransform) {
    if (!chosenObject) {
      fail('invalid_arguments',
        `Mesh "${meshId}" is used by ${owners.length} objects with possibly different transforms; ` +
        `give object_id so the world transform to bake is unambiguous. Objects: ${owners.map((o) => o.id).slice(0, 20).join(', ')}`);
    }
    mesh = bakeProjectTransform(scene, chosenObject, mesh);
    warnings.push(`Baked world transform of object "${chosenObject}" (parent chain included) into the mesh coordinates.`);
  } else if (mesh.transform && (mesh.transform.position.some((x) => x !== 0) ||
      mesh.transform.rotation.some((x) => x !== 0) || mesh.transform.scale.some((x) => x !== 1))) {
    warnings.push('Project mesh is in local coordinates; its object transform is reported in the source, not baked (diagnose/repair preserve the editable scene).');
  }
  return {
    mesh, scene, sceneMeshId: meshId, sceneRaw, sceneSourceShape,
    source: { kind: 'project', project, mesh_id: meshId, ...(chosenObject ? { object_id: chosenObject } : {}) },
    warnings,
  };
}

function diagnoseOptions(args: JsonObject): Record<string, unknown> {
  return {
    ...(args.weld_tolerance !== undefined ? { weldTolerance: args.weld_tolerance } : {}),
    ...(args.max_triangles !== undefined ? { maxTriangles: args.max_triangles } : {}),
    ...(args.require_uvs !== undefined ? { requireUVs: args.require_uvs } : {}),
    ...(args.require_normals !== undefined ? { requireNormals: args.require_normals } : {}),
  };
}

function reportSummary(report: MeshReport): JsonObject {
  return {
    meshId: report.meshId, healthy: report.healthy, summary: report.summary,
    stats: {
      vertices: report.stats.vertices, triangles: report.stats.triangles,
      validTriangles: report.stats.validTriangles, bounds: report.stats.bounds,
      surfaceArea: report.stats.surfaceArea, signedVolume: report.stats.signedVolume,
      closedOrientedManifold: report.stats.closedOrientedManifold,
      boundaryEdges: report.stats.boundaryEdges,
      nonManifoldEdges: report.stats.nonManifoldEdges,
      windingConflicts: report.stats.windingConflicts,
      components: report.stats.components.length,
      holes: report.stats.holes.map((h) => ({ edges: h.edges, closed: h.closed, small: h.small })),
      eulerCharacteristic: report.stats.eulerCharacteristic,
      topology: report.stats.topology,
    },
    issues: report.issues.slice(0, 50) as unknown as JsonObject[],
    ...(report.issues.length > 50 ? { issuesTruncated: report.issues.length - 50 } : {}),
  } as unknown as JsonObject;
}

function toOptMesh(mesh: MeshInput & { name?: string }): OptMesh {
  return {
    name: mesh.name ?? 'mesh',
    positions: Array.from(mesh.positions as ArrayLike<number>),
    indices: Array.from(mesh.indices as ArrayLike<number>),
    ...(mesh.normals ? { normals: Array.from(mesh.normals as ArrayLike<number>) } : {}),
    ...(mesh.uvs ? { uvs: Array.from(mesh.uvs as ArrayLike<number>) } : {}),
    ...(mesh.faceMaterialIds ? { faceMaterials: [...mesh.faceMaterialIds] } : {}),
  };
}

const allowBrokenProp: JsonSchema = {
  type: 'boolean',
  description: 'Explicitly accept a broken mesh (default false: broken input is rejected). ' +
    'When true the result warnings state loudly that broken input was accepted.',
};

/** QA1 defect 2: optimise/LOD/collision must not silently process broken
 *  meshes. Reject on any error-severity issue plus the warning classes
 *  that make simplification/collision output garbage (duplicate or
 *  degenerate faces, open boundaries/small holes, pinched vertices).
 *  Lesser warnings (seam duplicates, missing UVs/normals, scale) proceed
 *  but are returned in warnings. allow_broken is the explicit override. */
function assertProcessable(loaded: LoadedMesh, toolName: string, allowBroken: boolean): string[] {
  const report = diagnoseMesh(loaded.mesh);
  // Info-severity entries are legitimate states (seam-split boundaries on
  // a geometrically closed mesh), never a rejection reason. Collision
  // proxies (hull/AABB/sphere/...) do not need manifold vertices, and
  // simplification legitimately produces pinched vertices, so
  // optimise -> collision chaining must not reject on that alone (QA B);
  // re-simplifying a pinched mesh (optimise/LOD) stays rejected.
  const rejectingWarnings = toolName === 'geometry.collision'
    ? ['duplicate-faces', 'degenerate-faces', 'open-boundaries', 'small-holes']
    : ['duplicate-faces', 'degenerate-faces', 'open-boundaries', 'small-holes', 'non-manifold-vertices'];
  const rejecting = report.issues.filter((i) => i.severity === 'error' ||
    (i.severity === 'warning' && rejectingWarnings.includes(i.category)));
  const summary = report.issues
    .filter((i) => i.severity !== 'info')
    .map((i) => `diagnose: ${i.severity} ${i.category} x${i.count}`);
  if (rejecting.length && !allowBroken) {
    fail('broken_mesh',
      `${toolName} rejected this mesh as broken (${rejecting.map((i) => `${i.category} x${i.count}`).join(', ')}). ` +
      'Run geometry.diagnose, then geometry.repair, and process the repaired output. ' +
      'Pass allow_broken:true only if you deliberately want garbage-in output.');
  }
  if (rejecting.length && allowBroken)
    return [`BROKEN INPUT ACCEPTED via allow_broken (${rejecting.map((i) => `${i.category} x${i.count}`).join(', ')}); ` +
      'output may be garbage. Run geometry.diagnose / geometry.repair for a clean mesh.', ...summary];
  return summary;
}

/** output_name="qa1-repaired" must not stutter into qa1-repaired-repaired.glb. */
function outputBase(outputName: string, suffix: string): string {
  return outputName.endsWith(suffix) && outputName.length > suffix.length
    ? outputName.slice(0, -suffix.length) : outputName;
}

function writeGlbFile(ctx: McpToolContext, outputName: string, suffix: string, meshes: OptMesh[]) {
  const bytes = writeGlb(meshes, { generator: 'Veltris Studio geometry tools' });
  return ctx.workspace.writeNewFile(`exports/geometry/${outputName}${suffix}.glb`, bytes);
}

function writeJsonFile(ctx: McpToolContext, rel: string, value: unknown) {
  return ctx.workspace.writeNewFile(rel, JSON.stringify(value, null, 2) + '\n');
}

const tool = (
  name: string, title: string, description: string,
  properties: Record<string, JsonSchema>, required: string[],
  handler: McpToolDefinition['handler'], readOnly = false,
): McpToolDefinition => ({
  name, title, description,
  inputSchema: { type: 'object', additionalProperties: false, required, properties },
  annotations: { readOnlyHint: readOnly, destructiveHint: false, openWorldHint: false },
  timeoutMs: 900_000,
  handler: async (args, ctx) => { await loadImpl(); return handler(args, ctx); },
});

export function createGeometryTools(): McpToolDefinition[] {
  return [
    tool('geometry.diagnose', 'Diagnose mesh',
      'Diagnose a broken or healthy mesh (inline, saved project, or workspace GLB) without modifying anything. ' +
      'Reports duplicate/degenerate/invalid faces, non-manifold edges, open boundaries and small holes, winding ' +
      'conflicts, missing/invalid normals and UVs, disconnected components and suspicious scale, each with counts, ' +
      'samples, severity and a recommended repair. Never throws on broken mesh content. ' +
      'Read-only unless output_name is given, which writes a new JSON report file.',
      { ...sourceProps, ...diagnoseProps, output_name: basename }, [],
      async (args, ctx) => {
        const loaded = loadSource(args, ctx, { sceneOk: true });
        ctx.progress({ progress: 0, total: 1, message: 'Diagnosing' });
        let result: JsonObject;
        let full: unknown;
        if (loaded.scene && !loaded.sceneMeshId) {
          const report = diagnoseScene(loaded.scene, diagnoseOptions(args));
          full = report;
          result = {
            tool: 'geometry.diagnose', source: loaded.source, warnings: loaded.warnings,
            totals: report.totals, summary: report.summary,
            sceneIssues: report.sceneIssues.slice(0, 50),
            meshes: report.meshes.map((m) => reportSummary(m)),
          } as unknown as JsonObject;
        } else {
          const report = diagnoseMesh(loaded.mesh, diagnoseOptions(args));
          full = report;
          result = {
            tool: 'geometry.diagnose', source: loaded.source, warnings: loaded.warnings,
            report: reportSummary(report),
          } as unknown as JsonObject;
        }
        if (args.output_name !== undefined) {
          const file = writeJsonFile(ctx, `exports/geometry/${outputBase(String(args.output_name), '-diagnose')}-diagnose.json`, full);
          result.files = [file];
        }
        ctx.progress({ progress: 1, total: 1, message: 'Diagnosed' });
        return result;
      }),

    tool('geometry.repair', 'Repair mesh',
      'Repair a copy of a broken mesh (the original is never mutated). Conservative mode merges compatible ' +
      'duplicate vertices (UV/normal seams preserved), drops invalid/degenerate/duplicate faces and unused ' +
      'vertices, fixes winding and recalculates invalid normals. Advanced mode also fills small holes ' +
      '(seam-aware: hard-edge/normal-split boundaries fill using their own seam copies). ' +
      'Mesh/GLB sources write exports/geometry/<output_name>-repaired.glb plus a <output_name>-repair.json report ' +
      '(a trailing -repaired in output_name is not doubled); a whole-project source ' +
      'writes a new projects/<output_name>.veltris.json that project.open can reopen. Partial repair is labelled.',
      {
        ...sourceProps, ...diagnoseProps, output_name: basename,
        mode: { type: 'string', enum: ['conservative', 'advanced'], description: 'Default conservative.' },
        fill_small_holes: { type: 'boolean', description: 'Fill small boundary loops (seam-aware centroid fan) (default: advanced only).' },
        force_merge_seams: { type: 'boolean', description: 'Advanced only: merge across UV/normal seams (destroys seams).' },
        generate_missing_uvs: { type: 'boolean', description: 'Planar-projection UVs when missing (not an unwrap).' },
        fragment_min_faces: { type: 'integer', minimum: 1, description: 'Remove disconnected fragments smaller than this many faces.' },
        fallback_material_id: { type: 'string', maxLength: 180, description: 'Reassign unknown materials to this id.' },
        include_mesh: { type: 'boolean', description: 'Also return the repaired mesh inline (small meshes only).' },
      }, ['output_name'],
      async (args, ctx) => {
        if (args.force_merge_seams === true && args.mode !== 'advanced')
          fail('invalid_arguments', 'force_merge_seams is advanced-mode only; pass mode:"advanced" or drop it.');
        const loaded = loadSource(args, ctx, { sceneOk: true, strictInline: true });
        const options: RepairOptions = {
          ...diagnoseOptions(args),
          mode: (args.mode as 'conservative' | 'advanced' | undefined) ?? 'conservative',
          ...(args.fill_small_holes !== undefined ? { fillSmallHoles: args.fill_small_holes as boolean } : {}),
          ...(args.force_merge_seams !== undefined ? { forceMergeSeams: args.force_merge_seams as boolean } : {}),
          ...(args.generate_missing_uvs !== undefined ? { generateMissingUVs: args.generate_missing_uvs as boolean } : {}),
          ...(args.fragment_min_faces !== undefined
            ? { removeSmallFragments: { minFaces: args.fragment_min_faces as number } } : {}),
          ...(args.fallback_material_id !== undefined
            ? { fallbackMaterialId: args.fallback_material_id as string } : {}),
        };
        ctx.progress({ progress: 0, total: 1, message: 'Repairing' });
        const outputName = String(args.output_name);
        if (loaded.scene && !loaded.sceneMeshId) {
          const { scene, results, before, after } = repairScene(loaded.scene, options);
          // Write back in the shape the source file used: a native
          // vertices/faces project must stay one, or project.open cannot
          // reopen the repaired file (QA B).
          let record: unknown = scene;
          const writeWarnings = [...loaded.warnings];
          if (loaded.sceneSourceShape && loaded.sceneRaw) {
            const converted = sceneToSourceShape(loaded.sceneRaw, scene);
            record = converted.record;
            if (converted.droppedHistory.length)
              writeWarnings.push(`Repair changed mesh buffers, so the generator/modifier history was dropped for: ${converted.droppedHistory.join(', ')}. ` +
                'The repaired geometry is baked into the new project; parametric editing of those meshes starts fresh.');
          }
          const projectFile = writeJsonFile(ctx, `projects/${outputName}.veltris.json`, record);
          const report = {
            tool: 'geometry.repair', source: loaded.source, mode: options.mode,
            warnings: writeWarnings,
            before: { totals: before.totals, summary: before.summary },
            after: { totals: after.totals, summary: after.summary },
            meshes: [...results.entries()].map(([id, r]) => ({
              meshId: id, changes: r.changes,
              healthyAfter: r.after.healthy, summaryAfter: r.after.summary,
            })),
            files: [projectFile],
            note: `Reopen with project.open name="${outputName}". The source project was not modified.`,
          };
          const reportFile = writeJsonFile(ctx, `exports/geometry/${outputName}-repair.json`, report);
          ctx.progress({ progress: 1, total: 1, message: 'Repaired' });
          return { ...report, files: [projectFile, reportFile] } as unknown as JsonObject;
        }
        const result = repairMesh(loaded.mesh, options);
        const base = outputBase(outputName, '-repaired');
        const files: unknown[] = [];
        const warnings = [...loaded.warnings, ...result.changes.warnings];
        if (result.mesh.indices.length >= 3) {
          const opt = toOptMesh({ ...result.mesh, name: result.mesh.name ?? loaded.mesh.name });
          if (result.mesh.faceMaterialIds) opt.faceMaterials = [...result.mesh.faceMaterialIds];
          files.push(writeGlbFile(ctx, base, '-repaired', [opt]));
        } else {
          warnings.push('Repaired mesh has no triangles left; no GLB written.');
        }
        const report = {
          tool: 'geometry.repair', source: loaded.source, mode: options.mode, warnings,
          changes: result.changes,
          before: reportSummary(result.before), after: reportSummary(result.after),
          partial: !result.after.healthy,
          files,
          // Inline-mesh shape only, so the result feeds verbatim into
          // geometry.optimise/lod/collision/diagnose mesh input (project
          // meshes otherwise carry id/materialId/transform, which the
          // closed inline schema rejects) (QA B).
          ...(args.include_mesh === true ? { mesh: {
            name: result.mesh.name ?? loaded.mesh.name,
            positions: result.mesh.positions, indices: result.mesh.indices,
            ...(result.mesh.normals?.length ? { normals: result.mesh.normals } : {}),
            ...(result.mesh.uvs?.length ? { uvs: result.mesh.uvs } : {}),
            ...(result.mesh.faceMaterialIds ? { faceMaterialIds: result.mesh.faceMaterialIds } : {}),
          } } : {}),
        };
        const reportFile = writeJsonFile(ctx, `exports/geometry/${base}-repair.json`,
          { ...report, vertexSource: result.vertexSource, faceSource: result.faceSource });
        ctx.progress({ progress: 1, total: 1, message: 'Repaired' });
        return { ...report, files: [...files, reportFile] } as unknown as JsonObject;
      }),

    tool('geometry.optimise', 'Optimise mesh',
      'Optimise one mesh for delivery: lossless vertex optimisation, then QEM simplification to a preset ' +
      '(max-fidelity, balanced, game-ready, mobile, web) and/or explicit target_ratio / target_triangles / ' +
      'max_error. Material boundaries and UV seams are preserved as features. Writes ' +
      'exports/geometry/<output_name>-optimised.glb plus a JSON report with measured counts and error. ' +
      'Broken meshes are rejected (error broken_mesh): run geometry.diagnose / geometry.repair first, ' +
      'or pass allow_broken:true to accept garbage-in output loudly. GLB node transforms and project ' +
      'object transforms are baked into the merged coordinates.',
      {
        ...sourceProps, output_name: basename,
        preset: { type: 'string', enum: PRESET_NAMES, description: 'Default balanced.' },
        target_ratio: { type: 'number', minimum: 0.001, maximum: 1, description: 'Fraction of triangles to keep.' },
        target_triangles: { type: 'integer', minimum: 1 },
        max_error: { type: 'number', minimum: 0, description: 'Stop when estimated deviation (metres) would exceed this.' },
        lossless_only: { type: 'boolean', description: 'Only weld/reorder vertices; no simplification.' },
        allow_broken: allowBrokenProp,
      }, ['output_name'],
      async (args, ctx) => {
        if (args.lossless_only === true &&
            ['preset', 'target_ratio', 'target_triangles', 'max_error'].some((k) => args[k] !== undefined))
          fail('invalid_arguments', 'lossless_only cannot combine with preset/target_ratio/target_triangles/max_error (they would be silently ignored).');
        const loaded = loadSource(args, ctx, { sceneOk: false, bakeProjectTransform: true, strictInline: true });
        const gateWarnings = assertProcessable(loaded, 'geometry.optimise', args.allow_broken === true);
        const preset = (args.preset as PresetName | undefined) ?? 'balanced';
        ctx.progress({ progress: 0, total: 1, message: 'Optimising' });
        let mesh: OptMesh;
        let report: JsonObject;
        try {
          const lossless = optimiseVertices(toOptMesh(loaded.mesh));
          if (args.lossless_only === true) {
            mesh = lossless.mesh;
            report = { lossless: lossless.report } as unknown as JsonObject;
          } else {
            const simplified = simplifyMesh(lossless.mesh, {
              ...PRESETS[preset].simplify,
              ...(args.target_ratio !== undefined ? { targetRatio: args.target_ratio as number } : {}),
              ...(args.target_triangles !== undefined ? { targetTriangles: args.target_triangles as number } : {}),
              ...(args.max_error !== undefined ? { maxError: args.max_error as number } : {}),
              ...(args.target_ratio === undefined && args.target_triangles === undefined && args.max_error === undefined
                ? { targetRatio: PRESETS[preset].lodRatios[1] } : {}),
            });
            mesh = simplified.mesh;
            report = { lossless: lossless.report, simplify: simplified.report } as unknown as JsonObject;
          }
        } catch (error) {
          fail('invalid_mesh', `Mesh cannot be optimised as-is (${error instanceof Error ? error.message : String(error)}). Run geometry.diagnose, then geometry.repair.`);
        }
        mesh!.name = loaded.mesh.name;
        const base = outputBase(String(args.output_name), '-optimised');
        const glb = writeGlbFile(ctx, base, '-optimised', [mesh!]);
        const out = {
          tool: 'geometry.optimise', source: loaded.source, preset,
          warnings: [...loaded.warnings, ...gateWarnings], report, files: [glb],
        };
        const reportFile = writeJsonFile(ctx, `exports/geometry/${base}-optimise.json`, out);
        ctx.progress({ progress: 1, total: 1, message: 'Optimised' });
        return { ...out, files: [glb, reportFile] } as unknown as JsonObject;
      }),

    tool('geometry.lod', 'Generate LOD chain',
      'Generate LOD0-LOD3 for one mesh from a preset (or custom ratios). Each level is simplified from LOD0, ' +
      'with sampled deviation and a suggested switch distance. Writes one GLB with <name>_LOD0..3 nodes ' +
      '(Godot/Unreal LOD naming) plus a JSON report. Broken meshes are rejected (error broken_mesh) unless ' +
      'allow_broken:true; GLB/project transforms are baked.',
      {
        ...sourceProps, output_name: basename,
        preset: { type: 'string', enum: PRESET_NAMES, description: 'Default balanced.' },
        ratios: {
          type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3,
          description: 'Custom LOD1..3 target ratios, each in (0,1).',
        },
        allow_broken: allowBrokenProp,
      }, ['output_name'],
      async (args, ctx) => {
        const loaded = loadSource(args, ctx, { sceneOk: false, bakeProjectTransform: true, strictInline: true });
        const gateWarnings = assertProcessable(loaded, 'geometry.lod', args.allow_broken === true);
        const preset = (args.preset as PresetName | undefined) ?? 'balanced';
        const ratios = args.ratios as number[] | undefined;
        if (ratios && ratios.some((r) => !(r > 0 && r < 1))) {
          fail('invalid_arguments', 'ratios must each be in (0,1).');
        }
        if (ratios && !(ratios[0]! > ratios[1]! && ratios[1]! > ratios[2]!)) {
          fail('invalid_arguments', 'ratios must strictly descend (LOD1 > LOD2 > LOD3), e.g. [0.5, 0.25, 0.1].');
        }
        ctx.progress({ progress: 0, total: 1, message: 'Generating LODs' });
        let chain;
        try {
          chain = generateLods(toOptMesh(loaded.mesh), {
            preset, ...(ratios ? { ratios: ratios as [number, number, number] } : {}),
          });
        } catch (error) {
          fail('invalid_mesh', `LOD generation failed (${error instanceof Error ? error.message : String(error)}). Run geometry.diagnose, then geometry.repair.`);
        }
        const base = outputBase(String(args.output_name), '-lod');
        const glb = writeGlbFile(ctx, base, '-lod', chain!.levels.map((l) => l.mesh));
        const out = {
          tool: 'geometry.lod', source: loaded.source, preset: chain!.preset,
          warnings: [...loaded.warnings, ...gateWarnings, ...chain!.warnings], elapsedMs: chain!.elapsedMs,
          levels: chain!.levels.map((l) => ({
            level: l.level, name: l.name, triangles: l.triangles, vertices: l.vertices,
            ratioToLod0: l.ratioToLod0, targetRatio: l.targetRatio,
            deviation: l.deviation, suggestedDistance: l.suggestedDistance,
            simplifyReport: l.simplifyReport,
          })),
          files: [glb],
        };
        const reportFile = writeJsonFile(ctx, `exports/geometry/${base}-lod.json`, out);
        ctx.progress({ progress: 1, total: 1, message: 'LODs generated' });
        return { ...out, files: [glb, reportFile] } as unknown as JsonObject;
      }),

    tool('geometry.collision', 'Generate collision proxies',
      'Generate collision proxies for one mesh: aabb, obb, sphere, capsule, convex hull, or approximate convex ' +
      'decomposition (auto-picked from usage: static/dynamic/character/trigger, reasoning included). Every shape ' +
      'reports volume and worst vertex outside the proxy. Writes a GLB of proxy meshes with engine naming ' +
      '(Godot -convcolonly/-colonly by default, Unreal UCX_/UBX_/USP_/UCP_ on request) plus a JSON report. ' +
      'Generate per prop, not per merged scene. Broken meshes are rejected (error broken_mesh) unless ' +
      'allow_broken:true; GLB/project transforms are baked.',
      {
        ...sourceProps, output_name: basename,
        kind: { type: 'string', enum: ['auto', 'aabb', 'obb', 'sphere', 'capsule', 'convex', 'decomposition'] },
        usage: { type: 'string', enum: ['static', 'dynamic', 'character', 'trigger'], description: 'Default static.' },
        convention: { type: 'string', enum: ['godot', 'unreal', 'plain'], description: 'Default godot.' },
        max_parts: { type: 'integer', minimum: 1, maximum: 64, description: 'Decomposition part cap.' },
        max_faces: { type: 'integer', minimum: 4, maximum: 4096,
          description: 'Hard face cap per convex hull / decomposition part (default 512). ' +
            'Honoured conservatively: the proxy always contains every source vertex; ' +
            'shapes report faces/maxFaces/capped/capFallback so the budget is verifiable.' },
        concavity: { type: 'number', minimum: 0, description: 'Decomposition concavity target.' },
        allow_broken: allowBrokenProp,
      }, ['output_name'],
      async (args, ctx) => {
        // Guard against the RESOLVED kind: kind:"auto" (or omitted) with
        // usage character/trigger resolves to capsule/obb, where these
        // options would otherwise be silently ignored.
        const resolvedKind = (() => {
          const requested = (args.kind as string | undefined) ?? 'auto';
          if (requested !== 'auto') return requested;
          const usage = (args.usage as string | undefined) ?? 'static';
          return usage === 'character' ? 'capsule'
            : usage === 'trigger' ? 'obb'
            : usage === 'dynamic' ? 'convex' : 'decomposition';
        })();
        if (resolvedKind !== 'decomposition' &&
            (args.max_parts !== undefined || args.concavity !== undefined))
          fail('invalid_arguments', `max_parts/concavity only apply to kind:"decomposition", not ${resolvedKind}; they would be silently ignored here.`);
        if (args.max_faces !== undefined &&
            resolvedKind !== 'convex' && resolvedKind !== 'decomposition')
          fail('invalid_arguments', `max_faces only applies to kind:"convex"/"decomposition", not ${resolvedKind}; it would be silently ignored here.`);
        const loaded = loadSource(args, ctx, { sceneOk: false, bakeProjectTransform: true, strictInline: true });
        const gateWarnings = assertProcessable(loaded, 'geometry.collision', args.allow_broken === true);
        ctx.progress({ progress: 0, total: 1, message: 'Generating collision' });
        let set;
        try {
          set = generateCollision(toOptMesh(loaded.mesh), {
            kind: (args.kind as CollisionKind | 'auto' | undefined) ?? 'auto',
            usage: (args.usage as 'static' | 'dynamic' | 'character' | 'trigger' | undefined) ?? 'static',
            convention: (args.convention as 'godot' | 'unreal' | 'plain' | undefined) ?? 'godot',
            ...(args.max_faces !== undefined ? { maxFaces: args.max_faces as number } : {}),
            decomposition: {
              ...(args.max_parts !== undefined ? { maxParts: args.max_parts as number } : {}),
              ...(args.concavity !== undefined ? { concavity: args.concavity as number } : {}),
            },
          });
        } catch (error) {
          fail('invalid_mesh', `Collision generation failed (${error instanceof Error ? error.message : String(error)}). Run geometry.diagnose, then geometry.repair.`);
        }
        const proxies = set!.shapes.map((shape) => {
          const mesh = shapeToMesh(shape);
          mesh.name = shape.name;
          return mesh;
        });
        const base = outputBase(String(args.output_name), '-collision');
        const glb = writeGlbFile(ctx, base, '-collision', proxies);
        const out = {
          tool: 'geometry.collision', source: loaded.source,
          guidance: set!.guidance, warnings: [...loaded.warnings, ...gateWarnings, ...set!.warnings],
          shapes: set!.shapes.map((s) => ({
            kind: s.kind, name: s.name, center: s.center,
            ...(s.halfExtents ? { halfExtents: s.halfExtents } : {}),
            ...(s.axes ? { axes: s.axes } : {}),
            ...(s.radius !== undefined ? { radius: s.radius } : {}),
            ...(s.segment ? { segment: s.segment } : {}),
            ...(s.mesh ? { meshTriangles: s.mesh.indices.length / 3, meshVertices: s.mesh.positions.length / 3 } : {}),
            ...(s.faces !== undefined ? { faces: s.faces, maxFaces: s.maxFaces, capped: s.capped,
              ...(s.capFallback ? { capFallback: s.capFallback } : {}) } : {}),
            volume: s.volume, volumeRatio: s.volumeRatio, maxVertexOutside: s.maxVertexOutside,
          })),
          files: [glb],
        };
        const reportFile = writeJsonFile(ctx, `exports/geometry/${base}-collision.json`, out);
        ctx.progress({ progress: 1, total: 1, message: 'Collision generated' });
        return { ...out, files: [glb, reportFile] } as unknown as JsonObject;
      }),
    tool('geometry.boolean', 'Mesh boolean',
      'General triangle-mesh boolean (union/intersection/difference) of two closed, oriented, ' +
      'watertight solids — arbitrary concave meshes, faceted spheres/cylinders and coplanar ' +
      'contact, beyond the axis-aligned boolean_box scene tool. Each operand takes exactly one ' +
      'source with an a_/b_ prefix: a_mesh/a_project(+a_mesh_id|a_object_id)/a_glb and likewise ' +
      'for b_; project object transforms and GLB node transforms are baked. Operands must ' +
      'already be watertight (open/non-manifold/inverted input is rejected with a structured ' +
      'error: run geometry.diagnose / geometry.repair first). UVs/normals/materials are not ' +
      'carried through. Writes exports/geometry/<output_name>-boolean.glb (skipped for an empty ' +
      'result, e.g. disjoint intersection) plus a JSON report with volumes, intersecting-pair ' +
      'count and watertight validation of the result.',
      {
        ...prefixedSourceProps('a'), ...prefixedSourceProps('b'),
        operation: { type: 'string', enum: ['union', 'intersection', 'difference'] },
        output_name: basename,
        epsilon_scale: { type: 'number', minimum: 0, maximum: 0.001,
          description: 'Plane-classification epsilon as a fraction of the combined bbox diagonal (default 1e-9). Raise for near-coplanar operands.' },
      }, ['operation', 'output_name'],
      async (args, ctx) => {
        const operandArgs = (prefix: 'a' | 'b'): JsonObject => {
          const out: Record<string, unknown> = {};
          for (const k of ['mesh', 'project', 'mesh_id', 'object_id', 'glb'])
            if (args[`${prefix}_${k}`] !== undefined) out[k] = args[`${prefix}_${k}`];
          return out as JsonObject;
        };
        const loadedA = loadSource(operandArgs('a'), ctx, { sceneOk: false, bakeProjectTransform: true, strictInline: true });
        const loadedB = loadSource(operandArgs('b'), ctx, { sceneOk: false, bakeProjectTransform: true, strictInline: true });
        ctx.progress({ progress: 0, total: 1, message: 'Computing boolean' });
        let result;
        try {
          result = meshBoolean(
            { name: loadedA.mesh.name, positions: loadedA.mesh.positions, indices: loadedA.mesh.indices },
            { name: loadedB.mesh.name, positions: loadedB.mesh.positions, indices: loadedB.mesh.indices },
            args.operation as BooleanOperation,
            { ...(args.epsilon_scale !== undefined ? { epsilonScale: args.epsilon_scale as number } : {}) },
          );
        } catch (error) {
          if (error instanceof BooleanError)
            fail(`boolean_${error.code.toLowerCase()}`,
              `${error.message} (details: ${JSON.stringify(error.details)})`);
          throw error;
        }
        const base = outputBase(String(args.output_name), '-boolean');
        const files = [];
        if (result!.mesh.indices.length > 0)
          files.push(writeGlbFile(ctx, base, '-boolean',
            [{ name: result!.mesh.name, positions: result!.mesh.positions, indices: result!.mesh.indices }]));
        const out = {
          tool: 'geometry.boolean',
          operation: result!.operation,
          sources: { a: loadedA.source, b: loadedB.source },
          warnings: [...loadedA.warnings, ...loadedB.warnings, ...result!.warnings],
          stats: result!.stats,
          validation: result!.validation,
          empty: result!.mesh.indices.length === 0,
          files,
        };
        const reportFile = writeJsonFile(ctx, `exports/geometry/${base}-boolean.json`, out);
        ctx.progress({ progress: 1, total: 1, message: 'Boolean computed' });
        return { ...out, files: [...files, reportFile] } as unknown as JsonObject;
      }),

  ];
}
