/**
 * semantic/ — Alpha.5 semantic geometry core.
 *
 * Pure, dependency-free (Apache-2.0 repo; no GPL code, no third-party code).
 * Units are metres, Y-up, CCW front faces — the repo convention shared with
 * meshrepair/ and optimise/. Inputs are never mutated; every function returns
 * fresh data. Malformed input throws SemanticError with a stable `code`
 * (unlike meshrepair, which reports broken content: semantic queries need a
 * trustworthy surface, so they reject instead of guessing).
 */
export type Vec3 = [number, number, number];

export interface SemanticMesh {
  name?: string;
  positions: number[];            // xyz triples
  indices: number[];              // triangle triples
  normals?: number[];             // xyz triples, per vertex
  uvs?: number[];                 // uv pairs, per vertex
  /** One entry per triangle; null = unassigned. */
  faceMaterials?: (string | null)[];
  /** Alias accepted from meshrepair/MCP shape. */
  faceMaterialIds?: (string | null)[];
  /** Whole-mesh material when faceMaterials is absent. */
  materialId?: string | null;
  metadata?: Record<string, unknown>;
}

export interface SemanticObject {
  /** Stable caller-chosen id; falls back to name, then `object-<n>`. */
  id?: string;
  name?: string;
  mesh: SemanticMesh;
  /** Translation applied on top of mesh coordinates (metres). */
  position?: Vec3;
  metadata?: Record<string, unknown>;
}

export class SemanticError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = 'SemanticError';
  }
}
export const fail = (code: string, message: string): never => {
  throw new SemanticError(code, message);
};

export const MAX_TRIANGLES = 1_000_000;
export const MAX_OBJECTS = 256;

// --- vector helpers -------------------------------------------------------
export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 =>
  [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
export const dist = (a: Vec3, b: Vec3) => len(sub(a, b));
export function unit(a: Vec3, what = 'vector'): Vec3 {
  const l = len(a);
  if (!(l > 0) || !Number.isFinite(l)) fail('invalid_arguments', `${what} must be a non-zero finite vector`);
  return scale(a, 1 / l);
}
export const at = (p: number[], i: number): Vec3 => [p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!];
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function assertVec3(v: unknown, name: string): Vec3 {
  if (!Array.isArray(v) || v.length !== 3 || !v.every((x) => typeof x === 'number' && Number.isFinite(x)))
    fail('invalid_arguments', `${name} must be [x,y,z] finite numbers`);
  const a = v as number[];
  return [a[0]!, a[1]!, a[2]!];
}
export function assertFinite(v: unknown, name: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) fail('invalid_arguments', `${name} must be a finite number`);
  return v as number;
}

// --- validation -----------------------------------------------------------
export interface ValidMesh {
  name: string;
  positions: number[];
  indices: number[];
  normals?: number[];
  uvs?: number[];
  faceMaterials: (string | null)[];
  vertexCount: number;
  triangleCount: number;
}

/**
 * Strict validation for semantic work. Degenerate (zero-area) triangles are
 * allowed through (they are skipped by analyses and reported in counts) but
 * non-finite coordinates, out-of-range indices and ragged arrays are not:
 * silently analysing those would produce confident nonsense.
 */
