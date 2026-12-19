/**
 * meshboolean — general triangle-mesh booleans (alpha.5).
 *
 * Union / intersection / difference for arbitrary closed, oriented,
 * manifold triangle meshes (convex or concave, faceted spheres/cylinders,
 * coplanar contact), beyond the native axis-aligned box CSG
 * (`apply_boolean`, which stays the fast editable route for box cutters)
 * and the sampled field CSG in geometry04/field.ts (approximate surface).
 *
 * Method, implemented here from first principles (no third-party code):
 *   1. Validate each operand: finite coordinates, in-range indices, no
 *      degenerate/duplicate faces, every undirected edge shared by exactly
 *      two oppositely-wound triangles (after geometric vertex welding, so
 *      seam-split vertices are fine), positive signed volume.
 *   2. Broadphase: AABB tree over operand B; every candidate triangle pair
 *      gets an exact triangle/triangle intersection test (edge piercing +
 *      coplanar overlap). The intersecting-pair count is reported.
 *   3. If no triangles intersect, classify by containment (ray-cast parity
 *      of one referenced vertex per connected surface shell against the other solid) and return
 *      the exact operand geometry — disjoint/contained cases never go
 *      through clipping, so their volume is bit-exact.
 *   4. Otherwise split every triangle by its intersection segments
 *      (recursive half-plane splitting; coplanar overlaps split by the
 *      other triangle's clipped edges), so each piece lies entirely
 *      inside, outside, or coincident with the other solid. Classify
 *      pieces by result-solid membership on both sides of the piece
 *      (ray-parity against an AABB tree, offset along the piece normal):
 *      keep, flip (difference cavity walls), or drop. Coincident shared
 *      faces are kept only from operand A, so they appear exactly once.
 *      A scale-relative epsilon makes coplanar faces classify as
 *      coplanar instead of jittering.
 *   5. Triangulate (split pieces of a triangle stay convex), weld
 *      vertices, cancel coincident opposite-wound duplicate faces, stitch
 *      T-junctions (a vertex lying in the middle of another triangle's
 *      edge splits that triangle), drop isolated vertices.
 *   6. Validate the result as a closed oriented manifold with
 *      non-negative volume. A result that fails is a structured error,
 *      never a silently broken mesh (unless requireWatertight:false).
 *
 * Limits, stated plainly:
 *   - Operands must already be watertight solids; open/non-manifold input
 *     is rejected with a structured error (run meshrepair first).
 *   - Self-intersecting operands are not detected; results are undefined.
 *   - UVs/normals/materials are not carried through (positions+indices
 *     only); coincident-face attributes would need a policy decision.
 *   - Near-degenerate configurations closer than ~1e-9 of the combined
 *     bounding-box diagonal may classify as coplanar/touching.
 *   - Empty results (disjoint intersection, A-A, ...) are valid and
 *     returned as an empty mesh with volume 0, not an error.
 *
 * Units are metres, Y up, CCW front faces (repo convention).
 */

export type Vec3 = [number, number, number];
export type BooleanOperation = 'union' | 'intersection' | 'difference';

export interface BooleanMeshInput {
  name?: string;
  positions: ArrayLike<number>;
  indices: ArrayLike<number>;
}

export interface BooleanOptions {
  /** Plane-classification epsilon as a fraction of the combined bbox
   *  diagonal. Default 1e-9, maximum 0.001 (MAX_EPSILON_SCALE). Larger
   *  values treat near-coplanar faces as coplanar more aggressively. */
  epsilonScale?: number;
  /** Per-operand triangle cap. Default 250_000. */
  maxTriangles?: number;
  /** Default true: a non-watertight result throws NON_WATERTIGHT_RESULT.
   *  False returns it with validation.watertight=false for inspection. */
  requireWatertight?: boolean;
}

export interface MeshValidation {
  watertight: boolean;
  /** Undirected edges not shared by exactly two triangles. */
  boundaryOrNonManifoldEdges: number;
  /** Directed edges whose opposite twin is missing/duplicated. */
  windingConflicts: number;
  degenerateTriangles: number;
  components: number;
  eulerCharacteristic: number;
  signedVolume: number;
  surfaceArea: number;
}

export interface BooleanResult {
  mesh: { name: string; positions: number[]; indices: number[] };
  operation: BooleanOperation;
  stats: {
    method: 'containment' | 'arrangement';
    aTriangles: number;
    bTriangles: number;
    aVolume: number;
    bVolume: number;
    /** Triangle pairs whose AABBs overlapped (broadphase candidates). */
    candidatePairs: number;
    /** Candidate pairs that genuinely intersect/touch. */
    intersectingPairs: number;
    outputTriangles: number;
    outputVertices: number;
    outputVolume: number;
    outputSurfaceArea: number;
    /** T-junction splits applied while stitching the clipped output. */
    tJunctionSplits: number;
    epsilon: number;
  };
  validation: MeshValidation;
  warnings: string[];
}

export type BooleanErrorCode =
  | 'INVALID_OPERATION' | 'INVALID_OPTIONS' | 'INVALID_MESH' | 'NON_FINITE' | 'INDEX_OUT_OF_RANGE'
  | 'DEGENERATE_TRIANGLE' | 'DUPLICATE_FACE' | 'NOT_WATERTIGHT'
  | 'INVERTED_WINDING' | 'ZERO_VOLUME' | 'TOO_MANY_TRIANGLES'
  | 'NON_WATERTIGHT_RESULT' | 'NUMERICAL_FAILURE';

export class BooleanError extends Error {
  readonly code: BooleanErrorCode;
  readonly details: Record<string, unknown>;
  constructor(code: BooleanErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = 'BooleanError';
    this.code = code;
    this.details = details;
  }
}

// ---------------------------------------------------------------- vectors
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
const lerp = (a: Vec3, b: Vec3, t: number): Vec3 =>
  [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

type Tri = [number, number, number];

interface Solid {
  name: string;
  /** Welded vertices. */
  verts: Vec3[];
  tris: Tri[];
  /** Edge-connected shell id for each face (from the input manifold audit). */
  shellIds: number[];
  validation: MeshValidation;
  volume: number;
  area: number;
  min: Vec3;
  max: Vec3;
  diag: number;
}

/** Grid weld: merge points within tol (checking neighbour cells so points
 *  straddling a cell boundary still merge). Returns welded points + remap. */
function weldPoints(points: Vec3[], tol: number): { verts: Vec3[]; remap: number[] } {
  const verts: Vec3[] = [];
  const remap = new Array<number>(points.length);
  const cell = tol > 0 ? tol : 1;
  const grid = new Map<number, number[]>();
  // Hashed cell key: collisions merely merge buckets (the exact distance
  // check below still decides), avoiding string keys in the hot path.
  const key = (x: number, y: number, z: number) =>
    (Math.imul(x, 0x8da6b343) ^ Math.imul(y, 0xd8163841) ^ Math.imul(z, 0xcb1ab31f)) | 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    const cx = Math.floor(p[0] / cell), cy = Math.floor(p[1] / cell), cz = Math.floor(p[2] / cell);
    let found = -1;
    outer: for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      const bucket = grid.get(key(cx + dx, cy + dy, cz + dz));
      if (!bucket) continue;
      for (const j of bucket) {
        const q = verts[j]!;
        if (Math.abs(q[0] - p[0]) <= tol && Math.abs(q[1] - p[1]) <= tol && Math.abs(q[2] - p[2]) <= tol &&
            len(sub(q, p)) <= tol) { found = j; break outer; }
      }
    }
    if (found < 0) {
      found = verts.length;
      verts.push([...p] as Vec3);
      const k = key(cx, cy, cz);
      const bucket = grid.get(k);
      if (bucket) bucket.push(found); else grid.set(k, [found]);
    }
    remap[i] = found;
  }
  return { verts, remap };
}

