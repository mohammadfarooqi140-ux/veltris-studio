/**
 * Optimisation & collision (Alpha.4) — mesh core.
 *
 * Interface contract (see README.md): every function here is pure — inputs are
 * never mutated, outputs are fresh arrays. A mesh is the same shape the rest
 * of Veltris already uses (modeling/basis Mesh / Scene meshes) plus an
 * optional per-triangle material list, which is how material boundaries are
 * carried through simplification, merging and LOD generation.
 */
export type Vec3 = [number, number, number];
export interface OptMesh {
  name?: string;
  positions: number[];            // xyz triples
  indices: number[];              // triangle triples
  normals?: number[];             // xyz triples, same count as positions
  uvs?: number[];                 // uv pairs, same count as positions
  /** One entry per triangle; null/undefined = unassigned. Boundaries between
   *  different entries are treated as features by the simplifier. */
  faceMaterials?: (string | null)[];
}
export interface MeshStats {
  vertices: number; triangles: number; degenerateTriangles: number;
  unusedVertices: number; boundaryEdges: number; nonManifoldEdges: number;
  watertight: boolean; signedVolume: number; surfaceArea: number;
  boundsMin: Vec3; boundsMax: Vec3; diagonal: number; materials: string[];
}
export const triCount = (m: OptMesh) => m.indices.length / 3;
export const vertCount = (m: OptMesh) => m.positions.length / 3;
export const at = (p: number[], i: number): Vec3 => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 =>
  [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
export const norm = (a: Vec3): Vec3 => { const l = len(a) || 1; return scale(a, 1 / l); };
export const centroid = (m: OptMesh): Vec3 => {
  const c: Vec3 = [0, 0, 0]; const n = vertCount(m) || 1;
  for (let i = 0; i < vertCount(m); i++) { const p = at(m.positions, i); c[0] += p[0] / n; c[1] += p[1] / n; c[2] += p[2] / n; }
  return c;
};

export function validateMesh(m: OptMesh): void {
  if (!m || !Array.isArray(m.positions) || !Array.isArray(m.indices)) throw new Error('mesh requires positions and indices arrays');
  if (m.positions.length % 3 || m.indices.length % 3) throw new Error('positions/indices length must be a multiple of 3');
  if (!m.indices.length) throw new Error('mesh has no triangles');
  const n = vertCount(m);
  for (const x of m.positions) if (!Number.isFinite(x)) throw new Error('non-finite position');
  for (const j of m.indices) if (!Number.isInteger(j) || j < 0 || j >= n) throw new Error('index out of range: ' + j);
  if (m.normals && m.normals.length !== m.positions.length) throw new Error('normals length mismatch');
  if (m.normals) for (const x of m.normals) if (!Number.isFinite(x)) throw new Error('non-finite normal');
  if (m.uvs && m.uvs.length !== n * 2) throw new Error('uvs length mismatch');
  if (m.uvs) for (const x of m.uvs) if (!Number.isFinite(x)) throw new Error('non-finite uv');
  if (m.faceMaterials !== undefined) {
    // Type-check entries, not just length: a numeric/object entry would
    // otherwise string-coerce downstream (e.g. cache canonical bytes) and
    // collide with the genuine string material of the same spelling.
    if (!Array.isArray(m.faceMaterials) || m.faceMaterials.length !== triCount(m)
        || m.faceMaterials.some(x => x !== null && typeof x !== 'string'))
      throw new Error('faceMaterials must hold one material name string or null per triangle');
  }
}
export const cloneMesh = (m: OptMesh): OptMesh => ({
  name: m.name, positions: m.positions.slice(), indices: m.indices.slice(),
  normals: m.normals?.slice(), uvs: m.uvs?.slice(), faceMaterials: m.faceMaterials?.slice(),
});

export function meshStats(m: OptMesh): MeshStats {
  validateMesh(m);
  const used = new Uint8Array(vertCount(m));
  const edges = new Map<string, number>();
  let degenerate = 0, volume = 0, area = 0;
  const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < vertCount(m); i++) { const p = at(m.positions, i); for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); } }
  // Edge topology is judged on position-welded vertices: uv/normal seams
  // duplicate render vertices but do not open the surface.
  const weld = new Int32Array(vertCount(m)); const weldSeen = new Map<string, number>();
  const quantum = Math.max(len(sub(hi, lo)) * 1e-9, 1e-12);
  for (let i = 0; i < vertCount(m); i++) {
    const k = at(m.positions, i).map(x => Math.round(x / quantum)).join(',');
    if (!weldSeen.has(k)) weldSeen.set(k, weldSeen.size);
    weld[i] = weldSeen.get(k)!;
  }
  for (let t = 0; t < triCount(m); t++) {
    const [ia, ib, ic] = [m.indices[t * 3], m.indices[t * 3 + 1], m.indices[t * 3 + 2]];
    used[ia] = used[ib] = used[ic] = 1;
    const a = at(m.positions, ia), b = at(m.positions, ib), c = at(m.positions, ic);
    const cr = cross(sub(b, a), sub(c, a));
    if (len(cr) < 1e-14) degenerate++;
    area += len(cr) / 2;
    // Sum signed volume relative to the bounds corner, not the origin:
    // dot(a, cross(b, c)) catastrophically cancels for meshes translated
    // far from the origin (unit cube at 1e8 reported volume 8.3e7).
    // Identical for closed meshes; open-mesh signed volume is
    // reference-dependent either way.
    volume += dot(sub(a, lo), cross(sub(b, lo), sub(c, lo))) / 6;
    for (const [u0, v0] of [[ia, ib], [ib, ic], [ic, ia]] as const) {
      const u = weld[u0], v = weld[v0]; if (u === v) continue;
      const k = u < v ? u + '_' + v : v + '_' + u;
      edges.set(k, (edges.get(k) ?? 0) + 1);
    }
  }
  let boundary = 0, nonManifold = 0;
  for (const c of edges.values()) { if (c === 1) boundary++; else if (c > 2) nonManifold++; }
  return {
    vertices: vertCount(m), triangles: triCount(m), degenerateTriangles: degenerate,
    unusedVertices: used.reduce((s, u) => s + (1 - u), 0),
    boundaryEdges: boundary, nonManifoldEdges: nonManifold,
    watertight: boundary === 0 && nonManifold === 0 && degenerate === 0,
    signedVolume: volume, surfaceArea: area, boundsMin: lo, boundsMax: hi,
    diagonal: len(sub(hi, lo)),
    materials: [...new Set((m.faceMaterials ?? []).filter((x): x is string => !!x))],
  };
}