export function validateMesh(mesh: SemanticMesh, what = 'mesh'): ValidMesh {
  if (!mesh || typeof mesh !== 'object') fail('invalid_mesh', `${what} must be an object with positions and indices`);
  const { positions, indices } = mesh;
  if (!Array.isArray(positions) || positions.length % 3 !== 0 || positions.length < 9)
    fail('invalid_mesh', `${what}.positions must be xyz triples with at least 3 vertices`);
  if (!Array.isArray(indices) || indices.length % 3 !== 0 || indices.length < 3)
    fail('invalid_mesh', `${what}.indices must be triangle triples with at least 1 triangle`);
  const vertexCount = positions.length / 3;
  const triangleCount = indices.length / 3;
  if (triangleCount > MAX_TRIANGLES)
    fail('result_limit', `${what} has ${triangleCount} triangles; semantic tools accept at most ${MAX_TRIANGLES}`);
  for (let i = 0; i < positions.length; i++)
    if (typeof positions[i] !== 'number' || !Number.isFinite(positions[i]))
      fail('invalid_mesh', `${what}.positions[${i}] is not finite; run geometry.diagnose/repair first`);
  for (let i = 0; i < indices.length; i++) {
    const ix = indices[i]!;
    if (!Number.isInteger(ix) || ix < 0 || ix >= vertexCount)
      fail('invalid_mesh', `${what}.indices[${i}]=${ix} is outside 0..${vertexCount - 1}`);
  }
  if (mesh.normals !== undefined &&
      (!Array.isArray(mesh.normals) || mesh.normals.length !== positions.length ||
       mesh.normals.some((x) => typeof x !== 'number' || !Number.isFinite(x))))
    fail('invalid_mesh', `${what}.normals must be finite xyz triples matching positions`);
  if (mesh.uvs !== undefined &&
      (!Array.isArray(mesh.uvs) || mesh.uvs.length !== vertexCount * 2 ||
       mesh.uvs.some((x) => typeof x !== 'number' || !Number.isFinite(x))))
    fail('invalid_mesh', `${what}.uvs must be finite uv pairs, one per vertex`);
  const rawMats = mesh.faceMaterials ?? mesh.faceMaterialIds;
  let faceMaterials: (string | null)[];
  if (rawMats !== undefined) {
    if (!Array.isArray(rawMats) || rawMats.length !== triangleCount ||
        rawMats.some((m) => m !== null && typeof m !== 'string'))
      fail('invalid_mesh', `${what}.faceMaterials must hold one material id string or null per triangle`);
    faceMaterials = rawMats.slice();
  } else {
    if (mesh.materialId !== undefined && mesh.materialId !== null && typeof mesh.materialId !== 'string')
      fail('invalid_mesh', `${what}.materialId must be a material id string or null`);
    faceMaterials = new Array(triangleCount).fill(mesh.materialId ?? null);
  }
  return {
    name: typeof mesh.name === 'string' && mesh.name ? mesh.name : what,
    positions: positions.slice(), indices: indices.slice(),
    normals: mesh.normals?.slice(), uvs: mesh.uvs?.slice(),
    faceMaterials, vertexCount, triangleCount,
  };
}

export interface ValidObject {
  id: string;
  name: string;
  mesh: ValidMesh;
  position: Vec3;
  metadata?: Record<string, unknown>;
}

export function validateObjects(objects: SemanticObject[]): ValidObject[] {
  if (!Array.isArray(objects) || objects.length < 1 || objects.length > MAX_OBJECTS)
    fail('invalid_arguments', `objects must be an array of 1..${MAX_OBJECTS} {name?, mesh, position?}`);
  const seen = new Set<string>();
  return objects.map((o, i) => {
    if (!o || typeof o !== 'object' || !o.mesh) fail('invalid_arguments', `objects[${i}] needs a mesh`);
    const mesh = validateMesh(o.mesh, `objects[${i}].mesh`);
    const name = typeof o.name === 'string' && o.name ? o.name : mesh.name !== `objects[${i}].mesh` ? mesh.name : `object-${i}`;
    const id = typeof o.id === 'string' && o.id ? o.id : name;
    if (seen.has(id)) fail('invalid_arguments', `duplicate object id "${id}"; ids must be unique for unambiguous selection`);
    seen.add(id);
    return {
      id, name, mesh,
      position: o.position === undefined ? [0, 0, 0] as Vec3 : assertVec3(o.position, `objects[${i}].position`),
      metadata: o.metadata,
    };
  });
}

