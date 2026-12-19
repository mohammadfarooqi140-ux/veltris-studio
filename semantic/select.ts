/**
 * Semantic selection: pick faces (and whole objects) by meaning instead of
 * by index — name pattern, material, spatial region, face-normal direction
 * and face area. Criteria combine with AND; the report carries a per-
 * criterion funnel so an agent can see which clause emptied the result.
 */
import {
  assertFinite, assertVec3, boundsOf, faceInfos, fail, unit, validateObjects, weldedIds,
  worldPositions, type SemanticObject, type ValidObject, type Vec3,
} from './mesh';

export type Region =
  | { type: 'box'; min: Vec3; max: Vec3 }
  | { type: 'sphere'; center: Vec3; radius: number }
  | { type: 'halfspace'; point: Vec3; normal: Vec3 }        // keep dot(p-point, normal) >= 0
  | { type: 'cylinder'; point: Vec3; axis: Vec3; radius: number; height?: number };

export interface SelectionQuery {
  /** Glob over object name/id: `*` any run, `?` one char. Case-insensitive by default. */
  namePattern?: string;
  caseSensitive?: boolean;
  /** Material ids to keep; `null` in the list keeps unassigned faces. */
  materials?: (string | null)[];
  /** Face centroid must lie in the region (world coordinates). */
  region?: Region;
  /** Face normal within maxAngleDeg of direction (signed unless absolute). */
  normal?: { direction: Vec3; maxAngleDeg: number; absolute?: boolean };
  /** Face area window in m². */
  area?: { min?: number; max?: number };
  /** Keep only faces of the largest / smallest connected component, or all. */
  component?: 'largest' | 'smallest' | 'all';
  /** Invert the final face set (within name-matched objects). */
  invert?: boolean;
  /** Cap returned face indices per object (counts stay exact). Default 10000. */
  maxReturn?: number;
}

export interface ObjectSelection {
  id: string;
  name: string;
  matchedByName: boolean;
  totalFaces: number;
  selectedFaces: number;
  selectedArea: number;
  totalArea: number;
  faceIndices: number[];
  truncated: boolean;
  vertexIndices: number[];
  materials: Record<string, number>; // selected faces per material ('(none)' for null)
  bounds: { min: Vec3; max: Vec3 } | null; // world bounds of selected centroids
  degenerateFaces: number;
}

export interface SelectionResult {
  query: SelectionQuery;
  objects: ObjectSelection[];
  totals: { objectsMatched: number; faces: number; selectedFaces: number; selectedArea: number };
  /** Faces surviving each criterion stage, in application order. */
  funnel: { criterion: string; facesRemaining: number }[];
  warnings: string[];
}

export function globToRegExp(pattern: string, caseSensitive = false): RegExp {
  if (typeof pattern !== 'string' || pattern.length > 512)
    fail('invalid_arguments', 'namePattern must be a string of at most 512 characters');
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp('^' + escaped + '$', caseSensitive ? '' : 'i');
}

function validateRegion(r: Region): Region {
  if (!r || typeof r !== 'object') fail('invalid_arguments', 'region must be an object with a type');
  switch (r.type) {
    case 'box': {
      const min = assertVec3(r.min, 'region.min'), max = assertVec3(r.max, 'region.max');
      for (let k = 0; k < 3; k++)
        if (min[k]! > max[k]!) fail('invalid_arguments', `region.min[${k}] must be <= region.max[${k}]`);
      return { type: 'box', min, max };
    }
    case 'sphere': {
      const radius = assertFinite(r.radius, 'region.radius');
      if (radius < 0) fail('invalid_arguments', 'region.radius must be >= 0');
      return { type: 'sphere', center: assertVec3(r.center, 'region.center'), radius };
    }
    case 'halfspace':
      return { type: 'halfspace', point: assertVec3(r.point, 'region.point'), normal: unit(assertVec3(r.normal, 'region.normal'), 'region.normal') };
    case 'cylinder': {
      const radius = assertFinite(r.radius, 'region.radius');
      if (radius < 0) fail('invalid_arguments', 'region.radius must be >= 0');
      if (r.height !== undefined && !(assertFinite(r.height, 'region.height') > 0))
        fail('invalid_arguments', 'region.height must be > 0 when given');
      return { type: 'cylinder', point: assertVec3(r.point, 'region.point'), axis: unit(assertVec3(r.axis, 'region.axis'), 'region.axis'), radius, height: r.height };
    }
    default:
      return fail('invalid_arguments', `unknown region type "${(r as { type: unknown }).type}" (box|sphere|halfspace|cylinder)`);
  }
}