function triNormalArea2(a: Vec3, b: Vec3, c: Vec3): { n: Vec3; area2: number } {
  const n = cross(sub(b, a), sub(c, a));
  return { n, area2: len(n) };
}

export function signedVolume(positions: ArrayLike<number>, indices: ArrayLike<number>): number {
  let v = 0;
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const a = indices[i]! * 3, b = indices[i + 1]! * 3, c = indices[i + 2]! * 3;
    const ax = positions[a]!, ay = positions[a + 1]!, az = positions[a + 2]!;
    const bx = positions[b]!, by = positions[b + 1]!, bz = positions[b + 2]!;
    const cx = positions[c]!, cy = positions[c + 1]!, cz = positions[c + 2]!;
    v += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
  }
  return v / 6;
}

/** Validate + weld one operand into a Solid, or throw a structured error. */
function prepare(input: BooleanMeshInput, label: string, maxTriangles: number): Solid {
  const fail = (code: BooleanErrorCode, msg: string, details: Record<string, unknown> = {}): never => {
    throw new BooleanError(code, `${label}: ${msg}`, { operand: label, ...details });
  };
  if (!input || !input.positions || !input.indices)
    fail('INVALID_MESH', 'mesh requires positions and indices arrays');
  const pos = input.positions, idx = input.indices;
  if (pos.length % 3 !== 0) fail('INVALID_MESH', `positions length ${pos.length} is not a multiple of 3`);
  if (idx.length % 3 !== 0) fail('INVALID_MESH', `indices length ${idx.length} is not a multiple of 3`);
  const vCount = pos.length / 3, tCount = idx.length / 3;
  if (tCount < 4) fail('INVALID_MESH', `a closed solid needs at least 4 triangles, got ${tCount}`);
  if (tCount > maxTriangles)
    fail('TOO_MANY_TRIANGLES', `${tCount} triangles exceeds the ${maxTriangles} cap`, { triangles: tCount, maxTriangles });
  const points: Vec3[] = new Array(vCount);
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < vCount; i++) {
    const p: Vec3 = [pos[i * 3]!, pos[i * 3 + 1]!, pos[i * 3 + 2]!];
    if (!Number.isFinite(p[0]) || !Number.isFinite(p[1]) || !Number.isFinite(p[2]))
      fail('NON_FINITE', `vertex ${i} is not finite`, { vertex: i });
    points[i] = p;
    for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k]!, p[k]!); max[k] = Math.max(max[k]!, p[k]!); }
  }
  const diag = len(sub(max, min));
  if (!(diag > 0)) fail('ZERO_VOLUME', 'all vertices coincide');
  for (let i = 0; i < idx.length; i++) {
    const j = idx[i]!;
    if (!Number.isInteger(j) || j < 0 || j >= vCount)
      fail('INDEX_OUT_OF_RANGE', `index ${j} at position ${i} is outside 0..${vCount - 1}`, { position: i, index: j });
  }
  // Geometric weld so seam-split vertices (24-vertex box) count as one.
  const { verts, remap } = weldPoints(points, diag * 1e-9);
  const tris: Tri[] = [];
  const seenFaces = new Set<string>();
  let area = 0;
  for (let t = 0; t < tCount; t++) {
    const tri: Tri = [remap[idx[t * 3]!]!, remap[idx[t * 3 + 1]!]!, remap[idx[t * 3 + 2]!]!];
    if (tri[0] === tri[1] || tri[1] === tri[2] || tri[2] === tri[0])
      fail('DEGENERATE_TRIANGLE', `triangle ${t} collapses after vertex welding`, { triangle: t });
    const { area2 } = triNormalArea2(verts[tri[0]]!, verts[tri[1]]!, verts[tri[2]]!);
    if (!(area2 > diag * diag * 1e-14))
      fail('DEGENERATE_TRIANGLE', `triangle ${t} has near-zero area`, { triangle: t });
    area += area2 / 2;
    const key = [...tri].sort((x, y) => x - y).join(',');
    if (seenFaces.has(key)) fail('DUPLICATE_FACE', `triangle ${t} duplicates an earlier face`, { triangle: t });
    seenFaces.add(key);
    tris.push(tri);
  }
  const shellIds: number[] = [];
  const check = checkManifold(verts, tris, shellIds);
  if (check.boundaryOrNonManifoldEdges > 0 || check.windingConflicts > 0)
    fail('NOT_WATERTIGHT',
      `not a closed oriented manifold (${check.boundaryOrNonManifoldEdges} boundary/non-manifold edges, ` +
      `${check.windingConflicts} winding conflicts); run geometry.repair first`,
      { ...check });
  let volume = 0;
  for (const [ia, ib, ic] of tris)
    volume += dot(verts[ia]!, cross(verts[ib]!, verts[ic]!)) / 6;
  if (volume < -diag * diag * diag * 1e-12)
    fail('INVERTED_WINDING', `signed volume ${volume} is negative; faces wind inward (flip the winding)`,
      { signedVolume: volume });
  if (!(volume > diag * diag * diag * 1e-12))
    fail('ZERO_VOLUME', `signed volume ${volume} is effectively zero`, { signedVolume: volume });
  return { name: input.name ?? label, verts, tris, shellIds, validation: check, volume, area, min, max, diag };
}

/** Edge-manifold audit shared by input validation and output validation. */
function checkManifold(verts: Vec3[], tris: Tri[], shellIds?: number[]): MeshValidation {
  const stride = Math.max(verts.length, 1);
  const undirected = new Map<number, number>();
  const directed = new Map<number, number>();
  let degenerate = 0, volume = 0, area = 0;
  const used = new Set<number>();
  for (const [a, b, c] of tris) {
    used.add(a); used.add(b); used.add(c);
    if (a === b || b === c || c === a) { degenerate++; continue; }
    const { area2 } = triNormalArea2(verts[a]!, verts[b]!, verts[c]!);
    if (!(area2 > 0)) degenerate++;
    area += area2 / 2;
    volume += dot(verts[a]!, cross(verts[b]!, verts[c]!)) / 6;
    for (const [u, v] of [[a, b], [b, c], [c, a]] as const) {
      const uk = u < v ? u * stride + v : v * stride + u;
      undirected.set(uk, (undirected.get(uk) ?? 0) + 1);
      const dk = u * stride + v;
      directed.set(dk, (directed.get(dk) ?? 0) + 1);
    }
  }
  let badEdges = 0;
  for (const count of undirected.values()) if (count !== 2) badEdges++;
  let winding = 0;
  for (const [k, count] of directed) {
    const u = Math.floor(k / stride), v = k % stride;
    if (count !== 1 || directed.get(v * stride + u) !== 1) winding++;
  }
  // Components via shared undirected edges.
  const edgeFaces = new Map<number, number[]>();
  tris.forEach(([a, b, c], t) => {
    for (const [u, v] of [[a, b], [b, c], [c, a]] as const) {
      const uk = u < v ? u * stride + v : v * stride + u;
      const list = edgeFaces.get(uk);
      if (list) list.push(t); else edgeFaces.set(uk, [t]);
    }
  });
  const parent = tris.map((_, i) => i);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x]!)));
  for (const list of edgeFaces.values())
    for (let i = 1; i < list.length; i++) parent[find(list[i]!)] = find(list[0]!);
  const roots = new Set<number>();
  for (let i = 0; i < tris.length; i++) {
    const root = find(i);
    if (shellIds) shellIds.push(root);
    roots.add(root);
  }
  const components = roots.size;
  return {
    watertight: tris.length > 0 && badEdges === 0 && winding === 0 && degenerate === 0,
    boundaryOrNonManifoldEdges: badEdges,
    windingConflicts: winding,
    degenerateTriangles: degenerate,
    components,
    eulerCharacteristic: used.size - undirected.size + tris.length,
    signedVolume: volume,
    surfaceArea: area,
  };
}

