/**
 * Collision generation (Alpha.4): AABB / OBB / sphere / capsule / convex hull
 * (incremental hull implemented here) / approximate convex decomposition.
 *
 * Honest scope: decomposition is a recursive plane-split approximation — it
 * targets a part count and a concavity threshold, it is NOT V-HACD and makes
 * no optimality claim. Parts are hulls of triangle subsets, so they can
 * overlap each other; that is normal for collision proxies and is reported.
 */
import {
  type OptMesh, type Vec3, at, sub, add, scale, dot, cross, len, norm,
  triCount, vertCount, validateMesh, meshStats, centroid, computeNormals,
} from './mesh';
import { simplifyMesh } from './simplify';

export type CollisionKind = 'aabb' | 'obb' | 'sphere' | 'capsule' | 'convex' | 'decomposition';
export interface CollisionShape {
  kind: Exclude<CollisionKind, 'decomposition'>;
  name: string;
  center: Vec3;
  /** aabb/obb half extents; obb axes are orthonormal columns. */
  halfExtents?: Vec3; axes?: [Vec3, Vec3, Vec3];
  radius?: number;                       // sphere / capsule
  segment?: [Vec3, Vec3];                // capsule axis endpoints
  mesh?: OptMesh;                        // convex hull geometry
  volume: number;
  /** Hull volume / mesh volume (>1 means the proxy is fatter than the mesh).
   *  Only meaningful for closed meshes; null otherwise. */
  volumeRatio: number | null;
  /** Worst sampled distance from a mesh vertex outside the proxy (0 = the
   *  proxy contains every vertex). Measured, per shape. */
  maxVertexOutside: number;
  /** Convex only: triangle count of `mesh`, the cap it was built under,
   *  whether the cap actually bound (uncapped hull was larger), and which
   *  conservative fallback produced it when QEM could not. Lets a caller
   *  verify a requested budget was honoured instead of trusting it. */
  faces?: number;
  maxFaces?: number;
  capped?: boolean;
  capFallback?: 'qem' | 'obb' | 'octahedron' | 'tetrahedron';
}
export interface CollisionSet {
  sourceName: string; shapes: CollisionShape[];
  guidance: string[]; warnings: string[];
}

/** Engine naming conventions. Godot: a mesh node named `<name>-colonly`
 *  imports as StaticBody3D+CollisionShape3D with no visual mesh; `-col`
 *  keeps the visual. Unreal: UCX_ convex, UBX_ box, USP_ sphere, UCP_
 *  capsule. Unity has no name convention — assign the mesh to a MeshCollider
 *  (convex) or primitive colliders in the editor/importer script. */
export function collisionName(base: string, kind: CollisionKind, index = 0, convention: 'godot' | 'unreal' | 'plain' = 'godot'): string {
  const clean = base.replace(/[^A-Za-z0-9_.-]+/g, '_') || 'mesh';
  if (convention === 'godot') {
    // Verified on Godot 4.8 headless: '-colonly' imports as a trimesh
    // (ConcavePolygonShape3D, static-only in practice); convex proxies must
    // use '-convcolonly' to become ConvexPolygonShape3D.
    const suffix = kind === 'convex' || kind === 'decomposition' ? '-convcolonly' : '-colonly';
    return index === 0 && kind !== 'decomposition' ? `${clean}${suffix}` : `${clean}_col${index}${suffix}`;
  }
  if (convention === 'unreal') {
    const prefix = { aabb: 'UBX', obb: 'UBX', sphere: 'USP', capsule: 'UCP', convex: 'UCX', decomposition: 'UCX' }[kind];
    return `${prefix}_${clean}${index ? '_' + index : ''}`;
  }
  return `${clean}_collision_${kind}${index ? '_' + index : ''}`;
}

/** Jacobi eigendecomposition of a symmetric 3x3. Returns orthonormal axes
 *  sorted by descending eigenvalue. */
export function principalAxes(points: Vec3[], center: Vec3): { axes: [Vec3, Vec3, Vec3]; values: Vec3 } {
  const cov = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of points) {
    const d = sub(p, center);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) cov[i][j] += d[i] * d[j] / Math.max(points.length, 1);
  }
  const a = cov.map(r => [...r]);
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 32; sweep++) {
    const off = Math.hypot(a[0][1], a[0][2], a[1][2]);
    if (off < 1e-14) break;
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]] as const) {
      if (Math.abs(a[p][q]) < 1e-18) continue;
      const theta = 0.5 * Math.atan2(2 * a[p][q], a[q][q] - a[p][p]);
      const c = Math.cos(theta), s = Math.sin(theta);
      for (let k = 0; k < 3; k++) {
        const akp = a[k][p], akq = a[k][q];
        a[k][p] = c * akp - s * akq; a[k][q] = s * akp + c * akq;
      }
      for (let k = 0; k < 3; k++) {
        const apk = a[p][k], aqk = a[q][k];
        a[p][k] = c * apk - s * aqk; a[q][k] = s * apk + c * aqk;
        const vkp = v[k][p], vkq = v[k][q];
        v[k][p] = c * vkp - s * vkq; v[k][q] = s * vkp + c * vkq;
      }
    }
  }
  const order = [0, 1, 2].sort((i, j) => a[j][j] - a[i][i]);
  const axes = order.map(i => norm([v[0][i], v[1][i], v[2][i]])) as [Vec3, Vec3, Vec3];
  // Force right-handed frame so OBB corners wind consistently.
  if (dot(cross(axes[0], axes[1]), axes[2]) < 0) axes[2] = scale(axes[2], -1);
  return { axes, values: order.map(i => a[i][i]) as unknown as Vec3 };
}

const meshPoints = (m: OptMesh): Vec3[] => Array.from({ length: vertCount(m) }, (_, i) => at(m.positions, i));
function volumeRatio(mesh: OptMesh, proxyVolume: number): number | null {
  const st = meshStats(mesh);
  return st.watertight && Math.abs(st.signedVolume) > 1e-12 ? proxyVolume / Math.abs(st.signedVolume) : null;
}