/** World-space positions (object translation baked into a copy). */
export function worldPositions(o: ValidObject): number[] {
  const p = o.mesh.positions.slice();
  if (o.position[0] || o.position[1] || o.position[2])
    for (let i = 0; i < p.length; i += 3) { p[i] += o.position[0]; p[i + 1] += o.position[1]; p[i + 2] += o.position[2]; }
  return p;
}

// --- per-face geometry ----------------------------------------------------
export interface FaceInfo {
  centroid: Vec3;
  /** Unit normal; [0,0,0] for degenerate faces. */
  normal: Vec3;
  area: number;
  degenerate: boolean;
}

export function faceInfos(positions: number[], indices: number[]): FaceInfo[] {
  const out: FaceInfo[] = new Array(indices.length / 3);
  for (let t = 0; t < out.length; t++) {
    const a = at(positions, indices[t * 3]!), b = at(positions, indices[t * 3 + 1]!), c = at(positions, indices[t * 3 + 2]!);
    const cr = cross(sub(b, a), sub(c, a));
    const l = len(cr);
    out[t] = {
      centroid: [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3],
      normal: l > 0 ? scale(cr, 1 / l) : [0, 0, 0],
      area: l / 2,
      degenerate: l === 0,
    };
  }
  return out;
}

export interface Bounds { min: Vec3; max: Vec3; extent: Vec3; center: Vec3; diagonal: number }
export function boundsOf(positions: number[]): Bounds {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3)
    for (let k = 0; k < 3; k++) {
      const v = positions[i + k]!;
      if (v < min[k]) min[k] = v;
      if (v > max[k]) max[k] = v;
    }
  const extent = sub(max, min);
  return { min, max, extent, center: scale(add(min, max), 0.5), diagonal: len(extent) };
}

/** Angle-weighted vertex normals (repo convention). */
export function computeVertexNormals(positions: number[], indices: number[]): number[] {
  const out = new Array(positions.length).fill(0);
  for (let t = 0; t < indices.length / 3; t++) {
    const idx = [indices[t * 3]!, indices[t * 3 + 1]!, indices[t * 3 + 2]!];
    const [a, b, c] = idx.map((i) => at(positions, i)) as [Vec3, Vec3, Vec3];
    const cr = cross(sub(b, a), sub(c, a));
    const s = len(cr);
    if (s < 1e-15) continue;
    const ang = [Math.atan2(s, dot(sub(b, a), sub(c, a))), Math.atan2(s, dot(sub(a, b), sub(c, b))), 0];
    ang[2] = Math.PI - ang[0]! - ang[1]!;
    idx.forEach((vi, k) => { for (let j = 0; j < 3; j++) out[vi * 3 + j] += (cr[j]! * ang[k]!) / s; });
  }
  for (let i = 0; i < out.length; i += 3) {
    const l = Math.hypot(out[i], out[i + 1], out[i + 2]);
    if (l > 0) { out[i] /= l; out[i + 1] /= l; out[i + 2] /= l; } else out[i + 1] = 1;
  }
  return out;
}

/** Position-welded vertex ids (seam splits collapse). Quantum is relative. */
export function weldedIds(positions: number[], tolerance = 0): Int32Array {
  const n = positions.length / 3;
  const ids = new Int32Array(n);
  const seen = new Map<string, number>();
  const q = tolerance > 0 ? tolerance : Math.max(boundsOf(positions).diagonal * 1e-9, 1e-12);
  for (let i = 0; i < n; i++) {
    const k = Math.round(positions[i * 3]! / q) + ',' + Math.round(positions[i * 3 + 1]! / q) + ',' + Math.round(positions[i * 3 + 2]! / q);
    let id = seen.get(k);
    if (id === undefined) { id = seen.size; seen.set(k, id); }
    ids[i] = id;
  }
  return ids;
}