// ------------------------------------------------- triangle intersection
/** Segment vs triangle (Möller–Trumbore, inclusive of boundary). */
function segmentHitsTriangle(p: Vec3, q: Vec3, a: Vec3, b: Vec3, c: Vec3, eps: number): boolean {
  const dir = sub(q, p);
  const e1 = sub(b, a), e2 = sub(c, a);
  const pv = cross(dir, e2);
  const det = dot(e1, pv);
  const scaleRef = len(dir) * len(e1) * len(e2);
  if (Math.abs(det) <= scaleRef * 1e-12) return false; // parallel: coplanar handled separately
  const inv = 1 / det;
  const tv = sub(p, a);
  const u = dot(tv, pv) * inv;
  if (u < -1e-9 || u > 1 + 1e-9) return false;
  const qv = cross(tv, e1);
  const v = dot(dir, qv) * inv;
  if (v < -1e-9 || u + v > 1 + 1e-9) return false;
  const t = dot(e2, qv) * inv;
  const slack = eps / Math.max(len(dir), 1e-300);
  return t >= -slack && t <= 1 + slack;
}

function tri2dOverlap(p: [number, number][], q: [number, number][]): boolean {
  // Separating-axis test for two 2D triangles (touching counts).
  const axes: [number, number][] = [];
  for (const tri of [p, q])
    for (let i = 0; i < 3; i++) {
      const a = tri[i]!, b = tri[(i + 1) % 3]!;
      axes.push([-(b[1] - a[1]), b[0] - a[0]]);
    }
  for (const [ax, ay] of axes) {
    let pMin = Infinity, pMax = -Infinity, qMin = Infinity, qMax = -Infinity;
    for (const [x, y] of p) { const d = x * ax + y * ay; pMin = Math.min(pMin, d); pMax = Math.max(pMax, d); }
    for (const [x, y] of q) { const d = x * ax + y * ay; qMin = Math.min(qMin, d); qMax = Math.max(qMax, d); }
    const tol = 1e-12 * Math.max(1, Math.abs(pMax), Math.abs(qMax));
    if (pMax < qMin - tol || qMax < pMin - tol) return false;
  }
  return true;
}

/** Do two triangles intersect or touch (including coplanar overlap)? */
export function trianglesIntersect(
  a0: Vec3, a1: Vec3, a2: Vec3, b0: Vec3, b1: Vec3, b2: Vec3, eps = 1e-9,
): boolean {
  const A = [a0, a1, a2], B = [b0, b1, b2];
  for (let i = 0; i < 3; i++)
    if (segmentHitsTriangle(A[i]!, A[(i + 1) % 3]!, b0, b1, b2, eps)) return true;
  for (let i = 0; i < 3; i++)
    if (segmentHitsTriangle(B[i]!, B[(i + 1) % 3]!, a0, a1, a2, eps)) return true;
  // No edge pierces: only a coplanar overlap can still intersect.
  const nA = cross(sub(a1, a0), sub(a2, a0));
  const nB = cross(sub(b1, b0), sub(b2, b0));
  const lA = len(nA), lB = len(nB);
  if (!(lA > 0 && lB > 0)) return false;
  const uA = scale(nA, 1 / lA), uB = scale(nB, 1 / lB);
  if (Math.abs(dot(uA, uB)) < 1 - 1e-9) return false; // not parallel
  if (Math.abs(dot(uA, sub(b0, a0))) > eps) return false; // parallel, distinct planes
  const drop = Math.abs(uA[0]) >= Math.abs(uA[1]) && Math.abs(uA[0]) >= Math.abs(uA[2]) ? 0
    : Math.abs(uA[1]) >= Math.abs(uA[2]) ? 1 : 2;
  const proj = (p: Vec3): [number, number] =>
    drop === 0 ? [p[1], p[2]] : drop === 1 ? [p[0], p[2]] : [p[0], p[1]];
  return tri2dOverlap(A.map(proj), B.map(proj));
}

// ------------------------------------------------------------- AABB tree
interface AabbNode {
  min: Vec3; max: Vec3;
  left: AabbNode | null; right: AabbNode | null;
  tris: number[]; // leaf only
}

function buildAabbTree(solid: Solid): AabbNode {
  const centroids = solid.tris.map(([a, b, c]) =>
    scale(add(add(solid.verts[a]!, solid.verts[b]!), solid.verts[c]!), 1 / 3));
  const build = (ids: number[]): AabbNode => {
    const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
    const cMin: Vec3 = [Infinity, Infinity, Infinity], cMax: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const id of ids) {
      for (const vi of solid.tris[id]!) {
        const p = solid.verts[vi]!;
        for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k]!, p[k]!); max[k] = Math.max(max[k]!, p[k]!); }
      }
      const c = centroids[id]!;
      for (let k = 0; k < 3; k++) { cMin[k] = Math.min(cMin[k]!, c[k]!); cMax[k] = Math.max(cMax[k]!, c[k]!); }
    }
    if (ids.length <= 8) return { min, max, left: null, right: null, tris: ids };
    let axis = 0;
    for (let k = 1; k < 3; k++) if (cMax[k]! - cMin[k]! > cMax[axis]! - cMin[axis]!) axis = k;
    const sorted = [...ids].sort((x, y) => centroids[x]![axis]! - centroids[y]![axis]!);
    const mid = sorted.length >> 1;
    return { min, max, left: build(sorted.slice(0, mid)), right: build(sorted.slice(mid)), tris: [] };
  };
  return build(solid.tris.map((_, i) => i));
}

const aabbOverlap = (aMin: Vec3, aMax: Vec3, bMin: Vec3, bMax: Vec3, pad: number): boolean =>
  aMin[0] <= bMax[0] + pad && bMin[0] <= aMax[0] + pad &&
  aMin[1] <= bMax[1] + pad && bMin[1] <= aMax[1] + pad &&
  aMin[2] <= bMax[2] + pad && bMin[2] <= aMax[2] + pad;

/** Count candidate + intersecting triangle pairs between the operands. */
interface IntersectionData {
  candidates: number;
  intersecting: number;
  /** Intersection segments lying in each triangle, keyed by triangle index. */
  segmentsA: Map<number, [Vec3, Vec3][]>;
  segmentsB: Map<number, [Vec3, Vec3][]>;
}

function planeOf(a: Vec3, b: Vec3, c: Vec3): { n: Vec3; w: number } {
  const n = cross(sub(b, a), sub(c, a));
  const l = len(n);
  const unit = scale(n, 1 / l);
  return { n: unit, w: dot(unit, a) };
}

/** Segment where triangle `tri` crosses the plane (n,w); null if it only
 *  touches at a point or misses. Endpoints deduped within eps. */
function trianglePlaneSegment(tri: [Vec3, Vec3, Vec3], n: Vec3, w: number, eps: number): [Vec3, Vec3] | null {
  const d = tri.map((p) => dot(n, p) - w);
  const pts: Vec3[] = [];
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3;
    if (Math.abs(d[i]!) <= eps) pts.push(tri[i]!);
    if ((d[i]! > eps && d[j]! < -eps) || (d[i]! < -eps && d[j]! > eps))
      pts.push(lerp(tri[i]!, tri[j]!, d[i]! / (d[i]! - d[j]!)));
  }
  const unique: Vec3[] = [];
  for (const p of pts)
    if (!unique.some((q) => len(sub(p, q)) <= eps)) unique.push(p);
  if (unique.length < 2) return null;
  // Farthest pair (a vertex-on-plane plus crossing can yield 3 collinear pts).
  let best: [Vec3, Vec3] = [unique[0]!, unique[1]!];
  let bestLen = len(sub(best[0], best[1]));
  for (let i = 0; i < unique.length; i++)
    for (let j = i + 1; j < unique.length; j++) {
      const l = len(sub(unique[i]!, unique[j]!));
      if (l > bestLen) { bestLen = l; best = [unique[i]!, unique[j]!]; }
    }
  return bestLen > eps ? best : null;
}

