/**
 * Wall-thickness and clearance analysis (Alpha.5).
 *
 * Thickness: from each sampled face centroid, cast a ray along the inward
 * normal (-faceNormal) and measure the first hit on a face whose normal
 * opposes the ray origin face (a real opposite wall, not a side wall the
 * ray grazes). Open shells report `noHit` samples instead of inventing a
 * thickness. This is the standard ray method used for printability /
 * casting checks; it measures local wall thickness, not medial-axis
 * thickness, and says so in the report.
 *
 * Clearance: exact minimum triangle–triangle distance between two meshes
 * via BVH pair traversal with AABB-distance pruning, plus intersecting-pair
 * counting and a bounded count of face pairs inside a threshold band.
 */
import {
  TriangleBvh, add, assertFinite, at, boundsOf, boxBoxDistance, dist, faceInfos, fail,
  scale, statsOf, sub, triangleDistance, validateMesh, type SemanticMesh, type Vec3,
} from './mesh';

export interface ThicknessOptions {
  /** Faces thinner than this are listed. Default 0.001 m (1 mm). */
  thinThreshold?: number;
  /** Cap on ray samples (even stride over faces). Default 20000. */
  maxSamples?: number;
  /** Ignore hits closer than this (self-hit guard). Default 1e-7. */
  epsilon?: number;
  /** Cap on listed thin faces. Default 100. */
  maxListed?: number;
}

export interface ThicknessReport {
  mesh: string;
  method: string;
  faces: number;
  sampledFaces: number;
  degenerateFaces: number;
  /** Samples whose inward ray found an opposite wall. */
  measured: number;
  /** Samples with no opposite wall (open shell / ray escaped). */
  noHit: number;
  /** Hits rejected because the hit face did not oppose the origin face. */
  grazed: number;
  thickness: ReturnType<typeof statsOf>;
  /** Area-weighted mean/median: edge sliver faces measuring across a part
   *  do not dominate. Median is the headline wall thickness. */
  areaWeighted: { mean: number | null; median: number | null };
  thinThreshold: number;
  thinFaces: { face: number; thickness: number; centroid: Vec3; material: string | null }[];
  thinFaceCount: number;
  byMaterial: Record<string, { measured: number; min: number | null; median: number | null; thin: number }>;
  histogram: { bucket: string; count: number }[];
  warnings: string[];
}