export function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return NaN;
  const atIdx = clamp(p, 0, 1) * (sorted.length - 1);
  const lo = Math.floor(atIdx), hi = Math.ceil(atIdx);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (atIdx - lo);
}
export function statsOf(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((s, v) => s + v, 0);
  return {
    count: sorted.length,
    min: sorted[0] ?? null, max: sorted[sorted.length - 1] ?? null,
    mean: sorted.length ? sum / sorted.length : null,
    p5: sorted.length ? percentile(sorted, 0.05) : null,
    p25: sorted.length ? percentile(sorted, 0.25) : null,
    median: sorted.length ? percentile(sorted, 0.5) : null,
    p75: sorted.length ? percentile(sorted, 0.75) : null,
    p95: sorted.length ? percentile(sorted, 0.95) : null,
  };
}

// --- BVH over triangles ---------------------------------------------------
interface BvhNode { min: Vec3; max: Vec3; left: number; right: number; start: number; count: number }

/**
 * Median-split BVH. One structure serves ray casts (thickness), closest
 * point (snapping) and pair traversal (clearance), so all three agree on
 * the same geometry. Degenerate triangles are excluded from the tree.
 */
export class TriangleBvh {
  readonly nodes: BvhNode[] = [];
  readonly order: number[] = []; // triangle indices, reordered by leaf
  readonly degenerate: number;
  /** Per-triangle AABBs (xyz min then xyz max per triangle), for pruning. */
  readonly triBounds: Float64Array;
  constructor(readonly positions: number[], readonly indices: number[]) {
    const tris: number[] = [];
    let degenerate = 0;
    for (let t = 0; t < indices.length / 3; t++) {
      const a = at(positions, indices[t * 3]!), b = at(positions, indices[t * 3 + 1]!), c = at(positions, indices[t * 3 + 2]!);
      if (len(cross(sub(b, a), sub(c, a))) === 0) degenerate++;
      else tris.push(t);
    }
    this.degenerate = degenerate;
    this.triBounds = new Float64Array((indices.length / 3) * 6);
    this.triCentroids = new Float64Array(indices.length);
    for (let t = 0; t < indices.length / 3; t++) {
      const b = this.triBoundsOf(t);
      this.triBounds.set([...b.min, ...b.max], t * 6);
      this.triCentroids.set(b.centroid, t * 3);
    }
    if (tris.length) this.build(tris);
  }
  private triCentroids: Float64Array;
  private triBoundsOf(t: number): { min: Vec3; max: Vec3; centroid: Vec3 } {
    const a = at(this.positions, this.indices[t * 3]!), b = at(this.positions, this.indices[t * 3 + 1]!), c = at(this.positions, this.indices[t * 3 + 2]!);
    const min: Vec3 = [Math.min(a[0], b[0], c[0]), Math.min(a[1], b[1], c[1]), Math.min(a[2], b[2], c[2])];
    const max: Vec3 = [Math.max(a[0], b[0], c[0]), Math.max(a[1], b[1], c[1]), Math.max(a[2], b[2], c[2])];
    return { min, max, centroid: scale(add(a, add(b, c)), 1 / 3) };
  }
  private build(tris: number[]): number {
    // In-place median partition over `order` (quickselect): O(n log n)
    // total with no per-node array slicing/sorting.
    this.order.push(...tris);
    const buildRange = (start: number, end: number): number => {
      const node: BvhNode = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity], left: -1, right: -1, start: 0, count: 0 };
      const nodeIndex = this.nodes.length;
      this.nodes.push(node);
      const cMin: Vec3 = [Infinity, Infinity, Infinity], cMax: Vec3 = [-Infinity, -Infinity, -Infinity];
      for (let i = start; i < end; i++) {
        const t = this.order[i]!;
        for (let k = 0; k < 3; k++) {
          node.min[k] = Math.min(node.min[k]!, this.triBounds[t * 6 + k]!);
          node.max[k] = Math.max(node.max[k]!, this.triBounds[t * 6 + 3 + k]!);
          const c = this.triCentroids[t * 3 + k]!;
          cMin[k] = Math.min(cMin[k]!, c); cMax[k] = Math.max(cMax[k]!, c);
        }
      }
      const count = end - start;
      if (count <= 8) { node.start = start; node.count = count; return nodeIndex; }
      const extent = sub(cMax, cMin);
      const axis = extent[0] >= extent[1] && extent[0] >= extent[2] ? 0 : extent[1] >= extent[2] ? 1 : 2;
      const mid = start + (count >> 1);
      // Quickselect partition by centroid[axis] around mid.
      let lo = start, hi = end - 1;
      const key = (i: number) => this.triCentroids[this.order[i]! * 3 + axis]!;
      while (lo < hi) {
        const pivot = key((lo + hi) >> 1);
        let i = lo, j = hi;
        while (i <= j) {
          while (key(i) < pivot) i++;
          while (key(j) > pivot) j--;
          if (i <= j) { [this.order[i], this.order[j]] = [this.order[j]!, this.order[i]!]; i++; j--; }
        }
        if (mid <= j) hi = j;
        else if (mid >= i) lo = i;
        else break;
      }
      node.left = buildRange(start, mid);
      node.right = buildRange(mid, end);
      return nodeIndex;
    };
    return buildRange(0, tris.length);
  }
  tri(t: number): [Vec3, Vec3, Vec3] {
    return [at(this.positions, this.indices[t * 3]!), at(this.positions, this.indices[t * 3 + 1]!), at(this.positions, this.indices[t * 3 + 2]!)];
  }
  /** Nearest ray hit with t in (minT, maxT]; Möller–Trumbore, double-sided. */
  raycast(origin: Vec3, dir: Vec3, minT = 1e-9, maxT = Infinity):
    { t: number; face: number; point: Vec3; barycentric: [number, number, number] } | null {
    if (!this.nodes.length) return null;
    let best: { t: number; face: number; barycentric: [number, number, number] } | null = null;
    const stack = [0];
    while (stack.length) {
      const node = this.nodes[stack.pop()!]!;
      if (!rayHitsBox(origin, dir, node.min, node.max, minT, best?.t ?? maxT)) continue;
      if (node.count) {
        for (let i = node.start; i < node.start + node.count; i++) {
          const t = this.order[i]!;
          const [a, b, c] = this.tri(t);
          const hit = rayTriangle(origin, dir, a, b, c);
          if (hit && hit.t > minT && hit.t <= maxT && (!best || hit.t < best.t))
            best = { t: hit.t, face: t, barycentric: hit.barycentric };
        }
      } else { stack.push(node.left, node.right); }
    }
    return best ? { ...best, point: add(origin, scale(dir, best.t)) } : null;
  }
  /** Closest point on any triangle (branch and bound on box distance). */
  closestPoint(p: Vec3): { point: Vec3; face: number; distance: number; barycentric: [number, number, number] } | null {
    if (!this.nodes.length) return null;
    let best: { point: Vec3; face: number; distance: number; barycentric: [number, number, number] } | null = null;
    const stack: [number, number][] = [[0, boxDistance(p, this.nodes[0]!.min, this.nodes[0]!.max)]];
    while (stack.length) {
      // Visit nearest box first so the bound tightens early.
      let bi = 0;
      for (let i = 1; i < stack.length; i++) if (stack[i]![1] < stack[bi]![1]) bi = i;
      const [ni, bd] = stack.splice(bi, 1)[0]!;
      if (best && bd >= best.distance) continue;
      const node = this.nodes[ni]!;
      if (node.count) {
        for (let i = node.start; i < node.start + node.count; i++) {
          const t = this.order[i]!;
          const [a, b, c] = this.tri(t);
          const cp = closestPointTriangle(p, a, b, c);
          const d = dist(p, cp.point);
          if (!best || d < best.distance) best = { point: cp.point, face: t, distance: d, barycentric: cp.barycentric };
        }
      } else {
        for (const child of [node.left, node.right])
          stack.push([child, boxDistance(p, this.nodes[child]!.min, this.nodes[child]!.max)]);
      }
    }
    return best;
  }
}