type Seg2 = [[number, number], [number, number]];

/** Clip a 2D segment to a 2D triangle (Cyrus–Beck). Null if outside/point. */
function clipSegmentToTri2d(seg: Seg2, tri: [number, number][], eps: number): Seg2 | null {
  let t0 = 0, t1 = 1;
  const [p, q] = seg;
  const dir: [number, number] = [q[0] - p[0], q[1] - p[1]];
  // Triangle orientation sign so "inside" is consistent.
  const orient = Math.sign(
    (tri[1]![0] - tri[0]![0]) * (tri[2]![1] - tri[0]![1]) -
    (tri[1]![1] - tri[0]![1]) * (tri[2]![0] - tri[0]![0])) || 1;
  for (let i = 0; i < 3; i++) {
    const a = tri[i]!, b = tri[(i + 1) % 3]!;
    // Inward half-plane: orient * cross(edge, x - a) >= 0.
    const ex = b[0] - a[0], ey = b[1] - a[1];
    const f = (x: number, y: number) => orient * (ex * (y - a[1]) - ey * (x - a[0]));
    const fp = f(p[0], p[1]), fd = f(p[0] + dir[0], p[1] + dir[1]) - fp;
    const edgeLen = Math.hypot(ex, ey) || 1;
    if (Math.abs(fd) <= eps * edgeLen) {
      if (fp < -eps * edgeLen) return null; // parallel and outside
      continue;
    }
    const t = -fp / fd;
    if (fd > 0) t0 = Math.max(t0, t); else t1 = Math.min(t1, t);
    if (t0 > t1) return null;
  }
  const at = (t: number): [number, number] => [p[0] + dir[0] * t, p[1] + dir[1] * t];
  const s: Seg2 = [at(t0), at(t1)];
  return Math.hypot(s[1][0] - s[0][0], s[1][1] - s[0][1]) > eps ? s : null;
}

const dropAxis = (n: Vec3): number =>
  Math.abs(n[0]) >= Math.abs(n[1]) && Math.abs(n[0]) >= Math.abs(n[2]) ? 0
    : Math.abs(n[1]) >= Math.abs(n[2]) ? 1 : 2;
const project2d = (p: Vec3, drop: number): [number, number] =>
  drop === 0 ? [p[1], p[2]] : drop === 1 ? [p[0], p[2]] : [p[0], p[1]];

/**
 * Exact intersection of two triangles, as constraint segments for splitting
 * each of them. Returns null when they do not touch, otherwise the segment
 * list to add to A and to B (the shared segment for transversal crossings;
 * clipped edges for coplanar overlap).
 */
function trianglePairSegments(
  A: [Vec3, Vec3, Vec3], B: [Vec3, Vec3, Vec3], eps: number,
): { forA: [Vec3, Vec3][]; forB: [Vec3, Vec3][] } | null {
  const planeA = planeOf(...A), planeB = planeOf(...B);
  const dB = B.map((p) => dot(planeA.n, p) - planeA.w); // B verts vs plane A
  const dA = A.map((p) => dot(planeB.n, p) - planeB.w); // A verts vs plane B
  if (dB.every((d) => d > eps) || dB.every((d) => d < -eps)) return null;
  if (dA.every((d) => d > eps) || dA.every((d) => d < -eps)) return null;

  const coplanar = dB.every((d) => Math.abs(d) <= eps) && dA.every((d) => Math.abs(d) <= eps);
  if (coplanar) {
    const drop = dropAxis(planeA.n);
    const a2 = A.map((p) => project2d(p, drop)) as [number, number][];
    const b2 = B.map((p) => project2d(p, drop)) as [number, number][];
    if (!tri2dOverlap(a2, b2)) return null;
    // Split each triangle by the other's edges clipped inside it; the
    // overlap region becomes its own piece(s) for classification.
    const lift = (tri: [Vec3, Vec3, Vec3], tri2: [number, number][], p: [number, number]): Vec3 => {
      // Barycentric lift back to 3D (exact for points in the triangle plane).
      const [a, b, c] = tri2 as [[number, number], [number, number], [number, number]];
      const den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
      const wa = ((b[1] - c[1]) * (p[0] - c[0]) + (c[0] - b[0]) * (p[1] - c[1])) / den;
      const wb = ((c[1] - a[1]) * (p[0] - c[0]) + (a[0] - c[0]) * (p[1] - c[1])) / den;
      const wc = 1 - wa - wb;
      return [
        tri[0][0] * wa + tri[1][0] * wb + tri[2][0] * wc,
        tri[0][1] * wa + tri[1][1] * wb + tri[2][1] * wc,
        tri[0][2] * wa + tri[1][2] * wb + tri[2][2] * wc,
      ];
    };
    const forA: [Vec3, Vec3][] = [], forB: [Vec3, Vec3][] = [];
    for (let i = 0; i < 3; i++) {
      const segB: Seg2 = [b2[i]!, b2[(i + 1) % 3]!];
      const clipped = clipSegmentToTri2d(segB, a2, eps);
      if (clipped) forA.push([lift(A, a2, clipped[0]), lift(A, a2, clipped[1])]);
      const segA: Seg2 = [a2[i]!, a2[(i + 1) % 3]!];
      const clippedB = clipSegmentToTri2d(segA, b2, eps);
      if (clippedB) forB.push([lift(B, b2, clippedB[0]), lift(B, b2, clippedB[1])]);
    }
    return { forA, forB };
  }

  // Transversal (or edge/vertex touching): both triangles cross the line
  // of plane intersection; the shared segment is the interval overlap.
  const segA = trianglePlaneSegment(A, planeB.n, planeB.w, eps);
  const segB = trianglePlaneSegment(B, planeA.n, planeA.w, eps);
  if (!segA || !segB) {
    // Touching at a point/edge without a shared segment: counts as contact
    // (so the containment fast path is not taken) but needs no split.
    return trianglesIntersect(A[0], A[1], A[2], B[0], B[1], B[2], eps)
      ? { forA: [], forB: [] } : null;
  }
  const dir = cross(planeA.n, planeB.n);
  const dirLen = len(dir);
  if (!(dirLen > 1e-12)) return { forA: [], forB: [] }; // near-parallel contact
  const axis = scale(dir, 1 / dirLen);
  const interval = (seg: [Vec3, Vec3]): [number, number] => {
    const s0 = dot(axis, seg[0]), s1 = dot(axis, seg[1]);
    return s0 <= s1 ? [s0, s1] : [s1, s0];
  };
  const [a0, a1] = interval(segA), [b0, b1] = interval(segB);
  const lo = Math.max(a0, b0), hi = Math.min(a1, b1);
  if (hi - lo <= eps) return { forA: [], forB: [] }; // point contact only
  const pointAt = (seg: [Vec3, Vec3], s: number): Vec3 => {
    const s0 = dot(axis, seg[0]), s1 = dot(axis, seg[1]);
    return lerp(seg[0], seg[1], (s - s0) / (s1 - s0));
  };
  const shared: [Vec3, Vec3] = [pointAt(segA, lo), pointAt(segA, hi)];
  return { forA: [shared], forB: [shared] };
}

