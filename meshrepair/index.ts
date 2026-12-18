/**
 * meshrepair — geometry diagnostics and conservative/advanced mesh repair.
 *
 * Why this exists alongside modeling/diagnose.ts, geometry04/shade.ts
 * (seamAudit/orientTriangles) and the Rust geometry kernel inspect/repair:
 * those routes *reject* malformed input (checkMesh throws on NaN, bad
 * indices, degenerate faces) because they guard authoring. Imported or
 * damaged meshes need the opposite contract: never throw on broken mesh
 * content, report every defect class with bounded samples, then repair a
 * copy while preserving identity, transforms, UV seams, material
 * boundaries and hard edges. The original is never mutated.
 *
 * Units are metres, Y up, CCW front faces (repo convention). No decimation,
 * remeshing, self-intersection removal or scale "fixing" is performed or
 * claimed; those are reported with a recommendation instead.
 */
import type { Scene } from '../app/contracts';

export type Vec3 = [number, number, number];
export type Transform = { position: Vec3; rotation: Vec3; scale: Vec3 };

/** A mesh as accepted here: deliberately tolerant. Every array may be
 *  missing, the wrong length, or contain NaN/Inf/out-of-range values;
 *  diagnoseMesh reports that instead of throwing. */
export type MeshInput = {
  id?: string;
  name?: string;
  positions: ArrayLike<number>;
  indices: ArrayLike<number>;
  normals?: ArrayLike<number> | null;
  uvs?: ArrayLike<number> | null;
  /** Single material for the whole mesh (native scene shape). */
  materialId?: string | null;
  material_id?: string | null;
  /** Optional per-face material ids, length = triangle count. */
  faceMaterialIds?: (string | null)[] | null;
  hardEdges?: [number, number][] | null;
  transform?: Transform | null;
  metadata?: Record<string, unknown>;
};

export type MeshOutput = {
  id?: string;
  name?: string;
  positions: number[];
  indices: number[];
  normals?: number[];
  uvs?: number[];
  materialId?: string | null;
  faceMaterialIds?: (string | null)[];
  hardEdges?: [number, number][];
  transform?: Transform | null;
  metadata?: Record<string, unknown>;
};

export type Severity = 'error' | 'warning' | 'info';
export type Category =
  | 'empty-mesh' | 'malformed-arrays' | 'non-finite-values' | 'invalid-indices'
  | 'duplicate-vertices' | 'duplicate-faces' | 'degenerate-faces'
  | 'isolated-vertices' | 'non-manifold-edges' | 'non-manifold-vertices'
  | 'open-boundaries' | 'small-holes' | 'inconsistent-winding'
  | 'missing-normals' | 'invalid-normals' | 'missing-uvs' | 'invalid-uvs'
  | 'invalid-materials' | 'disconnected-components' | 'excessive-triangles'
  | 'suspicious-scale';

export type Issue = {
  meshId: string;
  severity: Severity;
  category: Category;
  count: number;
  /** Bounded (options.maxSamples, default 16) concrete examples. */
  samples: Record<string, unknown>[];
  recommendedRepair: string;
  /** True when repairMesh's default conservative pass fixes this without
   *  a judgement call from the caller. */
  safeAutoRepair: boolean;
  exportImpact: string;
  renderImpact: string;
};

export type ComponentStats = {
  index: number; faces: number; vertices: number; surfaceArea: number;
  bounds: { min: Vec3; max: Vec3 } | null;
};
export type HoleStats = {
  edges: number; closed: boolean; perimeter: number;
  /** Fan area around the loop centroid; an estimate, not a fill promise. */
  areaEstimate: number; small: boolean; vertices: number[];
};

export type DiagnoseOptions = {
  /** Vertex-merge / duplicate detection distance, metres. Default 1e-6. */
  weldTolerance?: number;
  /** Relative degenerate threshold: area2 <= maxSide2 * this. Default 1e-12. */
  degenerateEpsilon?: number;
  maxSamples?: number;
  /** Triangle budget for 'excessive-triangles'. Default 250_000 (the
   *  interop06 godot preset budget). */
  maxTriangles?: number;
  /** Boundary loops with at most this many edges count as small holes. Default 12. */
  smallHoleMaxEdges?: number;
  requireUVs?: boolean;
  requireNormals?: boolean;
  requireMaterial?: boolean;
  knownMaterialIds?: Iterable<string>;
  /** Suspicious-scale extent window in metres. Defaults [1e-4, 1e4]. */
  minExtent?: number;
  maxExtent?: number;
};

export type MeshReport = {
  meshId: string;
  healthy: boolean;
  stats: {
    vertices: number; triangles: number; validTriangles: number;
    bounds: { min: Vec3; max: Vec3; extent: Vec3 } | null;
    surfaceArea: number;
    /** Only meaningful when closedOrientedManifold is true. */
    signedVolume: number;
    closedOrientedManifold: boolean;
    boundaryEdges: number; nonManifoldEdges: number; windingConflicts: number;
    components: ComponentStats[];
    holes: HoleStats[];
    eulerCharacteristic: number | null;
    /** Indexed = as authored/exported. Geometric = position-welded within
     *  weldTolerance (seam splits closed, coincident solids merged).
     *  Top-level boundary/non-manifold/winding counts are geometric. */
    topology: {
      indexed: { boundaryEdges: number; nonManifoldEdges: number; windingConflicts: number };
      geometric: { boundaryEdges: number; nonManifoldEdges: number; windingConflicts: number };
    };
  };
  issues: Issue[];
  summary: Record<Severity, number>;
};

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const at = (p: ArrayLike<number>, i: number): Vec3 => [p[3 * i], p[3 * i + 1], p[3 * i + 2]];
const finite3 = (v: Vec3) => v.every(Number.isFinite);
const edgeKey = (a: number, b: number) => (a < b ? a + '_' + b : b + '_' + a);

class UnionFind {
  p: Int32Array;
  constructor(n: number) { this.p = Int32Array.from({ length: n }, (_, i) => i); }
  root(x: number): number { while (this.p[x] !== x) { this.p[x] = this.p[this.p[x]]; x = this.p[x]; } return x; }
  join(a: number, b: number) { a = this.root(a); b = this.root(b); if (a !== b) this.p[Math.max(a, b)] = Math.min(a, b); }
}

function checkOptions(o: DiagnoseOptions) {
  const bad = (m: string) => { throw new RangeError('meshrepair: ' + m); };
  if (o.weldTolerance !== undefined && !(Number.isFinite(o.weldTolerance) && o.weldTolerance >= 0 && o.weldTolerance <= 1)) bad('weldTolerance must be in [0,1]');
  if (o.maxSamples !== undefined && !(Number.isInteger(o.maxSamples) && o.maxSamples >= 0 && o.maxSamples <= 256)) bad('maxSamples must be an integer in [0,256]');
  if (o.maxTriangles !== undefined && !(Number.isInteger(o.maxTriangles) && o.maxTriangles > 0)) bad('maxTriangles must be a positive integer');
  if (o.smallHoleMaxEdges !== undefined && !(Number.isInteger(o.smallHoleMaxEdges) && o.smallHoleMaxEdges >= 3)) bad('smallHoleMaxEdges must be an integer >= 3');
}

type FaceInfo = { a: number; b: number; c: number; canon: [number, number, number]; state: 'ok' | 'invalid-index' | 'non-finite' | 'degenerate' | 'duplicate'; area2: number; normal: Vec3 };
type EdgeInfo = { a: number; b: number; faces: number[]; dirs: number[] };


/** Duplicate-vertex clusters via spatial hash (tolerance-aware). */
function duplicateClusters(positions: number[], vertexCount: number, tol: number): number[][] {
  const clusters: number[][] = [];
  const vertUF = new UnionFind(Math.max(1, vertexCount));
  // Exact groups first; spatial search then runs over representatives only.
  const exact = new Map<string, number>();
  const reps: number[] = [];
  for (let i = 0; i < vertexCount; i++) {
    const x = positions[3 * i], y = positions[3 * i + 1], z = positions[3 * i + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    const k = x + ',' + y + ',' + z;
    const prev = exact.get(k);
    if (prev === undefined) { exact.set(k, i); reps.push(i); } else vertUF.join(prev, i);
  }
  if (tol > 0 && reps.length > 1) {
    const grid = new Map<string, number[]>();
    const cells = new Map<number, [number, number, number]>();
    for (const i of reps) {
      const cell: [number, number, number] = [
        Math.floor(positions[3 * i] / tol), Math.floor(positions[3 * i + 1] / tol), Math.floor(positions[3 * i + 2] / tol)];
      cells.set(i, cell);
      const k = cell[0] + ',' + cell[1] + ',' + cell[2];
      const l = grid.get(k) ?? []; l.push(i); grid.set(k, l);
    }
    // Half-neighbourhood: each unordered cell pair is visited once.
    const offsets: [number, number, number][] = [[0, 0, 0]];
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++)
      if (dx > 0 || (dx === 0 && dy > 0) || (dx === 0 && dy === 0 && dz > 0)) offsets.push([dx, dy, dz]);
    for (const i of reps) {
      const cell = cells.get(i)!;
      const x = positions[3 * i], y = positions[3 * i + 1], z = positions[3 * i + 2];
      for (const [dx, dy, dz] of offsets) {
        for (const j of grid.get((cell[0] + dx) + ',' + (cell[1] + dy) + ',' + (cell[2] + dz)) ?? []) {
          // Half-neighbourhood visits each unordered cell pair once, but
          // vertex index order need not match cell order: only dedupe
          // within the same cell, or pole copies across a cell boundary
          // are silently missed (QA2 sphere-pole duplicate bug).
          if (j === i || (dx === 0 && dy === 0 && dz === 0 && j < i)) continue;
          const ddx = x - positions[3 * j], ddy = y - positions[3 * j + 1], ddz = z - positions[3 * j + 2];
          if (ddx * ddx + ddy * ddy + ddz * ddz <= tol * tol) vertUF.join(i, j);
        }
      }
    }
  }
  const byRoot = new Map<number, number[]>();
  for (let i = 0; i < vertexCount; i++) {
    if (!Number.isFinite(positions[3 * i]) || !Number.isFinite(positions[3 * i + 1]) || !Number.isFinite(positions[3 * i + 2])) continue;
    const r = vertUF.root(i); const l = byRoot.get(r) ?? []; l.push(i); byRoot.set(r, l);
  }
  for (const l of byRoot.values()) if (l.length > 1) clusters.push(l.sort((x, y) => x - y));
  clusters.sort((x, y) => x[0] - y[0]);
  return clusters;
}