export function boxDistance(p: Vec3, min: Vec3, max: Vec3): number {
  let s = 0;
  for (let k = 0; k < 3; k++) {
    const d = p[k]! < min[k]! ? min[k]! - p[k]! : p[k]! > max[k]! ? p[k]! - max[k]! : 0;
    s += d * d;
  }
  return Math.sqrt(s);
}
/** Distance between two AABBs (0 when they overlap). */
export function boxBoxDistance(aMin: Vec3, aMax: Vec3, bMin: Vec3, bMax: Vec3): number {
  let s = 0;
  for (let k = 0; k < 3; k++) {
    const d = Math.max(aMin[k]! - bMax[k]!, bMin[k]! - aMax[k]!, 0);
    s += d * d;
  }
  return Math.sqrt(s);
}
function rayHitsBox(o: Vec3, d: Vec3, min: Vec3, max: Vec3, tMin: number, tMax: number): boolean {
  let lo = tMin, hi = tMax;
  for (let k = 0; k < 3; k++) {
    if (Math.abs(d[k]!) < 1e-15) {
      if (o[k]! < min[k]! || o[k]! > max[k]!) return false;
    } else {
      let t1 = (min[k]! - o[k]!) / d[k]!, t2 = (max[k]! - o[k]!) / d[k]!;
      if (t1 > t2) [t1, t2] = [t2, t1];
      lo = Math.max(lo, t1); hi = Math.min(hi, t2);
      if (lo > hi) return false;
    }
  }
  return true;
}
export function rayTriangle(o: Vec3, d: Vec3, a: Vec3, b: Vec3, c: Vec3):
  { t: number; barycentric: [number, number, number] } | null {
  const e1 = sub(b, a), e2 = sub(c, a);
  const p = cross(d, e2);
  const det = dot(e1, p);
  if (Math.abs(det) < 1e-15) return null;
  const inv = 1 / det;
  const tv = sub(o, a);
  const u = dot(tv, p) * inv;
  if (u < -1e-12 || u > 1 + 1e-12) return null;
  const q = cross(tv, e1);
  const v = dot(d, q) * inv;
  if (v < -1e-12 || u + v > 1 + 1e-12) return null;
  const t = dot(e2, q) * inv;
  if (!(t > 0)) return null;
  return { t, barycentric: [1 - u - v, u, v] };
}