/** Broadphase + exact pair tests; collects splitting segments per triangle. */
function collectIntersections(a: Solid, b: Solid, eps: number): IntersectionData {
  const tree = buildAabbTree(b);
  const segmentsA = new Map<number, [Vec3, Vec3][]>();
  const segmentsB = new Map<number, [Vec3, Vec3][]>();
  let candidates = 0, intersecting = 0;
  const stack: AabbNode[] = [];
  const pushSegs = (map: Map<number, [Vec3, Vec3][]>, id: number, segs: [Vec3, Vec3][]) => {
    if (!segs.length) return;
    const list = map.get(id);
    if (list) list.push(...segs); else map.set(id, [...segs]);
  };
  a.tris.forEach((ta, taId) => {
    const pa = ta.map((i) => a.verts[i]!) as [Vec3, Vec3, Vec3];
    const min: Vec3 = [Math.min(pa[0][0], pa[1][0], pa[2][0]), Math.min(pa[0][1], pa[1][1], pa[2][1]), Math.min(pa[0][2], pa[1][2], pa[2][2])];
    const max: Vec3 = [Math.max(pa[0][0], pa[1][0], pa[2][0]), Math.max(pa[0][1], pa[1][1], pa[2][1]), Math.max(pa[0][2], pa[1][2], pa[2][2])];
    stack.length = 0;
    stack.push(tree);
    while (stack.length) {
      const node = stack.pop()!;
      if (!aabbOverlap(min, max, node.min, node.max, eps)) continue;
      if (node.left && node.right) { stack.push(node.left, node.right); continue; }
      for (const tbId of node.tris) {
        candidates++;
        const tb = b.tris[tbId]!;
        const pb = tb.map((i) => b.verts[i]!) as [Vec3, Vec3, Vec3];
        const hit = trianglePairSegments(pa, pb, eps);
        if (!hit) continue;
        intersecting++;
        pushSegs(segmentsA, taId, hit.forA);
        pushSegs(segmentsB, tbId, hit.forB);
      }
    }
  });
  return { candidates, intersecting, segmentsA, segmentsB };
}

/** Ray-parity point-in-solid accelerated by the AABB tree. Retries with
 *  perturbed directions when the ray grazes an edge/vertex. */
function pointInSolid(p: Vec3, solid: Solid, tree: AabbNode): boolean {
  const dirs: Vec3[] = [[1, 0, 0], [1, 0.317, 0.113], [0.271, 1, 0.419], [0.137, 0.521, 1]];
  for (const rawDir of dirs) {
    const dir = scale(rawDir, 1 / len(rawDir));
    let crossings = 0, grazed = false;
    const stack: AabbNode[] = [tree];
    while (stack.length && !grazed) {
      const node = stack.pop()!;
      // Slab test for ray p + t*dir, t > 0.
      let tMin = 0, tMax = Infinity, miss = false;
      for (let k = 0; k < 3; k++) {
        if (Math.abs(dir[k]!) < 1e-15) {
          if (p[k]! < node.min[k]! || p[k]! > node.max[k]!) { miss = true; break; }
        } else {
          let t1 = (node.min[k]! - p[k]!) / dir[k]!;
          let t2 = (node.max[k]! - p[k]!) / dir[k]!;
          if (t1 > t2) [t1, t2] = [t2, t1];
          tMin = Math.max(tMin, t1);
          tMax = Math.min(tMax, t2);
          if (tMin > tMax) { miss = true; break; }
        }
      }
      if (miss) continue;
      if (node.left && node.right) { stack.push(node.left, node.right); continue; }
      for (const triId of node.tris) {
        const [ia, ib, ic] = solid.tris[triId]!;
        const va = solid.verts[ia]!, vb = solid.verts[ib]!, vc = solid.verts[ic]!;
        const e1 = sub(vb, va), e2 = sub(vc, va);
        const pv = cross(dir, e2);
        const det = dot(e1, pv);
        if (Math.abs(det) <= len(e1) * len(e2) * 1e-12) continue;
        const inv = 1 / det;
        const tv = sub(p, va);
        const u = dot(tv, pv) * inv;
        if (u < 0 || u > 1) continue;
        const qv = cross(tv, e1);
        const v = dot(dir, qv) * inv;
        if (v < 0 || u + v > 1) continue;
        const t = dot(e2, qv) * inv;
        if (t <= 0) continue;
        if (u < 1e-9 || v < 1e-9 || u + v > 1 - 1e-9) { grazed = true; break; }
        crossings++;
      }
    }
    if (!grazed) return crossings % 2 === 1;
  }
  throw new BooleanError('NUMERICAL_FAILURE', 'point-in-solid classification grazed edges on every probe direction');
}

// ------------------------------------------- split triangles by segments
/**
 * Split one triangle by its intersection segments into convex pieces, each
 * lying entirely on one side of every segment line. Recursive half-plane
 * splitting in the triangle's dominant projection (affine, so 3D points
 * split consistently); segments are clipped to each side as we recurse.
 */
function splitTriangle(tri: [Vec3, Vec3, Vec3], segments: [Vec3, Vec3][], eps: number): Vec3[][] {
  if (!segments.length) return [[...tri]];
  const normal = planeOf(...tri).n;
  const drop = dropAxis(normal);
  const pieces: Vec3[][] = [];
  const recurse = (poly: Vec3[], segs: [Vec3, Vec3][], depth: number): void => {
    if (poly.length < 3) return;
    if (!segs.length || depth > 64) { pieces.push(poly); return; }
    const poly2 = poly.map((p) => project2d(p, drop));
    // Pick a segment whose line cuts the polygon interior.
    let chosen = -1;
    let line: { nx: number; ny: number; c: number } | null = null;
    for (let i = 0; i < segs.length; i++) {
      const [s0, s1] = segs[i]!;
      const p0 = project2d(s0, drop), p1 = project2d(s1, drop);
      const ex = p1[0] - p0[0], ey = p1[1] - p0[1];
      const el = Math.hypot(ex, ey);
      if (!(el > eps)) continue;
      const nx = -ey / el, ny = ex / el;
      const c = nx * p0[0] + ny * p0[1];
      let hasPos = false, hasNeg = false;
      for (const [x, y] of poly2) {
        const d = nx * x + ny * y - c;
        if (d > eps) hasPos = true;
        if (d < -eps) hasNeg = true;
      }
      if (hasPos && hasNeg) { chosen = i; line = { nx, ny, c }; break; }
    }
    if (chosen < 0 || !line) { pieces.push(poly); return; }
    const { nx, ny, c } = line;
    const dist = (p: Vec3): number => {
      const [x, y] = project2d(p, drop);
      return nx * x + ny * y - c;
    };
    const clipPoly = (keepPositive: boolean): Vec3[] => {
      const out: Vec3[] = [];
      for (let i = 0; i < poly.length; i++) {
        const cur = poly[i]!, nxt = poly[(i + 1) % poly.length]!;
        const dc = dist(cur), dn = dist(nxt);
        const inCur = keepPositive ? dc >= -eps : dc <= eps;
        const inNxt = keepPositive ? dn >= -eps : dn <= eps;
        if (inCur) out.push(cur);
        if (inCur !== inNxt && Math.abs(dc - dn) > 0)
          out.push(lerp(cur, nxt, dc / (dc - dn)));
      }
      return out;
    };
    const clipSegs = (keepPositive: boolean): [Vec3, Vec3][] => {
      const out: [Vec3, Vec3][] = [];
      for (let i = 0; i < segs.length; i++) {
        if (i === chosen) continue;
        const [s0, s1] = segs[i]!;
        const d0 = dist(s0), d1 = dist(s1);
        const in0 = keepPositive ? d0 >= -eps : d0 <= eps;
        const in1 = keepPositive ? d1 >= -eps : d1 <= eps;
        if (in0 && in1) {
          // Drop segments lying on the split line itself (now a boundary).
          if (Math.abs(d0) <= eps && Math.abs(d1) <= eps) continue;
          out.push(segs[i]!);
        } else if (in0 !== in1) {
          const mid = lerp(s0, s1, d0 / (d0 - d1));
          out.push(in0 ? [s0, mid] : [mid, s1]);
        }
      }
      return out;
    };
    recurse(clipPoly(true), clipSegs(true), depth + 1);
    recurse(clipPoly(false), clipSegs(false), depth + 1);
  };
  recurse([...tri], segments, 0);
  // Drop sliver pieces (duplicate consecutive points / near-zero area).
  return pieces.filter((poly) => {
    const pts: Vec3[] = [];
    for (const p of poly)
      if (!pts.length || len(sub(p, pts[pts.length - 1]!)) > eps) pts.push(p);
    if (pts.length > 1 && len(sub(pts[0]!, pts[pts.length - 1]!)) <= eps) pts.pop();
    if (pts.length < 3) return false;
    poly.splice(0, poly.length, ...pts);
    let area2 = 0;
    for (let i = 1; i + 1 < pts.length; i++)
      area2 += len(cross(sub(pts[i]!, pts[0]!), sub(pts[i + 1]!, pts[0]!)));
    return area2 > eps * eps;
  });
}