/** Shared analysis used by both diagnose and repair so counts cannot drift. */
function analyse(mesh: MeshInput, o: Required<Pick<DiagnoseOptions, 'weldTolerance' | 'degenerateEpsilon' | 'smallHoleMaxEdges'>>) {
  const positions = Array.from(mesh.positions ?? []);
  const indices = Array.from(mesh.indices ?? []);
  const vertexCount = Math.floor(positions.length / 3);
  const triCount = Math.floor(indices.length / 3);
  const faces: FaceInfo[] = [];
  const edges = new Map<string, EdgeInfo>();
  const indexedEdges = new Map<string, EdgeInfo>();
  const ekey = (x: number, y: number) => (x < y ? x + '_' + y : y + '_' + x);
  const used = new Uint8Array(vertexCount);
  const seenFaces = new Map<string, number>();
  let surfaceArea = 0, signedVolume = 0;
  const centroid: Vec3 = [0, 0, 0]; let finiteVerts = 0;
  for (let i = 0; i < vertexCount; i++) { const v = at(positions, i); if (finite3(v)) { centroid[0] += v[0]; centroid[1] += v[1]; centroid[2] += v[2]; finiteVerts++; } }
  if (finiteVerts) { centroid[0] /= finiteVerts; centroid[1] /= finiteVerts; centroid[2] /= finiteVerts; }

  // Topology is geometric: vertices within weldTolerance are one canonical
  // vertex for edges/components/fans/holes. A render mesh split at UV seams
  // or hard edges (24-vert cube) is therefore closed, not 6 open shells.
  // Duplicate clusters are still reported separately, with seam flags.
  const dupClusters = duplicateClusters(positions, vertexCount, o.weldTolerance);
  const canon = Int32Array.from({ length: vertexCount }, (_, i) => i);
  for (const cluster of dupClusters) for (const v of cluster) canon[v] = cluster[0];

  for (let f = 0; f < triCount; f++) {
    const [a, b, c] = [indices[3 * f], indices[3 * f + 1], indices[3 * f + 2]];
    const validIdx = [a, b, c].every(i => Number.isInteger(i) && i >= 0 && i < vertexCount);
    if (!validIdx) { faces.push({ a, b, c, canon: [a, b, c], state: 'invalid-index', area2: 0, normal: [0, 0, 0] }); continue; }
    used[a] = used[b] = used[c] = 1;
    const [A, B, C] = [at(positions, a), at(positions, b), at(positions, c)];
    if (!finite3(A) || !finite3(B) || !finite3(C)) { faces.push({ a, b, c, canon: [canon[a], canon[b], canon[c]], state: 'non-finite', area2: 0, normal: [0, 0, 0] }); continue; }
    const e = sub(B, A), g = sub(C, A), n = cross(e, g), area2 = len(n);
    const maxSide2 = Math.max(dot(e, e), dot(g, g), dot(sub(C, B), sub(C, B)));
    const degenerate = canon[a] === canon[b] || canon[b] === canon[c] || canon[a] === canon[c] || area2 <= Math.max(1e-30, maxSide2 * o.degenerateEpsilon);
    const key = [canon[a], canon[b], canon[c]].sort((x, y) => x - y).join('_');
    const duplicate = !degenerate && seenFaces.has(key);
    if (!degenerate && !seenFaces.has(key)) seenFaces.set(key, f);
    const state = degenerate ? 'degenerate' : duplicate ? 'duplicate' : 'ok';
    faces.push({ a, b, c, canon: [canon[a], canon[b], canon[c]], state, area2, normal: area2 > 0 ? [n[0] / area2, n[1] / area2, n[2] / area2] : [0, 0, 0] });
    if (degenerate) continue;
    surfaceArea += area2 / 2;
    signedVolume += dot(sub(A, centroid), n) / 6;
    for (const [s, t] of [[canon[a], canon[b]], [canon[b], canon[c]], [canon[c], canon[a]]] as const) {
      const k = ekey(s, t);
      let edge = edges.get(k);
      if (!edge) { edge = { a: Math.min(s, t), b: Math.max(s, t), faces: [], dirs: [] }; edges.set(k, edge); }
      edge.faces.push(f); edge.dirs.push(s < t ? 1 : -1);
    }
    for (const [s, t] of [[a, b], [b, c], [c, a]] as const) {
      const k = ekey(s, t);
      let edge = indexedEdges.get(k);
      if (!edge) { edge = { a: Math.min(s, t), b: Math.max(s, t), faces: [], dirs: [] }; indexedEdges.set(k, edge); }
      edge.faces.push(f); edge.dirs.push(s < t ? 1 : -1);
    }
  }

  // Boundary loops: chain directed boundary edges (direction as authored).
  const boundary: { from: number; to: number; face: number }[] = [];
  let nonManifoldEdges = 0, windingConflicts = 0;
  for (const e of edges.values()) {
    if (e.faces.length === 1) {
      const f = faces[e.faces[0]];
      const dir = e.dirs[0] > 0 ? [e.a, e.b] : [e.b, e.a];
      boundary.push({ from: dir[0], to: dir[1], face: e.faces[0] });
      void f;
    } else if (e.faces.length > 2) nonManifoldEdges++;
    else if (e.dirs[0] === e.dirs[1]) windingConflicts++;
  }
  const indexed = { boundaryEdges: 0, nonManifoldEdges: 0, windingConflicts: 0 };
  for (const e of indexedEdges.values()) {
    if (e.faces.length === 1) indexed.boundaryEdges++;
    else if (e.faces.length > 2) indexed.nonManifoldEdges++;
    else if (e.dirs[0] === e.dirs[1]) indexed.windingConflicts++;
  }
  const holes: HoleStats[] = [];
  {
    const byFrom = new Map<number, number[]>();
    boundary.forEach((e, i) => { const l = byFrom.get(e.from) ?? []; l.push(i); byFrom.set(e.from, l); });
    const taken = new Uint8Array(boundary.length);
    for (let i = 0; i < boundary.length; i++) {
      if (taken[i]) continue;
      const loop: number[] = [boundary[i].from];
      let cur = i, closed = false, guard = 0;
      while (!taken[cur] && guard++ <= boundary.length) {
        taken[cur] = 1;
        const nxt = boundary[cur].to;
        if (nxt === loop[0]) { closed = true; break; }
        loop.push(nxt);
        const candidates = (byFrom.get(nxt) ?? []).filter(j => !taken[j]);
        if (!candidates.length) break;
        cur = candidates[0];
      }
      if (loop.length < 2) continue;
      let perimeter = 0, areaEstimate = 0;
      const cen: Vec3 = [0, 0, 0];
      for (const v of loop) { const p = at(positions, v); cen[0] += p[0] / loop.length; cen[1] += p[1] / loop.length; cen[2] += p[2] / loop.length; }
      for (let k = 0; k < loop.length; k++) {
        const p = at(positions, loop[k]), q = at(positions, loop[(k + 1) % loop.length]);
        if (closed || k + 1 < loop.length) perimeter += len(sub(q, p));
        if (closed) areaEstimate += len(cross(sub(p, cen), sub(q, cen))) / 2;
      }
      holes.push({ edges: closed ? loop.length : loop.length - 1, closed, perimeter, areaEstimate, small: closed && loop.length <= o.smallHoleMaxEdges, vertices: loop });
    }
  }

  // Face components (shared-vertex connectivity over non-degenerate faces).
  const okFaces = faces.map((f, i) => i).filter(i => faces[i].state === 'ok' || faces[i].state === 'duplicate');
  const faceUF = new UnionFind(triCount);
  const firstFaceOfVertex = new Map<number, number>();
  for (const i of okFaces) for (const v of faces[i].canon) {
    const prev = firstFaceOfVertex.get(v);
    if (prev === undefined) firstFaceOfVertex.set(v, i); else faceUF.join(prev, i);
  }
  const compMap = new Map<number, number[]>();
  for (const i of okFaces) { const r = faceUF.root(i); const l = compMap.get(r) ?? []; l.push(i); compMap.set(r, l); }
  const components: ComponentStats[] = [...compMap.values()]
    .sort((x, y) => y.length - x.length)
    .map((list, index) => {
      const verts = new Set<number>(); let area = 0;
      const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
      for (const i of list) { area += faces[i].area2 / 2; for (const v of faces[i].canon) { verts.add(v); const p = at(positions, v); for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], p[k]); max[k] = Math.max(max[k], p[k]); } } }
      return { index, faces: list.length, vertices: verts.size, surfaceArea: area, bounds: verts.size ? { min, max } : null };
    });
  const componentFaces = [...compMap.values()].sort((x, y) => y.length - x.length);

  // Non-manifold vertices: corners at a vertex split into >1 fan when only
  // manifold (2-face) edges connect them (bowtie / pinched vertex).
  const cornerUF = new UnionFind(Math.max(1, triCount * 3));
  for (const e of indexedEdges.values()) {
    if (e.faces.length !== 2) continue;
    for (const v of [e.a, e.b]) {
      const corners = e.faces.map(f => {
        const tri = [faces[f].a, faces[f].b, faces[f].c];
        return 3 * f + tri.indexOf(v);
      });
      cornerUF.join(corners[0], corners[1]);
    }
  }
  const fansPerVertex = new Map<number, Set<number>>();
  for (const i of okFaces) [faces[i].a, faces[i].b, faces[i].c].forEach((v, k) => {
    const s = fansPerVertex.get(v) ?? new Set(); s.add(cornerUF.root(3 * i + k)); fansPerVertex.set(v, s);
  });
  const nonManifoldVertices = [...fansPerVertex.entries()].filter(([, s]) => s.size > 1).map(([v, s]) => ({ vertex: v, fans: s.size }));

  let bounds: MeshReport['stats']['bounds'] = null;
  if (finiteVerts) {
    const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < vertexCount; i++) { const v = at(positions, i); if (!finite3(v)) continue; for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], v[k]); max[k] = Math.max(max[k], v[k]); } }
    bounds = { min, max, extent: sub(max, min) };
  }
  const canonicalVertices = new Set(okFaces.flatMap(i => faces[i].canon)).size;
  return { positions, indices, vertexCount, triCount, faces, edges, used, boundary, holes, components, componentFaces, nonManifoldEdges, windingConflicts, nonManifoldVertices, dupClusters, canonicalVertices, indexed, indexedEdges, surfaceArea, signedVolume, bounds };
}

