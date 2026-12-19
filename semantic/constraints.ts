/**
 * Spatial constraints, alignment and snapping (Alpha.5).
 *
 * Constraints are checked exactly (clearance via BVH pair traversal, not
 * AABB guesses) and, where they are translation-only, solved by iterative
 * projection: each violated constraint nudges the movable object(s) along
 * the shortest correction, Gauss–Seidel style, until residuals fall under
 * tolerance or the iteration budget ends. Conflicting constraints are
 * reported with their final residuals — never silently "satisfied".
 */
import {
  TriangleBvh, add, assertFinite, assertVec3, at, boundsOf, boxBoxDistance, dist, dot,
  faceInfos, fail, len, scale, sub, triangleDistance, unit, validateObjects, worldPositions,
  type Bounds, type SemanticObject, type ValidObject, type Vec3,
} from './mesh';
import { clearanceBetween } from './analysis';

export type Axis = 'x' | 'y' | 'z';
const axisIndex = (a: Axis): number => {
  if (a !== 'x' && a !== 'y' && a !== 'z') fail('invalid_arguments', `axis must be x|y|z, got "${a}"`);
  return a === 'x' ? 0 : a === 'y' ? 1 : 2;
};

interface Placed { obj: ValidObject; positions: number[]; bounds: Bounds; centroid: Vec3 }
function placed(objects: SemanticObject[], extra?: Map<string, Vec3>): Placed[] {
  return validateObjects(objects).map((obj) => {
    const shift = extra?.get(obj.id);
    const positions = worldPositions(shift ? { ...obj, position: add(obj.position, shift) } : obj);
    const infos = faceInfos(positions, obj.mesh.indices);
    let area = 0;
    const centroid: Vec3 = [0, 0, 0];
    for (const f of infos) {
      area += f.area;
      centroid[0] += f.centroid[0] * f.area; centroid[1] += f.centroid[1] * f.area; centroid[2] += f.centroid[2] * f.area;
    }
    if (area > 0) { centroid[0] /= area; centroid[1] /= area; centroid[2] /= area; }
    else { const b = boundsOf(positions); centroid[0] = b.center[0]; centroid[1] = b.center[1]; centroid[2] = b.center[2]; }
    return { obj, positions, bounds: boundsOf(positions), centroid };
  });
}
function byId(list: Placed[], id: string, role: string): Placed {
  const found = list.find((p) => p.obj.id === id || p.obj.name === id);
  if (!found) fail('not_found', `${role} "${id}" is not an object id/name; have: ${list.map((p) => p.obj.id).join(', ')}`);
  return found!;
}

// --- alignment --------------------------------------------------------------
export interface AlignOptions {
  axis: Axis;
  /** Which feature lines up: bounds min / centre / max, or area centroid. */
  mode?: 'min' | 'center' | 'max' | 'centroid';
  /** Object to align to; default: first object. Reference never moves. */
  reference?: string;
  /** Explicit target coordinate on the axis (overrides reference). */
  target?: number;
}
export interface AlignResult {
  axis: Axis; mode: string; target: number; reference: string | null;
  moves: { id: string; name: string; translation: Vec3; from: number; to: number }[];
}

export function alignObjects(objects: SemanticObject[], options: AlignOptions): AlignResult {
  if (!options || typeof options !== 'object') fail('invalid_arguments', 'align options required');
  const k = axisIndex(options.axis);
  const mode = options.mode ?? 'center';
  if (!['min', 'center', 'max', 'centroid'].includes(mode)) fail('invalid_arguments', 'mode must be min|center|max|centroid');
  const list = placed(objects);
  const feature = (p: Placed) =>
    mode === 'min' ? p.bounds.min[k]! : mode === 'max' ? p.bounds.max[k]! :
    mode === 'centroid' ? p.centroid[k]! : p.bounds.center[k]!;
  let target: number, reference: Placed | null = null;
  if (options.target !== undefined) target = assertFinite(options.target, 'target');
  else {
    reference = options.reference !== undefined ? byId(list, options.reference, 'reference') : list[0]!;
    target = feature(reference);
  }
  const moves = list.map((p) => {
    const from = feature(p);
    const translation: Vec3 = [0, 0, 0];
    if (p !== reference) translation[k] = target - from;
    return { id: p.obj.id, name: p.obj.name, translation, from, to: from + translation[k]! };
  });
  return { axis: options.axis, mode, target, reference: reference?.obj.id ?? null, moves };
}