// ------------------------------------------------------- classification
/**
 * Arrangement boolean: split every triangle of both operands by its
 * intersection segments, then keep/flip/drop each piece by comparing
 * result-solid membership on the two sides of the piece.
 *
 * For a piece of A with outward normal n, membership just inside A
 * (centroid - n*delta) and just outside (centroid + n*delta) is evaluated
 * against B; the piece is boundary of the result exactly when the boolean
 * membership function differs across it, kept as-is when the result is on
 * the inside, flipped when the result is on the outside. The same rule
 * with A/B swapped handles B pieces (difference cavity walls flip
 * naturally). Coincident pieces (membership differs across the piece for
 * the *other* solid too) are kept only from A, so shared faces appear
 * exactly once.
 */
function arrangementBoolean(
  a: Solid, b: Solid, op: BooleanOperation, eps: number, data: IntersectionData,
): Vec3[][] {
  const treeA = buildAabbTree(a);
  const treeB = buildAabbTree(b);
  const delta = Math.max(eps * 100, 1e-12);
  const member = (inA: boolean, inB: boolean): boolean =>
    op === 'union' ? inA || inB : op === 'intersection' ? inA && inB : inA && !inB;
  const kept: Vec3[][] = [];

  const process = (solid: Solid, other: Solid, otherTree: AabbNode,
    segments: Map<number, [Vec3, Vec3][]>, isA: boolean): void => {
    solid.tris.forEach((tri, triId) => {
      const triVerts = tri.map((i) => solid.verts[i]!) as [Vec3, Vec3, Vec3];
      const pieces = splitTriangle(triVerts, segments.get(triId) ?? [], eps);
      const normal = planeOf(...triVerts).n;
      for (const piece of pieces) {
        const centroid = scale(
          piece.reduce((acc, p) => add(acc, p), [0, 0, 0] as Vec3), 1 / piece.length);
        const inOtherPlus = pointInSolid(add(centroid, scale(normal, delta)), other, otherTree);
        const inOtherMinus = pointInSolid(sub(centroid, scale(normal, delta)), other, otherTree);
        const coincident = inOtherPlus !== inOtherMinus;
        if (coincident && !isA) continue; // shared face: A's copy decides
        // Membership of the result on the inside (-) and outside (+) of
        // this piece. For A pieces inA is true inside / false outside;
        // for B pieces inB is true inside / false outside.
        const insideResult = isA
          ? member(true, inOtherMinus)
          : member(inOtherMinus, true);
        const outsideResult = isA
          ? member(false, inOtherPlus)
          : member(inOtherPlus, false);
        if (insideResult === outsideResult) continue;
        kept.push(insideResult ? piece : [...piece].reverse());
      }
    });
  };
  process(a, b, treeB, data.segmentsA, true);
  process(b, a, treeA, data.segmentsB, false);
  return kept;
}
// ------------------------------------------------------------ post-process
/** Triangulate clipped polygons, weld, cancel coincident duplicate faces,
 *  stitch T-junctions, compact. Returns welded verts/tris + split count. */
function assemble(polygons: Vec3[][], diag: number): { verts: Vec3[]; tris: Tri[]; splits: number } {
  const rawPoints: Vec3[] = [];
  const rawTris: Tri[] = [];
  for (const poly of polygons) {
    const base = rawPoints.length;
    rawPoints.push(...poly);
    for (let i = 1; i + 1 < poly.length; i++)
      rawTris.push([base, base + i, base + i + 1]);
  }
  if (!rawTris.length) return { verts: [], tris: [], splits: 0 };
  const tol = diag * 1e-9;
  const { verts, remap } = weldPoints(rawPoints, tol);
  let tris: Tri[] = [];
  for (const [a, b, c] of rawTris) {
    const tri: Tri = [remap[a]!, remap[b]!, remap[c]!];
    if (tri[0] === tri[1] || tri[1] === tri[2] || tri[2] === tri[0]) continue;
    const { area2 } = triNormalArea2(verts[tri[0]]!, verts[tri[1]]!, verts[tri[2]]!);
    if (!(area2 > diag * diag * 1e-15)) continue; // clipping sliver
    tris.push(tri);
  }
  // Cancel coincident faces: same vertex set, opposite winding = internal
  // shared face; same winding duplicates collapse to one.
  const byKey = new Map<string, Tri[]>();
  for (const tri of tris) {
    const key = [...tri].sort((x, y) => x - y).join(',');
    const list = byKey.get(key);
    if (list) list.push(tri); else byKey.set(key, [tri]);
  }
  tris = [];
  for (const list of byKey.values()) {
    let net = 0;
    let exemplar: Tri | null = null;
    for (const tri of list) {
      // Sign relative to sorted order parity.
      const sorted = [...tri].sort((x, y) => x - y);
      const parity = (tri[0] === sorted[0] && tri[1] === sorted[1]) ||
        (tri[0] === sorted[1] && tri[1] === sorted[2]) ||
        (tri[0] === sorted[2] && tri[1] === sorted[0]) ? 1 : -1;
      net += parity;
      exemplar = tri;
    }
    if (net !== 0 && exemplar) {
      const keep = Math.abs(net);
      for (let i = 0; i < keep; i++) tris.push(exemplar);
    }
  }
  // T-junction stitching: a vertex in the middle of a boundary/non-manifold
  // edge splits every triangle using that edge. Repeat until clean.
  let splits = 0;
  for (let round = 0; round < 32; round++) {
    const stride = Math.max(verts.length, 1);
    const edgeCount = new Map<number, number>();
    for (const [a, b, c] of tris)
      for (const [u, v] of [[a, b], [b, c], [c, a]] as const) {
        const k = u < v ? u * stride + v : v * stride + u;
        edgeCount.set(k, (edgeCount.get(k) ?? 0) + 1);
      }
    const badEdges: [number, number][] = [];
    for (const [k, count] of edgeCount)
      if (count !== 2) badEdges.push([Math.floor(k / stride), k % stride]);
    if (!badEdges.length) break;
    // For each bad edge, find vertices lying on the open segment.
    const onEdge = new Map<number, number[]>();
    const stitchTol = diag * 1e-8;
    for (const [u, v] of badEdges) {
      const pu = verts[u]!, pv = verts[v]!;
      const edge = sub(pv, pu);
      const edgeLen2 = dot(edge, edge);
      if (!(edgeLen2 > 0)) continue;
      const hits: { vertex: number; t: number }[] = [];
      for (let i = 0; i < verts.length; i++) {
        if (i === u || i === v) continue;
        const p = verts[i]!;
        // Cheap bbox reject before the projection.
        if (p[0] < Math.min(pu[0], pv[0]) - stitchTol || p[0] > Math.max(pu[0], pv[0]) + stitchTol ||
            p[1] < Math.min(pu[1], pv[1]) - stitchTol || p[1] > Math.max(pu[1], pv[1]) + stitchTol ||
            p[2] < Math.min(pu[2], pv[2]) - stitchTol || p[2] > Math.max(pu[2], pv[2]) + stitchTol) continue;
        const t = dot(sub(p, pu), edge) / edgeLen2;
        if (t <= 1e-9 || t >= 1 - 1e-9) continue;
        if (len(sub(p, lerp(pu, pv, t))) <= stitchTol) hits.push({ vertex: i, t });
      }
      if (hits.length) {
        hits.sort((x, y) => x.t - y.t);
        onEdge.set(u * stride + v, hits.map((h) => h.vertex));
      }
    }
    if (!onEdge.size) break;
    const next: Tri[] = [];
    for (const tri of tris) {
      let pieces: Tri[] = [tri];
      // Split this triangle along each of its edges that has stitch points.
      for (let e = 0; e < 3; e++) {
        const u = tri[e]!, v = tri[(e + 1) % 3]!;
        const key = u < v ? u * stride + v : v * stride + u;
        const mids = onEdge.get(key);
        if (!mids) continue;
        // Order mids along u->v as wound in this triangle.
        const ordered = u < v ? mids : [...mids].reverse();
        const w = tri[(e + 2) % 3]!;
        const chain = [u, ...ordered, v];
        pieces = [];
        for (let i = 0; i + 1 < chain.length; i++)
          pieces.push([chain[i]!, chain[i + 1]!, w]);
        splits += ordered.length;
        break; // one edge per triangle per round; loop re-checks
      }
      next.push(...pieces);
    }
    tris = next;
  }
  // Compact away isolated vertices.
  const used = new Map<number, number>();
  const outVerts: Vec3[] = [];
  const outTris: Tri[] = tris.map((tri) => tri.map((vi) => {
    let mapped = used.get(vi);
    if (mapped === undefined) {
      mapped = outVerts.length;
      used.set(vi, mapped);
      outVerts.push(verts[vi]!);
    }
    return mapped;
  }) as Tri);
  return { verts: outVerts, tris: outTris, splits };
}

