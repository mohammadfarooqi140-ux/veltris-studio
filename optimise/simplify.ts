/**
 * Quadric-error-metric (QEM) edge-collapse simplification, implemented here
 * from the published method (Garland & Heckbert, 1997) — no third-party code,
 * so no licence encumbrance beyond this repo's Apache-2.0.
 *
 * Feature preservation, honestly scoped:
 * - Collapse operates on position-welded "nodes". Render vertices that share
 *   a position but differ in uv/normal (seams) move together and keep their
 *   own uv/normal, so UV seams and hard-normal seams are never welded shut.
 * - Boundary, material-boundary and sharp-dihedral edges add penalty
 *   quadrics (planes through the edge, perpendicular to the face), which
 *   makes collapsing across a silhouette/feature expensive; they can also be
 *   locked outright. This preserves features *as far as the target allows* —
 *   at aggressive ratios features still go, and the report says what stopped
 *   the run. There is no view-dependent silhouette guarantee.
 * - A collapse is rejected if it flips any surviving face normal, creates a
 *   degenerate face, or violates the link condition on a manifold edge.
 * - faceMaterials are carried through untouched; a triangle's material never
 *   changes, only triangles die.
 */
import {
  type OptMesh, type Vec3, at, sub, cross, dot, len, norm, scale, add,
  triCount, vertCount, validateMesh, computeNormals, meshStats,
} from './mesh';

export interface SimplifyOptions {
  /** Stop at this many triangles. */
  targetTriangles?: number;
  /** Stop at this fraction of the original triangle count (0..1). Also
   *  accepted as targetPercent (0..100) for callers thinking in percent. */
  targetRatio?: number;
  targetPercent?: number;
  /** Stop when the cheapest remaining collapse's estimated surface deviation
   *  (world units, sqrt of area-normalised quadric error) exceeds this. */
  maxError?: number;
  /** Weight of boundary/material/sharp penalty quadrics. Default 10. */
  featureWeight?: number;
  /** Dihedral angle (degrees) above which an edge counts as sharp. Default 35. */
  sharpAngleDeg?: number;
  lockBoundary?: boolean;
  lockMaterialBoundaries?: boolean;
  /** Keep input normals on surviving vertices instead of recomputing
   *  angle-weighted normals per render vertex (seams stay split either way). */
  keepNormals?: boolean;
}
export interface SimplifyReport {
  before: { vertices: number; triangles: number };
  after: { vertices: number; triangles: number };
  achievedRatio: number; collapses: number;
  stoppedReason: 'target-triangles' | 'target-ratio' | 'max-error' | 'no-valid-collapse' | 'already-at-target';
  /** Estimated deviation of the last / worst accepted collapse (world units). */
  maxCollapseError: number; meanCollapseError: number;
  rejectedFlip: number; rejectedLinkCondition: number; lockedNodes: number;
  featureNodes: { boundary: number; materialBoundary: number; sharp: number; uvSeam: number };
  elapsedMs: number;
}
export interface Preset {
  description: string;
  simplify: Omit<SimplifyOptions, 'targetTriangles' | 'targetRatio' | 'targetPercent' | 'maxError'>;
  /** LOD1..LOD3 target ratios relative to LOD0. */
  lodRatios: [number, number, number];
  /** Suggested switch distances as multiples of the bounding-sphere radius. */
  lodDistanceMultiples: [number, number, number];
}
/** Transparent presets: every number that affects output is right here and
 *  can be overridden field-by-field ('custom' = pass SimplifyOptions). */