/** Angle-weighted smooth normals (same convention as modeling/basis). */
export function computeNormals(m: OptMesh): number[] {
  const out = new Array(m.positions.length).fill(0);
  for (let t = 0; t < triCount(m); t++) {
    const idx = [m.indices[t * 3], m.indices[t * 3 + 1], m.indices[t * 3 + 2]];
    const [a, b, c] = idx.map(i => at(m.positions, i));
    const cr = cross(sub(b, a), sub(c, a)); const s = len(cr);
    if (s < 1e-15) continue;
    const ang = [Math.atan2(s, dot(sub(b, a), sub(c, a))), Math.atan2(s, dot(sub(a, b), sub(c, b))), 0];
    ang[2] = Math.PI - ang[0] - ang[1];
    idx.forEach((vi, k) => { for (let j = 0; j < 3; j++) out[vi * 3 + j] += cr[j] * ang[k] / s; });
  }
  for (let i = 0; i < vertCount(m); i++) { const n = norm(at(out, i)); out[i * 3] = n[0]; out[i * 3 + 1] = n[1]; out[i * 3 + 2] = n[2]; }
  return out;
}

export interface OptimiseReport {
  before: { vertices: number; triangles: number };
  after: { vertices: number; triangles: number };
  weldedVertices: number; removedDegenerate: number; removedUnused: number;
  duplicateTrianglesRemoved: number; cacheReordered: boolean;
  /** Mean triangles between reuses of a vertex in index order (lower = better
   *  vertex-cache locality). Measured, not a hardware ACMR claim. */
  vertexReuseDistanceBefore: number; vertexReuseDistanceAfter: number;
}
function reuseDistance(indices: number[]): number {
  const last = new Map<number, number>(); let sum = 0, count = 0;
  for (let t = 0; t < indices.length / 3; t++) for (let k = 0; k < 3; k++) {
    const v = indices[t * 3 + k]; const prev = last.get(v);
    if (prev !== undefined) { sum += t - prev; count++; }
    last.set(v, t);
  }
  return count ? sum / count : 0;
}
/**
 * Lossless vertex/index optimisation: welds vertices that are identical in
 * position AND uv AND normal (so seams survive), drops degenerate/duplicate
 * triangles and unused vertices, then reorders triangles greedily for vertex
 * cache locality and renumbers vertices in first-use order. No position,
 * uv or normal value is changed.
 */