/** Distribute object centres evenly along an axis between first and last. */
export function distributeObjects(objects: SemanticObject[], axis: Axis) {
  const k = axisIndex(axis);
  const list = placed(objects);
  if (list.length < 3) fail('invalid_arguments', 'distribute needs at least 3 objects (endpoints stay fixed)');
  const sorted = [...list].sort((a, b) => a.bounds.center[k]! - b.bounds.center[k]!);
  const lo = sorted[0]!.bounds.center[k]!, hi = sorted[sorted.length - 1]!.bounds.center[k]!;
  const moves = sorted.map((p, i) => {
    const to = lo + ((hi - lo) * i) / (sorted.length - 1);
    const translation: Vec3 = [0, 0, 0];
    translation[k] = to - p.bounds.center[k]!;
    return { id: p.obj.id, name: p.obj.name, translation, from: p.bounds.center[k]!, to };
  });
  return { axis, spacing: (hi - lo) / (sorted.length - 1), moves };
}

// --- snapping ---------------------------------------------------------------
export type SnapMode = 'grid' | 'vertex' | 'face' | 'edge';
export interface SnapOptions {
  modes?: SnapMode[];            // default all
  gridSize?: number;             // metres, default 0.1
  gridOrigin?: Vec3;
  /** Only snap when the nearest candidate is within this distance. Default Infinity for grid, 0.25 for geometry modes. */
  maxDistance?: number;
  /** Restrict snapping to these axes (others pass through). */
  axes?: Axis[];
}
export interface SnapResult {
  input: Vec3;
  snapped: Vec3;
  snappedTo: { kind: SnapMode | 'none'; objectId?: string; face?: number; vertex?: number; point: Vec3 } ;
  distance: number;
  candidates: { kind: SnapMode; point: Vec3; distance: number; objectId?: string; face?: number; vertex?: number }[];
}

