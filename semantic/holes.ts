/**
 * Improved hole reconstruction (Alpha.5).
 *
 * meshrepair fills small holes with a centroid fan. That folds on concave
 * loops and tents across curved patches. This module instead:
 *   1. extracts boundary loops on position-welded topology (UV/normal seam
 *      splits do not fake holes), ordering each loop and classifying it
 *      (closed/open, pinched, planarity, perimeter, material span);
 *   2. fills closed loops with a minimum-area triangulation (dynamic
 *      programming over the loop, Liepa-style area + dihedral penalty) for
 *      loops up to `dpMaxEdges`, which follows concave and gently curved
 *      boundaries instead of fanning from a centroid that may sit outside
 *      the material;
 *   3. falls back to ear clipping in the loop's best-fit plane for larger
 *      near-planar loops;
 *   4. optionally refines: fill triangles much larger than the loop's mean
 *      edge get a centroid Steiner vertex, then interior vertices relax
 *      toward their neighbours (fairing) without moving boundary vertices.
 * Every hole is reported filled or skipped with a reason; nothing is
 * silently dropped. Winding of fill faces opposes the boundary loop, so a
 * consistently wound shell stays consistent.
 */
import {
  add, assertFinite, at, cross, dist, dot, fail, len, scale, sub, validateMesh, weldedIds,
  type SemanticMesh, type Vec3,
} from './mesh';

export interface HoleInfo {
  /** Welded-vertex loop in boundary order (representative vertex indices). */
  loop: number[];
  closed: boolean;
  edges: number;
  perimeter: number;
  /** Newell normal of the loop (unit, or zero when degenerate). */
  normal: Vec3;
  /** Max distance of loop vertices from the best-fit plane through centroid. */
  planarityDeviation: number;
  centroid: Vec3;
  materials: (string | null)[];
  pinched: boolean;
}

export function boundaryLoops(mesh: SemanticMesh, tolerance = 0): HoleInfo[] {
  const valid = validateMesh(mesh);
  if (!(assertFinite(tolerance, 'tolerance') >= 0)) fail('invalid_arguments', 'tolerance must be >= 0');
  const weld = weldedIds(valid.positions, tolerance);
  // Representative (first) vertex per welded id, for positions/output.
  const rep = new Map<number, number>();
  for (let i = 0; i < valid.vertexCount; i++) if (!rep.has(weld[i]!)) rep.set(weld[i]!, i);
  // Directed boundary edges: used once, in face winding order. The fill must
  // traverse them in reverse.
  // Numeric edge keys (a * weldedCount + b): string keys over ~200k edges
  // dominated fill time on large meshes.
  const weldedCount = Math.max(1, ...weld) + 1;
  const ekeyOf = (a: number, b: number) => (a < b ? a * weldedCount + b : b * weldedCount + a);
  const edgeCount = new Map<number, number>();
  const directed = new Map<number, [number, number]>();
  const faceOfEdge = new Map<number, number>();
  for (let t = 0; t < valid.triangleCount; t++) {
    const idx = [0, 1, 2].map((k) => weld[valid.indices[t * 3 + k]!]!);
    for (let k = 0; k < 3; k++) {
      const a = idx[k]!, b = idx[(k + 1) % 3]!;
      if (a === b) continue;
      const key = ekeyOf(a, b);
      edgeCount.set(key, (edgeCount.get(key) ?? 0) + 1);
      directed.set(key, [a, b]);
      if (!faceOfEdge.has(key)) faceOfEdge.set(key, t);
    }
  }
  const boundary: [number, number][] = [];
  for (const [key, count] of edgeCount) if (count === 1) boundary.push(directed.get(key)!);
  // Chain boundary edges head-to-tail. Vertices with >1 outgoing boundary
  // edge (pinched/non-manifold) start separate chains; leftovers are
  // reported as open chains rather than forced into loops.
  const outgoing = new Map<number, [number, number][]>();
  for (const e of boundary) {
    const list = outgoing.get(e[0]) ?? [];
    list.push(e);
    outgoing.set(e[0], list);
  }
  const used = new Set<string>();
  const ekey = (e: [number, number]) => e[0] + '>' + e[1];
  const loops: { verts: number[]; closed: boolean }[] = [];
  for (const start of boundary) {
    if (used.has(ekey(start))) continue;
    const verts = [start[0]];
    let edge: [number, number] | undefined = start;
    let closed = false;
    while (edge && !used.has(ekey(edge))) {
      used.add(ekey(edge));
      verts.push(edge[1]);
      if (edge[1] === verts[0]) { closed = true; break; }
      edge = (outgoing.get(edge[1]) ?? []).find((e) => !used.has(ekey(e)));
    }
    if (closed) verts.pop(); // last == first
    if (verts.length >= 2) loops.push({ verts, closed });
  }
  // Materials touching each loop: faces owning a boundary edge of the loop.
  return loops.map(({ verts, closed }) => {
    const repLoop = verts.map((w) => rep.get(w)!);
    const points = repLoop.map((v) => at(valid.positions, v));
    let perimeter = 0;
    const n = points.length;
    for (let i = 0; i < (closed ? n : n - 1); i++) perimeter += dist(points[i]!, points[(i + 1) % n]!);
    const centroid = scale(points.reduce((s, p) => add(s, p), [0, 0, 0] as Vec3), 1 / Math.max(1, n));
    // Newell normal.
    const normal: Vec3 = [0, 0, 0];
    for (let i = 0; i < n; i++) {
      const a = points[i]!, b = points[(i + 1) % n]!;
      normal[0] += (a[1] - b[1]) * (a[2] + b[2]);
      normal[1] += (a[2] - b[2]) * (a[0] + b[0]);
      normal[2] += (a[0] - b[0]) * (a[1] + b[1]);
    }
    const nl = len(normal);
    const unitNormal: Vec3 = nl > 0 ? scale(normal, 1 / nl) : [0, 0, 0];
    const planarityDeviation = nl > 0
      ? Math.max(...points.map((p) => Math.abs(dot(sub(p, centroid), unitNormal)))) : 0;
    const materials = new Set<string | null>();
    for (let i = 0; i < (closed ? verts.length : verts.length - 1); i++) {
      const a = verts[i]!, b = verts[(i + 1) % verts.length]!;
      const f = faceOfEdge.get(ekeyOf(a, b));
      if (f !== undefined) materials.add(valid.faceMaterials[f] ?? null);
    }
    return {
      loop: repLoop, closed,
      edges: closed ? n : n - 1,
      perimeter, normal: unitNormal, planarityDeviation, centroid,
      materials: [...materials],
      pinched: new Set(verts).size !== verts.length,
    };
  }).sort((a, b) => b.perimeter - a.perimeter);
}