export function optimiseVertices(input: OptMesh, opts: { reorderForCache?: boolean } = {}): { mesh: OptMesh; report: OptimiseReport } {
  validateMesh(input);
  const m = cloneMesh(input);
  const before = { vertices: vertCount(m), triangles: triCount(m) };
  const reuseBefore = reuseDistance(m.indices);
  const keyOf = (i: number) => {
    let k = m.positions.slice(i * 3, i * 3 + 3).join(',');
    if (m.uvs) k += '|' + m.uvs[i * 2] + ',' + m.uvs[i * 2 + 1];
    if (m.normals) k += '|' + m.normals.slice(i * 3, i * 3 + 3).join(',');
    return k;
  };
  const remap = new Int32Array(vertCount(m)); const seen = new Map<string, number>();
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [];
  for (let i = 0; i < vertCount(m); i++) {
    const k = keyOf(i); let id = seen.get(k);
    if (id === undefined) {
      id = positions.length / 3; seen.set(k, id);
      positions.push(...at(m.positions, i));
      if (m.normals) normals.push(...at(m.normals, i));
      if (m.uvs) uvs.push(m.uvs[i * 2], m.uvs[i * 2 + 1]);
    }
    remap[i] = id;
  }
  const welded = vertCount(m) - positions.length / 3;
  let indices: number[] = []; let faceMaterials: (string | null)[] | undefined = m.faceMaterials ? [] : undefined;
  let degenerate = 0, duplicates = 0;
  const triSeen = new Set<string>();
  for (let t = 0; t < triCount(m); t++) {
    const tri = [remap[m.indices[t * 3]], remap[m.indices[t * 3 + 1]], remap[m.indices[t * 3 + 2]]];
    const [a, b, c] = tri.map(i => at(positions, i));
    if (tri[0] === tri[1] || tri[1] === tri[2] || tri[2] === tri[0] || len(cross(sub(b, a), sub(c, a))) < 1e-14) { degenerate++; continue; }
    const sorted = [...tri].sort((x, y) => x - y).join('_') + '|' + (m.faceMaterials?.[t] ?? '');
    if (triSeen.has(sorted)) { duplicates++; continue; }
    triSeen.add(sorted);
    indices.push(...tri); faceMaterials?.push(m.faceMaterials![t]);
  }
  if (!indices.length) throw new Error('optimiseVertices: every triangle was degenerate/duplicate');
  const reorder = opts.reorderForCache !== false;
  if (reorder) {
    // Greedy cache-friendly order: always take the pending triangle sharing
    // the most vertices with the last 32 emitted vertices (Tipsify-lite).
    const tris: number[][] = []; for (let t = 0; t < indices.length; t += 3) tris.push(indices.slice(t, t + 3));
    const mats = faceMaterials ? [...faceMaterials] : undefined;
    const vertTris = new Map<number, number[]>();
    tris.forEach((tri, t) => tri.forEach(v => { (vertTris.get(v) ?? vertTris.set(v, []).get(v)!).push(t); }));
    const done = new Uint8Array(tris.length); const order: number[] = [];
    const recent: number[] = []; const recentSet = new Set<number>();
    let remaining = tris.length, cursor = 0;
    while (remaining > 0) {
      let best = -1, bestScore = -1;
      const candidates = new Set<number>();
      for (const v of recentSet) for (const t of vertTris.get(v) ?? []) if (!done[t]) candidates.add(t);
      if (!candidates.size) { while (cursor < tris.length && done[cursor]) cursor++; best = cursor; }
      else for (const t of candidates) {
        const score = tris[t].reduce((s, v) => s + (recentSet.has(v) ? 1 : 0), 0);
        if (score > bestScore) { bestScore = score; best = t; }
      }
      done[best] = 1; order.push(best); remaining--;
      for (const v of tris[best]) { recent.push(v); recentSet.add(v); }
      while (recent.length > 96) { const old = recent.shift()!; if (!recent.includes(old)) recentSet.delete(old); }
    }
    indices = order.flatMap(t => tris[t]);
    if (mats) faceMaterials = order.map(t => mats[t]);
  }
  // Renumber in first-use order; drops unused vertices.
  const renumber = new Map<number, number>(); const outIdx: number[] = [];
  for (const v of indices) { if (!renumber.has(v)) renumber.set(v, renumber.size); outIdx.push(renumber.get(v)!); }
  const pick = (arr: number[], stride: number) => [...renumber.keys()].flatMap(old => arr.slice(old * stride, old * stride + stride));
  const mesh: OptMesh = {
    name: m.name, positions: pick(positions, 3), indices: outIdx,
    normals: m.normals ? pick(normals, 3) : undefined,
    uvs: m.uvs ? pick(uvs, 2) : undefined, faceMaterials,
  };
  return {
    mesh,
    report: {
      before, after: { vertices: vertCount(mesh), triangles: triCount(mesh) },
      weldedVertices: welded, removedDegenerate: degenerate,
      removedUnused: positions.length / 3 - vertCount(mesh),
      duplicateTrianglesRemoved: duplicates, cacheReordered: reorder,
      vertexReuseDistanceBefore: reuseBefore, vertexReuseDistanceAfter: reuseDistance(outIdx),
    },
  };
}