export function wallThickness(mesh: SemanticMesh, options: ThicknessOptions = {}): ThicknessReport {
  const valid = validateMesh(mesh);
  const thinThreshold = options.thinThreshold ?? 0.001;
  if (!(assertFinite(thinThreshold, 'thinThreshold') > 0)) fail('invalid_arguments', 'thinThreshold must be > 0');
  const maxSamples = options.maxSamples ?? 20_000;
  if (!Number.isInteger(maxSamples) || maxSamples < 1 || maxSamples > 1_000_000)
    fail('invalid_arguments', 'maxSamples must be an integer in [1,1000000]');
  const epsilon = options.epsilon ?? 1e-7;
  if (!(assertFinite(epsilon, 'epsilon') >= 0)) fail('invalid_arguments', 'epsilon must be >= 0');
  const maxListed = options.maxListed ?? 100;
  if (!Number.isInteger(maxListed) || maxListed < 0 || maxListed > 100_000)
    fail('invalid_arguments', 'maxListed must be an integer in [0,100000]');

  const infos = faceInfos(valid.positions, valid.indices);
  const bvh = new TriangleBvh(valid.positions, valid.indices);
  const stride = Math.max(1, Math.ceil(valid.triangleCount / maxSamples));
  const values: number[] = [];
  const weighted: { value: number; area: number }[] = [];
  const thin: ThicknessReport['thinFaces'] = [];
  const perMaterial = new Map<string, number[]>();
  let sampled = 0, measured = 0, noHit = 0, grazed = 0;

  for (let f = 0; f < valid.triangleCount; f += stride) {
    const info = infos[f]!;
    if (info.degenerate) continue;
    sampled++;
    const dir = scale(info.normal, -1);
    // Start slightly inside so the origin face itself is never the hit.
    const origin = add(info.centroid, scale(dir, epsilon));
    const hit = bvh.raycast(origin, dir, epsilon);
    if (!hit || hit.face === f) { noHit++; continue; }
    const hitInfo = infos[hit.face]!;
    // Opposite wall: its outward normal should point back toward us, i.e.
    // roughly align with our outward normal... no: opposite wall outward
    // normal points away from the material, opposite to ours. Require the
    // hit face to face the incoming ray (dot(normal, dir) < 0 is wrong for
    // a closed solid: entering the far wall from inside, its outward normal
    // points along dir). Accept dot(hitNormal, dir) > 0.2; reject grazes.
    const facing = hitInfo.normal[0] * dir[0] + hitInfo.normal[1] * dir[1] + hitInfo.normal[2] * dir[2];
    if (facing <= 0.2) { grazed++; continue; }
    const thickness = hit.t + epsilon;
    measured++;
    values.push(thickness);
    weighted.push({ value: thickness, area: info.area });
    const material = valid.faceMaterials[f] ?? null;
    const key = material ?? '(none)';
    const list = perMaterial.get(key) ?? [];
    list.push(thickness);
    perMaterial.set(key, list);
    if (thickness < thinThreshold)
      thin.push({ face: f, thickness, centroid: info.centroid, material });
  }
  thin.sort((a, b) => a.thickness - b.thickness);
  const warnings: string[] = [];
  if (noHit > 0)
    warnings.push(`${noHit}/${sampled} inward rays escaped without hitting an opposite wall — the shell is open or single-sided there; thickness is only reported where measured.`);
  if (grazed > 0)
    warnings.push(`${grazed} rays first hit a side/grazing face and were excluded rather than reported as thickness.`);
  if (stride > 1)
    warnings.push(`Sampled every ${stride}th face (${sampled} of ${valid.triangleCount}) to honour maxSamples=${maxSamples}.`);
  warnings.push('Hole/bore wall faces measure across the hole diameter, and edge slivers across the part; use areaWeighted.median as headline thickness and thinFaces for local minima.');
  if (!measured) warnings.push('No thickness could be measured; check winding (normals must point outward) and that the mesh is a closed solid.');

  const buckets: [string, number, number][] = [
    ['<0.5mm', 0, 0.0005], ['0.5-1mm', 0.0005, 0.001], ['1-2mm', 0.001, 0.002],
    ['2-5mm', 0.002, 0.005], ['5-10mm', 0.005, 0.01], ['10-50mm', 0.01, 0.05], ['>50mm', 0.05, Infinity],
  ];
  return {
    mesh: valid.name,
    method: 'inward-normal ray from face centroids to first opposing wall (local wall thickness, not medial axis)',
    faces: valid.triangleCount,
    sampledFaces: sampled,
    degenerateFaces: bvh.degenerate,
    measured, noHit, grazed,
    thickness: statsOf(values),
    areaWeighted: (() => {
      const totalArea = weighted.reduce((sum, w) => sum + w.area, 0);
      if (!totalArea) return { mean: null, median: null };
      const sorted = [...weighted].sort((x, y) => x.value - y.value);
      let acc = 0, median: number | null = null;
      for (const w of sorted) { acc += w.area; if (acc >= totalArea / 2) { median = w.value; break; } }
      return { mean: weighted.reduce((sum, w) => sum + w.value * w.area, 0) / totalArea, median };
    })(),
    thinThreshold,
    thinFaces: thin.slice(0, maxListed),
    thinFaceCount: thin.length,
    byMaterial: Object.fromEntries([...perMaterial.entries()].map(([k, v]) => {
      const s = statsOf(v);
      return [k, { measured: v.length, min: s.min, median: s.median, thin: v.filter((x) => x < thinThreshold).length }];
    })),
    histogram: buckets.map(([bucket, lo, hi]) => ({
      bucket, count: values.filter((v) => v >= lo && v < hi).length,
    })),
    warnings,
  };
}

// --- clearance --------------------------------------------------------------
export interface ClearanceOptions {
  /** Also count face pairs closer than this (bounded). */
  threshold?: number;
  /** Cap on counted close pairs before truncating the count. Default 100000. */
  maxClosePairs?: number;
}
export interface ClearanceReport {
  a: string; b: string;
  /** Exact minimum surface distance; 0 when intersecting. */
  distance: number;
  intersecting: boolean;
  intersectingPairs: number;
  pointA: Vec3; pointB: Vec3;
  faceA: number; faceB: number;
  /** AABB gap, for context: exact distance is always >= this. */
  boundsGap: number;
  threshold: number | null;
  closePairs: number | null;
  closePairsTruncated: boolean;
  trianglesChecked: number;
  warnings: string[];
}