export function snapPoint(point: Vec3, objects: SemanticObject[] = [], options: SnapOptions = {}): SnapResult {
  const p = assertVec3(point, 'point');
  const modes = options.modes ?? ['grid', 'vertex', 'face', 'edge'];
  if (!Array.isArray(modes) || !modes.length || modes.some((m) => !['grid', 'vertex', 'face', 'edge'].includes(m)))
    fail('invalid_arguments', 'modes must be a non-empty subset of grid|vertex|face|edge');
  const gridSize = options.gridSize ?? 0.1;
  if (!(assertFinite(gridSize, 'gridSize') > 0)) fail('invalid_arguments', 'gridSize must be > 0');
  const origin = options.gridOrigin !== undefined ? assertVec3(options.gridOrigin, 'gridOrigin') : [0, 0, 0] as Vec3;
  const maxDistance = options.maxDistance;
  if (maxDistance !== undefined && !(assertFinite(maxDistance, 'maxDistance') >= 0))
    fail('invalid_arguments', 'maxDistance must be >= 0');
  const axes = options.axes ?? ['x', 'y', 'z'];
  if (!Array.isArray(axes) || !axes.length) fail('invalid_arguments', 'axes must be a non-empty subset of x|y|z');
  const axisSet = new Set(axes.map(axisIndex));
  const mask = (v: Vec3): Vec3 => [0, 1, 2].map((k) => (axisSet.has(k) ? v[k]! : p[k]!)) as Vec3;

  const candidates: SnapResult['candidates'] = [];
  if (modes.includes('grid')) {
    const g = [0, 1, 2].map((k) => origin[k]! + Math.round((p[k]! - origin[k]!) / gridSize) * gridSize) as Vec3;
    const point2 = mask(g);
    candidates.push({ kind: 'grid', point: point2, distance: dist(p, point2) });
  }
  const geoModes = modes.filter((m) => m !== 'grid');
  if (geoModes.length && objects.length) {
    for (const entry of placed(objects)) {
      const { positions, obj } = entry;
      if (modes.includes('vertex')) {
        // Spatial hash would speed huge meshes; vertex snap is a point query
        // and meshes here are agent-scale, but keep it O(n) with early skip.
        let bestV = -1, bestD = Infinity;
        for (let i = 0; i < positions.length / 3; i++) {
          const v = mask(at(positions, i));
          const d = dist(p, v);
          if (d < bestD) { bestD = d; bestV = i; }
        }
        if (bestV >= 0) candidates.push({ kind: 'vertex', point: mask(at(positions, bestV)), distance: bestD, objectId: obj.id, vertex: bestV });
      }
      if (modes.includes('face') || modes.includes('edge')) {
        const bvh = new TriangleBvh(positions, obj.mesh.indices);
        const cp = bvh.closestPoint(p);
        if (cp) {
          const masked = mask(cp.point);
          if (modes.includes('face'))
            candidates.push({ kind: 'face', point: masked, distance: dist(p, masked), objectId: obj.id, face: cp.face });
          if (modes.includes('edge')) {
            // Closest point restricted to the winning triangle's edges is not
            // always global; scan edges of triangles near the face hit via a
            // bounded brute force when the mesh is small, else use the face
            // hit's triangle (documented approximation for huge meshes).
            let best: { point: Vec3; distance: number; face: number } | null = null;
            const triCount = obj.mesh.indices.length / 3;
            const facesToScan = triCount <= 200_000
              ? Array.from({ length: triCount }, (_, i) => i) : [cp.face];
            for (const t of facesToScan) {
              const [a, b, c] = bvh.tri(t);
              for (const [u, v] of [[a, b], [b, c], [c, a]] as [Vec3, Vec3][]) {
                const ab = sub(v, u);
                const tt = len(ab) === 0 ? 0 : Math.min(1, Math.max(0, dot(sub(p, u), ab) / dot(ab, ab)));
                const q = mask(add(u, scale(ab, tt)));
                const d = dist(p, q);
                if (!best || d < best.distance) best = { point: q, distance: d, face: t };
              }
            }
            if (best) candidates.push({ kind: 'edge', point: best.point, distance: best.distance, objectId: obj.id, face: best.face });
          }
        }
      }
    }
  }
  candidates.sort((a, b) => a.distance - b.distance);
  const limit = maxDistance ?? (candidates[0]?.kind === 'grid' ? Infinity : 0.25);
  const winner = candidates.find((c) => c.distance <= (maxDistance ?? (c.kind === 'grid' ? Infinity : 0.25)));
  void limit;
  if (!winner)
    return { input: p, snapped: p, snappedTo: { kind: 'none', point: p }, distance: 0, candidates };
  return {
    input: p, snapped: winner.point,
    snappedTo: { kind: winner.kind, objectId: winner.objectId, face: winner.face, vertex: winner.vertex, point: winner.point },
    distance: winner.distance, candidates,
  };
}

// --- spatial constraints ------------------------------------------------------
export type SpatialConstraint =
  | { type: 'minClearance'; a: string; b: string; distance: number }
  | { type: 'maxClearance'; a: string; b: string; distance: number }
  | { type: 'nonIntersecting'; a: string; b: string }
  | { type: 'aligned'; objects: string[]; axis: Axis; mode?: 'min' | 'center' | 'max' | 'centroid'; tolerance?: number }
  | { type: 'coplanar'; objects: string[]; axis: Axis; tolerance?: number } // shared min-face plane
  | { type: 'inside'; object: string; region: { min: Vec3; max: Vec3 } }
  | { type: 'centroidDistance'; a: string; b: string; distance: number; tolerance?: number }
  | { type: 'parallel'; a: string; b: string; toleranceDeg?: number }      // dominant face normals
  | { type: 'perpendicular'; a: string; b: string; toleranceDeg?: number };

export interface ConstraintResult {
  index: number;
  type: SpatialConstraint['type'];
  satisfied: boolean;
  /** Measured quantity in metres (or degrees for angular constraints). */
  measured: number;
  required: number;
  /** Signed shortfall: >0 means violated by this much. */
  violation: number;
  detail: string;
}

function dominantNormal(entry: Placed): Vec3 {
  const infos = faceInfos(entry.positions, entry.obj.mesh.indices);
  let best = infos[0];
  for (const f of infos) if (f.area > (best?.area ?? 0)) best = f;
  if (!best || best.degenerate) fail('invalid_mesh', `"${entry.obj.id}" has no non-degenerate face for a normal constraint`);
  return best!.normal;
}