const IMPACT: Record<Category, [string, string]> = {
  'empty-mesh': ['Exporter emits an empty primitive or drops the mesh.', 'Nothing renders.'],
  'malformed-arrays': ['Strict importers (glTF validators, Unity/Godot) reject the asset.', 'Undefined; may crash naive renderers.'],
  'non-finite-values': ['glTF forbids NaN/Inf in accessors; export must drop or fail.', 'Vertex explodes to infinity; whole draw can vanish.'],
  'invalid-indices': ['Out-of-range indices are a hard glTF validation error.', 'GPU reads garbage / driver-dependent crash.'],
  'duplicate-vertices': ['Inflates file size; breaks smooth shading across the split.', 'Visible shading seams if normals differ; otherwise harmless.'],
  'duplicate-faces': ['Double geometry; z-fighting baked into the asset.', 'Z-fighting flicker on the doubled surface.'],
  'degenerate-faces': ['Wasted triangles; some validators flag zero-area faces.', 'No pixels, but can poison normal/tangent generation.'],
  'isolated-vertices': ['Dead data in the buffer; skews bounds in some tools.', 'No pixels; may affect auto-framing.'],
  'non-manifold-edges': ['Breaks solid/boolean/3D-print pipelines; slicers reject.', 'Usually renders, but shading and shadows can tear.'],
  'non-manifold-vertices': ['Pinched vertices break subdivision and solid operations.', 'Shading pinch; normal averaging is ill-defined.'],
  'open-boundaries': ['Not a closed solid; volume/boolean/print use is unsafe.', 'See-through shell from behind unless double-sided.'],
  'small-holes': ['Same as open boundary, but locally fillable.', 'Visible gap; light leaks in shadow maps.'],
  'inconsistent-winding': ['Normals/backface culling disagree with the surface.', 'Flipped faces render inside-out or get culled.'],
  'missing-normals': ['Exporter must synthesise normals or ship flat shading.', 'Flat/faceted look; lighting differs from authoring.'],
  'invalid-normals': ['Non-unit/zero/reversed normals fail glTF checks or shade wrong.', 'Dark, inverted or NaN-lit patches.'],
  'missing-uvs': ['Textured material cannot map; exporter drops the texture.', 'Untextured/flat colour where a map was expected.'],
  'invalid-uvs': ['Degenerate UV triangles break tangent generation (MikkTSpace).', 'Smeared or NaN texture sampling on affected faces.'],
  'invalid-materials': ['Unknown material reference fails scene validation.', 'Fallback magenta/default material.'],
  'disconnected-components': ['May be intentional (props); breaks single-solid assumptions.', 'Renders fine; fragments can look like debris.'],
  'excessive-triangles': ['Exceeds the target delivery budget (interop06 presets).', 'Frame cost / memory pressure on target hardware.'],
  'suspicious-scale': ['Unit mismatch (mm/cm authored as m) survives into every consumer.', 'Microscopic or building-sized in scene; near/far clipping.'],
};

/** Diagnose one mesh. Never throws on broken mesh content; only invalid
 *  *options* throw RangeError. */