/** Closest point on triangle abc to p, with barycentric weights. */
export function closestPointTriangle(p: Vec3, a: Vec3, b: Vec3, c: Vec3):
  { point: Vec3; barycentric: [number, number, number] } {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return { point: a, barycentric: [1, 0, 0] };
  const bp = sub(p, b);
  const d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return { point: b, barycentric: [0, 1, 0] };
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return { point: add(a, scale(ab, v)), barycentric: [1 - v, v, 0] };
  }
  const cp = sub(p, c);
  const d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return { point: c, barycentric: [0, 0, 1] };
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return { point: add(a, scale(ac, w)), barycentric: [1 - w, 0, w] };
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return { point: add(b, scale(sub(c, b), w)), barycentric: [0, 1 - w, w] };
  }
  const denom = 1 / (va + vb + vc);
  const v = vb * denom, w = vc * denom;
  return { point: add(a, add(scale(ab, v), scale(ac, w))), barycentric: [1 - v - w, v, w] };
}

/** Closest points between segments p1q1 and p2q2. */
export function closestSegmentSegment(p1: Vec3, q1: Vec3, p2: Vec3, q2: Vec3):
  { pointA: Vec3; pointB: Vec3; distance: number } {
  const d1 = sub(q1, p1), d2 = sub(q2, p2), r = sub(p1, p2);
  const a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r);
  let s: number, t: number;
  if (a <= 1e-30 && e <= 1e-30) { s = 0; t = 0; }
  else if (a <= 1e-30) { s = 0; t = clamp(f / e, 0, 1); }
  else {
    const c = dot(d1, r);
    if (e <= 1e-30) { t = 0; s = clamp(-c / a, 0, 1); }
    else {
      const b = dot(d1, d2), denom = a * e - b * b;
      s = denom > 1e-30 ? clamp((b * f - c * e) / denom, 0, 1) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = clamp(-c / a, 0, 1); }
      else if (t > 1) { t = 1; s = clamp((b - c) / a, 0, 1); }
    }
  }
  const pointA = add(p1, scale(d1, s)), pointB = add(p2, scale(d2, t));
  return { pointA, pointB, distance: dist(pointA, pointB) };
}