/** Merge meshes (optional per-mesh translation + uniform scale). Material
 *  boundaries are preserved through faceMaterials; pass materialFor to label
 *  meshes that carry none. Normals/uvs survive only if every input has them. */
export function mergeMeshes(parts: { mesh: OptMesh; translate?: Vec3; scale?: number; material?: string }[], name = 'merged'): OptMesh {
  if (!parts.length) throw new Error('mergeMeshes: no parts');
  const allNormals = parts.every(p => p.mesh.normals), allUvs = parts.every(p => p.mesh.uvs);
  const out: OptMesh = { name, positions: [], indices: [], normals: allNormals ? [] : undefined, uvs: allUvs ? [] : undefined, faceMaterials: [] };
  for (const part of parts) {
    validateMesh(part.mesh);
    const base = vertCount(out), s = part.scale ?? 1, t = part.translate ?? [0, 0, 0] as Vec3;
    for (let i = 0; i < vertCount(part.mesh); i++) {
      const p = at(part.mesh.positions, i);
      out.positions.push(p[0] * s + t[0], p[1] * s + t[1], p[2] * s + t[2]);
      if (allNormals) out.normals!.push(...at(part.mesh.normals!, i));
      if (allUvs) out.uvs!.push(part.mesh.uvs![i * 2], part.mesh.uvs![i * 2 + 1]);
    }
    out.indices.push(...part.mesh.indices.map(i => i + base));
    for (let f = 0; f < triCount(part.mesh); f++) out.faceMaterials!.push(part.mesh.faceMaterials?.[f] ?? part.material ?? null);
  }
  return out;
}