export function aabbShape(mesh: OptMesh, name: string): CollisionShape {
  const st = meshStats(mesh);
  const center = scale(add(st.boundsMin, st.boundsMax), 0.5);
  const half = scale(sub(st.boundsMax, st.boundsMin), 0.5);
  const volume = 8 * half[0] * half[1] * half[2];
  return { kind: 'aabb', name, center, halfExtents: half, axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], volume, volumeRatio: volumeRatio(mesh, volume), maxVertexOutside: 0 };
}

export function obbShape(mesh: OptMesh, name: string): CollisionShape {
  const points = meshPoints(mesh); const c = centroid(mesh);
  const { axes } = principalAxes(points, c);
  // Try PCA frame and axis-aligned frame; keep the tighter volume. PCA alone
  // can lose to AABB on near-cubic or L-shaped point sets.
  const fit = (frame: [Vec3, Vec3, Vec3]) => {
    const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const p of points) { const d = sub(p, c); for (let k = 0; k < 3; k++) { const t = dot(d, frame[k]); lo[k] = Math.min(lo[k], t); hi[k] = Math.max(hi[k], t); } }
    const half = scale(sub(hi, lo), 0.5);
    const center = add(c, add(add(scale(frame[0], (lo[0] + hi[0]) / 2), scale(frame[1], (lo[1] + hi[1]) / 2)), scale(frame[2], (lo[2] + hi[2]) / 2)));
    return { center, half, volume: 8 * half[0] * half[1] * half[2] };
  };
  const pca = fit(axes), axis = fit([[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
  const best = pca.volume <= axis.volume ? { ...pca, axes } : { ...axis, axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as [Vec3, Vec3, Vec3] };
  return { kind: 'obb', name, center: best.center, halfExtents: best.half, axes: best.axes, volume: best.volume, volumeRatio: volumeRatio(mesh, best.volume), maxVertexOutside: 0 };
}

/** Ritter bounding sphere with a few shrink/expand refinement passes.
 *  Contains every vertex by construction (final expansion pass). */
export function sphereShape(mesh: OptMesh, name: string): CollisionShape {
  const points = meshPoints(mesh);
  const extreme = (dir: Vec3) => points.reduce((best, p) => dot(p, dir) > dot(best, dir) ? p : best, points[0]);
  let a = extreme([1, 0, 0]), b = extreme([-1, 0, 0]);
  for (const dir of [[0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as Vec3[]) {
    const p = extreme(dir);
    if (len(sub(p, a)) > len(sub(b, a))) b = p;
    if (len(sub(p, b)) > len(sub(b, a))) a = p;
  }
  let center = scale(add(a, b), 0.5), radius = len(sub(b, a)) / 2;
  for (let pass = 0; pass < 3; pass++) {
    for (const p of points) {
      const d = len(sub(p, center));
      if (d > radius) {
        const newRadius = (radius + d) / 2;
        center = add(center, scale(norm(sub(p, center)), newRadius - radius));
        radius = newRadius;
      }
    }
  }
  radius = Math.max(radius, ...points.map(p => len(sub(p, center))));
  const volume = 4 / 3 * Math.PI * radius ** 3;
  return { kind: 'sphere', name, center, radius, volume, volumeRatio: volumeRatio(mesh, volume), maxVertexOutside: 0 };
}

/** Capsule along the principal axis; radius = max distance to the segment,
 *  so it contains every vertex. Good for limbs, posts, trunks, bottles. */
export function capsuleShape(mesh: OptMesh, name: string): CollisionShape {
  const points = meshPoints(mesh); const c = centroid(mesh);
  const { axes } = principalAxes(points, c);
  let best: CollisionShape | null = null;
  for (const axis of axes) {
    let lo = Infinity, hi = -Infinity;
    for (const p of points) { const t = dot(sub(p, c), axis); lo = Math.min(lo, t); hi = Math.max(hi, t); }
    // A full-length segment forces radius = half-width and a fat capsule on
    // near-spherical meshes; try shrunk segments, keep the tightest
    // containing one (shrink 0 degenerates to a sphere).
    for (const shrink of [1, 0.8, 0.6, 0.4, 0.2, 0]) {
      const mid = (lo + hi) / 2, halfLen = (hi - lo) / 2 * shrink;
      const seg: [Vec3, Vec3] = [add(c, scale(axis, mid - halfLen)), add(c, scale(axis, mid + halfLen))];
      let radius = 0;
      for (const p of points) {
        const ab = sub(seg[1], seg[0]);
        const t = Math.max(0, Math.min(1, dot(sub(p, seg[0]), ab) / Math.max(dot(ab, ab), 1e-30)));
        radius = Math.max(radius, len(sub(p, add(seg[0], scale(ab, t)))));
      }
      const segLen = len(sub(seg[1], seg[0]));
      const volume = Math.PI * radius * radius * segLen + 4 / 3 * Math.PI * radius ** 3;
      const shape: CollisionShape = {
        kind: 'capsule', name, center: scale(add(seg[0], seg[1]), 0.5), radius, segment: seg,
        volume, volumeRatio: volumeRatio(mesh, volume), maxVertexOutside: 0,
      };
      if (!best || volume < best.volume) best = shape;
    }
  }
  return best!;
}

/**
 * Incremental 3D convex hull. Points are deduplicated; coplanar points on a
 * hull face are dropped (face stays a triangle fan of extreme points only —
 * the hull *volume* is exact, the face triangulation is minimal).
 * Degenerate inputs (all points coplanar/collinear) throw with a clear
 * message instead of returning garbage.
 */
export function convexHull(pointsIn: Vec3[], name = 'hull'): OptMesh {
  for (const p of pointsIn)
    if (!p || p.length !== 3 || !p.every(Number.isFinite))
      throw new Error('convexHull: every point must be [x,y,z] finite numbers');
  const seen = new Map<string, Vec3>();
  for (const p of pointsIn) seen.set(p.map(x => x.toFixed(9)).join(','), p);
  const points = [...seen.values()];
  if (points.length < 4) throw new Error('convexHull: need at least 4 distinct points');
  const diag = Math.max(...[0, 1, 2].map(k => Math.max(...points.map(p => p[k])) - Math.min(...points.map(p => p[k])))) || 1;
  const eps = diag * 1e-10;
  // Initial tetrahedron from extremes.
  const farthest = (from: Vec3, exclude = new Set<number>()) =>
    points.reduce((best, p, i) => !exclude.has(i) && len(sub(p, from)) > len(sub(points[best], from)) ? i : best, exclude.has(0) ? 1 : 0);
  const i0 = 0, i1 = farthest(points[i0], new Set([i0]));
  const lineDir = norm(sub(points[i1], points[i0]));
  let i2 = -1, bestDist = 0;
  points.forEach((p, i) => { const d = len(cross(sub(p, points[i0]), lineDir)); if (d > bestDist) { bestDist = d; i2 = i; } });
  if (i2 < 0 || bestDist < eps) throw new Error('convexHull: points are collinear');
  const planeN = norm(cross(sub(points[i1], points[i0]), sub(points[i2], points[i0])));
  let i3 = -1; bestDist = 0;
  points.forEach((p, i) => { const d = Math.abs(dot(sub(p, points[i0]), planeN)); if (d > bestDist) { bestDist = d; i3 = i; } });
  if (i3 < 0 || bestDist < eps) throw new Error('convexHull: points are coplanar — use a flat proxy (obb/aabb) instead');
  interface HFace { v: [number, number, number]; n: Vec3; d: number }
  const makeFace = (a: number, b: number, c: number, inside: Vec3): HFace => {
    let n = cross(sub(points[b], points[a]), sub(points[c], points[a]));
    const l = len(n); n = scale(n, 1 / (l || 1));
    if (dot(n, sub(inside, points[a])) > 0) { const t = b; b = c; c = t; n = scale(n, -1); }
    return { v: [a, b, c], n, d: -dot(n, points[a]) };
  };
  const tet = [i0, i1, i2, i3];
  const tetCenter = scale(tet.reduce((s, i) => add(s, points[i]), [0, 0, 0] as Vec3), 0.25);
  let hullFaces: HFace[] = [
    makeFace(i0, i1, i2, tetCenter), makeFace(i0, i1, i3, tetCenter),
    makeFace(i1, i2, i3, tetCenter), makeFace(i2, i0, i3, tetCenter),
  ];
  // The initial tetrahedron centre stays strictly inside as the hull only
  // grows, so it orients every new face — no per-insertion recomputation.
  const insidePoint = () => tetCenter;
  const tetSet = new Set(tet);
  const hullCentroid = scale(points.reduce((s, p) => add(s, p), [0, 0, 0] as Vec3), 1 / points.length);
  const insertionOrder = points.map((p, i) => i)
    .sort((x, y) => len(sub(points[y], hullCentroid)) - len(sub(points[x], hullCentroid)));
  for (const pi of insertionOrder) {
    if (tetSet.has(pi)) continue;
    const p = points[pi];
    const visible = hullFaces.filter(f => dot(f.n, p) + f.d > eps);
    if (!visible.length) continue;
    const visibleSet = new Set(visible);
    // Horizon edges: directed edges of visible faces whose reverse is not in
    // another visible face.
    const visibleEdges = new Set<number>();
    const edgeKey = (a: number, b: number) => a * 2097152 + b;
    for (const f of visible) for (let k = 0; k < 3; k++) visibleEdges.add(edgeKey(f.v[k], f.v[(k + 1) % 3]));
    const horizon: [number, number][] = [];
    for (const f of visible) for (let k = 0; k < 3; k++) {
      const a = f.v[k], b = f.v[(k + 1) % 3];
      if (!visibleEdges.has(edgeKey(b, a))) horizon.push([a, b]);
    }
    hullFaces = hullFaces.filter(f => !visibleSet.has(f));
    const inside = insidePoint();
    for (const [a, b] of horizon) {
      if (len(cross(sub(points[b], points[a]), sub(p, points[a]))) < eps * diag) continue;
      hullFaces.push(makeFace(a, b, pi, inside));
    }
  }
  const used = [...new Set(hullFaces.flatMap(f => f.v))];
  const renumber = new Map(used.map((old, i) => [old, i]));
  const mesh: OptMesh = {
    name,
    positions: used.flatMap(i => points[i]),
    indices: hullFaces.flatMap(f => f.v.map(v => renumber.get(v)!)),
  };
  mesh.normals = computeNormals(mesh);
  return mesh;
}

export function convexShape(mesh: OptMesh, name: string, opts: { maxFaces?: number } = {}): CollisionShape {
  const source = meshPoints(mesh);
  let hull = convexHull(source, name);
  // A requested cap is a hard budget, never a hint: reject non-integer /
  // non-finite / <4 values loudly instead of silently flooring to a
  // different budget than the caller asked for.
  if (opts.maxFaces !== undefined &&
      (!Number.isInteger(opts.maxFaces) || opts.maxFaces < 4))
    throw new Error('convexShape: maxFaces must be an integer >= 4 (a tetrahedron is the smallest closed convex proxy)');
  const cap = opts.maxFaces ?? 512;
  const uncappedFaces = triCount(hull);
  let capFallback: CollisionShape['capFallback'];

  // Evaluate signed distances relative to an interior point, avoiding cancellation
  // in the plane constant for a proxy translated far from the origin.
  const outside = (proxy: OptMesh, origin: Vec3, dilate = false): number => {
    let worst = dilate ? 1 : 0;
    // Cache each translation once per source vertex, not once per face/vertex.
    // Retain Float64 arithmetic, left-to-right dot evaluation and face order.
    const relative = new Float64Array(source.length * 3);
    for (let i = 0; i < source.length; ++i) {
      const p = source[i], j = 3 * i;
      relative[j] = p[0] - origin[0];
      relative[j + 1] = p[1] - origin[1];
      relative[j + 2] = p[2] - origin[2];
    }
    for (let t = 0; t < triCount(proxy); t++) {
      const [a, b, c] = [0, 1, 2].map(k => at(proxy.positions, proxy.indices[t * 3 + k]));
      const n = norm(cross(sub(b, a), sub(c, a)));
      const offset = dot(n, sub(a, origin));
      if (!(offset > 0) || !Number.isFinite(offset)) return Infinity;
      const nx = n[0], ny = n[1], nz = n[2];
      let faceSupport = -Infinity;
      for (let j = 0; j < relative.length; j += 3) {
        const support = nx * relative[j] + ny * relative[j + 1] + nz * relative[j + 2];
        faceSupport = Math.max(faceSupport, support);
      }
      // offset was checked finite and positive; division and subtraction
      // are monotone here, so only the largest support needs transforming.
      worst = Math.max(worst, dilate ? faceSupport / offset : faceSupport - offset);
    }
    return worst;
  };

  if (uncappedFaces > cap) {
    const st = meshStats(mesh);
    const tolerance = st.diagonal * 1e-10;
    // Candidate ladder, all conservative (verified below), smallest volume
    // wins: QEM+rehull+dilate at several targets, then the OBB box (12
    // faces, never fatter than the old AABB fallback), then dilated
    // octahedron (8) / tetrahedron (4) so every cap >= 4 has an honest
    // conservative answer instead of an error or a silent over-cap hull.
    const candidates: { mesh: OptMesh; via: NonNullable<CollisionShape['capFallback']> }[] = [];
    const consider = (make: () => OptMesh, via: NonNullable<CollisionShape['capFallback']>) => {
      try {
        const m = make();
        const check = meshStats(m);
        if (triCount(m) <= cap && check.watertight && Math.abs(check.signedVolume) > 0 &&
            outside(m, centroid(m)) <= tolerance) candidates.push({ mesh: m, via });
      } catch { /* degenerate candidate (flat-mesh polytope) — skip, never fatal */ }
    };
    // QEM produces a small surface, but its faces need not still be convex.
    // Re-hull its vertices, then uniformly expand around their interior average
    // by the largest source/face support ratio. This encloses every source point
    // while keeping the reduced topology and outward-facing normals.
    try {
      // Simplify around the hull centroid, not the world origin: QEM
      // quadrics carry plane constants ~|translation|, which cancel to
      // zero error far from the origin and collapse arbitrarily (the
      // conservative check then fell back to the AABB box). Translation
      // is exact, so containment verification below is unaffected.
      const hullCenter = centroid(hull);
      const centred: OptMesh = {
        ...hull, normals: undefined,
        positions: meshPoints(hull).flatMap(p => sub(p, hullCenter)),
      };
      for (const target of [...new Set([cap, Math.ceil(cap * 0.75), Math.ceil(cap * 0.5)])]) {
      const simplified = simplifyMesh(centred, { targetTriangles: target, featureWeight: 0 }).mesh;
      const reduced = convexHull(meshPoints(simplified).map(p => add(p, hullCenter)), name);
      const c = centroid(reduced);
      const factor = outside(reduced, c, true);
      if (Number.isFinite(factor) && triCount(reduced) <= cap) {
        if (factor > 1) {
          // Margin must beat absolute-coordinate rounding far from the
          // origin: at |translation| ~1e6 a stored vertex rounds by
          // ~1e-10, so a 1e-12 relative margin left maxVertexOutside
          // ~4.5e-12 on Windows CI. 1e-9 relative is still negligible
          // volume (<1e-8) and keeps containment true in stored coords.
          reduced.positions = meshPoints(reduced).flatMap(p => add(c, scale(sub(p, c), factor * (1 + 1e-9))));
        }
        // No AABB-volume gate here: a dilated QEM hull fatter than the box
        // simply loses to the OBB candidate below; discarding it first
        // could leave a worse (or no) proxy at tiny caps.
        consider(() => reduced, 'qem');
      }
      }
    } catch {
      // A degenerate capped approximation should never yield a false enclosure.
    }
    if (cap >= 12) consider(() => shapeToMesh(obbShape(mesh, name)), 'obb');
    if (cap >= 8) consider(() => dilatedPolytope(mesh, name, 'octahedron'), 'octahedron');
    consider(() => dilatedPolytope(mesh, name, 'tetrahedron'), 'tetrahedron');
    candidates.sort((a, b) =>
      Math.abs(meshStats(a.mesh).signedVolume) - Math.abs(meshStats(b.mesh).signedVolume));
    if (!candidates.length)
      throw new Error(`convexShape: unable to build a conservative hull within maxFaces=${cap} ` +
        `(uncapped hull ${uncappedFaces} faces); no candidate verified containment`);
    hull = candidates[0].mesh;
    capFallback = candidates[0].via;
  }

  const center = centroid(hull);
  const volume = Math.abs(meshStats(hull).signedVolume);
  return {
    kind: 'convex', name, center, mesh: hull, volume,
    volumeRatio: volumeRatio(mesh, volume), maxVertexOutside: outside(hull, center),
    faces: triCount(hull), maxFaces: cap, capped: uncappedFaces > cap,
    ...(capFallback ? { capFallback } : {}),
  };
}

/** Smallest closed proxies: OBB-frame octahedron (8 faces) / tetrahedron
 *  (4) scaled x3 about the OBB centre, which exactly contains the OBB
 *  (cube corner (1,1,1): |x|+|y|+|z|=3; tetra face x+y-z=3) and therefore
 *  every source vertex. Fat (4.5x / 9x box volume) — only for caps < 12
 *  or when QEM fails; volumeRatio reports the cost honestly. */
function dilatedPolytope(mesh: OptMesh, name: string, kind: 'octahedron' | 'tetrahedron'): OptMesh {
  const obb = obbShape(mesh, name);
  const s = 3 * (1 + 1e-9);
  const local: Vec3[] = kind === 'octahedron'
    ? [[s,0,0],[-s,0,0],[0,s,0],[0,-s,0],[0,0,s],[0,0,-s]]
    : [[s,s,s],[s,-s,-s],[-s,s,-s],[-s,-s,s]];
  const points = local.map(([x, y, z]) => add(obb.center,
    add(add(scale(obb.axes![0], x * obb.halfExtents![0]),
            scale(obb.axes![1], y * obb.halfExtents![1])),
        scale(obb.axes![2], z * obb.halfExtents![2]))));
  return convexHull(points, name);
}

export interface DecompositionOptions {
  /** Hard cap on parts. Default 8. */
  maxParts?: number;
  /** Hard per-part face cap, forwarded to convexShape for every part
   *  (including merged parts). Default 512 (alpha.3 behaviour).
   *  Total faces <= maxParts * maxFaces. */
  maxFaces?: number;
  /** Stop splitting when the deepest triangle centroid of a part sits within
   *  this fraction of the part diagonal from its hull surface. A convex part
   *  scores ~0; an L-bracket's inner corner scores ~0.2-0.4. Default 0.08.
   *  A split is also rejected if it does not reduce the worst child score,
   *  so bumpy-but-convex surfaces do not shatter into the part cap. */
  concavity?: number;
  maxDepth?: number;
  /** Alpha.8: drop parts whose hull lies entirely inside another part.
   *  Default true. Such parts add solver cost and change nothing. */
  pruneContained?: boolean;
  /** Alpha.8: greedily merge two parts when the merged hull volume is at
   *  most this factor times the sum of both part volumes (parts overlap,
   *  so the sum double-counts; 1.02 default trades <=2% nominal volume for
   *  fewer parts). Range 1..2 (0 disables merging); 1 merges only when the
   *  merged hull is no fatter than the sum. Measure the effect with decompositionQuality(). */
  mergeFactor?: number;
}
/**
 * Approximate convex decomposition by recursive plane splitting: while a
 * part is too concave (its hull is much fatter than the geometry inside it)
 * and the part budget allows, split its triangles by the plane through the
 * part centroid perpendicular to its longest principal axis. Each leaf
 * becomes a convex hull. Approximation, not V-HACD: no voxelisation, no
 * optimality, parts may overlap, thin diagonal features split poorly.
 */
export function decomposeConvex(mesh: OptMesh, baseName: string, opts: DecompositionOptions = {}): CollisionShape[] {
  validateMesh(mesh);
  if (opts.maxParts !== undefined && (!Number.isFinite(opts.maxParts) || opts.maxParts < 1))
    throw new Error('decomposeConvex: maxParts must be a finite number >= 1');
  if (opts.maxFaces !== undefined && (!Number.isInteger(opts.maxFaces) || opts.maxFaces < 4))
    throw new Error('decomposeConvex: maxFaces must be an integer >= 4');
  if (opts.concavity !== undefined && (!Number.isFinite(opts.concavity) || opts.concavity < 0))
    throw new Error('decomposeConvex: concavity must be a finite number >= 0');
  if (opts.maxDepth !== undefined && (!Number.isFinite(opts.maxDepth) || opts.maxDepth < 0))
    throw new Error('decomposeConvex: maxDepth must be a finite number >= 0');
  if (opts.mergeFactor !== undefined &&
      (!Number.isFinite(opts.mergeFactor) || (opts.mergeFactor !== 0 &&
        (opts.mergeFactor < 1 || opts.mergeFactor > 2))))
    throw new Error('decomposeConvex: mergeFactor must be 0 (off) or in [1, 2]');
  const maxParts = Math.max(1, Math.floor(opts.maxParts ?? 8));
  const concavity = opts.concavity ?? 0.08;
  const maxDepth = opts.maxDepth ?? 4;
  interface Part { tris: number[]; depth: number; terminal?: boolean; score?: number }
  const partMesh = (tris: number[]): OptMesh => {
    const used = new Map<number, number>(); const positions: number[] = []; const indices: number[] = [];
    for (const t of tris) for (let k = 0; k < 3; k++) {
      const v = mesh.indices[t * 3 + k];
      if (!used.has(v)) { used.set(v, used.size); positions.push(...at(mesh.positions, v)); }
      indices.push(used.get(v)!);
    }
    return { positions, indices };
  };
  /** Concavity depth: how far inside its own hull the part's surface dips,
   *  as a fraction of the part diagonal. Sampled at triangle centroids. */
  const concavityDepth = (part: Part): number => {
    const sub_ = partMesh(part.tris);
    let hull: OptMesh;
    try {
      const pts = meshPoints(sub_);
      const stride = Math.max(1, Math.floor(pts.length / 700));
      hull = convexHull(pts.filter((_, i) => i % stride === 0));
    } catch { return 0; }
    const planes: { n: Vec3; d: number }[] = [];
    for (let t = 0; t < triCount(hull); t++) {
      const [a, b, c] = [0, 1, 2].map(k => at(hull.positions, hull.indices[t * 3 + k]));
      const n = norm(cross(sub(b, a), sub(c, a)));
      planes.push({ n, d: -dot(n, a) });
    }
    const diag = meshStats(sub_).diagonal || 1;
    let deepest = 0;
    const step = Math.max(1, Math.floor(part.tris.length / 250));
    for (let i = 0; i < part.tris.length; i += step) {
      const t = part.tris[i];
      const c = scale([0, 1, 2].map(k => at(mesh.positions, mesh.indices[t * 3 + k])).reduce(add, [0, 0, 0] as Vec3), 1 / 3);
      // Inside depth = distance to the nearest hull plane (all planes have
      // the point on their inner side for a hull of the same point set).
      let nearest = Infinity;
      for (const pl of planes) nearest = Math.min(nearest, -(dot(pl.n, c) + pl.d));
      deepest = Math.max(deepest, nearest);
    }
    return deepest / diag;
  };
  let parts: Part[] = [{ tris: Array.from({ length: triCount(mesh) }, (_, i) => i), depth: 0 }];
  const scoreOf = (part: Part) => part.score ??= concavityDepth(part);
  let guard = 0;
  while (parts.length < maxParts && guard++ < 64) {
    let worst = -1, worstScore = concavity;
    parts.forEach((part, i) => {
      if (part.terminal || part.depth >= maxDepth || part.tris.length < 8) return;
      const score = scoreOf(part);
      if (score > worstScore) { worstScore = score; worst = i; }
    });
    if (worst < 0) break;
    const part = parts[worst];
    const sub_ = partMesh(part.tris);
    const c = centroid(sub_);
    const { axes } = principalAxes(meshPoints(sub_), c);
    // Try every principal axis; keep the split whose worst child is least
    // concave. Principal-axis-only splitting cuts an L-bracket diagonally
    // and barely helps — axis choice matters more than split position here.
    let bestSplit: [Part, Part] | null = null, bestChildScore = Infinity;
    const candidateAxes = [axes[0], [1, 0, 0] as Vec3, [0, 1, 0] as Vec3, [0, 0, 1] as Vec3];
    for (const axis of candidateAxes) {
      const ts = part.tris.map(t => {
        const triC = scale([0, 1, 2].map(k => at(mesh.positions, mesh.indices[t * 3 + k])).reduce(add, [0, 0, 0] as Vec3), 1 / 3);
        return dot(sub(triC, c), axis);
      });
      const sorted = [...ts].sort((x, y) => x - y);
      // Split positions at triangle-count quantiles: the useful cut for an
      // L-bracket is at the inner corner, not through the centroid.
      for (const q of [0.3, 0.5, 0.7]) {
        const cut = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))];
        const left: number[] = [], right: number[] = [];
        part.tris.forEach((t, i) => (ts[i] <= cut ? left : right).push(t));
        if (!left.length || !right.length) continue;
        const children: [Part, Part] = [
          { tris: left, depth: part.depth + 1 }, { tris: right, depth: part.depth + 1 },
        ];
        const childScore = Math.max(scoreOf(children[0]), scoreOf(children[1]));
        if (childScore < bestChildScore) { bestChildScore = childScore; bestSplit = children; }
      }
    }
    if (!bestSplit || bestChildScore >= worstScore * 0.98) { part.terminal = true; continue; }
    parts.splice(worst, 1, ...bestSplit);
  }
  // Alpha.8 post-process: prune contained parts, then greedily merge parts
  // whose merged hull is barely fatter than the pair. Both only ever remove
  // or combine proxies; coverage of the source geometry is preserved
  // because a merged/pruned-into hull contains the removed part's hull.
  interface Entry { shape: CollisionShape; source: OptMesh }
  let entries: Entry[] = parts.map((part, i) => {
    const sub_ = partMesh(part.tris);
    const shape = convexShape(sub_, collisionName(baseName, 'decomposition', i), { maxFaces: opts.maxFaces });
    shape.volumeRatio = volumeRatio(mesh, shape.volume);
    return { shape, source: sub_ };
  });
  const hullPlanes = (hull: OptMesh) => {
    const planes: { n: Vec3; a: Vec3 }[] = [];
    for (let t = 0; t < triCount(hull); t++) {
      const [a, b, c] = [0, 1, 2].map(k => at(hull.positions, hull.indices[t * 3 + k]));
      planes.push({ n: norm(cross(sub(b, a), sub(c, a))), a });
    }
    return planes;
  };
  const insideHull = (p: Vec3, planes: { n: Vec3; a: Vec3 }[], eps: number) =>
    planes.every(pl => dot(pl.n, sub(p, pl.a)) <= eps);
  const eps = (meshStats(mesh).diagonal || 1) * 1e-9;
  if (opts.pruneContained !== false && entries.length > 1) {
    const planes = entries.map(e => hullPlanes(e.shape.mesh!));
    entries = entries.filter((e, i) => !entries.some((other, j) =>
      j !== i && (other.shape.volume > e.shape.volume ||
        (other.shape.volume === e.shape.volume && j < i)) &&
      meshPoints(e.shape.mesh!).every(p => insideHull(p, planes[j], eps))));
  }
  const mergeFactor = opts.mergeFactor ?? 1.02;
  for (let guard = 0; guard < 64 && entries.length > 1; guard++) {
    let best: { i: number; j: number; ratio: number; entry: Entry } | null = null;
    for (let i = 0; i < entries.length; i++) for (let j = i + 1; j < entries.length; j++) {
      const mergedSource: OptMesh = {
        positions: [...entries[i].source.positions, ...entries[j].source.positions],
        indices: [...entries[i].source.indices,
          ...entries[j].source.indices.map(v => v + vertCount(entries[i].source))],
      };
      let shape: CollisionShape;
      try { shape = convexShape(mergedSource, 'merged', { maxFaces: opts.maxFaces }); } catch { continue; }
      const ratio = shape.volume / Math.max(entries[i].shape.volume + entries[j].shape.volume, 1e-30);
      if (ratio <= mergeFactor && (!best || ratio < best.ratio)) {
        shape.volumeRatio = volumeRatio(mesh, shape.volume);
        best = { i, j, ratio, entry: { shape, source: mergedSource } };
      }
    }
    if (!best) break;
    entries.splice(best.j, 1);
    entries.splice(best.i, 1, best.entry);
  }
  entries.forEach((e, i) => {
    e.shape.name = collisionName(baseName, 'decomposition', i);
    if (e.shape.mesh) e.shape.mesh.name = e.shape.name;
  });
  return entries.map(e => e.shape);
}

export interface DecompositionQuality {
  parts: number;
  totalProxyVolume: number;
  /** totalProxyVolume / mesh volume; null for non-watertight meshes.
   *  Overlapping parts double-count, so this is an upper bound on fatness. */
  volumeRatio: number | null;
  /** Fraction of source vertices inside at least one part (sampled planes). */
  vertexCoverage: number;
  /** Worst sampled plane-distance of a source vertex outside every part. */
  maxVertexOutside: number;
  /** Pairs of parts where one's centre lies inside the other (overlap hint). */
  overlappingPairs: number;
}
/** Measured quality of a decomposition (or any convex shape set) against its
 *  source mesh. Plane-distance sampling, not exact point-to-solid distance. */
export function decompositionQuality(mesh: OptMesh, shapes: CollisionShape[]): DecompositionQuality {
  validateMesh(mesh);
  if (!Array.isArray(shapes) || shapes.length === 0)
    throw new Error('decompositionQuality: shapes must be a non-empty array');
  const partPlanes = shapes.map(s => {
    const hull = shapeToMesh(s);
    const planes: { n: Vec3; a: Vec3 }[] = [];
    for (let t = 0; t < triCount(hull); t++) {
      const [a, b, c] = [0, 1, 2].map(k => at(hull.positions, hull.indices[t * 3 + k]));
      const n = cross(sub(b, a), sub(c, a));
      if (len(n) > 1e-20) planes.push({ n: norm(n), a });
    }
    return planes;
  });
  const outsideDist = (p: Vec3, planes: { n: Vec3; a: Vec3 }[]) =>
    planes.reduce((worst, pl) => Math.max(worst, dot(pl.n, sub(p, pl.a))), 0);
  let covered = 0, maxOutside = 0;
  const verts = meshPoints(mesh);
  for (const p of verts) {
    const best = Math.min(...partPlanes.map(planes => outsideDist(p, planes)));
    if (best <= 1e-9) covered++;
    maxOutside = Math.max(maxOutside, best);
  }
  let overlappingPairs = 0;
  for (let i = 0; i < shapes.length; i++) for (let j = i + 1; j < shapes.length; j++) {
    if (outsideDist(shapes[i].center, partPlanes[j]) <= 1e-9 ||
        outsideDist(shapes[j].center, partPlanes[i]) <= 1e-9) overlappingPairs++;
  }
  const totalProxyVolume = shapes.reduce((n, s) => n + s.volume, 0);
  return {
    parts: shapes.length, totalProxyVolume,
    volumeRatio: volumeRatio(mesh, totalProxyVolume),
    vertexCoverage: verts.length ? covered / verts.length : 1,
    maxVertexOutside: maxOutside, overlappingPairs,
  };
}

export interface CollisionOptions {
  kind?: CollisionKind | 'auto';
  usage?: 'static' | 'dynamic' | 'character' | 'trigger';
  /** Hard face cap per convex shape / decomposition part. Default 512.
   *  Previously absent: a caller asking generateCollision/MCP for 64 faces
   *  silently got up to 512. Now plumbed end to end. */
  maxFaces?: number;
  decomposition?: DecompositionOptions;
  convention?: 'godot' | 'unreal' | 'plain';
}
/**
 * Static vs dynamic guidance (the reasoning is returned, not just applied):
 * - static world geometry can afford exact-ish proxies: decomposition or a
 *   low-poly convex set; engines treat static colliders as free to be many.
 * - dynamic rigid bodies need few, fat, stable shapes: 1 convex (or a
 *   capsule/sphere) — many-part compounds jitter and cost solver time.
 * - characters want a capsule; triggers want the cheapest volume that
 *   covers the region (box/sphere).
 */
export function generateCollision(mesh: OptMesh, opts: CollisionOptions = {}): CollisionSet {
  validateMesh(mesh);
  if (opts.kind !== undefined && !['auto', 'aabb', 'obb', 'sphere', 'capsule', 'convex', 'decomposition'].includes(opts.kind))
    throw new Error(`generateCollision: unknown kind ${JSON.stringify(opts.kind)}`);
  if (opts.usage !== undefined && !['static', 'dynamic', 'character', 'trigger'].includes(opts.usage))
    throw new Error(`generateCollision: unknown usage ${JSON.stringify(opts.usage)}`);
  if (opts.convention !== undefined && !['godot', 'unreal', 'plain'].includes(opts.convention))
    throw new Error(`generateCollision: unknown convention ${JSON.stringify(opts.convention)}`);
  if (opts.maxFaces !== undefined && (!Number.isInteger(opts.maxFaces) || opts.maxFaces < 4))
    throw new Error('generateCollision: maxFaces must be an integer >= 4');
  const base = mesh.name ?? 'mesh';
  const usage = opts.usage ?? 'static';
  const convention = opts.convention ?? 'godot';
  const st = meshStats(mesh);
  const guidance: string[] = []; const warnings: string[] = [];
  if (!st.watertight) warnings.push(`source mesh is not watertight (boundaryEdges=${st.boundaryEdges}, nonManifoldEdges=${st.nonManifoldEdges}); volume ratios are unavailable and hull/decomposition still work on the point set`);
  let kind = opts.kind ?? 'auto';
  if (kind === 'auto') {
    if (usage === 'character') kind = 'capsule';
    else if (usage === 'trigger') kind = 'obb';
    else if (usage === 'dynamic') kind = 'convex';
    else kind = 'decomposition';
    guidance.push(`auto kind for usage=${usage}: ${kind}`);
  }
  // Guard against the RESOLVED kind, not the requested one: kind:'auto'
  // (or omitted) with usage character/trigger resolves to capsule/obb,
  // where a face cap would otherwise be silently ignored -- the exact
  // failure the explicit-kind guard was added to prevent.
  if (opts.maxFaces !== undefined && kind !== 'convex' && kind !== 'decomposition')
    throw new Error(`generateCollision: maxFaces only applies to kind convex/decomposition, ` +
      `not ${kind}${opts.kind === undefined || opts.kind === 'auto' ? ` (auto for usage=${usage})` : ''}; ` +
      'it would be silently ignored');
  const decomp = opts.decomposition;
  if (decomp && kind !== 'decomposition' &&
      (decomp.maxParts !== undefined || decomp.concavity !== undefined ||
       decomp.maxDepth !== undefined || decomp.mergeFactor !== undefined ||
       decomp.pruneContained !== undefined ||
       (decomp.maxFaces !== undefined && kind !== 'convex')))
    throw new Error(`generateCollision: decomposition options only apply to kind decomposition, ` +
      `not ${kind}${opts.kind === undefined || opts.kind === 'auto' ? ` (auto for usage=${usage})` : ''}; ` +
      'they would be silently ignored');
  guidance.push(
    usage === 'static' ? 'static: multi-part convex proxies are cheap; prefer decomposition for concave props, single convex for convex ones'
      : usage === 'dynamic' ? 'dynamic: keep it to one convex/capsule/sphere — compound colliders cost solver time and can jitter; avoid concave mesh colliders on moving bodies'
        : usage === 'character' ? 'character: capsule slides over steps/edges without snagging; radius/height from the mesh bounds'
          : 'trigger: cheapest covering volume wins; precision does not matter',
  );
  const name = collisionName(base, kind, 0, convention);
  let shapes: CollisionShape[];
  switch (kind) {
    case 'aabb': shapes = [aabbShape(mesh, name)]; break;
    case 'obb': shapes = [obbShape(mesh, name)]; break;
    case 'sphere': shapes = [sphereShape(mesh, name)]; break;
    case 'capsule': shapes = [capsuleShape(mesh, name)]; break;
    case 'convex': shapes = [convexShape(mesh, name,
      { maxFaces: opts.maxFaces ?? opts.decomposition?.maxFaces })]; break;
    case 'decomposition': {
      shapes = decomposeConvex(mesh, base,
        { ...opts.decomposition, maxFaces: opts.maxFaces ?? opts.decomposition?.maxFaces });
      if (convention !== 'godot') shapes.forEach((s, i) => { s.name = collisionName(base, 'decomposition', i, convention); if (s.mesh) s.mesh.name = s.name; });
      guidance.push(`decomposition produced ${shapes.length} convex part(s); parts may overlap — normal for proxies`);
      break;
    }
  }
  for (const s of shapes) {
    if (s.capped)
      warnings.push(`${s.name}: hull capped at ${s.faces}/${s.maxFaces} faces via ${s.capFallback}; ` +
        `conservative (maxVertexOutside=${s.maxVertexOutside}), volumeRatio=${s.volumeRatio?.toFixed(2) ?? 'n/a'}`);
    if (s.volumeRatio !== null && s.volumeRatio > 2.5) {
      warnings.push(`${s.name}: proxy volume is ${s.volumeRatio.toFixed(2)}x the mesh volume — very fat proxy; consider decomposition or a tighter kind`);
    }
  }
  return { sourceName: base, shapes, guidance, warnings };
}

/** Renderable proxy geometry for overlay/export. Box/sphere/capsule are
 *  tessellated; convex returns its hull. */
export function shapeToMesh(shape: CollisionShape, segments = 20): OptMesh {
  if (shape.kind === 'convex' && shape.mesh) return shape.mesh;
  if ((shape.kind === 'aabb' || shape.kind === 'obb') && shape.halfExtents && shape.axes) {
    const corners: Vec3[] = [];
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
      corners.push(add(shape.center,
        add(add(scale(shape.axes[0], sx * shape.halfExtents[0]), scale(shape.axes[1], sy * shape.halfExtents[1])), scale(shape.axes[2], sz * shape.halfExtents[2]))));
    }
    // corner index bits: x=4? built in loop order sx outer... map explicitly:
    const idx = (sx: number, sy: number, sz: number) => ((sx + 1) / 2) * 4 + ((sy + 1) / 2) * 2 + (sz + 1) / 2;
    const quads: [number, number, number, number][] = [
      [idx(-1, -1, -1), idx(-1, 1, -1), idx(1, 1, -1), idx(1, -1, -1)],
      [idx(-1, -1, 1), idx(1, -1, 1), idx(1, 1, 1), idx(-1, 1, 1)],
      [idx(-1, -1, -1), idx(1, -1, -1), idx(1, -1, 1), idx(-1, -1, 1)],
      [idx(-1, 1, -1), idx(-1, 1, 1), idx(1, 1, 1), idx(1, 1, -1)],
      [idx(-1, -1, -1), idx(-1, -1, 1), idx(-1, 1, 1), idx(-1, 1, -1)],
      [idx(1, -1, -1), idx(1, 1, -1), idx(1, 1, 1), idx(1, -1, 1)],
    ];
    const mesh: OptMesh = {
      name: shape.name, positions: corners.flat(),
      indices: quads.flatMap(([a, b, c, d]) => [a, b, c, a, c, d]),
    };
    mesh.normals = computeNormals(mesh);
    return mesh;
  }
  if (shape.kind === 'sphere' && shape.radius !== undefined) {
    return uvSphere(shape.center, shape.radius, segments, shape.name);
  }
  if (shape.kind === 'capsule' && shape.segment && shape.radius !== undefined) {
    const [a, b] = shape.segment;
    const axis = norm(sub(b, a));
    const helper: Vec3 = Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const u = norm(cross(axis, helper)), v = cross(axis, u);
    const positions: number[] = []; const indices: number[] = [];
    const rings = 6;
    for (let j = 0; j <= rings; j++) {
      // j=0..rings/2 top hemisphere around b, then bottom around a.
      const t = j / rings, phi = t * Math.PI;
      const center = t < 0.5 ? b : a;
      const axial = Math.cos(phi) * shape.radius;
      const radial = Math.sin(phi) * shape.radius;
      for (let i = 0; i < segments; i++) {
        const th = i / segments * Math.PI * 2;
        const p = add(add(center, scale(axis, axial)), add(scale(u, Math.cos(th) * radial), scale(v, Math.sin(th) * radial)));
        positions.push(...p);
      }
    }
    for (let j = 0; j < rings; j++) for (let i = 0; i < segments; i++) {
      const a0 = j * segments + i, b0 = j * segments + (i + 1) % segments;
      const c0 = (j + 1) * segments + i, d0 = (j + 1) * segments + (i + 1) % segments;
      indices.push(a0, c0, b0, b0, c0, d0);
    }
    const mesh: OptMesh = { name: shape.name, positions, indices };
    mesh.normals = computeNormals(mesh);
    return mesh;
  }
  throw new Error('shapeToMesh: unsupported shape ' + shape.kind);
}
function uvSphere(center: Vec3, radius: number, segments: number, name: string): OptMesh {
  const positions: number[] = []; const indices: number[] = [];
  const rings = Math.max(4, Math.floor(segments / 2));
  for (let j = 0; j <= rings; j++) {
    const phi = j / rings * Math.PI;
    for (let i = 0; i < segments; i++) {
      const th = i / segments * Math.PI * 2;
      positions.push(
        center[0] + radius * Math.sin(phi) * Math.cos(th),
        center[1] + radius * Math.cos(phi),
        center[2] + radius * Math.sin(phi) * Math.sin(th));
    }
  }
  for (let j = 0; j < rings; j++) for (let i = 0; i < segments; i++) {
    const a = j * segments + i, b = j * segments + (i + 1) % segments;
    const c = (j + 1) * segments + i, d = (j + 1) * segments + (i + 1) % segments;
    indices.push(a, c, b, b, c, d);
  }
  const mesh: OptMesh = { name, positions, indices };
  mesh.normals = computeNormals(mesh);
  return mesh;
}