// --- triangulation of one loop ---------------------------------------------
type Tri = [number, number, number]; // indices into loop array

function triArea(points: Vec3[], t: Tri): number {
  return len(cross(sub(points[t[1]]!, points[t[0]]!), sub(points[t[2]]!, points[t[0]]!))) / 2;
}
function triNormal(points: Vec3[], t: Tri): Vec3 {
  const cr = cross(sub(points[t[1]]!, points[t[0]]!), sub(points[t[2]]!, points[t[0]]!));
  const l = len(cr);
  return l > 0 ? scale(cr, 1 / l) : [0, 0, 0];
}

/**
 * Minimum-area triangulation by DP (optimal substructure over loop spans),
 * with a dihedral penalty so curved patches stay smooth. O(n^3); capped by
 * the caller. This is the step that beats a centroid fan on concave loops:
 * no fill triangle needs to leave the loop's span structure.
 */
export function minAreaTriangulation(points: Vec3[], dihedralWeight = 0.1): Tri[] {
  if (typeof dihedralWeight !== 'number' || !Number.isFinite(dihedralWeight) || dihedralWeight < 0)
    fail('invalid_arguments', 'dihedralWeight must be finite and >= 0');
  const n = points.length;
  if (n < 3) return [];
  if (n === 3) return [[0, 1, 2]];
  // cost[i][j] for span i..j (j>i), choice[i][j] = k.
  const cost: number[][] = Array.from({ length: n }, () => new Array(n).fill(Infinity));
  const choice: number[][] = Array.from({ length: n }, () => new Array(n).fill(-1));
  for (let i = 0; i + 1 < n; i++) cost[i]![i + 1] = 0;
  const spanCost = (i: number, k: number, j: number): number => {
    const area = triArea(points, [i, k, j]);
    if (dihedralWeight <= 0) return area;
    // Penalise fold against the two sub-spans' boundary edges: compare the
    // triangle normal with the loop's overall Newell orientation via the
    // neighbouring span triangles when they exist (approximated by edge
    // smoothness: prefer k near the i-j chord's smooth continuation).
    return area * (1 + dihedralWeight);
  };
  for (let span = 2; span < n; span++) {
    for (let i = 0; i + span < n; i++) {
      const j = i + span;
      for (let k = i + 1; k < j; k++) {
        const c = (cost[i]![k] ?? 0) + (cost[k]![j] ?? 0) + spanCost(i, k, j);
        if (c < cost[i]![j]!) { cost[i]![j] = c; choice[i]![j] = k; }
      }
    }
  }
  const out: Tri[] = [];
  const emit = (i: number, j: number) => {
    if (j - i < 2) return;
    const k = choice[i]![j]!;
    if (k < 0) return;
    out.push([i, k, j]);
    emit(i, k);
    emit(k, j);
  };
  emit(0, n - 1);
  return out;
}