/** Exact triangle–triangle distance with witness points. */
export function triangleDistance(a1: Vec3, b1: Vec3, c1: Vec3, a2: Vec3, b2: Vec3, c2: Vec3):
  { distance: number; pointA: Vec3; pointB: Vec3 } {
  if (trianglesIntersect(a1, b1, c1, a2, b2, c2)) {
    // Witness: midpoint of the closest edge pair (distance is what matters).
    const w = closestSegmentSegment(a1, b1, a2, b2);
    return { distance: 0, pointA: w.pointA, pointB: w.pointB };
  }
  let best = { distance: Infinity, pointA: a1, pointB: a2 };
  const consider = (pointA: Vec3, pointB: Vec3) => {
    const d = dist(pointA, pointB);
    if (d < best.distance) best = { distance: d, pointA, pointB };
  };
  for (const p of [a1, b1, c1]) consider(p, closestPointTriangle(p, a2, b2, c2).point);
  for (const p of [a2, b2, c2]) consider(closestPointTriangle(p, a1, b1, c1).point, p);
  const edges1: [Vec3, Vec3][] = [[a1, b1], [b1, c1], [c1, a1]];
  const edges2: [Vec3, Vec3][] = [[a2, b2], [b2, c2], [c2, a2]];
  for (const [p1, q1] of edges1) for (const [p2, q2] of edges2) {
    const w = closestSegmentSegment(p1, q1, p2, q2);
    consider(w.pointA, w.pointB);
  }
  return best;
}

/** Segment–triangle intersection (for tri–tri crossing tests). */
function segmentHitsTriangle(p: Vec3, q: Vec3, a: Vec3, b: Vec3, c: Vec3): boolean {
  const d = sub(q, p);
  const l = len(d);
  if (l === 0) return false;
  const hit = rayTriangle(p, scale(d, 1 / l), a, b, c);
  return !!hit && hit.t <= l + 1e-12;
}
export function trianglesIntersect(a1: Vec3, b1: Vec3, c1: Vec3, a2: Vec3, b2: Vec3, c2: Vec3): boolean {
  const edges1: [Vec3, Vec3][] = [[a1, b1], [b1, c1], [c1, a1]];
  const edges2: [Vec3, Vec3][] = [[a2, b2], [b2, c2], [c2, a2]];
  for (const [p, q] of edges1) if (segmentHitsTriangle(p, q, a2, b2, c2)) return true;
  for (const [p, q] of edges2) if (segmentHitsTriangle(p, q, a1, b1, c1)) return true;
  // Coplanar overlap: no edge pierces, but projections may still overlap.
  const n = cross(sub(b1, a1), sub(c1, a1));
  if (len(n) > 0 && Math.abs(dot(unit(n), sub(a2, a1))) < 1e-12) {
    const cp = closestPointTriangle(a2, a1, b1, c1);
    if (dist(cp.point, a2) < 1e-12) return true;
    const cp2 = closestPointTriangle(a1, a2, b2, c2);
    if (dist(cp2.point, a1) < 1e-12) return true;
  }
  return false;
}