export function clearanceBetween(a: SemanticMesh, b: SemanticMesh, options: ClearanceOptions = {}): ClearanceReport {
  const va = validateMesh(a, 'a'), vb = validateMesh(b, 'b');
  const threshold = options.threshold;
  if (threshold !== undefined && !(assertFinite(threshold, 'threshold') >= 0))
    fail('invalid_arguments', 'threshold must be >= 0');
  const maxClosePairs = options.maxClosePairs ?? 100_000;
  if (!Number.isInteger(maxClosePairs) || maxClosePairs < 1)
    fail('invalid_arguments', 'maxClosePairs must be a positive integer');

  const bvhA = new TriangleBvh(va.positions, va.indices);
  const bvhB = new TriangleBvh(vb.positions, vb.indices);
  const warnings: string[] = [];
  if (bvhA.degenerate || bvhB.degenerate)
    warnings.push(`Degenerate triangles excluded from clearance: ${bvhA.degenerate} in "${va.name}", ${bvhB.degenerate} in "${vb.name}".`);
  if (!bvhA.nodes.length || !bvhB.nodes.length)
    fail('invalid_mesh', 'clearance needs at least one non-degenerate triangle in each mesh');

  const boundsA = boundsOf(va.positions), boundsB = boundsOf(vb.positions);
  const boundsGap = boxBoxDistance(boundsA.min, boundsA.max, boundsB.min, boundsB.max);

  let best = { distance: Infinity, pointA: [0, 0, 0] as Vec3, pointB: [0, 0, 0] as Vec3, faceA: -1, faceB: -1 };
  let intersectingPairs = 0, closePairs = 0, trianglesChecked = 0;
  let closeTruncated = false;
  // Pair traversal: prune node pairs whose AABB gap cannot beat the current
  // best (or the threshold band, when counting close pairs).
  const pruneLimit = () => Math.max(best.distance, threshold ?? 0);
  const stack: [number, number][] = [[0, 0]];
  while (stack.length) {
    const [na, nb] = stack.pop()!;
    const nodeA = bvhA.nodes[na]!, nodeB = bvhB.nodes[nb]!;
    const gap = boxBoxDistance(nodeA.min, nodeA.max, nodeB.min, nodeB.max);
    if (gap >= pruneLimit() && !(threshold !== undefined && gap < threshold)) {
      // Still need intersection detection when boxes overlap (gap 0).
      if (gap > 0) continue;
      if (best.distance === 0 && threshold === undefined) continue;
    }
    if (nodeA.count && nodeB.count) {
      for (let i = nodeA.start; i < nodeA.start + nodeA.count; i++)
        for (let j = nodeB.start; j < nodeB.start + nodeB.count; j++) {
          const fa = bvhA.order[i]!, fb = bvhB.order[j]!;
          // Per-triangle AABB prune before the exact distance: most leaf
          // pairs in a bolt-in-hole traversal cannot beat the current best.
          const ba = bvhA.triBounds, bb = bvhB.triBounds;
          let gap2 = 0;
          for (let k = 0; k < 3; k++) {
            const d = Math.max(ba[fa * 6 + k]! - bb[fb * 6 + 3 + k]!, bb[fb * 6 + k]! - ba[fa * 6 + 3 + k]!, 0);
            gap2 += d * d;
          }
          const limit = Math.max(best.distance, threshold ?? 0);
          if (gap2 > 0 && Math.sqrt(gap2) >= limit) continue;
          trianglesChecked++;
          const [a1, b1, c1] = bvhA.tri(fa);
          const [a2, b2, c2] = bvhB.tri(fb);
          const d = triangleDistance(a1, b1, c1, a2, b2, c2);
          if (d.distance === 0) intersectingPairs++;
          if (threshold !== undefined && d.distance < threshold) {
            if (closePairs < maxClosePairs) closePairs++;
            else closeTruncated = true;
          }
          if (d.distance < best.distance)
            best = { distance: d.distance, pointA: d.pointA, pointB: d.pointB, faceA: fa, faceB: fb };
        }
    } else if (!nodeA.count && (nodeB.count || nodeAVolume(nodeA) >= nodeAVolume(nodeB))) {
      stack.push([nodeA.left, nb], [nodeA.right, nb]);
    } else {
      stack.push([na, nodeB.left], [na, nodeB.right]);
    }
  }
  if (closeTruncated) warnings.push(`Close-pair count truncated at ${maxClosePairs}; raise maxClosePairs for an exact count.`);
  return {
    a: va.name, b: vb.name,
    distance: best.distance,
    intersecting: intersectingPairs > 0,
    intersectingPairs,
    pointA: best.pointA, pointB: best.pointB,
    faceA: best.faceA, faceB: best.faceB,
    boundsGap,
    threshold: threshold ?? null,
    closePairs: threshold === undefined ? null : closePairs,
    closePairsTruncated: closeTruncated,
    trianglesChecked,
    warnings,
  };
}
function nodeAVolume(n: { min: Vec3; max: Vec3 }): number {
  const e = sub(n.max, n.min);
  return Math.max(e[0], 1e-12) * Math.max(e[1], 1e-12) * Math.max(e[2], 1e-12);
}

/** All-pairs clearance matrix for a set of named meshes (bounded). */
export function clearanceMatrix(meshes: SemanticMesh[], options: ClearanceOptions = {}) {
  if (!Array.isArray(meshes) || meshes.length < 2 || meshes.length > 64)
    fail('invalid_arguments', 'clearanceMatrix needs 2..64 meshes');
  const pairs: ClearanceReport[] = [];
  for (let i = 0; i < meshes.length; i++)
    for (let j = i + 1; j < meshes.length; j++)
      pairs.push(clearanceBetween(meshes[i]!, meshes[j]!, options));
  pairs.sort((x, y) => x.distance - y.distance);
  return { pairs, closest: pairs[0] ?? null, anyIntersecting: pairs.some((p) => p.intersecting) };
}

export { at, dist };