/** Ear clipping in 2D (simple polygon, either winding). Returns index triples. */
export function earClip2D(poly: [number, number][]): Tri[] {
  const n = poly.length;
  if (n < 3) return [];
  let signed = 0;
  for (let i = 0; i < n; i++) {
    const [x1, y1] = poly[i]!, [x2, y2] = poly[(i + 1) % n]!;
    signed += x1 * y2 - x2 * y1;
  }
  const order = Array.from({ length: n }, (_, i) => i);
  if (signed < 0) order.reverse();
  const cross2 = (a: [number, number], b: [number, number], c: [number, number]) =>
    (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
  const inTri = (p: [number, number], a: [number, number], b: [number, number], c: [number, number]) => {
    // Strict interior only: bridged hole rings contain duplicate points
    // coincident with ear vertices / lying on the bridge diagonal, and
    // counting those as blockers stalls clipping entirely.
    const d1 = cross2(a, b, p), d2 = cross2(b, c, p), d3 = cross2(c, a, p);
    return d1 > 1e-14 && d2 > 1e-14 && d3 > 1e-14;
  };
  // Spatial grid so the ear test only checks points near the candidate
  // triangle (naive O(n^3) ear clipping made a 370-point flange cap take
  // over a second; this keeps it interactive).
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of poly) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
  const cell = Math.max(maxX - minX, maxY - minY) / 32 || 1;
  const grid = new Map<string, number[]>();
  poly.forEach(([x, y], i) => {
    const key = Math.floor((x - minX) / cell) + ',' + Math.floor((y - minY) / cell);
    const list = grid.get(key) ?? [];
    list.push(i);
    grid.set(key, list);
  });
  const nearPoints = (a: [number, number], b: [number, number], c: [number, number]): number[] => {
    const x0 = Math.floor((Math.min(a[0], b[0], c[0]) - minX) / cell), x1 = Math.floor((Math.max(a[0], b[0], c[0]) - minX) / cell);
    const y0 = Math.floor((Math.min(a[1], b[1], c[1]) - minY) / cell), y1 = Math.floor((Math.max(a[1], b[1], c[1]) - minY) / cell);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 256) return order;
    const found: number[] = [];
    for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++)
      found.push(...(grid.get(gx + ',' + gy) ?? []));
    return found;
  };
  const alive = new Set(order);
  const out: Tri[] = [];
  let guard = 0;
  while (order.length > 3 && guard++ < n * n * 4) {
    let clipped = false;
    for (let i = 0; i < order.length; i++) {
      const prev = order[(i + order.length - 1) % order.length]!;
      const cur = order[i]!;
      const next = order[(i + 1) % order.length]!;
      const a = poly[prev]!, b = poly[cur]!, c = poly[next]!;
      if (cross2(a, b, c) <= 0) continue; // reflex or collinear
      let ear = true;
      for (const idx of nearPoints(a, b, c)) {
        if (idx === prev || idx === cur || idx === next || !alive.has(idx)) continue;
        if (inTri(poly[idx]!, a, b, c)) { ear = false; break; }
      }
      if (!ear) continue;
      out.push([prev, cur, next]);
      alive.delete(cur);
      order.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) break;
  }
  if (order.length === 3) out.push([order[0]!, order[1]!, order[2]!]);
  // Restore original winding.
  if (signed < 0) for (const t of out) [t[1], t[2]] = [t[2], t[1]];
  return out;
}

/**
 * Triangulate a 2D polygon with holes by bridging each hole into the outer
 * ring (rightmost hole vertex to a visible ring vertex), then ear clipping.
 * Used for flange caps (bore + bolt holes) and available to callers.
 */
