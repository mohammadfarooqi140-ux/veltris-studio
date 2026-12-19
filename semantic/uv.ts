/**
 * Automatic UV mapping by projection (Alpha.5): planar, box, cylindrical
 * and spherical, each with a seam + distortion report.
 *
 * These are projections, not a chart unwrap: they are the right tool for
 * architectural/mechanical parts (walls, flanges, pipes, domes) where a
 * projection axis is meaningful, and the report states exactly where seams
 * fall, how many vertices were split to create them, and how much area
 * distortion the projection introduces — so an agent can judge fitness
 * instead of trusting a silent unwrap.
 *
 * Output is a new indexed mesh: vertices are split wherever adjacent faces
 * need different UVs at a shared corner (box face changes, cylinder/sphere
 * wrap seam), which is precisely what the seam report counts.
 */
import {
  add, assertFinite, assertVec3, at, boundsOf, cross, dist, dot, faceInfos, fail, len,
  scale, statsOf, sub, unit, validateMesh, weldedIds,
  type SemanticMesh, type Vec3,
} from './mesh';

export type UvProjection = 'planar' | 'box' | 'cylindrical' | 'spherical';
export interface UvOptions {
  projection: UvProjection;
  /** Projection axis (planar normal / cylinder & sphere axis). Default +Y for cylinder/sphere, dominant bounds axis for planar. */
  axis?: Vec3;
  /** Planar U direction; default derived from axis. */
  uAxis?: Vec3;
  /** Centre for cylindrical/spherical; default bounds centre. */
  center?: Vec3;
  /** 'fit' normalises UVs into [0,1]²; 'world' keeps metres (scale = metres per UV unit). Default fit. */
  scaleMode?: 'fit' | 'world';
  /** World mode: UV units per metre multiplier. Default 1. */
  uvScale?: number;
  /** Box mode: blend width is not applied (hard seams, reported). Reserved. */
  padding?: number;
}

export interface UvResult {
  mesh: SemanticMesh & { uvs: number[]; faceMaterials: (string | null)[] };
  projection: UvProjection;
  seamReport: {
    /** Edges where the two sides carry different UVs (a texture seam). */
    seamEdges: number;
    seamLength: number;
    /** Extra vertices created by splitting corners at seams. */
    splitVertices: number;
    inputVertices: number;
    outputVertices: number;
    /** Faces whose UV triangle is degenerate (zero UV area). */
    degenerateUvFaces: number;
    /** Faces whose UV winding flips vs the surface (mirrored texture). */
    mirroredFaces: number;
    uvBounds: { min: [number, number]; max: [number, number] };
    /** |uvArea| / worldArea per face (fit mode: relative, median ~1 after normalisation is NOT guaranteed). */
    areaDistortion: ReturnType<typeof statsOf>;
    /** Faces assigned to each box side / projection region. */
    regionFaces: Record<string, number>;
    notes: string[];
  };
  warnings: string[];
}

function basis(axis: Vec3, uAxis?: Vec3): { u: Vec3; v: Vec3; n: Vec3 } {
  const n = unit(axis, 'axis');
  let u: Vec3;
  if (uAxis !== undefined) {
    const raw = assertVec3(uAxis, 'uAxis');
    const projected = sub(raw, scale(n, dot(raw, n)));
    if (len(projected) < 1e-12) fail('invalid_arguments', 'uAxis must not be parallel to axis');
    u = unit(projected, 'uAxis');
  } else {
    const helper: Vec3 = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    u = unit(cross(helper, n), 'derived u axis');
  }
  return { u, v: cross(n, u), n };
}