/** FNV-1a over quantised values — deterministic across runs/platforms. */
function hashValues(values: number[], quantum: number): string {
  let h = 0x811c9dc5;
  for (const v of values) {
    let q = Math.round(v / quantum) | 0;
    for (let b = 0; b < 4; b++) { h ^= q & 0xff; h = Math.imul(h, 0x01000193); q >>= 8; }
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
export interface RepeatedGroup {
  kind: 'identical' | 'same-shape'; // identical: same local coords; same-shape: same up to translation+uniform scale
  names: string[]; trianglesEach: number; verticesEach: number;
  /** Triangles saved by instancing one copy instead of storing every copy. */
  instancingSavingTriangles: number;
}
/**
 * Repeated-geometry detection. 'identical' groups share exact local geometry
 * (safe to instance with per-instance transforms). 'same-shape' groups match
 * after centring + uniform-scale normalisation — instancing those needs a
 * per-instance scale, which is fine for uniform scale only. Rotation is NOT
 * normalised away (a rotated copy hashes differently) — stated limit.
 * Hashing is order-sensitive: same shape with permuted vertex order will not
 * match. That keeps false positives at zero at the cost of some misses.
 */
export function findRepeatedGeometry(meshes: OptMesh[]): RepeatedGroup[] {
  const byKey = new Map<string, { kind: RepeatedGroup['kind']; items: OptMesh[] }>();
  for (const m of meshes) {
    validateMesh(m);
    const exact = 'e:' + triCount(m) + ':' + hashValues(m.positions, 1e-6) + ':' + hashValues(m.indices, 1);
    const c = centroid(m); const s = meshStats(m).diagonal || 1;
    const centred: number[] = [];
    for (let i = 0; i < vertCount(m); i++) { const p = at(m.positions, i); centred.push((p[0] - c[0]) / s, (p[1] - c[1]) / s, (p[2] - c[2]) / s); }
    const shape = 's:' + triCount(m) + ':' + hashValues(centred, 1e-5) + ':' + hashValues(m.indices, 1);
    for (const [key, kind] of [[exact, 'identical'], [shape, 'same-shape']] as const) {
      const g = byKey.get(key) ?? { kind, items: [] }; g.items.push(m); byKey.set(key, g);
    }
  }
  const claimed = new Set<OptMesh>(); const groups: RepeatedGroup[] = [];
  // Exact groups first so a mesh is never reported twice.
  for (const kind of ['identical', 'same-shape'] as const) {
    for (const g of byKey.values()) {
      if (g.kind !== kind) continue;
      const items = g.items.filter(m => !claimed.has(m));
      if (items.length < 2) continue;
      items.forEach(m => claimed.add(m));
      groups.push({
        kind, names: items.map(m => m.name ?? '(unnamed)'),
        trianglesEach: triCount(items[0]), verticesEach: vertCount(items[0]),
        instancingSavingTriangles: triCount(items[0]) * (items.length - 1),
      });
    }
  }
  return groups;
}

/** Exact point-to-triangle distance (Ericson, Real-Time Collision Detection). */
export function pointTriangleDistance(p: Vec3, a: Vec3, b: Vec3, c: Vec3): number {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return len(ap);
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return len(bp);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); return len(sub(p, add(a, scale(ab, v)))); }
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return len(cp);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); return len(sub(p, add(a, scale(ac, w)))); }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    return len(sub(p, add(b, scale(sub(c, b), w))));
  }
  const denom = 1 / (va + vb + vc), v = vb * denom, w = vc * denom;
  return len(sub(p, add(a, add(scale(ab, v), scale(ac, w)))));
}
export interface DeviationReport {
  /** Sampled symmetric estimate — NOT a certified Hausdorff bound. */
  sampledMax: number; sampledMean: number; samplesUsed: number;
  relativeToDiagonal: number; method: string;
}
/**
 * Deviation estimate between an original and a simplified mesh: sample
 * original vertices + triangle centroids, measure exact distance to the
 * simplified surface (uniform-grid accelerated), and vice versa. Sampled, so
 * it can understate the true worst point between samples — reported as an
 * estimate everywhere it is used.
 */