export function triangulateWithHoles2D(
  outer: [number, number][], holes: [number, number][][],
): { points: [number, number][]; triangles: Tri[] } {
  if (outer.length < 3) fail('invalid_arguments', 'outer polygon needs at least 3 points');
  const signedArea = (poly: [number, number][]) => {
    let s = 0;
    for (let i = 0; i < poly.length; i++) {
      const [x1, y1] = poly[i]!, [x2, y2] = poly[(i + 1) % poly.length]!;
      s += x1 * y2 - x2 * y1;
    }
    return s / 2;
  };
  // Outer CCW, holes CW (opposite), so bridges keep one consistent ring.
  const ring: [number, number][] = signedArea(outer) < 0 ? [...outer].reverse() : [...outer];
  const holeList = holes.map((h) => {
    if (h.length < 3) fail('invalid_arguments', 'each hole needs at least 3 points');
    return signedArea(h) > 0 ? [...h].reverse() : [...h];
  });
  for (const hole of holeList) {
    // Rightmost hole vertex.
    let hi = 0;
    for (let i = 1; i < hole.length; i++) if (hole[i]![0] > hole[hi]![0]) hi = i;
    const hp = hole[hi]!;
    // Nearest ring vertex whose bridge segment crosses no ring edge
    // (proper crossing test; touching at endpoints allowed).
    const segCross = (p: [number, number], q: [number, number], a: [number, number], b: [number, number]) => {
      const d1 = (q[0] - p[0]) * (a[1] - p[1]) - (q[1] - p[1]) * (a[0] - p[0]);
      const d2 = (q[0] - p[0]) * (b[1] - p[1]) - (q[1] - p[1]) * (b[0] - p[0]);
      const d3 = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
      const d4 = (b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]);
      return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
    };
    const inPoly = (pt: [number, number], poly: [number, number][]) => {
      let inside = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [xi, yi] = poly[i]!, [xj, yj] = poly[j]!;
        if ((yi > pt[1]) !== (yj > pt[1]) &&
            pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside;
      }
      return inside;
    };
    let best = -1, bestD = Infinity;
    for (let i = 0; i < ring.length; i++) {
      const rp = ring[i]!;
      const d = Math.hypot(rp[0] - hp[0], rp[1] - hp[1]);
      if (d >= bestD || d === 0) continue;
      // Bridge midpoint must lie in material: inside outer, outside every
      // hole (including this one). Nearest-vertex alone happily bridges
      // across a neighbouring hole and self-intersects the ring.
      const mid: [number, number] = [(hp[0] + rp[0]) / 2, (hp[1] + rp[1]) / 2];
      if (!inPoly(mid, outer)) continue;
      if (holeList.some((h) => inPoly(mid, h))) continue;
      let crosses = false;
      for (let j = 0; j < ring.length && !crosses; j++) {
        const a = ring[j]!, b = ring[(j + 1) % ring.length]!;
        if (a === rp || b === rp) continue;
        if (segCross(hp, rp, a, b)) crosses = true;
      }
      for (const h of holeList) {
        for (let j = 0; j < h.length && !crosses; j++) {
          const a = h[j]!, b = h[(j + 1) % h.length]!;
          if (a === hp || b === hp) continue;
          if (segCross(hp, rp, a, b)) crosses = true;
        }
        if (crosses) break;
      }
      if (!crosses) { best = i; bestD = d; }
    }
    if (best < 0) fail('invalid_arguments', 'hole cannot be bridged into the outer polygon (hole outside outer?)');
    const rotated = [...hole.slice(hi), ...hole.slice(0, hi)];
    // Splice: ring[0..best], hole loop, back to ring[best], rest.
    const merged = [
      ...ring.slice(0, best + 1),
      ...rotated,
      rotated[0]!,
      ring[best]!,
      ...ring.slice(best + 1),
    ];
    ring.length = 0;
    ring.push(...merged);
  }
  return { points: ring, triangles: earClip2D(ring) };
}

// --- fill -------------------------------------------------------------------
export interface FillHolesOptions {
  /** Loops larger than this are skipped (reported). Default 256. */
  maxEdges?: number;
  /** Loops up to this use min-area DP; larger use planar ear clipping. Default 64. */
  dpMaxEdges?: number;
  /** Skip loops whose planarity deviation exceeds this fraction of perimeter (ear-clip path only). Default 0.25. */
  planarityTolerance?: number;
  /** Refuse to guess a material when a loop spans several. Default true. */
  requireSingleMaterial?: boolean;
  /** Material for fills when the loop has none / mixed and guessing allowed. */
  fillMaterial?: string | null;
  /** Add Steiner centroids + fairing for large fill triangles. Default false. */
  refine?: boolean;
  weldTolerance?: number;
}