export function diagnoseMesh(mesh: MeshInput, options: DiagnoseOptions = {}): MeshReport {
  if (!mesh || typeof mesh !== 'object')
    throw new TypeError('diagnoseMesh: mesh must be an object with positions and indices arrays');
  checkOptions(options);
  const meshId = mesh.id ?? mesh.name ?? '(unnamed mesh)';
  const weldTolerance = options.weldTolerance ?? 1e-6;
  const maxSamples = options.maxSamples ?? 16;
  const a = analyse(mesh, { weldTolerance, degenerateEpsilon: options.degenerateEpsilon ?? 1e-12, smallHoleMaxEdges: options.smallHoleMaxEdges ?? 12 });
  const issues: Issue[] = [];
  const add = (category: Category, severity: Severity, count: number, samples: Record<string, unknown>[], recommendedRepair: string, safeAutoRepair: boolean) => {
    if (count <= 0) return;
    const [exportImpact, renderImpact] = IMPACT[category];
    issues.push({ meshId, severity, category, count, samples: samples.slice(0, maxSamples), recommendedRepair, safeAutoRepair, exportImpact, renderImpact });
  };
  const { positions, indices, vertexCount, triCount, faces } = a;

  if (vertexCount === 0 || triCount === 0)
    add('empty-mesh', 'error', 1, [{ vertices: vertexCount, triangles: triCount }], 'Remove the mesh or supply geometry; nothing to repair.', false);
  const malformed: Record<string, unknown>[] = [];
  if (positions.length % 3) malformed.push({ field: 'positions', length: positions.length, problem: 'not a multiple of 3' });
  if (indices.length % 3) malformed.push({ field: 'indices', length: indices.length, problem: 'not a multiple of 3' });
  if (mesh.normals != null && mesh.normals.length !== 0 && mesh.normals.length !== positions.length)
    malformed.push({ field: 'normals', length: mesh.normals.length, expected: positions.length });
  if (mesh.uvs != null && mesh.uvs.length !== 0 && mesh.uvs.length !== vertexCount * 2)
    malformed.push({ field: 'uvs', length: mesh.uvs.length, expected: vertexCount * 2 });
  if (mesh.faceMaterialIds != null && mesh.faceMaterialIds.length !== triCount)
    malformed.push({ field: 'faceMaterialIds', length: mesh.faceMaterialIds.length, expected: triCount });
  add('malformed-arrays', 'error', malformed.length, malformed, 'Truncate/rebuild the offending array; repair drops the unusable tail.', true);

  const nonFinite: Record<string, unknown>[] = [];
  let nonFiniteCount = 0;
  const scan = (arr: ArrayLike<number> | null | undefined, field: string, stride: number) => {
    if (!arr) return;
    for (let i = 0; i < arr.length; i++) if (!Number.isFinite(arr[i])) {
      nonFiniteCount++;
      if (nonFinite.length < maxSamples) nonFinite.push({ field, element: Math.floor(i / stride), component: i % stride, value: String(arr[i]) });
    }
  };
  scan(positions, 'positions', 3); scan(mesh.normals, 'normals', 3); scan(mesh.uvs, 'uvs', 2);
  if (mesh.transform) for (const k of ['position', 'rotation', 'scale'] as const) scan(mesh.transform[k], 'transform.' + k, 3);
  add('non-finite-values', 'error', nonFiniteCount, nonFinite, 'Drop faces touching non-finite vertices; recalculate normals/UVs.', true);

  const invalidIdx = faces.map((f, i) => ({ f, i })).filter(({ f }) => f.state === 'invalid-index');
  add('invalid-indices', 'error', invalidIdx.length,
    invalidIdx.map(({ f, i }) => ({ face: i, indices: [f.a, f.b, f.c], vertexCount })),
    'Drop faces with invalid indices (no safe guess for the intended vertex).', true);

  const dupVertCount = a.dupClusters.reduce((n, c) => n + c.length - 1, 0);
  const uvOk = mesh.uvs != null && mesh.uvs.length === vertexCount * 2;
  const nOk = mesh.normals != null && mesh.normals.length === positions.length;
  const dupSamples = a.dupClusters.map(c => {
    const seam = c.some(v => uvOk && (Math.abs(mesh.uvs![2 * v] - mesh.uvs![2 * c[0]]) > 1e-6 || Math.abs(mesh.uvs![2 * v + 1] - mesh.uvs![2 * c[0] + 1]) > 1e-6))
      || c.some(v => nOk && len(sub(at(mesh.normals!, v), at(mesh.normals!, c[0]))) > 1e-3);
    return { vertices: c.slice(0, 8), clusterSize: c.length, position: at(positions, c[0]), uvOrNormalSeam: seam };
  });
  // Pure seam splits (every cluster carries differing UV/normal) are a
  // legitimate render-mesh state: info, not a warning.
  add('duplicate-vertices', dupSamples.length && dupSamples.every(x => x.uvOrNormalSeam) ? 'info' : 'warning', dupVertCount,
    dupSamples,
    'Merge within weldTolerance; seam clusters (differing UV/normal) are preserved unless forceMergeSeams.', true);

  const dupFaces = faces.map((f, i) => ({ f, i })).filter(({ f }) => f.state === 'duplicate');
  add('duplicate-faces', 'warning', dupFaces.length,
    dupFaces.map(({ f, i }) => ({ face: i, indices: [f.a, f.b, f.c] })),
    'Remove later duplicates, keep the first occurrence.', true);
  const degen = faces.map((f, i) => ({ f, i })).filter(({ f }) => f.state === 'degenerate');
  add('degenerate-faces', 'warning', degen.length,
    degen.map(({ f, i }) => ({ face: i, indices: [f.a, f.b, f.c], area: f.area2 / 2 })),
    'Remove zero-area / repeated-index faces.', true);

  const isolated: number[] = [];
  for (let i = 0; i < vertexCount; i++) if (!a.used[i]) isolated.push(i);
  add('isolated-vertices', 'warning', isolated.length,
    isolated.map(v => ({ vertex: v, position: at(positions, v) })),
    'Remove unused vertices and compact indices.', true);

  const nmIndexed = [...a.indexedEdges.values()].filter(e => e.faces.length > 2);
  const nmGeometric = [...a.edges.values()].filter(e => e.faces.length > 2);
  if (nmIndexed.length)
    add('non-manifold-edges', 'error', nmIndexed.length,
      nmIndexed.map(e => ({ basis: 'indexed', edge: [e.a, e.b], incidentFaces: e.faces.slice(0, 8), incidentCount: e.faces.length })),
      'Manual/topological fix (split or delete surplus faces); repair only removes duplicates that cause it.', false);
  else if (nmGeometric.length)
    // Coincident separate solids in one mesh: renders fine, not a solid.
    add('non-manifold-edges', 'info', nmGeometric.length,
      nmGeometric.map(e => ({ basis: 'geometric-coincident-solids', edge: [e.a, e.b], incidentFaces: e.faces.slice(0, 8), incidentCount: e.faces.length })),
      'Separate coincident solids into their own meshes if a boolean/print/solid pipeline will consume this.', false);
  add('non-manifold-vertices', 'warning', a.nonManifoldVertices.length,
    a.nonManifoldVertices.map(v => ({ ...v, position: at(positions, v.vertex) })),
    'Split the pinched vertex per fan (advanced repair normal-split does this for shading).', false);

  if (a.indexed.boundaryEdges > 0)
    // Count is the geometric (position-welded) boundary when one exists:
    // the indexed count inflates one real hole by every seam split around
    // it (a missing triangle in a normal-split cube read as 23, not 3).
    add('open-boundaries', a.boundary.length === 0 ? 'info' : 'warning',
      a.boundary.length === 0 ? a.indexed.boundaryEdges : a.boundary.length,
      a.boundary.length === 0
        ? [{ basis: 'indexed-seam-split', note: 'geometrically closed; boundary exists only across UV/hard-edge seams' }]
        : a.boundary.map(e => ({ basis: 'geometric', edge: [e.from, e.to], face: e.face })),
      a.boundary.length === 0
        ? 'No action: seam-split render mesh, surface is closed.'
        : 'Fill suitable small holes, or accept an open shell (double-sided material).', false);
  const smallHoles = a.indexed.boundaryEdges > 0 ? a.holes.filter(h => h.small) : [];
  add('small-holes', 'warning', smallHoles.length,
    smallHoles.map(h => ({ edges: h.edges, perimeter: h.perimeter, areaEstimate: h.areaEstimate, vertices: h.vertices.slice(0, 16) })),
    'Fan-fill from the loop centroid when planar and single-material (advanced default).', false);

  const windingGeometric = [...a.edges.values()].filter(e => e.faces.length === 2 && e.dirs[0] === e.dirs[1]);
  const windingIndexed = [...a.indexedEdges.values()].filter(e => e.faces.length === 2 && e.dirs[0] === e.dirs[1]);
  const windingEdges = windingGeometric.length >= windingIndexed.length ? windingGeometric : windingIndexed;
  add('inconsistent-winding', 'error', windingEdges.length,
    windingEdges.map(e => ({ basis: windingEdges === windingGeometric ? 'geometric' : 'indexed', edge: [e.a, e.b], faces: e.faces })),
    'Reorient each component by parity; closed components are flipped outward by signed volume.', true);

  // Normals
  const normalsMissing = mesh.normals == null || mesh.normals.length === 0;
  if (normalsMissing && triCount > 0)
    // One missing array is one issue (count 1, vertices in the sample), and
    // it is info unless the caller required normals: position-only GLB is a
    // legitimate export state, not thousands of per-vertex warnings.
    add('missing-normals', options.requireNormals === true ? 'warning' : 'info', 1,
      [{ vertices: vertexCount }], 'Recalculate angle-weighted normals, splitting at hard edges/crease angle.', true);
  else if (!normalsMissing && mesh.normals!.length === positions.length) {
    const bad: Record<string, unknown>[] = []; let badCount = 0;
    const faceNormalSum = new Float64Array(positions.length);
    faces.forEach(f => { if (f.state === 'ok') for (const v of [f.a, f.b, f.c]) for (let k = 0; k < 3; k++) faceNormalSum[3 * v + k] += f.normal[k]; });
    for (let i = 0; i < vertexCount; i++) {
      const n = at(mesh.normals!, i), l = len(n);
      let problem: string | null = null;
      if (!finite3(n)) problem = 'non-finite';
      else if (l < 1e-12) problem = 'zero';
      else if (Math.abs(l - 1) > 0.01) problem = 'non-unit';
      else if (a.used[i] && dot(n, at(faceNormalSum as unknown as number[], i)) < -1e-6) problem = 'reversed-vs-faces';
      if (problem) { badCount++; if (bad.length < maxSamples) bad.push({ vertex: i, problem, normal: n }); }
    }
    add('invalid-normals', 'warning', badCount, bad, 'Recalculate normals (preserve hard edges via crease split).', true);
  }

  // UVs
  const uvsMissing = mesh.uvs == null || mesh.uvs.length === 0;
  if (uvsMissing && triCount > 0)
    add('missing-uvs', options.requireUVs ? 'error' : 'info', 1,
      [{ vertices: vertexCount }], 'Author UVs, or explicitly request planar-generated UVs (not a real unwrap).', false);
  else if (!uvsMissing && mesh.uvs!.length === vertexCount * 2) {
    let degenUv = 0, nonFiniteUv = 0; const samples: Record<string, unknown>[] = [];
    faces.forEach((f, i) => {
      if (f.state !== 'ok') return;
      const u = mesh.uvs!;
      const det = (u[2 * f.b] - u[2 * f.a]) * (u[2 * f.c + 1] - u[2 * f.a + 1]) - (u[2 * f.c] - u[2 * f.a]) * (u[2 * f.b + 1] - u[2 * f.a + 1]);
      if (!Number.isFinite(det)) { nonFiniteUv++; return; }
      if (Math.abs(det) < 1e-14) { degenUv++; if (samples.length < maxSamples) samples.push({ face: i, problem: 'degenerate-uv-triangle' }); }
    });
    add('invalid-uvs', 'warning', degenUv + nonFiniteUv, samples,
      'Re-unwrap affected faces; repair preserves UVs and never invents them silently.', false);
  }

  // Materials
  const known = options.knownMaterialIds ? new Set(options.knownMaterialIds) : null;
  const matSamples: Record<string, unknown>[] = []; let matBad = 0;
  const meshMat = mesh.materialId ?? mesh.material_id ?? null;
  if (known && meshMat !== null && !known.has(meshMat)) { matBad++; matSamples.push({ materialId: meshMat, problem: 'unknown-material' }); }
  if (options.requireMaterial && meshMat === null && !mesh.faceMaterialIds?.length) { matBad++; matSamples.push({ problem: 'missing-material' }); }
  if (mesh.faceMaterialIds?.length === triCount) {
    mesh.faceMaterialIds.forEach((m, i) => {
      if (m === null && options.requireMaterial) { matBad++; if (matSamples.length < maxSamples) matSamples.push({ face: i, problem: 'missing-face-material' }); }
      else if (known && m !== null && !known.has(m)) { matBad++; if (matSamples.length < maxSamples) matSamples.push({ face: i, materialId: m, problem: 'unknown-material' }); }
    });
  }
  add('invalid-materials', 'error', matBad, matSamples,
    'Assign a known material, or pass fallbackMaterialId to repair explicitly.', false);

  if (a.components.length > 1)
    add('disconnected-components', 'info', a.components.length,
      a.components.map(c => ({ component: c.index, faces: c.faces, vertices: c.vertices, surfaceArea: c.surfaceArea })),
      'Keep if intentional; splitComponents separates them, removeSmallFragments deletes debris on request.', false);

  const maxTriangles = options.maxTriangles ?? 250_000;
  if (triCount > maxTriangles)
    add('excessive-triangles', 'warning', triCount - maxTriangles,
      [{ triangles: triCount, budget: maxTriangles }],
      'Decimate upstream (interop06 grid-patch reduction covers regular patches only); repair does not decimate.', false);

  const scaleSamples: Record<string, unknown>[] = [];
  if (a.bounds) {
    const extent = a.bounds.extent, maxE = Math.max(...extent), minE = Math.min(...extent);
    if (maxE > 0 && maxE < (options.minExtent ?? 1e-4)) scaleSamples.push({ problem: 'extent-too-small', extent, hint: 'authored in mm/cm but read as metres?' });
    if (maxE > (options.maxExtent ?? 1e4)) scaleSamples.push({ problem: 'extent-too-large', extent, hint: 'authored in mm but read as metres?' });
    if (minE > 0 && maxE / minE > 1e5) scaleSamples.push({ problem: 'extreme-aspect', extent });
    if (maxE === 0 && triCount > 0) scaleSamples.push({ problem: 'zero-extent', extent });
  }
  if (mesh.transform) {
    const s = mesh.transform.scale;
    if (s.some(x => x === 0)) scaleSamples.push({ problem: 'zero-transform-scale', scale: s });
    if (s.some(x => x < 0)) scaleSamples.push({ problem: 'negative-transform-scale-mirrors-winding', scale: s });
    if (s.some(x => Number.isFinite(x) && x !== 0 && (Math.abs(x) < 1e-5 || Math.abs(x) > 1e5))) scaleSamples.push({ problem: 'extreme-transform-scale', scale: s });
  }
  add('suspicious-scale', 'warning', scaleSamples.length, scaleSamples,
    'Confirm units with the author; repair never rescales silently.', false);

  const summary: Record<Severity, number> = { error: 0, warning: 0, info: 0 };
  for (const i of issues) summary[i.severity] += i.count;
  const closed = ((a.boundary.length === 0 && a.nonManifoldEdges === 0 && a.windingConflicts === 0)
    || (a.indexed.boundaryEdges === 0 && a.indexed.nonManifoldEdges === 0 && a.indexed.windingConflicts === 0))
    && !faces.some(f => f.state !== 'ok') && triCount > 0;
  return {
    meshId,
    healthy: !issues.some(i => i.severity === 'error' || i.severity === 'warning'),
    stats: {
      vertices: vertexCount, triangles: triCount,
      validTriangles: faces.filter(f => f.state === 'ok').length,
      bounds: a.bounds, surfaceArea: a.surfaceArea, signedVolume: a.signedVolume,
      closedOrientedManifold: closed,
      boundaryEdges: a.boundary.length, nonManifoldEdges: a.nonManifoldEdges,
      windingConflicts: a.windingConflicts,
      components: a.components, holes: a.holes,
      eulerCharacteristic: triCount ? a.canonicalVertices - a.edges.size + faces.filter(f => f.state === 'ok').length : null,
      topology: {
        indexed: a.indexed,
        geometric: { boundaryEdges: a.boundary.length, nonManifoldEdges: a.nonManifoldEdges, windingConflicts: a.windingConflicts },
      },
    },
    issues, summary,
  };
}