/** With no surface intersections the other solid has constant membership
 * over each connected boundary shell, not necessarily over a whole operand.
 * Retain original vertex/face ordering, compact unused vertices, and reverse
 * only material exposed by subtracting B. No clipping or new coordinates.
 */
function containmentBoundary(a: Solid, b: Solid, operation: BooleanOperation): { verts: Vec3[]; tris: Tri[] } {
  const verts: Vec3[] = [], tris: Tri[] = [];
  function append(s: Solid, other: Solid, subtractor: boolean): void {
    const tree = buildAabbTree(other);
    const keepShell = new Map<number, boolean>();
    const remap = new Int32Array(s.verts.length).fill(-1);
    for (let i = 0; i < s.tris.length; i++) {
      const face = s.tris[i]!, shell = s.shellIds[i]!;
      let keep = keepShell.get(shell);
      if (keep === undefined) {
        const inside = pointInSolid(s.verts[face[0]]!, other, tree);
        keep = operation === 'intersection' || subtractor ? inside : !inside;
        keepShell.set(shell, keep);
      }
      if (keep) for (const v of face) remap[v] = -2;
    }
    for (let i = 0; i < remap.length; i++) {
      if (remap[i] !== -2) continue;
      remap[i] = verts.length;
      verts.push(s.verts[i]!);
    }
    for (let i = 0; i < s.tris.length; i++) {
      if (!keepShell.get(s.shellIds[i]!)) continue;
      const [x, y, z] = s.tris[i]!;
      tris.push(subtractor ? [remap[x]!, remap[z]!, remap[y]!] : [remap[x]!, remap[y]!, remap[z]!]);
    }
  }
  append(a, b, false);
  append(b, a, operation === 'difference');
  return { verts, tris };
}

// ------------------------------------------------------------------- main
export function meshBoolean(
  aInput: BooleanMeshInput,
  bInput: BooleanMeshInput,
  operation: BooleanOperation,
  options: BooleanOptions = {},
): BooleanResult {
  // Operation/options validation runs BEFORE the empty-solid shortcut:
  // meshBoolean(empty, box, 'xor') must not return a union labelled 'xor',
  // and bad options must not pass just because both operands are empty.
  validateOperationAndOptions(operation, options);
  // Local frame (alpha.5 RC, cont QA donor case): plane constants at
  // |translation| ~1e9 cancel catastrophically in float64 classification.
  // Shift both operands to their combined bbox centre, compute, shift the
  // result back. Volumes/areas/validation are translation-invariant.
  // Malformed inputs fall through to the internal path's structured errors.
  try {
    const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const input of [aInput, bInput]) {
      const pos = input?.positions;
      if (!pos || typeof pos.length !== 'number' || pos.length % 3 !== 0)
        throw new Error('malformed');
      for (let i = 0; i < pos.length; i++) {
        const v = pos[i]!;
        if (!Number.isFinite(v)) throw new Error('malformed');
        const k = i % 3;
        if (v < lo[k]) lo[k] = v;
        if (v > hi[k]) hi[k] = v;
      }
    }
    const center: Vec3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
    const diag = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
    if (Number.isFinite(diag) && Math.max(Math.abs(center[0]), Math.abs(center[1]), Math.abs(center[2])) > Math.max(diag, 1) * 1000) {
      const shift = (input: BooleanMeshInput): BooleanMeshInput => ({
        name: input.name,
        positions: Array.from(input.positions as ArrayLike<number>,
          (v, i) => v - center[i % 3]!),
        indices: Array.from(input.indices as ArrayLike<number>),
      });
      const result = meshBooleanInternal(shift(aInput), shift(bInput), operation, options);
      result.mesh.positions = result.mesh.positions.map((v, i) => v + center[i % 3]!);
      return result;
    }
  } catch (error) {
    if (error instanceof BooleanError) throw error;
    // fall through: internal path reports malformed input properly
  }
  return meshBooleanInternal(aInput, bInput, operation, options);
}

/** Upper bound for epsilonScale, matching the geometry.boolean MCP schema.
 *  Above ~1e-3 of the diagonal, plane classification stops describing the
 *  operands: at 0.5 the union of two overlapping unit cubes silently
 *  returned volume 0, at 1.0 volume 2 (independent QA). Reject, don't guess. */
export const MAX_EPSILON_SCALE = 0.001;