export function measureDeviation(original: OptMesh, simplified: OptMesh, maxSamples = 4000): DeviationReport {
  const samplePoints = (m: OptMesh): Vec3[] => {
    const pts: Vec3[] = [];
    const vStep = Math.max(1, Math.ceil(vertCount(m) / (maxSamples / 4)));
    for (let i = 0; i < vertCount(m); i += vStep) pts.push(at(m.positions, i));
    const tStep = Math.max(1, Math.ceil(triCount(m) / (maxSamples / 4)));
    for (let t = 0; t < triCount(m); t += tStep) {
      const [a, b, c] = [0, 1, 2].map(k => at(m.positions, m.indices[t * 3 + k]));
      pts.push(scale(add(add(a, b), c), 1 / 3));
    }
    return pts;
  };
  const distanceField = (m: OptMesh) => {
    // Uniform grid over triangle AABBs; expand ring search until found.
    const st = meshStats(m); const diag = st.diagonal || 1; const cell = diag / 24;
    const grid = new Map<string, number[]>();
    const key = (x: number, y: number, z: number) => x + ',' + y + ',' + z;
    for (let t = 0; t < triCount(m); t++) {
      const pts = [0, 1, 2].map(k => at(m.positions, m.indices[t * 3 + k]));
      const lo = [0, 1, 2].map(k => Math.floor(Math.min(...pts.map(p => p[k])) / cell));
      const hi = [0, 1, 2].map(k => Math.floor(Math.max(...pts.map(p => p[k])) / cell));
      for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) {
        const k = key(x, y, z); (grid.get(k) ?? grid.set(k, []).get(k)!).push(t);
      }
    }
    return (p: Vec3): number => {
      const c = [0, 1, 2].map(k => Math.floor(p[k] / cell));
      let best = Infinity;
      for (let ring = 0; ring <= 26; ring++) {
        const seen = new Set<number>();
        for (let x = c[0] - ring; x <= c[0] + ring; x++)
          for (let y = c[1] - ring; y <= c[1] + ring; y++)
            for (let z = c[2] - ring; z <= c[2] + ring; z++) {
              if (ring && Math.max(Math.abs(x - c[0]), Math.abs(y - c[1]), Math.abs(z - c[2])) !== ring) continue;
              for (const t of grid.get(key(x, y, z)) ?? []) {
                if (seen.has(t)) continue; seen.add(t);
                const [a, b, cc] = [0, 1, 2].map(k => at(m.positions, m.indices[t * 3 + k]));
                best = Math.min(best, pointTriangleDistance(p, a, b, cc));
              }
            }
        if (best <= ring * cell) break; // nothing in a farther ring can beat it
      }
      return best;
    };
  };
  const toSimplified = distanceField(simplified), toOriginal = distanceField(original);
  let max = 0, sum = 0, count = 0;
  for (const p of samplePoints(original)) { const d = toSimplified(p); max = Math.max(max, d); sum += d; count++; }
  for (const p of samplePoints(simplified)) { const d = toOriginal(p); max = Math.max(max, d); sum += d; count++; }
  const diag = meshStats(original).diagonal || 1;
  return {
    sampledMax: max, sampledMean: count ? sum / count : 0, samplesUsed: count,
    relativeToDiagonal: max / diag,
    method: 'sampled symmetric point-to-surface (vertices+centroids, exact point-triangle distance); estimate, not a Hausdorff bound',
  };
}