export function formatReport(report: MeshReport): string {
  const s = report.stats;
  const lines = [
    `${report.meshId}: ${s.vertices} verts, ${s.triangles} tris (${s.validTriangles} valid), ` +
    `${s.components.length} component(s), area ${s.surfaceArea.toFixed(4)} m², ` +
    `closed-manifold=${s.closedOrientedManifold}, healthy=${report.healthy}`,
  ];
  for (const i of report.issues)
    lines.push(`  [${i.severity}] ${i.category} x${i.count} — ${i.recommendedRepair} (safe-auto=${i.safeAutoRepair})`);
  if (!report.issues.length) lines.push('  no issues');
  return lines.join('\n');
}

export type RepairOptions = DiagnoseOptions & {
  /** conservative (default): merge compatible duplicates, drop
   *  invalid/degenerate/duplicate faces, drop unused verts, fix winding,
   *  recalc normals only if missing/invalid. advanced additionally:
   *  fill small holes by default and use a larger hole budget.
   *  Explicit options always win over the mode default. */
  mode?: 'conservative' | 'advanced';
  mergeDuplicateVertices?: boolean;
  /** Merge even across UV/normal seams (destroys the seam). Advanced only
   *  in effect: ignored with a warning in conservative mode. */
  forceMergeSeams?: boolean;
  removeDuplicateFaces?: boolean;
  removeDegenerateFaces?: boolean;
  removeInvalidFaces?: boolean;
  removeUnusedVertices?: boolean;
  fixWinding?: boolean;
  fillSmallHoles?: boolean;
  /** Max boundary-loop edges eligible for filling. Default 12 / 24 advanced. */
  maxHoleEdges?: number;
  /** Max out-of-plane deviation as a fraction of hole perimeter. Default
   *  0.25: curved-surface holes (a missing patch on a sphere) are rarely
   *  planar; the centroid fan is still validated triangle by triangle and
   *  non-planar fills are warned about. Tighten for planar-only fills. */
  holePlanarityTolerance?: number;
  allowMixedMaterialHoleFill?: boolean;
  recalculateNormals?: 'never' | 'if-invalid' | 'always';
  /** smooth: angle-weighted, split where dihedral > creaseAngle (default
   *  60°) or across hard edges/material boundaries. flat: per-face. */
  normalMode?: 'smooth' | 'flat';
  creaseAngleDegrees?: number;
  /** Only on explicit request; never a mode default. Keeps the largest
   *  component always. */
  removeSmallFragments?: { minFaces?: number; minAreaRatio?: number };
  splitComponents?: boolean;
  generateMissingUVs?: boolean;
  fallbackMaterialId?: string;
};

export type ChangeSummary = {
  verticesBefore: number; verticesAfter: number;
  facesBefore: number; facesAfter: number;
  mergedVertices: number; seamClustersPreserved: number;
  removedInvalidFaces: number; removedDegenerateFaces: number;
  removedDuplicateFaces: number; removedUnusedVertices: number;
  removedFragmentFaces: number; removedFragmentComponents: number;
  flippedFaces: number; windingConflictsRemaining: number;
  filledHoles: number; filledHoleFaces: number;
  normalsRecalculated: boolean; normalSplitVertices: number;
  generatedUVs: boolean; materialsReassigned: number;
  skipped: { operation: string; reason: string; count: number }[];
  warnings: string[];
};

export type RepairResult = {
  mesh: MeshOutput;
  /** Present only when splitComponents was requested. */
  components?: MeshOutput[];
  /** Output vertex -> original vertex index (-1 = created, e.g. hole centroid). */
  vertexSource: number[];
  /** Output face -> original face index (-1 = created by hole fill). */
  faceSource: number[];
  changes: ChangeSummary;
  before: MeshReport;
  after: MeshReport;
};

type WorkFace = { v: [number, number, number]; source: number; material: string | null };