function validateOperationAndOptions(
  operation: BooleanOperation,
  options: BooleanOptions,
): { epsilonScale: number; maxTriangles: number } {
  if (!['union', 'intersection', 'difference'].includes(operation))
    throw new BooleanError('INVALID_OPERATION',
      `operation must be union, intersection or difference, got ${String(operation)}`);
  // Validate options before any work: NaN comparisons are all false, so an
  // unchecked NaN maxTriangles would silently disable the cap and a NaN /
  // negative epsilonScale would poison every plane classification.
  if (!options || typeof options !== 'object' || Array.isArray(options))
    throw new BooleanError('INVALID_OPTIONS', 'options must be an object');
  const epsilonScale = options.epsilonScale ?? 1e-9;
  if (typeof epsilonScale !== 'number' || !Number.isFinite(epsilonScale) ||
      epsilonScale <= 0 || epsilonScale > MAX_EPSILON_SCALE)
    throw new BooleanError('INVALID_OPTIONS',
      `epsilonScale must be a finite number in (0, ${MAX_EPSILON_SCALE}], got ${String(options.epsilonScale)}`,
      { epsilonScale: String(options.epsilonScale) });
  const maxTriangles = options.maxTriangles ?? 250_000;
  if (typeof maxTriangles !== 'number' || !Number.isSafeInteger(maxTriangles) || maxTriangles <= 0)
    throw new BooleanError('INVALID_OPTIONS',
      `maxTriangles must be a finite positive integer, got ${String(options.maxTriangles)}`,
      { maxTriangles: String(options.maxTriangles) });
  if (options.requireWatertight !== undefined && typeof options.requireWatertight !== 'boolean')
    throw new BooleanError('INVALID_OPTIONS',
      `requireWatertight must be a boolean, got ${String(options.requireWatertight)}`);
  return { epsilonScale, maxTriangles };
}

/** Empty algebra still validates the nonempty operand, but has no contact
 * pairs to test. Executed inside the same numerical frame as ordinary CSG.
 * Do not replace this with self-union: that work changes topology ordering,
 * reports a nonempty phantom operand and bypasses the far-origin guard.
 */
function withEmpty(a: BooleanMeshInput, b: BooleanMeshInput, operation: BooleanOperation,
    maxTriangles: number, epsilonScale: number): BooleanResult | undefined {
  const empty = (m: BooleanMeshInput) => !!m &&
    (Array.isArray(m.positions) || ArrayBuffer.isView(m.positions)) &&
    (Array.isArray(m.indices) || ArrayBuffer.isView(m.indices)) &&
    m.positions.length === 0 && m.indices.length === 0;
  const ae = empty(a), be = empty(b);
  if (!ae && !be) return undefined;
  const solid = ae && be ? undefined : prepare(ae ? b : a, ae ? 'b' : 'a', maxTriangles);
  const keep = !!solid && (operation === 'union' || (operation === 'difference' && !ae));
  const validation: MeshValidation = keep ? { ...solid!.validation } : {
    watertight: true, boundaryOrNonManifoldEdges: 0, windingConflicts: 0, degenerateTriangles: 0,
    components: 0, eulerCharacteristic: 0, signedVolume: 0, surfaceArea: 0 };
  const epsilon = solid ? solid.diag * epsilonScale : 0;
  if (solid && (!(epsilon > 0) || !Number.isFinite(epsilon)))
    throw new BooleanError('INVALID_OPTIONS', 'epsilonScale overflows against the operand diagonal');
  const positions: number[] = [], indices: number[] = [];
  if (keep) {
    for (const [x, y, z] of solid!.verts) positions.push(x, y, z);
    for (const [x, y, z] of solid!.tris) indices.push(x, y, z);
  }
  return {
    mesh: { name: `${a.name ?? 'a'}-${operation}-${b.name ?? 'b'}`, positions, indices }, operation,
    stats: { method: 'containment',
      aTriangles: ae ? 0 : solid!.tris.length, bTriangles: be ? 0 : solid!.tris.length,
      aVolume: ae ? 0 : solid!.volume, bVolume: be ? 0 : solid!.volume,
      candidatePairs: 0, intersectingPairs: 0, tJunctionSplits: 0,
      outputTriangles: indices.length / 3, outputVertices: positions.length / 3,
      outputVolume: validation.signedVolume, outputSurfaceArea: validation.surfaceArea, epsilon },
    validation, warnings: keep ? [] : ['Result is the empty solid (no triangles).'],
  };
}

function meshBooleanInternal(
  aInput: BooleanMeshInput,
  bInput: BooleanMeshInput,
  operation: BooleanOperation,
  options: BooleanOptions = {},
): BooleanResult {
  const { epsilonScale, maxTriangles } = validateOperationAndOptions(operation, options);
  const shortcut = withEmpty(aInput, bInput, operation, maxTriangles, epsilonScale);
  if (shortcut) return shortcut;
  const a = prepare(aInput, 'a', maxTriangles);
  const b = prepare(bInput, 'b', maxTriangles);
  const min: Vec3 = [Math.min(a.min[0], b.min[0]), Math.min(a.min[1], b.min[1]), Math.min(a.min[2], b.min[2])];
  const max: Vec3 = [Math.max(a.max[0], b.max[0]), Math.max(a.max[1], b.max[1]), Math.max(a.max[2], b.max[2])];
  const diag = len(sub(max, min));
  const eps = diag * epsilonScale;
  if (!Number.isFinite(eps) || eps <= 0)
    throw new BooleanError('INVALID_OPTIONS',
      `epsilonScale ${epsilonScale} overflows against the operand diagonal ${diag}`,
      { epsilonScale: String(epsilonScale) });
  const intersections = collectIntersections(a, b, eps);
  const { candidates, intersecting } = intersections;

  let verts: Vec3[], tris: Tri[], splits = 0;
  let method: 'containment' | 'arrangement';
  const warnings: string[] = [];

  if (intersecting === 0) {
    // No surface contact at all: pure containment classification, exact
    // operand geometry in the output.
    method = 'containment';
    ({ verts, tris } = containmentBoundary(a, b, operation));
  } else {
    method = 'arrangement';
    const polygons = arrangementBoolean(a, b, operation, eps, intersections);
    ({ verts, tris, splits } = assemble(polygons, diag));
  }

  const validation = checkManifold(verts, tris);
  const empty = tris.length === 0;
  if (empty) {
    validation.watertight = true; // empty solid is trivially watertight
    warnings.push('Result is the empty solid (no triangles).');
  }
  if (!empty && validation.signedVolume < -diag * diag * diag * 1e-12)
    throw new BooleanError('NUMERICAL_FAILURE',
      `boolean result has negative signed volume ${validation.signedVolume}`, { ...validation });
  if (!validation.watertight && (options.requireWatertight ?? true))
    throw new BooleanError('NON_WATERTIGHT_RESULT',
      `boolean result is not watertight (${validation.boundaryOrNonManifoldEdges} boundary/non-manifold edges, ` +
      `${validation.windingConflicts} winding conflicts, ${validation.degenerateTriangles} degenerate triangles). ` +
      'The operands may be near-degenerate relative to each other; try a larger epsilonScale.',
      { ...validation });
  if (!validation.watertight)
    warnings.push('Result is NOT watertight; returned only because requireWatertight:false.');

  const positions: number[] = [];
  for (const v of verts) positions.push(v[0], v[1], v[2]);
  const indices: number[] = [];
  for (const t of tris) indices.push(t[0], t[1], t[2]);
  return {
    mesh: { name: `${a.name}-${operation}-${b.name}`, positions, indices },
    operation,
    stats: {
      method,
      aTriangles: a.tris.length,
      bTriangles: b.tris.length,
      aVolume: a.volume,
      bVolume: b.volume,
      candidatePairs: candidates,
      intersectingPairs: intersecting,
      outputTriangles: tris.length,
      outputVertices: verts.length,
      outputVolume: validation.signedVolume,
      outputSurfaceArea: validation.surfaceArea,
      tJunctionSplits: splits,
      epsilon: eps,
    },
    validation,
    warnings,
  };
}

export const booleanUnion = (a: BooleanMeshInput, b: BooleanMeshInput, o?: BooleanOptions) =>
  meshBoolean(a, b, 'union', o);
export const booleanIntersection = (a: BooleanMeshInput, b: BooleanMeshInput, o?: BooleanOptions) =>
  meshBoolean(a, b, 'intersection', o);
export const booleanDifference = (a: BooleanMeshInput, b: BooleanMeshInput, o?: BooleanOptions) =>
  meshBoolean(a, b, 'difference', o);