export const PRESETS: Record<'max-fidelity' | 'balanced' | 'game-ready' | 'mobile' | 'web', Preset> = {
  'max-fidelity': {
    description: 'Archive/hero assets: features locked, gentle LOD steps.',
    simplify: { featureWeight: 50, sharpAngleDeg: 25, lockBoundary: true, lockMaterialBoundaries: true },
    lodRatios: [0.75, 0.5, 0.3], lodDistanceMultiples: [8, 16, 32],
  },
  'balanced': {
    description: 'Default for most props.',
    simplify: { featureWeight: 10, sharpAngleDeg: 35, lockBoundary: false, lockMaterialBoundaries: true },
    lodRatios: [0.6, 0.35, 0.18], lodDistanceMultiples: [6, 12, 24],
  },
  'game-ready': {
    description: 'Real-time hero/prop budget.',
    simplify: { featureWeight: 5, sharpAngleDeg: 40, lockBoundary: false, lockMaterialBoundaries: false },
    lodRatios: [0.5, 0.25, 0.12], lodDistanceMultiples: [5, 10, 20],
  },
  'mobile': {
    description: 'Mobile GPU budgets; features penalised, not locked.',
    simplify: { featureWeight: 2, sharpAngleDeg: 45, lockBoundary: false, lockMaterialBoundaries: false },
    lodRatios: [0.45, 0.2, 0.08], lodDistanceMultiples: [4, 8, 16],
  },
  'web': {
    description: 'Download-size sensitive; download bytes matter as much as tris.',
    simplify: { featureWeight: 5, sharpAngleDeg: 40, lockBoundary: false, lockMaterialBoundaries: true },
    lodRatios: [0.5, 0.28, 0.14], lodDistanceMultiples: [5, 11, 22],
  },
};
export type PresetName = keyof typeof PRESETS;

// Symmetric 4x4 quadric packed as [a b c d | e f g | h i | j].
type Quadric = Float64Array;
const quadricError = (q: Quadric, p: Vec3) =>
  q[0] * p[0] * p[0] + 2 * q[1] * p[0] * p[1] + 2 * q[2] * p[0] * p[2] + 2 * q[3] * p[0]
  + q[4] * p[1] * p[1] + 2 * q[5] * p[1] * p[2] + 2 * q[6] * p[1]
  + q[7] * p[2] * p[2] + 2 * q[8] * p[2] + q[9];
function addPlane(q: Quadric, n: Vec3, d: number, w: number) {
  const v = [n[0], n[1], n[2], d];
  const idx = [[0, 0], [0, 1], [0, 2], [0, 3], [1, 1], [1, 2], [1, 3], [2, 2], [2, 3], [3, 3]];
  idx.forEach(([i, j], k) => { q[k] += w * v[i] * v[j]; });
}
function optimalPoint(q: Quadric): Vec3 | null {
  // Solve A p = -b where A is the top-left 3x3, b = [q3,q6,q8].
  const [a, b, c, d, e, f, g, h, i] = [q[0], q[1], q[2], q[3], q[4], q[5], q[6], q[7], q[8]];
  const det = a * (e * h - f * f) - b * (b * h - f * c) + c * (b * f - e * c);
  const scaleRef = Math.max(Math.abs(a), Math.abs(e), Math.abs(h), 1e-30);
  if (Math.abs(det) < 1e-12 * scaleRef ** 3) return null;
  const rhs = [-d, -g, -i];
  const solve = (m: number[][]) =>
    (m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1])
      - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0])
      + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])) / det;
  return [
    solve([[rhs[0], b, c], [rhs[1], e, f], [rhs[2], h, i]]),
    solve([[a, rhs[0], c], [b, rhs[1], f], [c, f, rhs[2]]]),
    solve([[a, b, rhs[0]], [b, e, rhs[1]], [c, f, rhs[2]]]),
  ];
}

interface Face { nodes: [number, number, number]; render: [number, number, number]; material: string | null; alive: boolean }
interface Node {
  pos: Vec3; quadric: Quadric; renderVerts: number[]; faces: Set<number>;
  alive: boolean; locked: boolean; version: number;
}