export function repairMesh(input: MeshInput, options: RepairOptions = {}): RepairResult {
  const mode = options.mode ?? 'conservative';
  if (mode !== 'conservative' && mode !== 'advanced') throw new RangeError('meshrepair: mode must be conservative|advanced');
  const weldTolerance = options.weldTolerance ?? 1e-6;
  const before = diagnoseMesh(input, options);
  const warnings: string[] = [];
  const skipped: ChangeSummary['skipped'] = [];
  const skip = (operation: string, reason: string, count = 1) => { if (count > 0) skipped.push({ operation, reason, count }); };

  // Working copy. Original arrays are never touched.
  let positions = Array.from(input.positions ?? []).slice(0, Math.floor((input.positions?.length ?? 0) / 3) * 3);
  let uvs: number[] | null = input.uvs != null && input.uvs.length === (positions.length / 3) * 2 ? Array.from(input.uvs) : null;
  let normals: number[] | null = input.normals != null && input.normals.length === positions.length && positions.length > 0 ? Array.from(input.normals) : null;
  if (input.uvs != null && input.uvs.length > 0 && !uvs) warnings.push('UV array had the wrong length and was dropped (not guessed).');
  if (input.normals != null && input.normals.length > 0 && !normals) warnings.push('Normal array had the wrong length and was dropped; normals will be recalculated.');
  let vertexSource: number[] = Array.from({ length: positions.length / 3 }, (_, i) => i);
  const indices = Array.from(input.indices ?? []);
  const triCount = Math.floor(indices.length / 3);
  const faceMats = input.faceMaterialIds?.length === triCount ? input.faceMaterialIds : null;
  let faces: WorkFace[] = [];
  for (let f = 0; f < triCount; f++)
    faces.push({ v: [indices[3 * f], indices[3 * f + 1], indices[3 * f + 2]], source: f, material: faceMats ? faceMats[f] : null });
  let hardEdges: [number, number][] = (input.hardEdges ?? []).filter(([x, y]) => Number.isInteger(x) && Number.isInteger(y)).map(([x, y]) => [x, y]);

  const changes: ChangeSummary = {
    verticesBefore: positions.length / 3, verticesAfter: 0,
    facesBefore: triCount, facesAfter: 0,
    mergedVertices: 0, seamClustersPreserved: 0,
    removedInvalidFaces: 0, removedDegenerateFaces: 0, removedDuplicateFaces: 0,
    removedUnusedVertices: 0, removedFragmentFaces: 0, removedFragmentComponents: 0,
    flippedFaces: 0, windingConflictsRemaining: 0,
    filledHoles: 0, filledHoleFaces: 0,
    normalsRecalculated: false, normalSplitVertices: 0,
    generatedUVs: false, materialsReassigned: 0,
    skipped, warnings,
  };
  const on = (v: boolean | undefined, dflt: boolean) => v ?? dflt;
  const vertexCount = () => positions.length / 3;
  const pos = (i: number) => at(positions, i);
  const faceArea2 = (f: WorkFace) => len(cross(sub(pos(f.v[1]), pos(f.v[0])), sub(pos(f.v[2]), pos(f.v[0]))));

  // 1. Drop faces that cannot be interpreted at all.
  if (on(options.removeInvalidFaces, true)) {
    const keep: WorkFace[] = [];
    for (const f of faces) {
      const bad = f.v.some(i => !Number.isInteger(i) || i < 0 || i >= vertexCount() || !finite3(pos(i)));
      if (bad) changes.removedInvalidFaces++; else keep.push(f);
    }
    faces = keep;
  } else skip('remove-invalid-faces', 'disabled by caller; output may remain unexportable',
    faces.filter(f => f.v.some(i => !Number.isInteger(i) || i < 0 || i >= vertexCount())).length);

  // 2. Merge duplicate vertices within tolerance, preserving seams.
  if (on(options.mergeDuplicateVertices, true) && vertexCount() > 0) {
    const probe: MeshInput = { positions, indices: faces.flatMap(f => f.v) };
    const { dupClusters } = analyse(probe, { weldTolerance, degenerateEpsilon: 1e-12, smallHoleMaxEdges: 12 });
    const force = !!options.forceMergeSeams && mode === 'advanced';
    if (options.forceMergeSeams && mode !== 'advanced') warnings.push('forceMergeSeams ignored in conservative mode; seams preserved.');
    const remap = new Map<number, number>();
    const faceMatsOfVertex = new Map<number, Set<string | null>>();
    if (faceMats) for (const f of faces) for (const v of f.v) {
      const s = faceMatsOfVertex.get(v) ?? new Set(); s.add(f.material); faceMatsOfVertex.set(v, s);
    }
    for (const cluster of dupClusters) {
      const rep = cluster[0];
      const seam = cluster.some(v =>
        (uvs && (Math.abs(uvs[2 * v] - uvs[2 * rep]) > 1e-6 || Math.abs(uvs[2 * v + 1] - uvs[2 * rep + 1]) > 1e-6)) ||
        (normals && len(sub(at(normals, v), at(normals, rep))) > 1e-3) ||
        (faceMats && [...(faceMatsOfVertex.get(v) ?? [])].some(m => !(faceMatsOfVertex.get(rep) ?? new Set()).has(m))));
      if (seam && !force) { changes.seamClustersPreserved++; continue; }
      if (seam && force) warnings.push(`Force-merged seam cluster at vertex ${rep}; UV/normal seam destroyed.`);
      for (const v of cluster.slice(1)) { remap.set(v, rep); changes.mergedVertices++; }
    }
    if (remap.size) {
      for (const f of faces) f.v = f.v.map(v => remap.get(v) ?? v) as [number, number, number];
      hardEdges = hardEdges.map(([x, y]) => [remap.get(x) ?? x, remap.get(y) ?? y] as [number, number]).filter(([x, y]) => x !== y);
    }
  }

  // Geometric canonical vertex (position-welded) for topology decisions;
  // indexed identity is kept where seams matter (normal splitting).
  const canonicalMap = () => {
    const canon = Int32Array.from({ length: vertexCount() }, (_, i) => i);
    for (const cluster of duplicateClusters(positions, vertexCount(), weldTolerance))
      for (const v of cluster) canon[v] = cluster[0];
    return canon;
  };
  const buildEdges = (geometric = true) => {
    const canon = geometric ? canonicalMap() : null;
    const vc = Math.max(1, vertexCount());
    const map = new Map<string, { a: number; b: number; faces: number[]; dirs: number[] }>();
    faces.forEach((f, fi) => {
      const v = canon ? f.v.map(x => canon[x]) : f.v;
      for (const [s, t] of [[v[0], v[1]], [v[1], v[2]], [v[2], v[0]]] as const) {
        const k = s < t ? s + '_' + t : t + '_' + s; void vc;
        let e = map.get(k);
        if (!e) { e = { a: Math.min(s, t), b: Math.max(s, t), faces: [], dirs: [] }; map.set(k, e); }
        e.faces.push(fi); e.dirs.push(s < t ? 1 : -1);
      }
    });
    return map;
  };
  const componentsOf = () => {
    const uf = new UnionFind(Math.max(1, faces.length));
    const first = new Map<number, number>();
    const canon = canonicalMap();
    faces.forEach((f, i) => { for (const v of f.v.map(x => canon[x])) { const p = first.get(v); if (p === undefined) first.set(v, i); else uf.join(p, i); } });
    const byRoot = new Map<number, number[]>();
    faces.forEach((_, i) => { const r = uf.root(i); const l = byRoot.get(r) ?? []; l.push(i); byRoot.set(r, l); });
    return [...byRoot.values()].sort((x, y) => y.length - x.length);
  };

  // 3. Duplicate + degenerate faces (merge can create both).
  if (on(options.removeDuplicateFaces, true)) {
    // Geometric (position-welded) identity, matching diagnose: a duplicate
    // authored through seam copies is still a duplicate, even though its
    // indexed vertices differ. Material still distinguishes coplanar
    // faces that are intentionally layered per material.
    const canon = canonicalMap();
    const seen = new Set<string>(); const keep: WorkFace[] = [];
    for (const f of faces) {
      const k = f.v.map(v => canon[v]).sort((x, y) => x - y).join('_') + '|' + (faceMats ? String(f.material) : '');
      if (seen.has(k)) { changes.removedDuplicateFaces++; continue; }
      seen.add(k); keep.push(f);
    }
    faces = keep;
  }
  if (on(options.removeDegenerateFaces, true)) {
    const eps = options.degenerateEpsilon ?? 1e-12;
    const keep: WorkFace[] = [];
    for (const f of faces) {
      const [A, B, C] = f.v.map(pos);
      const maxSide2 = Math.max(dot(sub(B, A), sub(B, A)), dot(sub(C, A), sub(C, A)), dot(sub(C, B), sub(C, B)));
      if (new Set(f.v).size < 3 || faceArea2(f) <= Math.max(1e-30, maxSide2 * eps)) { changes.removedDegenerateFaces++; continue; }
      keep.push(f);
    }
    faces = keep;
  }

  // 4. Small fragments: explicit request only.
  if (options.removeSmallFragments && faces.length) {
    const { minFaces = 0, minAreaRatio = 0 } = options.removeSmallFragments;
    const comps = componentsOf();
    const totalArea = faces.reduce((n, f) => n + faceArea2(f) / 2, 0);
    const drop = new Set<number>();
    comps.forEach((comp, ci) => {
      if (ci === 0) return; // never delete the largest component
      const area = comp.reduce((n, i) => n + faceArea2(faces[i]) / 2, 0);
      if (comp.length < minFaces || (minAreaRatio > 0 && totalArea > 0 && area / totalArea < minAreaRatio)) {
        comp.forEach(i => drop.add(i));
        changes.removedFragmentComponents++;
      }
    });
    changes.removedFragmentFaces = drop.size;
    faces = faces.filter((_, i) => !drop.has(i));
  }

  // 5. Winding: parity BFS per component; closed components flipped outward.
  if (on(options.fixWinding, true) && faces.length) {
    const edges = buildEdges();
    const adjacency: { to: number; sameDir: boolean }[][] = faces.map(() => []);
    let nonManifold = 0;
    for (const e of edges.values()) {
      if (e.faces.length === 2) {
        const sameDir = e.dirs[0] === e.dirs[1];
        adjacency[e.faces[0]].push({ to: e.faces[1], sameDir });
        adjacency[e.faces[1]].push({ to: e.faces[0], sameDir });
      } else if (e.faces.length > 2) nonManifold++;
    }
    if (nonManifold) skip('fix-winding', 'non-manifold edges left unoriented (no unambiguous parity)', nonManifold);
    const boundaryFaces = new Set<number>();
    for (const e of edges.values()) if (e.faces.length !== 2) e.faces.forEach(f => boundaryFaces.add(f));
    const mark = new Int8Array(faces.length); // 1 keep, -1 flip
    for (let start = 0; start < faces.length; start++) {
      if (mark[start]) continue;
      const comp: number[] = [start]; mark[start] = 1;
      let conflicts = 0;
      for (let q = 0; q < comp.length; q++) {
        const cur = comp[q];
        for (const { to, sameDir } of adjacency[cur]) {
          const need = (mark[cur] * (sameDir ? -1 : 1)) as 1 | -1;
          if (!mark[to]) { mark[to] = need; comp.push(to); }
          else if (mark[to] !== need) conflicts++;
        }
      }
      if (conflicts) { skip('fix-winding', 'non-orientable component left as authored', conflicts); comp.forEach(i => { mark[i] = 1; }); continue; }
      const closed = !comp.some(i => boundaryFaces.has(i));
      // Anchor orientation by signed volume about the component centroid.
      // Parity alone anchors on the seed face, which may itself be the
      // flipped one (an open sphere then inverts wholesale). For closed
      // components the sign is exact; for open ones it is a heuristic that
      // only fires when |volume| is clearly non-flat, and is warned about.
      // Interior shells (rooms) should disable fixWinding.
      const verts = new Set<number>();
      for (const i of comp) for (const v of faces[i].v) verts.add(v);
      const origin: Vec3 = [0, 0, 0];
      for (const v of verts) { const q = pos(v); origin[0] += q[0] / verts.size; origin[1] += q[1] / verts.size; origin[2] += q[2] / verts.size; }
      let volume = 0, area = 0;
      for (const i of comp) {
        const [A, B, C] = faces[i].v.map(v => sub(pos(v), origin));
        volume += mark[i] * dot(A, cross(B, C)) / 6;
        area += faceArea2(faces[i]) / 2;
      }
      const flatThreshold = 1e-6 * Math.pow(area, 1.5);
      if (volume < -flatThreshold) {
        comp.forEach(i => { mark[i] = (mark[i] * -1) as 1 | -1; });
        if (!closed) warnings.push('Open component reoriented outward by signed-volume heuristic; verify interior shells manually.');
      } else if (closed && Math.abs(volume) <= flatThreshold) {
        skip('fix-winding', 'closed component with near-zero signed volume; orientation unverified');
      }
    }
    faces.forEach((f, i) => {
      if (mark[i] < 0) { f.v = [f.v[0], f.v[2], f.v[1]]; changes.flippedFaces++; }
    });
    changes.windingConflictsRemaining = [...buildEdges().values()]
      .filter(e => e.faces.length === 2 && e.dirs[0] === e.dirs[1]).length;
  }

  // 6. Fill suitable small holes (advanced default; conservative opt-in).
  if (on(options.fillSmallHoles, mode === 'advanced') && faces.length) {
    const maxHoleEdges = options.maxHoleEdges ?? (mode === 'advanced' ? 24 : 12);
    const planarity = options.holePlanarityTolerance ?? 0.25;
    const probe: MeshInput = { positions, indices: faces.flatMap(f => f.v) };
    const { holes, boundary } = analyse(probe, { weldTolerance, degenerateEpsilon: 1e-12, smallHoleMaxEdges: maxHoleEdges });
    const boundaryFaceOf = new Map<string, number>();
    for (const b of boundary) boundaryFaceOf.set(b.from + '>' + b.to, b.face);
    // Seam-aware fill (QA1 defect 1): hole loops are canonical
    // (position-welded) vertices, and a boundary vertex routinely has
    // seam copies (hard edges, normal splits, an unused duplicate). That
    // used to skip every such hole. Instead each fan triangle reuses the
    // actual indexed endpoints of its own boundary edge, so adjacent fan
    // triangles meet at seam copies exactly like the surrounding faces.
    const canon = canonicalMap();
    const actualEdge = new Map<string, { s: number; t: number }>();
    for (const f of faces)
      for (const [sv, tv] of [[f.v[0], f.v[1]], [f.v[1], f.v[2]], [f.v[2], f.v[0]]] as const)
        actualEdge.set(canon[sv] + '>' + canon[tv], { s: sv, t: tv });
    for (const hole of holes) {
      if (!hole.closed) { skip('fill-hole', 'open boundary chain does not close into a loop'); continue; }
      if (hole.edges > maxHoleEdges) { skip('fill-hole', `loop of ${hole.edges} edges exceeds maxHoleEdges=${maxHoleEdges}`); continue; }
      if (new Set(hole.vertices).size !== hole.vertices.length) { skip('fill-hole', 'loop revisits a vertex (pinched boundary)'); continue; }
      const loop = hole.vertices;
      const cen: Vec3 = [0, 0, 0];
      for (const v of loop) { const p = pos(v); cen[0] += p[0] / loop.length; cen[1] += p[1] / loop.length; cen[2] += p[2] / loop.length; }
      // Newell normal of the loop as directed by the existing faces.
      const newell: Vec3 = [0, 0, 0];
      for (let k = 0; k < loop.length; k++) {
        const p = pos(loop[k]), q = pos(loop[(k + 1) % loop.length]);
        newell[0] += (p[1] - q[1]) * (p[2] + q[2]);
        newell[1] += (p[2] - q[2]) * (p[0] + q[0]);
        newell[2] += (p[0] - q[0]) * (p[1] + q[1]);
      }
      const nl = len(newell);
      if (nl < 1e-30) { skip('fill-hole', 'degenerate loop (zero Newell normal)'); continue; }
      const nHat: Vec3 = [newell[0] / nl, newell[1] / nl, newell[2] / nl];
      const deviation = Math.max(...loop.map(v => Math.abs(dot(sub(pos(v), cen), nHat))));
      if (deviation > planarity * Math.max(hole.perimeter, 1e-30)) {
        skip('fill-hole', `loop is not planar enough (deviation ${deviation.toExponential(2)} m vs ${(planarity * hole.perimeter).toExponential(2)} m allowed)`);
        continue;
      }
      const mats = new Set<string | null>();
      for (let k = 0; k < loop.length; k++) {
        const fi = boundaryFaceOf.get(loop[k] + '>' + loop[(k + 1) % loop.length]);
        if (fi !== undefined && faceMats) mats.add(faces[fi].material);
      }
      if (mats.size > 1 && !options.allowMixedMaterialHoleFill) {
        skip('fill-hole', 'loop crosses a material boundary; fill material would be a guess');
        continue;
      }
      // Validate the fan before committing: every fan triangle must face
      // opposite the boundary loop direction (i.e. outward through the hole).
      let fanOk = true;
      for (let k = 0; k < loop.length; k++) {
        const b = pos(loop[k]), a2 = pos(loop[(k + 1) % loop.length]);
        const triN = cross(sub(b, cen), sub(a2, cen));
        if (len(triN) < 1e-30 || dot(triN, nHat) <= 0) { fanOk = false; break; }
      }
      if (!fanOk) {
        // Ear-clipping fallback: project the loop onto its Newell plane
        // and clip ears (n <= maxHoleEdges, so O(n^3) is trivial). Fill
        // triangles traverse boundary edges reversed, like the fan.
        const helper: Vec3 = Math.abs(nHat[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
        const uRaw = cross(helper, nHat), uLen = len(uRaw);
        const uHat: Vec3 = [uRaw[0] / uLen, uRaw[1] / uLen, uRaw[2] / uLen];
        const vHat = cross(nHat, uHat);
        const pts = loop.map(v => {
          const d = sub(pos(v), cen);
          return [dot(d, uHat), dot(d, vHat)] as [number, number];
        });
        let signedArea = 0;
        for (let k = 0; k < pts.length; k++) {
          const [x1, y1] = pts[k], [x2, y2] = pts[(k + 1) % pts.length];
          signedArea += x1 * y2 - x2 * y1;
        }
        const orient = Math.sign(signedArea);
        const cross2 = (a: [number, number], b: [number, number], c: [number, number]) =>
          (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        const inTri = (p: [number, number], a: [number, number], b: [number, number], c: [number, number]) => {
          const d1 = cross2(a, b, p), d2 = cross2(b, c, p), d3 = cross2(c, a, p);
          const neg = d1 < -1e-15 || d2 < -1e-15 || d3 < -1e-15;
          const posSide = d1 > 1e-15 || d2 > 1e-15 || d3 > 1e-15;
          return !(neg && posSide);
        };
        const remaining = loop.map((_, i) => i);
        const earTris: [number, number, number][] = [];
        let guard = 0;
        while (remaining.length > 3 && guard++ <= loop.length * loop.length) {
          let clipped = false;
          for (let k = 0; k < remaining.length; k++) {
            const prev = remaining[(k + remaining.length - 1) % remaining.length];
            const cur = remaining[k];
            const next = remaining[(k + 1) % remaining.length];
            if (cross2(pts[prev], pts[cur], pts[next]) * orient <= 1e-15) continue;
            const blocked = remaining.some(i => i !== prev && i !== cur && i !== next &&
              inTri(pts[i], pts[prev], pts[cur], pts[next]));
            if (blocked) continue;
            earTris.push([loop[prev], loop[next], loop[cur]]);
            remaining.splice(k, 1);
            clipped = true;
            break;
          }
          if (!clipped) break;
        }
        if (remaining.length === 3) {
          const [a, b, c] = remaining;
          earTris.push([loop[a], loop[c], loop[b]]);
          remaining.length = 0;
        }
        if (remaining.length || earTris.length !== loop.length - 2) {
          skip('fill-hole', 'centroid fan would fold and ear clipping failed (self-intersecting loop)');
          continue;
        }
        const matsEar = new Set<string | null>();
        for (let k = 0; k < loop.length; k++) {
          const fi = boundaryFaceOf.get(loop[k] + '>' + loop[(k + 1) % loop.length]);
          if (fi !== undefined && faceMats) matsEar.add(faces[fi].material);
        }
        const earMaterial = matsEar.size === 1 ? [...matsEar][0] : null;
        for (const tri of earTris) {
          faces.push({ v: tri, source: -1, material: earMaterial });
          changes.filledHoleFaces++;
        }
        changes.filledHoles++;
        warnings.push('Filled a hole by ear clipping (centroid fan would fold); patch is approximate, not surface reconstruction.');
        continue;
      }
      const centreIndex = vertexCount();
      positions.push(...cen);
      vertexSource.push(-1);
      const fanEdges: { s: number; t: number }[] = [];
      let fanEdgesOk = true;
      for (let k = 0; k < loop.length; k++) {
        const e = actualEdge.get(loop[k] + '>' + loop[(k + 1) % loop.length]);
        if (!e) { fanEdgesOk = false; break; }
        fanEdges.push(e);
      }
      if (!fanEdgesOk) { skip('fill-hole', 'boundary edge has no indexed face to anchor the fill to'); continue; }
      if (uvs) {
        let u = 0, v2 = 0;
        for (const e of fanEdges) { u += uvs[2 * e.s] / fanEdges.length; v2 += uvs[2 * e.s + 1] / fanEdges.length; }
        uvs.push(u, v2);
      }
      if (normals) normals.push(-nHat[0], -nHat[1], -nHat[2]);
      const material = mats.size === 1 ? [...mats][0] : (faceMats ? null : null);
      for (const e of fanEdges) {
        faces.push({ v: [centreIndex, e.t, e.s], source: -1, material });
        changes.filledHoleFaces++;
      }
      changes.filledHoles++;
      if (deviation > 0.05 * Math.max(hole.perimeter, 1e-30))
        warnings.push(`Filled a non-planar hole loop (deviation ${deviation.toExponential(2)} m); the centroid fan patch is approximate, not surface reconstruction.`);
    }
  }

  // 7. Compact unused vertices.
  const compact = (keepFaces: WorkFace[]) => {
    const remap = new Map<number, number>();
    const outPos: number[] = [], outUv: number[] | null = uvs ? [] : null,
      outN: number[] | null = normals ? [] : null, outSource: number[] = [];
    const outFaces = keepFaces.map(f => ({
      ...f,
      v: f.v.map(v => {
        let n = remap.get(v);
        if (n === undefined) {
          n = remap.size; remap.set(v, n);
          outPos.push(...pos(v)); outSource.push(vertexSource[v]);
          if (uvs) outUv!.push(uvs[2 * v], uvs[2 * v + 1]);
          if (normals) outN!.push(normals[3 * v], normals[3 * v + 1], normals[3 * v + 2]);
        }
        return n;
      }) as [number, number, number],
    }));
    return { positions: outPos, uvs: outUv, normals: outN, faces: outFaces, vertexSource: outSource, remap };
  };
  if (on(options.removeUnusedVertices, true)) {
    const beforeVerts = vertexCount();
    const c = compact(faces);
    changes.removedUnusedVertices = beforeVerts - c.positions.length / 3;
    positions = c.positions; uvs = c.uvs; normals = c.normals; faces = c.faces; vertexSource = c.vertexSource;
    hardEdges = hardEdges
      .map(([x, y]) => [c.remap.get(x), c.remap.get(y)] as const)
      .filter(([x, y]) => x !== undefined && y !== undefined && x !== y)
      .map(([x, y]) => [x!, y!] as [number, number]);
  }

  // 8. Normals.
  const normalsInvalid = () => {
    if (!normals || normals.length !== positions.length) return true;
    for (let i = 0; i < vertexCount(); i++) {
      const n = at(normals, i);
      if (!finite3(n) || Math.abs(len(n) - 1) > 0.01) return true;
    }
    return before.issues.some(i => i.category === 'invalid-normals') && changes.flippedFaces === 0
      ? true : changes.flippedFaces > 0;
  };
  const recalcMode = options.recalculateNormals ?? 'if-invalid';
  if (faces.length && recalcMode !== 'never' && (recalcMode === 'always' || normalsInvalid())) {
    changes.normalsRecalculated = true;
    const creaseCos = Math.cos(((options.creaseAngleDegrees ?? 60) * Math.PI) / 180);
    const flat = options.normalMode === 'flat';
    const hard = new Set(hardEdges.map(([x, y]) => edgeKey(x, y)));
    const cornerUF = new UnionFind(faces.length * 3);
    if (!flat) {
      const edges = buildEdges(false); // indexed: never smooth across a UV seam
      const faceNormal = faces.map(f => {
        const n = cross(sub(pos(f.v[1]), pos(f.v[0])), sub(pos(f.v[2]), pos(f.v[0])));
        const l = len(n); return l > 0 ? [n[0] / l, n[1] / l, n[2] / l] as Vec3 : [0, 0, 0] as Vec3;
      });
      for (const e of edges.values()) {
        if (e.faces.length !== 2 || hard.has(edgeKey(e.a, e.b))) continue;
        const [f1, f2] = e.faces;
        if (faceMats && faces[f1].material !== faces[f2].material) continue; // material boundary stays hard
        if (dot(faceNormal[f1], faceNormal[f2]) < creaseCos) continue;
        for (const v of [e.a, e.b]) {
          cornerUF.join(3 * f1 + faces[f1].v.indexOf(v), 3 * f2 + faces[f2].v.indexOf(v));
        }
      }
    }
    const groupIndex = new Map<number, number>();
    const outPos: number[] = [], outUv: number[] | null = uvs ? [] : null, outSource: number[] = [];
    const sums: Vec3[] = [];
    const newFaces: WorkFace[] = faces.map((f, fi) => {
      const [A, B, C] = f.v.map(pos);
      const n = cross(sub(B, A), sub(C, A)), area2 = len(n);
      const angles = [
        Math.atan2(area2, dot(sub(B, A), sub(C, A))),
        Math.atan2(area2, dot(sub(A, B), sub(C, B))),
        Math.atan2(area2, dot(sub(A, C), sub(B, C))),
      ];
      return {
        ...f,
        v: f.v.map((v, k) => {
          const root = cornerUF.root(3 * fi + k);
          let idx = groupIndex.get(root);
          if (idx === undefined) {
            idx = groupIndex.size; groupIndex.set(root, idx);
            outPos.push(...pos(v)); outSource.push(vertexSource[v]);
            if (uvs) outUv!.push(uvs[2 * v], uvs[2 * v + 1]);
            sums.push([0, 0, 0]);
          }
          if (area2 > 0) for (let d = 0; d < 3; d++) sums[idx][d] += (n[d] / area2) * angles[k];
          return idx;
        }) as [number, number, number],
      };
    });
    changes.normalSplitVertices = outPos.length / 3 - vertexCount();
    const firstSplitOf = new Map<number, number>();
    outSource.forEach((s, i) => { if (!firstSplitOf.has(s)) firstSplitOf.set(s, i); });
    if (hardEdges.length && changes.normalSplitVertices > 0)
      warnings.push('Hard edges were baked into split normals; hardEdges remapped to the first split instance of each endpoint.');
    hardEdges = hardEdges
      .map(([x, y]) => [firstSplitOf.get(vertexSource[x]), firstSplitOf.get(vertexSource[y])] as const)
      .filter(([x, y]) => x !== undefined && y !== undefined && x !== y)
      .map(([x, y]) => [x!, y!] as [number, number]);
    positions = outPos; uvs = outUv; vertexSource = outSource; faces = newFaces;
    normals = sums.flatMap(s => {
      const l = len(s);
      return l > 1e-30 ? [s[0] / l, s[1] / l, s[2] / l] : [0, 1, 0];
    });
  }

  // 9. Optional planar UV generation (explicit only, clearly labelled).
  if (options.generateMissingUVs && !uvs && vertexCount() > 0) {
    const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < vertexCount(); i++) { const p = pos(i); for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], p[k]); max[k] = Math.max(max[k], p[k]); } }
    const extent = sub(max, min);
    const axes = [0, 1, 2].sort((x, y) => extent[y] - extent[x]);
    uvs = [];
    for (let i = 0; i < vertexCount(); i++) {
      const p = pos(i);
      uvs.push(extent[axes[0]] ? (p[axes[0]] - min[axes[0]]) / extent[axes[0]] : 0,
               extent[axes[1]] ? (p[axes[1]] - min[axes[1]]) / extent[axes[1]] : 0);
    }
    changes.generatedUVs = true;
    warnings.push('UVs are a planar projection, not an unwrap; texture density/seams are not production quality.');
  }

  // 10. Material fallback (explicit only).
  let materialId = input.materialId ?? input.material_id ?? null;
  if (options.fallbackMaterialId) {
    const known = options.knownMaterialIds ? new Set(options.knownMaterialIds) : null;
    if (materialId === null || (known && !known.has(materialId))) { materialId = options.fallbackMaterialId; changes.materialsReassigned++; }
    if (faceMats) for (const f of faces) {
      if (f.material === null || (known && !known.has(f.material))) { f.material = options.fallbackMaterialId; changes.materialsReassigned++; }
    }
  }

  changes.verticesAfter = vertexCount();
  changes.facesAfter = faces.length;

  const assemble = (useFaces: WorkFace[], suffix = ''): { mesh: MeshOutput; vertexSource: number[]; faceSource: number[] } => {
    const c = compact(useFaces);
    const mesh: MeshOutput = {
      ...(input.id ? { id: input.id + suffix } : {}),
      ...(input.name ? { name: input.name + suffix } : {}),
      positions: c.positions,
      indices: c.faces.flatMap(f => f.v),
      ...(c.normals ? { normals: c.normals } : {}),
      ...(c.uvs ? { uvs: c.uvs } : {}),
      ...(materialId !== null || input.materialId !== undefined || input.material_id !== undefined ? { materialId } : {}),
      ...(faceMats ? { faceMaterialIds: c.faces.map(f => f.material) } : {}),
      ...(input.transform !== undefined ? { transform: input.transform ? structuredClone(input.transform) : null } : {}),
      ...(input.metadata ? { metadata: structuredClone(input.metadata) } : {}),
    };
    if (!suffix && hardEdges.length) mesh.hardEdges = hardEdges
      .map(([x, y]) => [c.remap.get(x), c.remap.get(y)] as const)
      .filter(([x, y]) => x !== undefined && y !== undefined && x !== y)
      .map(([x, y]) => [x!, y!] as [number, number]);
    return { mesh, vertexSource: c.vertexSource, faceSource: c.faces.map(f => f.source) };
  };

  const main = assemble(faces);
  const after = diagnoseMesh(main.mesh, options);
  const remainingErrors = after.issues.filter(i => i.severity === 'error');
  const nmRemnant = before.stats.topology.indexed.nonManifoldEdges > 0 && after.stats.topology.geometric.nonManifoldEdges > 0;
  if (remainingErrors.length || nmRemnant)
    warnings.push('Repair is partial: remaining ' + [
      ...remainingErrors.map(i => `${i.category} x${i.count}`),
      ...(nmRemnant && !remainingErrors.some(i => i.category === 'non-manifold-edges')
        ? [`non-manifold-edges x${after.stats.topology.geometric.nonManifoldEdges} (geometric; normal splitting hid it from the indexed view)`] : []),
    ].join(', ') + '.');

  const result: RepairResult = {
    mesh: main.mesh, vertexSource: main.vertexSource, faceSource: main.faceSource,
    changes, before, after,
  };
  if (options.splitComponents) {
    result.components = componentsOf().map((comp, i) =>
      assemble(comp.map(fi => faces[fi]), `#component-${i}`).mesh);
  }
  return result;
}