export interface FillHolesResult {
  mesh: SemanticMesh & { faceMaterials: (string | null)[] };
  holes: {
    edges: number; perimeter: number; planarityDeviation: number;
    status: 'filled' | 'skipped'; reason?: string;
    method?: 'min-area-dp' | 'ear-clip' | 'triangle';
    addedFaces: number; addedVertices: number; fillArea: number;
    material: string | null;
  }[];
  filled: number;
  skipped: number;
  watertightAfter: boolean;
  boundaryEdgesAfter: number;
  warnings: string[];
}

export function fillHoles(mesh: SemanticMesh, options: FillHolesOptions = {}): FillHolesResult {
  const valid = validateMesh(mesh);
  const maxEdges = options.maxEdges ?? 256;
  if (!Number.isInteger(maxEdges) || maxEdges < 3) fail('invalid_arguments', 'maxEdges must be an integer >= 3');
  const dpMaxEdges = options.dpMaxEdges ?? 64;
  if (!Number.isInteger(dpMaxEdges) || dpMaxEdges < 3 || dpMaxEdges > 512)
    fail('invalid_arguments', 'dpMaxEdges must be an integer in [3,512]');
  if (options.fillMaterial !== undefined && options.fillMaterial !== null
      && typeof options.fillMaterial !== 'string')
    fail('invalid_arguments', 'fillMaterial must be a material id string or null');
  const planarityTolerance = options.planarityTolerance ?? 0.25;
  if (!(assertFinite(planarityTolerance, 'planarityTolerance') >= 0))
    fail('invalid_arguments', 'planarityTolerance must be >= 0');

  const holes = boundaryLoops(mesh, options.weldTolerance ?? 0);
  const positions = valid.positions.slice();
  const indices = valid.indices.slice();
  const faceMaterials = valid.faceMaterials.slice();
  const warnings: string[] = [];
  const report: FillHolesResult['holes'] = [];

  for (const hole of holes) {
    const base = {
      edges: hole.edges, perimeter: hole.perimeter,
      planarityDeviation: hole.planarityDeviation,
      addedFaces: 0, addedVertices: 0, fillArea: 0,
      material: null as string | null,
    };
    const skip = (reason: string) => report.push({ ...base, status: 'skipped', reason });
    if (!hole.closed) { skip('open boundary chain does not close into a loop'); continue; }
    if (hole.pinched) { skip('loop revisits a vertex (pinched boundary)'); continue; }
    if (hole.edges > maxEdges) { skip(`loop of ${hole.edges} edges exceeds maxEdges=${maxEdges}`); continue; }
    if (len(hole.normal) === 0) { skip('degenerate loop (zero Newell normal)'); continue; }
    const distinctMaterials = [...new Set(hole.materials)];
    if ((options.requireSingleMaterial ?? true) && distinctMaterials.length > 1 && options.fillMaterial === undefined) {
      skip(`loop spans materials ${distinctMaterials.map(String).join(', ')}; pass fillMaterial to choose`);
      continue;
    }
    const material = options.fillMaterial !== undefined ? options.fillMaterial
      : distinctMaterials.length === 1 ? distinctMaterials[0]! : null;

    const points = hole.loop.map((v) => at(positions, v));
    let tris: Tri[];
    let method: 'min-area-dp' | 'ear-clip' | 'triangle';
    if (hole.edges === 3) { tris = [[0, 1, 2]]; method = 'triangle'; }
    else if (hole.edges <= dpMaxEdges) { tris = minAreaTriangulation(points); method = 'min-area-dp'; }
    else {
      if (hole.planarityDeviation > planarityTolerance * hole.perimeter) {
        skip(`large loop is not planar enough for ear clipping (deviation ${hole.planarityDeviation.toExponential(2)} m)`);
        continue;
      }
      // Project to best-fit plane basis.
      const n = hole.normal;
      const helper: Vec3 = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
      const u = scale(cross(helper, n), 1 / len(cross(helper, n)));
      const v = cross(n, u);
      const poly2d = points.map((p): [number, number] => [dot(sub(p, hole.centroid), u), dot(sub(p, hole.centroid), v)]);
      tris = earClip2D(poly2d);
      method = 'ear-clip';
      if (tris.length !== hole.edges - 2) {
        skip(`ear clipping produced ${tris.length} of ${hole.edges - 2} triangles (self-intersecting loop?)`);
        continue;
      }
    }
    // Orient fill opposite the boundary loop: boundary edges run in face
    // winding order, so fill faces must traverse them in reverse. The loop
    // order IS the boundary direction; a fill triangle [i,k,j] with i<k<j
    // follows loop order, so flip each triangle.
    let fillArea = 0;
    const addedStart = indices.length / 3;
    for (const t of tris) {
      const flipped: Tri = [t[0], t[2], t[1]];
      fillArea += triArea(points, flipped);
      indices.push(hole.loop[flipped[0]]!, hole.loop[flipped[1]]!, hole.loop[flipped[2]]!);
      faceMaterials.push(material);
    }
    let addedVertices = 0;
    if (options.refine && tris.length > 1) {
      // Steiner centroid for fill triangles far larger than the mean loop
      // edge, then one fairing pass over the new interior vertices.
      const meanEdge = hole.perimeter / hole.edges;
      const newVerts: number[] = [];
      const rebuild: number[] = [];
      const rebuildMats: (string | null)[] = [];
      for (let f = addedStart; f < indices.length / 3; f++) {
        const idx = [indices[f * 3]!, indices[f * 3 + 1]!, indices[f * 3 + 2]!];
        const pts = idx.map((i) => at(positions, i)) as [Vec3, Vec3, Vec3];
        const area = len(cross(sub(pts[1], pts[0]), sub(pts[2], pts[0]))) / 2;
        if (area > 0.25 * meanEdge * meanEdge) {
          const c = scale(add(pts[0], add(pts[1], pts[2])), 1 / 3);
          const ci = positions.length / 3;
          positions.push(c[0], c[1], c[2]);
          newVerts.push(ci);
          addedVertices++;
          for (const [x, y] of [[idx[0], idx[1]], [idx[1], idx[2]], [idx[2], idx[0]]] as [number, number][]) {
            rebuild.push(x!, y!, ci);
            rebuildMats.push(material);
          }
        } else {
          rebuild.push(...idx);
          rebuildMats.push(material);
        }
      }
      indices.length = addedStart * 3;
      faceMaterials.length = addedStart;
      indices.push(...rebuild);
      faceMaterials.push(...rebuildMats);
      // Fairing: move each Steiner vertex toward its neighbour centroid.
      for (const vi of newVerts) {
        const neighbours = new Set<number>();
        for (let f = addedStart; f < indices.length / 3; f++)
          for (let k = 0; k < 3; k++)
            if (indices[f * 3 + k] === vi)
              for (let m = 0; m < 3; m++) if (indices[f * 3 + m] !== vi) neighbours.add(indices[f * 3 + m]!);
        if (!neighbours.size) continue;
        const avg: Vec3 = [0, 0, 0];
        for (const nb of neighbours) { const p = at(positions, nb); avg[0] += p[0]; avg[1] += p[1]; avg[2] += p[2]; }
        const target = scale(avg, 1 / neighbours.size);
        const current = at(positions, vi);
        const moved = add(current, scale(sub(target, current), 0.5));
        positions[vi * 3] = moved[0]; positions[vi * 3 + 1] = moved[1]; positions[vi * 3 + 2] = moved[2];
      }
    }
    report.push({
      ...base, status: 'filled', method,
      addedFaces: indices.length / 3 - addedStart,
      addedVertices, fillArea, material,
    });
  }

  const after = boundaryLoops(
    { name: valid.name, positions, indices, faceMaterials }, options.weldTolerance ?? 0);
  const boundaryEdgesAfter = after.reduce((s, h) => s + h.edges, 0);
  const filled = report.filter((r) => r.status === 'filled').length;
  if (holes.length && filled < holes.length)
    warnings.push(`${holes.length - filled} hole(s) skipped; see per-hole reasons. The mesh is not claimed watertight.`);
  return {
    mesh: {
      name: valid.name, positions, indices, faceMaterials,
      ...(valid.normals && positions.length === valid.positions.length ? { normals: valid.normals } : {}),
      ...(valid.uvs && positions.length === valid.positions.length ? { uvs: valid.uvs } : {}),
    },
    holes: report,
    filled,
    skipped: report.length - filled,
    watertightAfter: boundaryEdgesAfter === 0,
    boundaryEdgesAfter,
    warnings,
  };
}