export function simplifyMesh(input: OptMesh, options: SimplifyOptions = {}): { mesh: OptMesh; report: SimplifyReport } {
  const started = performance.now();
  validateMesh(input);
  const featureWeight = options.featureWeight ?? 10;
  const sharpCos = Math.cos((options.sharpAngleDeg ?? 35) * Math.PI / 180);
  const before = { vertices: vertCount(input), triangles: triCount(input) };
  let target = before.triangles;
  let targetReason: SimplifyReport['stoppedReason'] = 'already-at-target';
  if (options.targetTriangles !== undefined) {
    if (!Number.isFinite(options.targetTriangles) || options.targetTriangles < 1)
      throw new Error('targetTriangles must be a finite number >= 1');
    target = Math.floor(options.targetTriangles); targetReason = 'target-triangles';
  }
  if (options.featureWeight !== undefined && !(Number.isFinite(options.featureWeight) && options.featureWeight >= 0))
    throw new Error('featureWeight must be a finite number >= 0');
  if (options.sharpAngleDeg !== undefined && !(Number.isFinite(options.sharpAngleDeg) && options.sharpAngleDeg >= 0 && options.sharpAngleDeg <= 180))
    throw new Error('sharpAngleDeg must be a finite number in [0,180]');
  const ratio = options.targetRatio ?? (options.targetPercent !== undefined ? options.targetPercent / 100 : undefined);
  if (ratio !== undefined) {
    if (!(ratio > 0 && ratio <= 1)) throw new Error('targetRatio must be in (0,1] / targetPercent in (0,100]');
    const byRatio = Math.max(1, Math.floor(before.triangles * ratio));
    if (byRatio < target) { target = byRatio; targetReason = 'target-ratio'; }
  }
  if (options.maxError !== undefined && !(options.maxError >= 0)) throw new Error('maxError must be >= 0');

  // --- Build position-welded nodes -------------------------------------------
  const weldQuantum = Math.max((meshStats(input).diagonal || 1) * 1e-9, 1e-12);
  const nodeOfRender = new Int32Array(before.vertices);
  const nodes: Node[] = [];
  const posKey = new Map<string, number>();
  for (let i = 0; i < before.vertices; i++) {
    const p = at(input.positions, i);
    const k = p.map(x => Math.round(x / weldQuantum)).join(',');
    let id = posKey.get(k);
    if (id === undefined) {
      id = nodes.length; posKey.set(k, id);
      nodes.push({ pos: p, quadric: new Float64Array(10), renderVerts: [], faces: new Set(), alive: true, locked: false, version: 0 });
    }
    nodeOfRender[i] = id; nodes[id].renderVerts.push(i);
  }
  const faces: Face[] = [];
  for (let t = 0; t < before.triangles; t++) {
    const render = [input.indices[t * 3], input.indices[t * 3 + 1], input.indices[t * 3 + 2]] as [number, number, number];
    const ns = render.map(r => nodeOfRender[r]) as [number, number, number];
    if (ns[0] === ns[1] || ns[1] === ns[2] || ns[2] === ns[0]) continue; // degenerate after weld
    const f: Face = { nodes: ns, render, material: input.faceMaterials?.[t] ?? null, alive: true };
    const id = faces.length; faces.push(f);
    ns.forEach(n => nodes[n].faces.add(id));
  }
  let aliveTris = faces.length;
  const stats = meshStats(input);
  const areaNorm = Math.max(stats.surfaceArea, 1e-12);

  // --- Quadrics + feature classification -------------------------------------
  const faceNormal = (f: Face): { n: Vec3; area: number } => {
    const [a, b, c] = f.nodes.map(n => nodes[n].pos);
    const cr = cross(sub(b, a), sub(c, a)); const l = len(cr);
    return { n: l > 0 ? scale(cr, 1 / l) : [0, 0, 0], area: l / 2 };
  };
  for (const f of faces) {
    const { n, area } = faceNormal(f);
    if (!area) continue;
    const d = -dot(n, nodes[f.nodes[0]].pos);
    f.nodes.forEach(node => addPlane(nodes[node].quadric, n, d, area));
  }
  const featureNodes = { boundary: new Set<number>(), materialBoundary: new Set<number>(), sharp: new Set<number>(), uvSeam: new Set<number>() };
  if (input.uvs) nodes.forEach((node, id) => {
    const uvs = new Set(node.renderVerts.map(r => input.uvs![r * 2] + ',' + input.uvs![r * 2 + 1]));
    if (uvs.size > 1) featureNodes.uvSeam.add(id);
  });
  const edgeFaces = new Map<string, number[]>();
  faces.forEach((f, fi) => {
    for (let k = 0; k < 3; k++) {
      const a = f.nodes[k], b = f.nodes[(k + 1) % 3];
      const key = a < b ? a + '_' + b : b + '_' + a;
      (edgeFaces.get(key) ?? edgeFaces.set(key, []).get(key)!).push(fi);
    }
  });
  for (const [key, fis] of edgeFaces) {
    const [a, b] = key.split('_').map(Number);
    const mats = new Set(fis.map(fi => faces[fi].material));
    const isBoundary = fis.length === 1;
    const isMaterial = mats.size > 1;
    let isSharp = false;
    if (fis.length === 2) {
      const n1 = faceNormal(faces[fis[0]]).n, n2 = faceNormal(faces[fis[1]]).n;
      isSharp = dot(n1, n2) < sharpCos;
    }
    if (isBoundary) { featureNodes.boundary.add(a); featureNodes.boundary.add(b); }
    if (isMaterial) { featureNodes.materialBoundary.add(a); featureNodes.materialBoundary.add(b); }
    if (isSharp) { featureNodes.sharp.add(a); featureNodes.sharp.add(b); }
    if ((isBoundary || isMaterial || isSharp) && featureWeight > 0) {
      // Penalty plane: contains the edge, perpendicular to each adjacent face.
      const pa = nodes[a].pos, pb = nodes[b].pos;
      const edgeDir = norm(sub(pb, pa)); const edgeLen = len(sub(pb, pa));
      const w = featureWeight * edgeLen * edgeLen * (areaNorm / Math.max(stats.diagonal ** 2, 1e-12));
      for (const fi of fis) {
        const n = norm(cross(edgeDir, faceNormal(faces[fi]).n));
        if (len(n) < 0.5) continue;
        const d = -dot(n, pa);
        addPlane(nodes[a].quadric, n, d, w); addPlane(nodes[b].quadric, n, d, w);
      }
    }
    if (isBoundary && options.lockBoundary) nodes[a].locked = nodes[b].locked = true;
    if (isMaterial && options.lockMaterialBoundaries) nodes[a].locked = nodes[b].locked = true;
  }

  // --- Collapse machinery ------------------------------------------------------
  const neighbours = (n: number): Set<number> => {
    const out = new Set<number>();
    for (const fi of nodes[n].faces) { const f = faces[fi]; if (f.alive) f.nodes.forEach(x => { if (x !== n) out.add(x); }); }
    return out;
  };
  interface Candidate { cost: number; a: number; b: number; va: number; vb: number; point: Vec3; err: number }
  const evaluate = (a: number, b: number): Candidate | null => {
    if (!nodes[a].alive || !nodes[b].alive) return null;
    if (nodes[a].locked && nodes[b].locked) return null;
    const q = new Float64Array(10);
    for (let k = 0; k < 10; k++) q[k] = nodes[a].quadric[k] + nodes[b].quadric[k];
    const pa = nodes[a].pos, pb = nodes[b].pos;
    const points: Vec3[] = [];
    if (nodes[a].locked) points.push(pa);
    else if (nodes[b].locked) points.push(pb);
    else {
      const opt = optimalPoint(q);
      if (opt && opt.every(Number.isFinite)) {
        // Only accept the optimum near the edge segment; far optima on
        // near-planar quadrics are how simplifiers grow spikes.
        const ab = sub(pb, pa); const t = dot(sub(opt, pa), ab) / Math.max(dot(ab, ab), 1e-30);
        const clamped = add(pa, scale(ab, Math.max(0, Math.min(1, t))));
        if (len(sub(opt, clamped)) <= len(ab)) points.push(opt);
      }
      points.push(pa, pb, scale(add(pa, pb), 0.5));
    }
    let best: Vec3 = points[0], bestErr = Infinity;
    for (const p of points) { const e = quadricError(q, p); if (e < bestErr) { bestErr = e; best = p; } }
    const err = Math.sqrt(Math.max(0, bestErr) / areaNorm);
    return { cost: bestErr, a, b, va: nodes[a].version, vb: nodes[b].version, point: best, err };
  };
  // Binary heap, lazy invalidation by node version.
  const heap: Candidate[] = [];
  const pushHeap = (c: Candidate | null) => {
    if (!c) return; heap.push(c);
    let i = heap.length - 1;
    while (i > 0) { const parent = (i - 1) >> 1; if (heap[parent].cost <= heap[i].cost) break; [heap[parent], heap[i]] = [heap[i], heap[parent]]; i = parent; }
  };
  const popHeap = (): Candidate | undefined => {
    const top = heap[0], last = heap.pop();
    if (heap.length && last) {
      heap[0] = last; let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1; let smallest = i;
        if (l < heap.length && heap[l].cost < heap[smallest].cost) smallest = l;
        if (r < heap.length && heap[r].cost < heap[smallest].cost) smallest = r;
        if (smallest === i) break;
        [heap[smallest], heap[i]] = [heap[i], heap[smallest]]; i = smallest;
      }
    }
    return top;
  };
  const seenEdge = new Set<string>();
  for (const key of edgeFaces.keys()) { const [a, b] = key.split('_').map(Number); pushHeap(evaluate(a, b)); seenEdge.add(key); }

  let collapses = 0, rejectedFlip = 0, rejectedLink = 0;
  let maxCollapseError = 0, errorSum = 0;
  let stoppedReason: SimplifyReport['stoppedReason'] = aliveTris <= target ? 'already-at-target' : 'no-valid-collapse';

  while (aliveTris > target) {
    const cand = popHeap();
    if (!cand) break;
    const { a, b } = cand;
    if (!nodes[a].alive || !nodes[b].alive || nodes[a].version !== cand.va || nodes[b].version !== cand.vb) continue;
    if (options.maxError !== undefined && cand.err > options.maxError) { stoppedReason = 'max-error'; break; }
    // Faces shared by a and b die; the rest must not flip or degenerate.
    const shared: number[] = [], affected: number[] = [];
    for (const fi of nodes[a].faces) if (faces[fi].alive) (faces[fi].nodes.includes(b) ? shared : affected).push(fi);
    for (const fi of nodes[b].faces) if (faces[fi].alive && !faces[fi].nodes.includes(a)) affected.push(fi);
    if (shared.length > 2) { rejectedLink++; continue; } // non-manifold edge: leave it alone
    // A collapse kills every shared face; never let it empty a non-empty
    // mesh (e.g. a tetrahedron asked for 1 triangle stops at 2, honestly
    // reported as no-valid-collapse, instead of returning 0 triangles).
    if (shared.length >= aliveTris) continue;
    // Link condition (manifold case): common neighbours must be exactly the
    // opposite vertices of the shared faces.
    const na = neighbours(a), nb = neighbours(b);
    const opposite = new Set(shared.map(fi => faces[fi].nodes.find(n => n !== a && n !== b)!));
    let linkOk = true;
    for (const n of na) if (nb.has(n) && !opposite.has(n)) { linkOk = false; break; }
    if (!linkOk) { rejectedLink++; continue; }
    let flip = false;
    for (const fi of affected) {
      const f = faces[fi];
      const oldPts = f.nodes.map(n => nodes[n].pos);
      const newPts = f.nodes.map(n => (n === a || n === b) ? cand.point : nodes[n].pos);
      const oldN = cross(sub(oldPts[1], oldPts[0]), sub(oldPts[2], oldPts[0]));
      const newN = cross(sub(newPts[1], newPts[0]), sub(newPts[2], newPts[0]));
      if (len(newN) < 1e-14 || dot(oldN, newN) <= 0) { flip = true; break; }
    }
    if (flip) { rejectedFlip++; continue; }

    // --- Perform collapse b -> a (survivor keeps a's identity) ---
    const survivor = nodes[a].locked || !nodes[b].locked ? a : b;
    const victim = survivor === a ? b : a;
    const S = nodes[survivor], V = nodes[victim];
    S.pos = cand.point;
    for (let k = 0; k < 10; k++) S.quadric[k] += V.quadric[k];
    // Render-vertex merge. Pairing comes from the shared faces first: each
    // face using the collapsed edge pairs its victim/survivor render
    // vertices, which is exactly the chart identity (seams pair correctly).
    // Unpaired victim vertices (charts that only touched the victim) merge
    // into the survivor vertex with the closest uv, unless that uv is far
    // away — then the vertex moves with the node and keeps its own uv, so a
    // disjoint uv island is never smeared across the texture.
    const renderRemap = new Map<number, number>();
    for (const fi of shared) {
      const f = faces[fi];
      const si = f.nodes.indexOf(survivor), vi = f.nodes.indexOf(victim);
      if (si >= 0 && vi >= 0) renderRemap.set(f.render[vi], f.render[si]);
    }
    for (const r of V.renderVerts) {
      if (renderRemap.has(r)) continue;
      let best = -1, bestDist = Infinity;
      for (const sr of S.renderVerts) {
        const d = input.uvs
          ? Math.hypot(input.uvs[r * 2] - input.uvs[sr * 2], input.uvs[r * 2 + 1] - input.uvs[sr * 2 + 1])
          : 0;
        if (d < bestDist) { bestDist = d; best = sr; }
      }
      if (best >= 0 && bestDist <= 0.5) renderRemap.set(r, best);
      else { renderRemap.set(r, r); S.renderVerts.push(r); }
    }
    for (const fi of [...V.faces]) {
      const f = faces[fi];
      if (!f.alive) continue;
      if (f.nodes.includes(survivor)) { f.alive = false; aliveTris--; S.faces.delete(fi); continue; }
      f.nodes = f.nodes.map(n => n === victim ? survivor : n) as [number, number, number];
      f.render = f.render.map(r => renderRemap.get(r) ?? r) as [number, number, number];
      S.faces.add(fi);
    }
    V.alive = false; V.faces.clear();
    S.version++; V.version++;
    collapses++; errorSum += cand.err; maxCollapseError = Math.max(maxCollapseError, cand.err);
    if (aliveTris <= target) { stoppedReason = targetReason; break; }
    for (const n of neighbours(survivor)) pushHeap(evaluate(survivor, n));
  }
  if (aliveTris <= target && stoppedReason === 'no-valid-collapse') stoppedReason = targetReason;
  void seenEdge;

  // --- Emit ------------------------------------------------------------------
  const renderPos = new Map<number, Vec3>();
  for (const node of nodes) if (node.alive) for (const r of node.renderVerts) renderPos.set(r, node.pos);
  const usedRender = new Set<number>();
  const aliveFaces = faces.filter(f => f.alive);
  aliveFaces.forEach(f => f.render.forEach(r => usedRender.add(r)));
  const renumber = new Map<number, number>();
  const positions: number[] = [], uvs: number[] = [], keptNormals: number[] = [];
  for (const r of usedRender) {
    renumber.set(r, renumber.size);
    positions.push(...renderPos.get(r)!);
    if (input.uvs) uvs.push(input.uvs[r * 2], input.uvs[r * 2 + 1]);
    if (input.normals) keptNormals.push(...at(input.normals, r));
  }
  const mesh: OptMesh = {
    name: input.name, positions,
    indices: aliveFaces.flatMap(f => f.render.map(r => renumber.get(r)!)),
    uvs: input.uvs ? uvs : undefined,
    faceMaterials: input.faceMaterials ? aliveFaces.map(f => f.material) : undefined,
  };
  if (input.normals) mesh.normals = options.keepNormals ? keptNormals : computeNormals(mesh);
  return {
    mesh,
    report: {
      before, after: { vertices: vertCount(mesh), triangles: triCount(mesh) },
      achievedRatio: before.triangles ? triCount(mesh) / before.triangles : 1,
      collapses, stoppedReason, maxCollapseError,
      meanCollapseError: collapses ? errorSum / collapses : 0,
      rejectedFlip, rejectedLinkCondition: rejectedLink,
      lockedNodes: nodes.filter(n => n.locked).length,
      featureNodes: {
        boundary: featureNodes.boundary.size, materialBoundary: featureNodes.materialBoundary.size,
        sharp: featureNodes.sharp.size, uvSeam: featureNodes.uvSeam.size,
      },
      elapsedMs: performance.now() - started,
    },
  };
}