/** Scene-level diagnosis over the native Scene shape (app/contracts).
 *  Material references and object transforms are checked where they live:
 *  on objects, not meshes. A mesh shared by objects with different
 *  materials is reported, not silently resolved. */
export type SceneReport = {
  meshes: MeshReport[];
  sceneIssues: Issue[];
  summary: Record<Severity, number>;
  totals: { meshes: number; objects: number; vertices: number; triangles: number };
};

export function diagnoseScene(scene: Scene, options: DiagnoseOptions = {}): SceneReport {
  const known = scene.materials.map(m => m.id);
  const sceneIssues: Issue[] = [];
  const meshIds = new Set(scene.meshes.map(m => m.id));
  for (const o of scene.objects) {
    if (o.mesh_id && !meshIds.has(o.mesh_id))
      sceneIssues.push({
        meshId: o.id, severity: 'error', category: 'invalid-materials', count: 1,
        samples: [{ object: o.id, mesh_id: o.mesh_id, problem: 'missing-mesh' }],
        recommendedRepair: 'Restore the mesh or remove the object reference.', safeAutoRepair: false,
        exportImpact: IMPACT['invalid-materials'][0], renderImpact: IMPACT['invalid-materials'][1],
      });
    if (o.material_id && !known.includes(o.material_id))
      sceneIssues.push({
        meshId: o.id, severity: 'error', category: 'invalid-materials', count: 1,
        samples: [{ object: o.id, material_id: o.material_id, problem: 'unknown-material' }],
        recommendedRepair: 'Assign a known material or pass fallbackMaterialId to repairScene.', safeAutoRepair: false,
        exportImpact: IMPACT['invalid-materials'][0], renderImpact: IMPACT['invalid-materials'][1],
      });
  }
  const meshes = scene.meshes.map(m => {
    const owners = scene.objects.filter(o => o.mesh_id === m.id);
    const mats = [...new Set(owners.map(o => o.material_id))];
    const report = diagnoseMesh({
      id: m.id, positions: m.positions, indices: m.indices,
      normals: m.normals?.length ? m.normals : null,
      uvs: m.uvs?.length ? m.uvs : null,
      materialId: mats.length === 1 ? mats[0] : null,
      transform: owners.length === 1 ? owners[0].transform : null,
    }, { ...options, knownMaterialIds: options.knownMaterialIds ?? known });
    if (mats.length > 1)
      report.issues.push({
        meshId: m.id, severity: 'info', category: 'invalid-materials', count: mats.length,
        samples: [{ materials: mats, objects: owners.map(o => o.id), problem: 'shared-mesh-multiple-materials' }],
        recommendedRepair: 'Intentional instancing is fine; per-face material repair is not applied to shared meshes.',
        safeAutoRepair: false,
        exportImpact: 'Exporter emits one primitive per material slot.', renderImpact: 'Renders per-object material.',
      });
    return report;
  });
  const summary: Record<Severity, number> = { error: 0, warning: 0, info: 0 };
  for (const r of meshes) for (const k of ['error', 'warning', 'info'] as const) summary[k] += r.summary[k];
  for (const i of sceneIssues) summary[i.severity] += i.count;
  return {
    meshes, sceneIssues, summary,
    totals: {
      meshes: scene.meshes.length, objects: scene.objects.length,
      vertices: meshes.reduce((n, r) => n + r.stats.vertices, 0),
      triangles: meshes.reduce((n, r) => n + r.stats.triangles, 0),
    },
  };
}