export function checkConstraints(
  objects: SemanticObject[], constraints: SpatialConstraint[],
  extraTranslations?: Map<string, Vec3>,
): ConstraintResult[] {
  if (!Array.isArray(constraints) || constraints.length > 512)
    fail('invalid_arguments', 'constraints must be an array of at most 512 entries');
  const list = placed(objects, extraTranslations);
  return constraints.map((c, index) => {
    if (!c || typeof c !== 'object') fail('invalid_arguments', `constraints[${index}] must be an object`);
    switch (c.type) {
      case 'minClearance': case 'maxClearance': case 'nonIntersecting': {
        const a = byId(list, c.a, 'a'), b = byId(list, c.b, 'b');
        if (a === b) fail('invalid_arguments', `constraints[${index}]: a and b must differ`);
        const required = c.type === 'nonIntersecting' ? 0 : assertFinite(c.distance, 'distance');
        if (required < 0) fail('invalid_arguments', 'distance must be >= 0');
        const clearance = clearanceBetween(
          { name: a.obj.name, positions: a.positions, indices: a.obj.mesh.indices },
          { name: b.obj.name, positions: b.positions, indices: b.obj.mesh.indices });
        const measured = clearance.intersecting ? 0 : clearance.distance;
        const satisfied = c.type === 'maxClearance' ? measured <= required + 1e-12
          : c.type === 'nonIntersecting' ? !clearance.intersecting
          : measured >= required - 1e-12;
        const violation = satisfied ? 0
          : c.type === 'maxClearance' ? measured - required
          : c.type === 'nonIntersecting' ? 1 : required - measured;
        return { index, type: c.type, satisfied, measured, required, violation,
          detail: clearance.intersecting ? `"${c.a}" and "${c.b}" intersect (${clearance.intersectingPairs} triangle pairs)`
            : `closest approach ${measured.toFixed(6)} m between faces ${clearance.faceA}/${clearance.faceB}` };
      }
      case 'aligned': case 'coplanar': {
        if (!Array.isArray(c.objects) || c.objects.length < 2)
          fail('invalid_arguments', `constraints[${index}].objects needs at least 2 ids`);
        const k = axisIndex(c.axis);
        const mode = c.type === 'coplanar' ? 'min' : (c.mode ?? 'center');
        if (!['min', 'center', 'max', 'centroid'].includes(mode))
          fail('invalid_arguments', 'mode must be min|center|max|centroid');
        const tol = c.tolerance ?? 1e-6;
        if (!(assertFinite(tol, 'tolerance') >= 0)) fail('invalid_arguments', 'tolerance must be >= 0');
        const values = c.objects.map((id) => {
          const p = byId(list, id, 'objects[]');
          return mode === 'min' ? p.bounds.min[k]! : mode === 'max' ? p.bounds.max[k]! :
            mode === 'centroid' ? p.centroid[k]! : p.bounds.center[k]!;
        });
        const spread = Math.max(...values) - Math.min(...values);
        return { index, type: c.type, satisfied: spread <= tol, measured: spread, required: tol,
          violation: Math.max(0, spread - tol),
          detail: `${mode} ${c.axis} values span ${spread.toFixed(6)} m (${values.map((v) => v.toFixed(4)).join(', ')})` };
      }
      case 'inside': {
        const p = byId(list, c.object, 'object');
        const min = assertVec3(c.region?.min, 'region.min'), max = assertVec3(c.region?.max, 'region.max');
        for (let k = 0; k < 3; k++)
          if (min[k]! > max[k]!)
            fail('invalid_arguments', `region.min[${k}] must be <= region.max[${k}] (inverted region)`);
        let violation = 0;
        for (let k = 0; k < 3; k++)
          violation = Math.max(violation, min[k]! - p.bounds.min[k]!, p.bounds.max[k]! - max[k]!);
        return { index, type: c.type, satisfied: violation <= 0, measured: Math.max(0, violation), required: 0,
          violation: Math.max(0, violation),
          detail: violation <= 0 ? `"${c.object}" bounds fit the region` : `"${c.object}" sticks out by ${violation.toFixed(6)} m` };
      }
      case 'centroidDistance': {
        const a = byId(list, c.a, 'a'), b = byId(list, c.b, 'b');
        if (a === b) fail('invalid_arguments', `constraints[${index}]: a and b must differ`);
        const required = assertFinite(c.distance, 'distance');
        if (required < 0) fail('invalid_arguments', 'distance must be >= 0');
        const tol = c.tolerance ?? 1e-6;
        if (!(assertFinite(tol, 'tolerance') >= 0)) fail('invalid_arguments', 'tolerance must be >= 0');
        const measured = dist(a.centroid, b.centroid);
        const violation = Math.max(0, Math.abs(measured - required) - tol);
        return { index, type: c.type, satisfied: violation === 0, measured, required, violation,
          detail: `centroids ${measured.toFixed(6)} m apart, want ${required} m` };
      }
      case 'parallel': case 'perpendicular': {
        const a = byId(list, c.a, 'a'), b = byId(list, c.b, 'b');
        const tol = c.toleranceDeg ?? 1;
        if (!(assertFinite(tol, 'toleranceDeg') >= 0 && tol <= 90)) fail('invalid_arguments', 'toleranceDeg must be in [0,90]');
        const d = Math.abs(dot(dominantNormal(a), dominantNormal(b)));
        const angle = (Math.acos(Math.min(1, d)) * 180) / Math.PI; // 0 = parallel
        const measured = c.type === 'parallel' ? angle : Math.abs(90 - angle);
        return { index, type: c.type, satisfied: measured <= tol, measured, required: tol,
          violation: Math.max(0, measured - tol),
          detail: `dominant faces are ${angle.toFixed(3)}° apart (unsigned)` };
      }
      default:
        return fail('invalid_arguments', `unknown constraint type "${(c as { type: unknown }).type}"`);
    }
  });
}