export function inRegion(p: Vec3, r: Region): boolean {
  switch (r.type) {
    case 'box': return p[0] >= r.min[0] && p[0] <= r.max[0] && p[1] >= r.min[1] && p[1] <= r.max[1] && p[2] >= r.min[2] && p[2] <= r.max[2];
    case 'sphere': {
      const dx = p[0] - r.center[0], dy = p[1] - r.center[1], dz = p[2] - r.center[2];
      return dx * dx + dy * dy + dz * dz <= r.radius * r.radius;
    }
    case 'halfspace':
      return (p[0] - r.point[0]) * r.normal[0] + (p[1] - r.point[1]) * r.normal[1] + (p[2] - r.point[2]) * r.normal[2] >= 0;
    case 'cylinder': {
      const d: Vec3 = [p[0] - r.point[0], p[1] - r.point[1], p[2] - r.point[2]];
      const along = d[0] * r.axis[0] + d[1] * r.axis[1] + d[2] * r.axis[2];
      if (r.height !== undefined && (along < 0 || along > r.height)) return false;
      const radial2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2] - along * along;
      return radial2 <= r.radius * r.radius;
    }
  }
}

/** Connected components over position-welded vertices. Returns face->component. */
export function faceComponents(positions: number[], indices: number[]): { componentOf: Int32Array; sizes: number[] } {
  const weld = weldedIds(positions);
  const triCount = indices.length / 3;
  const parent = Int32Array.from({ length: triCount }, (_, i) => i);
  const root = (x: number): number => { while (parent[x] !== x) { parent[x] = parent[parent[x]!]; x = parent[x]!; } return x; };
  const byVertex = new Map<number, number>();
  for (let t = 0; t < triCount; t++)
    for (let k = 0; k < 3; k++) {
      const w = weld[indices[t * 3 + k]!]!;
      const prev = byVertex.get(w);
      if (prev === undefined) byVertex.set(w, t);
      else { const ra = root(prev), rb = root(t); if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb); }
    }
  const remap = new Map<number, number>();
  const componentOf = new Int32Array(triCount);
  const sizes: number[] = [];
  for (let t = 0; t < triCount; t++) {
    const r = root(t);
    let id = remap.get(r);
    if (id === undefined) { id = sizes.length; remap.set(r, id); sizes.push(0); }
    componentOf[t] = id;
    sizes[id]!++;
  }
  return { componentOf, sizes };
}