/** Repair every mesh in a scene copy. Objects, materials, transforms,
 *  hierarchy and ids are preserved exactly; only mesh buffers change.
 *  splitComponents is refused here (it would require inventing objects);
 *  use repairMesh per mesh for that. Original scene is not mutated. */
export function repairScene(scene: Scene, options: RepairOptions = {}) {
  if (options.splitComponents) throw new RangeError('meshrepair: splitComponents is per-mesh only; repairScene preserves object identity');
  const known = scene.materials.map(m => m.id);
  const results = new Map<string, RepairResult>();
  const next: Scene = structuredClone(scene);
  for (const m of next.meshes) {
    const owners = scene.objects.filter(o => o.mesh_id === m.id);
    const result = repairMesh({
      id: m.id, positions: m.positions, indices: m.indices,
      normals: m.normals?.length ? m.normals : null,
      uvs: m.uvs?.length ? m.uvs : null,
      materialId: owners.length === 1 ? owners[0].material_id : null,
      transform: owners.length === 1 ? owners[0].transform : null,
    }, { ...options, knownMaterialIds: options.knownMaterialIds ?? known });
    results.set(m.id, result);
    m.positions = result.mesh.positions;
    m.indices = result.mesh.indices;
    m.normals = result.mesh.normals ?? [];
    m.uvs = result.mesh.uvs ?? [];
  }
  if (options.fallbackMaterialId) {
    for (const o of next.objects)
      if (o.material_id && !known.includes(o.material_id)) o.material_id = options.fallbackMaterialId;
  }
  return { scene: next, results, before: diagnoseScene(scene, options), after: diagnoseScene(next, options) };
}