export function generateUvs(mesh: SemanticMesh, options: UvOptions): UvResult {
  const valid = validateMesh(mesh);
  if (!options || typeof options !== 'object') fail('invalid_arguments', 'uv options required');
  const projection = options.projection;
  if (!['planar', 'box', 'cylindrical', 'spherical'].includes(projection))
    fail('invalid_arguments', `projection must be planar|box|cylindrical|spherical, got "${projection}"`);
  const scaleMode = options.scaleMode ?? 'fit';
  if (scaleMode !== 'fit' && scaleMode !== 'world') fail('invalid_arguments', 'scaleMode must be fit|world');
  const uvScale = options.uvScale ?? 1;
  if (!(assertFinite(uvScale, 'uvScale') > 0)) fail('invalid_arguments', 'uvScale must be > 0');
  const padding = options.padding ?? 0;
  if (!(assertFinite(padding, 'padding') >= 0 && padding < 0.5)) fail('invalid_arguments', 'padding must be in [0,0.5)');

  const bounds = boundsOf(valid.positions);
  const center = options.center !== undefined ? assertVec3(options.center, 'center') : bounds.center;
  const infos = faceInfos(valid.positions, valid.indices);
  const warnings: string[] = [];
  const notes: string[] = [];

  // Per-face-corner raw UVs (before fit normalisation), plus region label.
  const cornerUv: [number, number][] = new Array(valid.indices.length);
  const regionFaces: Record<string, number> = {};
  const bump = (r: string) => { regionFaces[r] = (regionFaces[r] ?? 0) + 1; };

  if (projection === 'planar') {
    let axis = options.axis;
    if (axis === undefined) {
      // Dominant bounds axis = thinnest dimension is the projection normal
      // for a panel; use smallest extent axis.
      const e = bounds.extent;
      const k = e[0] <= e[1] && e[0] <= e[2] ? 0 : e[1] <= e[2] ? 1 : 2;
      axis = [0, 0, 0] as Vec3;
      axis[k] = 1;
      notes.push(`Planar axis auto-picked as ${'xyz'[k]} (thinnest bounds dimension).`);
    }
    const { u, v } = basis(assertVec3(axis, 'axis'), options.uAxis);
    const vertexUv: [number, number][] = new Array(valid.vertexCount);
    for (let i = 0; i < valid.vertexCount; i++) {
      const p = sub(at(valid.positions, i), center);
      // stored per-vertex then fanned to corners below via map
      vertexUv[i] = [dot(p, u), dot(p, v)];
    }
    for (let c = 0; c < valid.indices.length; c++) cornerUv[c] = vertexUv[valid.indices[c]!]!;
    regionFaces['planar'] = valid.triangleCount;
  } else if (projection === 'box') {
    const axes: { name: string; u: Vec3; v: Vec3 }[] = [
      { name: '+x', u: [0, 0, -1], v: [0, 1, 0] }, { name: '-x', u: [0, 0, 1], v: [0, 1, 0] },
      { name: '+y', u: [1, 0, 0], v: [0, 0, -1] }, { name: '-y', u: [1, 0, 0], v: [0, 0, 1] },
      { name: '+z', u: [1, 0, 0], v: [0, 1, 0] }, { name: '-z', u: [-1, 0, 0], v: [0, 1, 0] },
    ];
    for (let t = 0; t < valid.triangleCount; t++) {
      const n = infos[t]!.normal;
      const abs = [Math.abs(n[0]), Math.abs(n[1]), Math.abs(n[2])];
      const k = abs[0]! >= abs[1]! && abs[0]! >= abs[2]! ? 0 : abs[1]! >= abs[2]! ? 1 : 2;
      const side = axes[k * 2 + (n[k]! < 0 ? 1 : 0)]!;
      bump(side.name);
      for (let c = 0; c < 3; c++) {
        const p = sub(at(valid.positions, valid.indices[t * 3 + c]!), center);
        cornerUv[t * 3 + c] = [dot(p, side.u), dot(p, side.v)];
      }
    }
    notes.push('Box projection: each face uses its dominant-axis side; seams fall where the dominant axis changes.');
  } else {
    // Cylindrical / spherical around an axis through center.
    const axis = options.axis !== undefined ? assertVec3(options.axis, 'axis') : [0, 1, 0] as Vec3;
    const { u, v, n } = basis(axis, options.uAxis);
    // Characteristic radius for arc-length U in world mode.
    let maxRadius = 0;
    const vertexUv: [number, number][] = new Array(valid.vertexCount);
    for (let i = 0; i < valid.vertexCount; i++) {
      const p = sub(at(valid.positions, i), center);
      const along = dot(p, n);
      const radial = len(sub(p, scale(n, along)));
      maxRadius = Math.max(maxRadius, radial);
    }
    if (maxRadius === 0) fail('invalid_mesh', `${projection} projection: every vertex lies on the axis`);
    for (let t = 0; t < valid.triangleCount; t++) {
      const raw: { theta: number; along: number; radial: number; phi: number }[] = [];
      for (let c = 0; c < 3; c++) {
        const p = sub(at(valid.positions, valid.indices[t * 3 + c]!), center);
        const along = dot(p, n);
        const radialVec = sub(p, scale(n, along));
        const radial = len(radialVec);
        const theta = Math.atan2(dot(p, v), dot(p, u)); // (-pi, pi]
        const r = len(p);
        const phi = r > 0 ? Math.acos(Math.min(1, Math.max(-1, along / r))) : 0;
        raw.push({ theta, along, radial, phi });
      }
      // Seam handling: if the face straddles the theta wrap, shift negative
      // thetas by +2pi so the face stays contiguous; the split vertices at
      // the seam are then counted by the corner-dedup pass.
      const thetas = raw.map((r) => r.theta);
      if (Math.max(...thetas) - Math.min(...thetas) > Math.PI) {
        for (const r of raw) if (r.theta < 0) r.theta += Math.PI * 2;
        bump('seam-crossing');
      }
      bump(projection);
      for (let c = 0; c < 3; c++) {
        const r = raw[c]!;
        cornerUv[t * 3 + c] = projection === 'cylindrical'
          ? [r.theta * maxRadius, r.along]
          : [r.theta * maxRadius, (Math.PI / 2 - r.phi) * maxRadius];
      }
    }
    notes.push(projection === 'cylindrical'
      ? 'Cylindrical: U is arc length at the maximum radius; faces crossing the theta seam are kept contiguous and split at the seam.'
      : 'Spherical: U is longitude arc length, V is latitude arc length; poles pinch (see distortion stats).');
  }

  // Fit normalisation into [padding, 1-padding]^2 preserving aspect.
  if (scaleMode === 'fit') {
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const [cu, cv] of cornerUv) {
      minU = Math.min(minU, cu); maxU = Math.max(maxU, cu);
      minV = Math.min(minV, cv); maxV = Math.max(maxV, cv);
    }
    const span = Math.max(maxU - minU, maxV - minV);
    if (!(span > 0)) fail('invalid_mesh', 'UV projection collapsed to a point/line; choose another axis');
    const s = (1 - 2 * padding) / span;
    for (let i = 0; i < cornerUv.length; i++)
      cornerUv[i] = [padding + (cornerUv[i]![0] - minU) * s, padding + (cornerUv[i]![1] - minV) * s];
  } else {
    for (let i = 0; i < cornerUv.length; i++)
      cornerUv[i] = [cornerUv[i]![0] * uvScale, cornerUv[i]![1] * uvScale];
  }

  // Rebuild indexed mesh, splitting corners whose UV differs.
  const outPositions: number[] = [];
  const outNormals: number[] = [];
  const outUvs: number[] = [];
  const outIndices: number[] = [];
  const cornerId = new Map<string, number>();
  const vertexNormals = valid.normals;
  for (let c = 0; c < valid.indices.length; c++) {
    const vi = valid.indices[c]!;
    const [cu, cv] = cornerUv[c]!;
    const key = vi + '|' + cu + '|' + cv;
    let id = cornerId.get(key);
    if (id === undefined) {
      id = outPositions.length / 3;
      cornerId.set(key, id);
      const p = at(valid.positions, vi);
      outPositions.push(p[0], p[1], p[2]);
      if (vertexNormals) outNormals.push(vertexNormals[vi * 3]!, vertexNormals[vi * 3 + 1]!, vertexNormals[vi * 3 + 2]!);
      outUvs.push(cu, cv);
    }
    outIndices.push(id);
  }
  const outputVertices = outPositions.length / 3;
  // Split count vs position-welded topology: corners that needed distinct
  // UVs at one welded position. (Input may already be seam-split.)
  const splitVertices = outputVertices - new Set(weldedIds(valid.positions)).size;

  // Seam edges: welded-topology edges whose two incident faces assign
  // different UVs to the shared endpoints.
  const weld = weldedIds(valid.positions);
  interface EdgeSide { face: number; uvA: [number, number]; uvB: [number, number]; a: number; b: number }
  const weldedCount = Math.max(1, ...weld) + 1;
  const edgeSides = new Map<number, EdgeSide[]>();
  for (let t = 0; t < valid.triangleCount; t++)
    for (let k = 0; k < 3; k++) {
      const ca = t * 3 + k, cb = t * 3 + ((k + 1) % 3);
      const wa = weld[valid.indices[ca]!]!, wb = weld[valid.indices[cb]!]!;
      if (wa === wb) continue;
      const key = wa < wb ? wa * weldedCount + wb : wb * weldedCount + wa;
      const side: EdgeSide = wa < wb
        ? { face: t, uvA: cornerUv[ca]!, uvB: cornerUv[cb]!, a: valid.indices[ca]!, b: valid.indices[cb]! }
        : { face: t, uvA: cornerUv[cb]!, uvB: cornerUv[ca]!, a: valid.indices[cb]!, b: valid.indices[ca]! };
      const list = edgeSides.get(key) ?? [];
      list.push(side);
      edgeSides.set(key, list);
    }
  let seamEdges = 0, seamLength = 0;
  const uvDiff = (x: [number, number], y: [number, number]) => Math.hypot(x[0] - y[0], x[1] - y[1]);
  for (const sides of edgeSides.values()) {
    if (sides.length !== 2) continue;
    const [s1, s2] = sides as [EdgeSide, EdgeSide];
    if (uvDiff(s1.uvA, s2.uvA) > 1e-9 || uvDiff(s1.uvB, s2.uvB) > 1e-9) {
      seamEdges++;
      seamLength += dist(at(valid.positions, s1.a), at(valid.positions, s1.b));
    }
  }

  // Distortion + degenerate/mirrored UV faces.
  const ratios: number[] = [];
  let degenerateUvFaces = 0, mirroredFaces = 0;
  for (let t = 0; t < valid.triangleCount; t++) {
    const [a, b, c] = [cornerUv[t * 3]!, cornerUv[t * 3 + 1]!, cornerUv[t * 3 + 2]!];
    const uvArea2 = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(uvArea2) < 1e-15) degenerateUvFaces++;
    if (uvArea2 < 0) mirroredFaces++;
    const worldArea = infos[t]!.area;
    if (worldArea > 0 && Math.abs(uvArea2) > 0) ratios.push(Math.abs(uvArea2) / 2 / worldArea);
  }
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (let i = 0; i < outUvs.length; i += 2) {
    minU = Math.min(minU, outUvs[i]!); maxU = Math.max(maxU, outUvs[i]!);
    minV = Math.min(minV, outUvs[i + 1]!); maxV = Math.max(maxV, outUvs[i + 1]!);
  }
  if (degenerateUvFaces) warnings.push(`${degenerateUvFaces} face(s) have zero UV area under ${projection} projection (edge-on to the projection).`);
  if (mirroredFaces) warnings.push(`${mirroredFaces} face(s) are mirrored in UV space (back-facing to the projection); text textures will read reversed there.`);
  if (seamEdges) notes.push(`${seamEdges} seam edge(s), ${seamLength.toFixed(4)} m total; texture must wrap/tile or be painted seam-aware there.`);

  return {
    mesh: {
      name: valid.name,
      positions: outPositions,
      indices: outIndices,
      ...(vertexNormals ? { normals: outNormals } : {}),
      uvs: outUvs,
      faceMaterials: valid.faceMaterials.slice(),
    },
    projection,
    seamReport: {
      seamEdges, seamLength, splitVertices,
      inputVertices: valid.vertexCount, outputVertices,
      degenerateUvFaces, mirroredFaces,
      uvBounds: { min: [minU, minV], max: [maxU, maxV] },
      areaDistortion: statsOf(ratios),
      regionFaces, notes,
    },
    warnings,
  };
}