export function selectFaces(objects: SemanticObject[], query: SelectionQuery = {}): SelectionResult {
  if (!query || typeof query !== 'object' || Array.isArray(query))
    fail('invalid_arguments', 'query must be an object');
  const valid = validateObjects(objects);
  const warnings: string[] = [];
  const nameRe = query.namePattern !== undefined ? globToRegExp(query.namePattern, query.caseSensitive) : null;
  if (query.materials !== undefined &&
      (!Array.isArray(query.materials) || query.materials.length > 1024 ||
       query.materials.some((m) => m !== null && typeof m !== 'string')))
    fail('invalid_arguments', 'materials must be an array of material id strings or null');
  const materialSet = query.materials !== undefined ? new Set<string | null>(query.materials) : null;
  const region = query.region !== undefined ? validateRegion(query.region) : null;
  let normalDir: Vec3 | null = null, cosLimit = -1;
  if (query.normal !== undefined) {
    normalDir = unit(assertVec3(query.normal.direction, 'normal.direction'), 'normal.direction');
    const deg = assertFinite(query.normal.maxAngleDeg, 'normal.maxAngleDeg');
    if (deg < 0 || deg > 180) fail('invalid_arguments', 'normal.maxAngleDeg must be in [0,180]');
    cosLimit = Math.cos((deg * Math.PI) / 180);
  }
  if (query.area !== undefined) {
    const { min, max } = query.area;
    if (min !== undefined && !(assertFinite(min, 'area.min') >= 0)) fail('invalid_arguments', 'area.min must be >= 0');
    if (max !== undefined && !(assertFinite(max, 'area.max') >= 0)) fail('invalid_arguments', 'area.max must be >= 0');
    if (min !== undefined && max !== undefined && min > max) fail('invalid_arguments', 'area.min must be <= area.max');
  }
  if (query.component !== undefined && !['largest', 'smallest', 'all'].includes(query.component))
    fail('invalid_arguments', 'component must be largest|smallest|all');
  const maxReturn = query.maxReturn ?? 10_000;
  if (!Number.isInteger(maxReturn) || maxReturn < 0 || maxReturn > 1_000_000)
    fail('invalid_arguments', 'maxReturn must be an integer in [0,1000000]');

  const funnel: { criterion: string; facesRemaining: number }[] = [];
  const infosByObject = new Map<ValidObject, ReturnType<typeof faceInfos>>();
  const perObject: { obj: ValidObject; keep: boolean[]; matched: boolean; degenerate: number; areas: number[]; centroids: Vec3[] }[] = [];
  let remaining = 0;
  for (const obj of valid) {
    const matched = !nameRe || nameRe.test(obj.name) || nameRe.test(obj.id);
    const positions = worldPositions(obj);
    const infos = faceInfos(positions, obj.mesh.indices);
    const keep = infos.map(() => matched);
    perObject.push({
      obj, keep, matched,
      degenerate: infos.filter((f) => f.degenerate).length,
      areas: infos.map((f) => f.area),
      centroids: infos.map((f) => f.centroid),
    });
    remaining += keep.filter(Boolean).length;
    // stash infos for later stages via closure map
    infosByObject.set(obj, infos);
  }
  funnel.push({ criterion: 'name', facesRemaining: remaining });

  const stage = (criterion: string, test: (obj: ValidObject, face: number) => boolean) => {
    remaining = 0;
    for (const entry of perObject) {
      for (let f = 0; f < entry.keep.length; f++)
        if (entry.keep[f] && !test(entry.obj, f)) entry.keep[f] = false;
      remaining += entry.keep.filter(Boolean).length;
    }
    funnel.push({ criterion, facesRemaining: remaining });
  };

  if (materialSet) stage('material', (obj, f) => materialSet.has(obj.mesh.faceMaterials[f] ?? null));
  if (region) stage('region', (obj, f) => inRegion(infosByObject.get(obj)![f]!.centroid, region));
  if (normalDir) stage('normal', (obj, f) => {
    const info = infosByObject.get(obj)![f]!;
    if (info.degenerate) return false;
    const d = info.normal[0] * normalDir![0] + info.normal[1] * normalDir![1] + info.normal[2] * normalDir![2];
    return (query.normal!.absolute ? Math.abs(d) : d) >= cosLimit - 1e-12;
  });
  if (query.area) stage('area', (obj, f) => {
    const a = infosByObject.get(obj)![f]!.area;
    return (query.area!.min === undefined || a >= query.area!.min) &&
           (query.area!.max === undefined || a <= query.area!.max);
  });
  if (query.component && query.component !== 'all') {
    // Component membership is judged on the whole mesh, then intersected.
    const chosen = new Map<ValidObject, Set<number>>();
    for (const entry of perObject) {
      const { componentOf, sizes } = faceComponents(worldPositions(entry.obj), entry.obj.mesh.indices);
      if (!sizes.length) { chosen.set(entry.obj, new Set()); continue; }
      const target = query.component === 'largest' ? Math.max(...sizes) : Math.min(...sizes);
      const faces = new Set<number>();
      for (let f = 0; f < componentOf.length; f++) if (sizes[componentOf[f]!] === target) faces.add(f);
      chosen.set(entry.obj, faces);
      if (sizes.filter((s) => s === target).length > 1)
        warnings.push(`"${entry.obj.id}" has ${sizes.filter((s) => s === target).length} components tied for ${query.component} (${target} faces); all are kept.`);
    }
    stage('component', (obj, f) => chosen.get(obj)!.has(f));
  }
  if (query.invert) {
    remaining = 0;
    for (const entry of perObject) {
      if (entry.matched) entry.keep = entry.keep.map((k) => !k);
      remaining += entry.keep.filter(Boolean).length;
    }
    funnel.push({ criterion: 'invert', facesRemaining: remaining });
  }

  const results: ObjectSelection[] = perObject.map((entry) => {
    const faceIndices: number[] = [];
    const vertexSet = new Set<number>();
    const materials: Record<string, number> = {};
    let selectedArea = 0, totalArea = 0;
    const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (let f = 0; f < entry.keep.length; f++) {
      totalArea += entry.areas[f]!;
      if (!entry.keep[f]) continue;
      selectedArea += entry.areas[f]!;
      if (faceIndices.length < maxReturn) faceIndices.push(f);
      for (let k = 0; k < 3; k++) vertexSet.add(entry.obj.mesh.indices[f * 3 + k]!);
      const m = entry.obj.mesh.faceMaterials[f] ?? null;
      materials[m ?? '(none)'] = (materials[m ?? '(none)'] ?? 0) + 1;
      const c = entry.centroids[f]!;
      for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k]!, c[k]!); max[k] = Math.max(max[k]!, c[k]!); }
    }
    const selectedFaces = entry.keep.filter(Boolean).length;
    return {
      id: entry.obj.id, name: entry.obj.name, matchedByName: entry.matched,
      totalFaces: entry.keep.length, selectedFaces, selectedArea, totalArea,
      faceIndices, truncated: selectedFaces > faceIndices.length,
      vertexIndices: [...vertexSet].sort((a, b) => a - b),
      materials,
      bounds: selectedFaces ? { min, max } : null,
      degenerateFaces: entry.degenerate,
    };
  });
  infosByObject.clear();
  if (nameRe && !results.some((r) => r.matchedByName))
    warnings.push(`namePattern "${query.namePattern}" matched no object; names are: ${valid.map((o) => o.name).join(', ')}`);
  return {
    query,
    objects: results,
    totals: {
      objectsMatched: results.filter((r) => r.matchedByName).length,
      faces: results.reduce((s, r) => s + r.totalFaces, 0),
      selectedFaces: results.reduce((s, r) => s + r.selectedFaces, 0),
      selectedArea: results.reduce((s, r) => s + r.selectedArea, 0),
    },
    funnel, warnings,
  };
}

/** Convenience: bounds of an object in world space (for reports/examples). */
export function objectBounds(objects: SemanticObject[]) {
  return validateObjects(objects).map((o) => ({ id: o.id, name: o.name, bounds: boundsOf(worldPositions(o)) }));
}