export interface SolveOptions {
  /** Objects allowed to move; default all except the first named in each pair stays put when only one is movable. */
  movable?: string[];
  maxIterations?: number;
  tolerance?: number;
}
export interface SolveResult {
  converged: boolean;
  iterations: number;
  translations: { id: string; name: string; translation: Vec3 }[];
  results: ConstraintResult[];
  unsolved: ConstraintResult[];
  note: string;
}

/**
 * Translation-only projection solver for minClearance / maxClearance /
 * aligned / coplanar / inside / centroidDistance. Angular and
 * nonIntersecting constraints are checked but not solved (rotation is out
 * of scope; nonIntersecting needs a separating direction the caller picks
 * via minClearance > 0).
 */
export function solveConstraints(
  objects: SemanticObject[], constraints: SpatialConstraint[], options: SolveOptions = {},
): SolveResult {
  const maxIterations = options.maxIterations ?? 100;
  if (!Number.isInteger(maxIterations) || maxIterations < 1 || maxIterations > 10_000)
    fail('invalid_arguments', 'maxIterations must be an integer in [1,10000]');
  const tolerance = options.tolerance ?? 1e-9;
  if (!(assertFinite(tolerance, 'tolerance') >= 0)) fail('invalid_arguments', 'tolerance must be >= 0');
  const base = placed(objects);
  const movable = options.movable !== undefined
    ? new Set(options.movable.map((id) => byId(base, id, 'movable[]').obj.id))
    : new Set(base.map((p) => p.obj.id));
  const shifts = new Map<string, Vec3>(base.map((p) => [p.obj.id, [0, 0, 0] as Vec3]));
  const shiftOf = (id: string) => shifts.get(byId(base, id, 'object').obj.id)!;
  const nudge = (id: string, delta: Vec3) => {
    const s = shiftOf(id);
    s[0] += delta[0]; s[1] += delta[1]; s[2] += delta[2];
  };
  const canMove = (id: string) => movable.has(byId(base, id, 'object').obj.id);

  let iterations = 0;
  let results = checkConstraints(objects, constraints, shifts);
  while (iterations < maxIterations && results.some((r) => !r.satisfied && r.violation > tolerance)) {
    iterations++;
    let moved = false;
    for (const c of constraints) {
      const current = placed(objects, shifts);
      const get = (id: string) => byId(current, id, 'object');
      if (c.type === 'minClearance' || c.type === 'maxClearance' || c.type === 'centroidDistance') {
        const a = get(c.a), b = get(c.b);
        let dir: Vec3, gap: number;
        if (c.type === 'centroidDistance') {
          gap = dist(a.centroid, b.centroid) - c.distance;
          if (Math.abs(gap) <= Math.max(tolerance, c.tolerance ?? 0)) continue;
          dir = len(sub(b.centroid, a.centroid)) > 0 ? unit(sub(b.centroid, a.centroid)) : [1, 0, 0];
        } else {
          const clearance = clearanceBetween(
            { positions: a.positions, indices: a.obj.mesh.indices },
            { positions: b.positions, indices: b.obj.mesh.indices });
          if (clearance.intersecting) continue; // no reliable separating direction
          gap = clearance.distance - c.distance;
          const violated = c.type === 'minClearance' ? gap < -tolerance : gap > tolerance;
          if (!violated) continue;
          dir = len(sub(clearance.pointB, clearance.pointA)) > 0
            ? unit(sub(clearance.pointB, clearance.pointA)) : unit(sub(b.centroid, a.centroid));
        }
        // Signed correction along dir (a -> b): negative gap (too close)
        // pushes apart, positive gap (too far) pulls together. One sign
        // convention for min/max/centroid — the maxClearance branch once
        // inverted this and diverged to infinity.
        const correction = -gap;
        const movers = [c.a, c.b].filter(canMove);
        if (!movers.length) continue;
        const share = correction / movers.length;
        if (movers.includes(c.a)) nudge(c.a, scale(dir, -share));
        if (movers.includes(c.b)) nudge(c.b, scale(dir, share));
        moved = true;
      } else if (c.type === 'aligned' || c.type === 'coplanar') {
        const k = axisIndex(c.axis);
        const mode = c.type === 'coplanar' ? 'min' : (c.mode ?? 'center');
        const feature = (p: Placed) => mode === 'min' ? p.bounds.min[k]! : mode === 'max' ? p.bounds.max[k]! :
          mode === 'centroid' ? p.centroid[k]! : p.bounds.center[k]!;
        const entries = c.objects.map(get);
        const fixed = entries.filter((p) => !canMove(p.obj.id));
        const target = fixed.length ? feature(fixed[0]!)
          : entries.reduce((s, p) => s + feature(p), 0) / entries.length;
        for (const p of entries) {
          if (!canMove(p.obj.id)) continue;
          const delta: Vec3 = [0, 0, 0];
          delta[k] = target - feature(p);
          if (Math.abs(delta[k]!) > tolerance) { nudge(p.obj.id, delta); moved = true; }
        }
      } else if (c.type === 'inside') {
        if (!canMove(c.object)) continue;
        const p = get(c.object);
        const delta: Vec3 = [0, 0, 0];
        for (let k = 0; k < 3; k++) {
          if (p.bounds.min[k]! < c.region.min[k]!) delta[k] = c.region.min[k]! - p.bounds.min[k]!;
          else if (p.bounds.max[k]! > c.region.max[k]!) delta[k] = c.region.max[k]! - p.bounds.max[k]!;
        }
        if (delta.some((d) => Math.abs(d) > tolerance)) { nudge(c.object, delta); moved = true; }
      }
    }
    // Divergence guard: conflicting constraints must report residuals,
    // not run away to non-finite coordinates.
    if ([...shifts.values()].some((v) => v.some((x) => !Number.isFinite(x) || Math.abs(x) > 1e7))) break;
    results = checkConstraints(objects, constraints, shifts);
    if (!moved) break;
  }
  const unsolved = results.filter((r) => !r.satisfied);
  return {
    converged: unsolved.length === 0,
    iterations,
    translations: base.map((p) => ({ id: p.obj.id, name: p.obj.name, translation: shifts.get(p.obj.id)! })),
    results, unsolved,
    note: unsolved.length
      ? 'Unsolved constraints keep their measured residuals; angular/nonIntersecting constraints are check-only, and intersecting pairs need a caller-chosen separating direction (use minClearance on separated geometry).'
      : 'All constraints satisfied by translation only; apply translations on top of each object position.',
  };
}

// Re-exported for tests/callers that only need the box gap.
export { boxBoxDistance, triangleDistance };
