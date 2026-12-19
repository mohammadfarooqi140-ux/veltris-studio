/**
 * CAD / 3D-printing (Alpha.9) — core.
 *
 * Units: every mesh in this module is in MILLIMETRES (STL/3MF/STEP print
 * convention). Veltris scene meshes are metres; use scaleMesh(mesh, 1000)
 * at the boundary. All functions are pure; inputs are never mutated.
 *
 * Scope honesty: this is triangle-mesh CAD interchange + print analysis,
 * not a B-rep kernel. STEP output (formats.ts) is a faceted AP214 subset;
 * there is no STEP import, no analytic surfaces, no slicing/G-code.
 */
import {
  type OptMesh, type Vec3, at, sub, add, scale, dot, cross, len, norm,
  triCount, vertCount, validateMesh, meshStats,
} from '../optimise/mesh';

export type CadMesh = OptMesh;
export { type Vec3 };
export const MM_PER_M = 1000;

export function scaleMesh(m: CadMesh, factor: number): CadMesh {
  validateMesh(m);
  if (!Number.isFinite(factor) || factor === 0) throw new Error('scale factor must be finite and non-zero');
  const flip = factor < 0;
  const indices = m.indices.slice();
  if (flip) for (let t = 0; t < indices.length; t += 3) { const x = indices[t + 1]!; indices[t + 1] = indices[t + 2]!; indices[t + 2] = x; }
  return { ...m, positions: m.positions.map(x => x * factor), indices,
    normals: m.normals?.map(x => x * Math.sign(factor)), uvs: m.uvs?.slice(), faceMaterials: m.faceMaterials?.slice() };
}

export function translateMesh(m: CadMesh, d: Vec3): CadMesh {
  validateMesh(m);
  if (!Array.isArray(d) || d.length !== 3 || d.some(v => typeof v !== 'number' || !Number.isFinite(v)))
    throw new Error('translate delta must be a finite [x,y,z] vector');
  const positions = m.positions.slice();
  for (let i = 0; i < positions.length; i += 3) { positions[i]! += d[0]; positions[i + 1]! += d[1]; positions[i + 2]! += d[2]; }
  return { ...m, positions, indices: m.indices.slice(), normals: m.normals?.slice(), uvs: m.uvs?.slice(), faceMaterials: m.faceMaterials?.slice() };
}

/** Weld exactly-duplicated positions (import path). Returns fresh mesh. */
export function weldMesh(m: CadMesh, tolerance = 0): CadMesh {
  if (typeof tolerance !== 'number' || !Number.isFinite(tolerance) || tolerance < 0)
    throw new Error('weld tolerance must be finite and >= 0');
  const map = new Map<string, number>(); const positions: number[] = []; const remap = new Int32Array(vertCount(m));
  const q = tolerance > 0 ? tolerance : 0;
  for (let i = 0; i < vertCount(m); i++) {
    const p = at(m.positions, i);
    const key = q ? p.map(x => Math.round(x / q)).join(',') : p.join(',');
    let id = map.get(key);
    if (id === undefined) { id = positions.length / 3; map.set(key, id); positions.push(p[0], p[1], p[2]); }
    remap[i] = id;
  }
  const indices: number[] = []; const faceMaterials: (string | null)[] = [];
  for (let t = 0; t < triCount(m); t++) {
    const a = remap[m.indices[t * 3]!]!, b = remap[m.indices[t * 3 + 1]!]!, c = remap[m.indices[t * 3 + 2]!]!;
    if (a === b || b === c || a === c) continue; // collapsed by welding
    indices.push(a, b, c);
    if (m.faceMaterials) faceMaterials.push(m.faceMaterials[t] ?? null);
  }
  if (!indices.length) throw new Error('mesh has no non-degenerate triangles after welding');
  return { name: m.name, positions, indices, ...(m.faceMaterials ? { faceMaterials } : {}) };
}

export function faceNormal(m: CadMesh, t: number): Vec3 {
  const a = at(m.positions, m.indices[t * 3]!), b = at(m.positions, m.indices[t * 3 + 1]!), c = at(m.positions, m.indices[t * 3 + 2]!);
  return norm(cross(sub(b, a), sub(c, a)));
}
export function faceArea(m: CadMesh, t: number): number {
  const a = at(m.positions, m.indices[t * 3]!), b = at(m.positions, m.indices[t * 3 + 1]!), c = at(m.positions, m.indices[t * 3 + 2]!);
  return len(cross(sub(b, a), sub(c, a))) / 2;
}
export function faceCentroid(m: CadMesh, t: number): Vec3 {
  const a = at(m.positions, m.indices[t * 3]!), b = at(m.positions, m.indices[t * 3 + 1]!), c = at(m.positions, m.indices[t * 3 + 2]!);
  return [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
}

/* ---------------- manifold / orientation / shells ---------------- */

export interface ManifoldReport {
  /** Every undirected edge shared by exactly 2 triangles, no degenerates. */
  watertight: boolean;
  /** Every shared edge traversed in opposite directions by its two faces.
   * A single flipped face keeps undirected watertightness (and can keep a
   * positive signed volume) while making the shell unusable as a solid —
   * STEP export and slicing both depend on this, so it is checked apart. */
  consistentlyOriented: boolean;
  inconsistentEdges: number; boundaryEdges: number; nonManifoldEdges: number;
  degenerateTriangles: number;
  /** Connected components of faces joined by shared edges. Two disjoint
   * bodies are two shells: printable as a multi-body part, but they must
   * not be written as one STEP CLOSED_SHELL. */
  shells: number; shellTriangles: number[];
  /** V - E + F on the position-welded topology (2 per genus-0 shell). */
  eulerCharacteristic: number;
}

/** Topology judged on position-welded vertices (same quantum as meshStats),
 * so UV/normal seams do not open the surface. */
export function analyzeManifold(m: CadMesh): ManifoldReport {
  validateMesh(m);
  const stats = meshStats(m);
  const quantum = Math.max(stats.diagonal * 1e-9, 1e-12);
  const weld = new Int32Array(vertCount(m)); const seen = new Map<string, number>();
  for (let i = 0; i < vertCount(m); i++) {
    const k = at(m.positions, i).map(x => Math.round(x / quantum)).join(',');
    if (!seen.has(k)) seen.set(k, seen.size);
    weld[i] = seen.get(k)!;
  }
  // directed edge "u>v" -> count; consistent shell: each directed edge once.
  const directed = new Map<string, number>();
  const undirected = new Map<string, number>();
  const parent = Array.from({ length: triCount(m) }, (_, t) => t);
  const find = (x: number): number => parent[x] === x ? x : (parent[x] = find(parent[x]!));
  const edgeFirstTri = new Map<string, number>();
  let degenerate = 0;
  for (let t = 0; t < triCount(m); t++) {
    const idx = [0, 1, 2].map(k => weld[m.indices[t * 3 + k]!]!);
    if (idx[0] === idx[1] || idx[1] === idx[2] || idx[0] === idx[2]) { degenerate++; continue; }
    for (let k = 0; k < 3; k++) {
      const u = idx[k]!, v = idx[(k + 1) % 3]!;
      directed.set(`${u}>${v}`, (directed.get(`${u}>${v}`) ?? 0) + 1);
      const key = u < v ? `${u}_${v}` : `${v}_${u}`;
      undirected.set(key, (undirected.get(key) ?? 0) + 1);
      const first = edgeFirstTri.get(key);
      if (first === undefined) edgeFirstTri.set(key, t);
      else { const ra = find(first), rb = find(t); if (ra !== rb) parent[ra] = rb; }
    }
  }
  let inconsistent = 0;
  for (const [key, count] of directed) if (count > 1) inconsistent++;
  const shellSizes = new Map<number, number>();
  for (let t = 0; t < triCount(m); t++) shellSizes.set(find(t), (shellSizes.get(find(t)) ?? 0) + 1);
  const shellTriangles = [...shellSizes.values()].sort((a, b) => b - a);
  return {
    watertight: stats.watertight,
    consistentlyOriented: inconsistent === 0 && degenerate === 0,
    inconsistentEdges: inconsistent,
    boundaryEdges: stats.boundaryEdges, nonManifoldEdges: stats.nonManifoldEdges,
    degenerateTriangles: Math.max(degenerate, stats.degenerateTriangles),
    shells: shellTriangles.length, shellTriangles,
    eulerCharacteristic: seen.size - undirected.size + triCount(m),
  };
}

/** Split a mesh into one mesh per edge-connected shell (position-welded
 * topology, original vertex data preserved per shell). Used by STEP export
 * to write one MANIFOLD_SOLID_BREP per body. */
export function splitShells(m: CadMesh): CadMesh[] {
  validateMesh(m);
  const welded = weldMesh(m);
  const parent = Array.from({ length: triCount(welded) }, (_, t) => t);
  const find = (x: number): number => parent[x] === x ? x : (parent[x] = find(parent[x]!));
  const edgeFirstTri = new Map<string, number>();
  for (let t = 0; t < triCount(welded); t++) for (let k = 0; k < 3; k++) {
    const u = welded.indices[t * 3 + k]!, v = welded.indices[t * 3 + (k + 1) % 3]!;
    const key = u < v ? `${u}_${v}` : `${v}_${u}`;
    const first = edgeFirstTri.get(key);
    if (first === undefined) edgeFirstTri.set(key, t);
    else { const ra = find(first), rb = find(t); if (ra !== rb) parent[ra] = rb; }
  }
  const groups = new Map<number, number[]>();
  for (let t = 0; t < triCount(welded); t++) {
    const r = find(t); const g = groups.get(r); if (g) g.push(t); else groups.set(r, [t]);
  }
  return [...groups.values()].map((tris, gi) => {
    const remap = new Map<number, number>(); const positions: number[] = []; const indices: number[] = [];
    const faceMaterials: (string | null)[] = [];
    for (const t of tris) {
      for (let k = 0; k < 3; k++) {
        const old = welded.indices[t * 3 + k]!;
        let id = remap.get(old);
        if (id === undefined) { id = positions.length / 3; remap.set(old, id); positions.push(...at(welded.positions, old)); }
        indices.push(id);
      }
      if (welded.faceMaterials) faceMaterials.push(welded.faceMaterials[t] ?? null);
    }
    return { name: groups.size > 1 ? `${m.name ?? 'mesh'}-${gi + 1}` : m.name, positions, indices,
      ...(welded.faceMaterials ? { faceMaterials } : {}) };
  });
}

/* ---------------- STL ---------------- */

export interface StlImport { mesh: CadMesh; format: 'binary' | 'ascii'; warnings: string[] }

function soupToMesh(name: string, soup: number[], warnings?: string[]): CadMesh {
  const indices = Array.from({ length: soup.length / 3 }, (_, i) => i);
  const mesh = weldMesh({ name, positions: soup, indices });
  if (warnings) {
    const dropped = soup.length / 9 - triCount(mesh);
    if (dropped > 0) warnings.push(`STL: ${dropped} degenerate triangle(s) collapsed on welding and were dropped`);
    const stats = meshStats(mesh);
    if (stats.degenerateTriangles > 0)
      warnings.push(`STL: ${stats.degenerateTriangles} zero-area (collinear) triangle(s) kept; mesh is not watertight`);
  }
  return mesh;
}

export function writeStlBinary(m: CadMesh, opts: { name?: string } = {}): Uint8Array {
  validateMesh(m);
  const tris = triCount(m);
  const out = new Uint8Array(84 + tris * 50);
  const view = new DataView(out.buffer);
  // Truncate by BYTES, not characters: a multibyte name sliced to 80 chars
  // can encode past the 80-byte header (and past the whole file for a
  // 1-triangle mesh, throwing RangeError).
  const header = new TextEncoder().encode(`Veltris Studio Alpha.9 CAD ${(opts.name ?? m.name ?? 'mesh')}`).subarray(0, 80);
  out.set(header, 0);
  view.setUint32(80, tris, true);
  let p = 84;
  for (let t = 0; t < tris; t++) {
    const n = faceNormal(m, t);
    for (const v of n) { view.setFloat32(p, v, true); p += 4; }
    for (let k = 0; k < 3; k++) for (const v of at(m.positions, m.indices[t * 3 + k]!)) { view.setFloat32(p, v, true); p += 4; }
    view.setUint16(p, 0, true); p += 2;
  }
  return out;
}

const fmt = (x: number) => {
  if (!Number.isFinite(x)) throw new Error('non-finite coordinate in STL export');
  return Object.is(x, -0) ? '0' : x.toPrecision(12).replace(/\.?0+(e|$)/, '$1');
};

export function writeStlAscii(m: CadMesh, opts: { name?: string } = {}): string {
  validateMesh(m);
  const name = (opts.name ?? m.name ?? 'mesh').replace(/[^\w .()-]/g, '_').slice(0, 80) || 'mesh';
  const lines = [`solid ${name}`];
  for (let t = 0; t < triCount(m); t++) {
    const n = faceNormal(m, t);
    lines.push(`  facet normal ${n.map(fmt).join(' ')}`, '    outer loop');
    for (let k = 0; k < 3; k++) lines.push(`      vertex ${at(m.positions, m.indices[t * 3 + k]!).map(fmt).join(' ')}`);
    lines.push('    endloop', '  endfacet');
  }
  lines.push(`endsolid ${name}`);
  return lines.join('\n') + '\n';
}

export function readStl(bytes: Uint8Array, opts: { name?: string; maxTriangles?: number } = {}): StlImport {
  const maxTriangles = opts.maxTriangles ?? 2_000_000;
  if (!Number.isSafeInteger(maxTriangles) || maxTriangles <= 0)
    throw new Error(`STL: maxTriangles must be a positive integer, got ${String(opts.maxTriangles)}`);
  const warnings: string[] = [];
  // Binary detection by exact size equation first: many binary files start
  // with the bytes "solid", so the header word alone proves nothing.
  if (bytes.length >= 84) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const count = view.getUint32(80, true);
    if (84 + count * 50 === bytes.length) {
      if (count === 0) throw new Error('STL: binary file declares zero triangles');
      if (count > maxTriangles) throw new Error(`STL: ${count} triangles exceeds limit ${maxTriangles}`);
      const soup: number[] = new Array(count * 9);
      let p = 84;
      for (let t = 0; t < count; t++) {
        p += 12; // stored normal ignored; recomputed from winding
        for (let k = 0; k < 9; k++) { const v = view.getFloat32(p, true); p += 4;
          if (!Number.isFinite(v)) throw new Error(`STL: non-finite coordinate in triangle ${t}`);
          soup[t * 9 + k] = v; }
        p += 2;
      }
      return { mesh: soupToMesh(opts.name ?? 'stl-import', soup, warnings), format: 'binary', warnings };
    }
    // Looks binary-sized but inconsistent -> malformed, unless it parses as ascii.
    const head = new TextDecoder().decode(bytes.subarray(0, Math.min(512, bytes.length))).trimStart().toLowerCase();
    // A "solid"-headed file containing NUL bytes is binary with a bad size,
    // not ASCII — say so instead of failing later on facet syntax.
    if (head.startsWith('solid') && bytes.subarray(0, Math.min(4096, bytes.length)).includes(0)) {
      const expected = 84 + count * 50;
      throw new Error(`STL: binary file (header starts with "solid") has size/count mismatch (declares ${count} triangles = ${expected} bytes, file has ${bytes.length})`);
    }
    if (!head.startsWith('solid')) {
      const expected = 84 + count * 50;
      throw new Error(bytes.length < expected
        ? `STL: truncated binary file (header declares ${count} triangles = ${expected} bytes, file has ${bytes.length})`
        : `STL: binary size/count mismatch (header declares ${count} triangles = ${expected} bytes, file has ${bytes.length}; trailing bytes are not part of the format)`);
    }
  }
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  return { mesh: parseStlAscii(text, opts.name, maxTriangles, warnings), format: 'ascii', warnings };
}

function parseStlAscii(text: string, name: string | undefined, maxTriangles: number, warnings: string[]): CadMesh {
  const lines = text.split(/\r\n|\r|\n/);
  let i = 0; const skipBlank = () => { while (i < lines.length && !lines[i]!.trim()) i++; };
  const soup: number[] = [];
  const num = (s: string, what: string): number => {
    const v = Number(s);
    if (!Number.isFinite(v)) throw new Error(`STL ascii: invalid ${what} "${s}" on line ${i + 1}`);
    return v;
  };
  // Multi-solid ASCII STL (several solid/endsolid blocks, written by some
  // CAD exporters for assemblies) is merged into one mesh with a warning,
  // never silently truncated to the first solid.
  let solids = 0; let firstName = '';
  for (;;) {
    skipBlank();
    if (i >= lines.length) break;
    if (!/^solid(\s|$)/i.test(lines[i]!.trim())) {
      if (solids === 0) throw new Error('STL ascii: missing "solid" header');
      warnings.push('STL ascii: trailing content after endsolid ignored');
      break;
    }
    if (solids === 0) firstName = lines[i]!.trim().replace(/^solid\s*/i, '').trim();
    solids++; i++;
    let facets = 0;
    for (;;) {
      skipBlank();
      if (i >= lines.length) throw new Error('STL ascii: missing "endsolid" (truncated file)');
      const line = lines[i]!.trim();
      if (/^endsolid(\s|$)/i.test(line)) { i++; break; }
      if (!/^facet\s+normal\s+/i.test(line)) throw new Error(`STL ascii: expected "facet normal" on line ${i + 1}, got "${line.slice(0, 60)}"`);
      const nparts = line.split(/\s+/);
      if (nparts.length !== 5) throw new Error(`STL ascii: facet normal needs 3 numbers on line ${i + 1}`);
      nparts.slice(2).forEach(s => num(s, 'normal'));
      i++; skipBlank();
      if (!/^outer\s+loop$/i.test(lines[i]?.trim() ?? '')) throw new Error(`STL ascii: expected "outer loop" on line ${i + 1}`);
      i++;
      for (let k = 0; k < 3; k++) {
        skipBlank();
        const v = (lines[i]?.trim() ?? '').split(/\s+/);
        if (v.length !== 4 || v[0]!.toLowerCase() !== 'vertex')
          throw new Error(`STL ascii: expected "vertex x y z" on line ${i + 1}`);
        soup.push(num(v[1]!, 'vertex'), num(v[2]!, 'vertex'), num(v[3]!, 'vertex'));
        i++;
      }
      skipBlank();
      if (!/^endloop$/i.test(lines[i]?.trim() ?? '')) throw new Error(`STL ascii: expected "endloop" on line ${i + 1}`);
      i++; skipBlank();
      if (!/^endfacet$/i.test(lines[i]?.trim() ?? '')) throw new Error(`STL ascii: expected "endfacet" on line ${i + 1}`);
      i++; facets++;
      if (soup.length / 9 > maxTriangles) throw new Error(`STL: triangle count exceeds limit ${maxTriangles}`);
    }
    if (!facets) throw new Error('STL ascii: solid contains no facets');
  }
  if (!soup.length) throw new Error('STL ascii: solid contains no facets');
  if (solids > 1) warnings.push(`STL ascii: ${solids} solids merged into one mesh (multi-body part)`);
  return soupToMesh(name ?? (firstName || 'stl-import'), soup, warnings);
}

/* ---------------- overhang / orientation ---------------- */

export interface OverhangReport {
  thresholdDeg: number; buildDirection: Vec3;
  totalAreaMm2: number; overhangAreaMm2: number; overhangFraction: number;
  overhangTriangles: number; triangles: number;
  /** Downward faces flatter than the threshold, excluding faces resting on
   * the build plate (centroid within plateToleranceMm of the minimum). */
  supportAreaMm2: number; supportFraction: number;
  worstAngleDeg: number;
}

/** Overhang: a face needs support when its outward normal points down more
 * steeply than thresholdDeg from horizontal (45° default FDM rule). */
export function analyzeOverhang(m: CadMesh, opts: { thresholdDeg?: number; buildDirection?: Vec3; plateToleranceMm?: number } = {}): OverhangReport {
  validateMesh(m);
  const thresholdDeg = opts.thresholdDeg ?? 45;
  if (!(thresholdDeg > 0 && thresholdDeg < 90)) throw new Error('thresholdDeg must be in (0, 90)');
  const buildDir = opts.buildDirection ?? [0, 0, 1] as Vec3;
  if (!Array.isArray(buildDir) || buildDir.length !== 3
      || buildDir.some(v => typeof v !== 'number' || !Number.isFinite(v)) || len(buildDir) === 0)
    throw new Error('buildDirection must be a finite non-zero [x,y,z] vector');
  const up = norm(buildDir);
  const stats = meshStats(m);
  const plateLevel = Math.min(...Array.from({ length: vertCount(m) }, (_, i) => dot(at(m.positions, i), up)));
  const plateTol = opts.plateToleranceMm ?? 0.01;
  if (!Number.isFinite(plateTol) || plateTol < 0)
    throw new Error('plateToleranceMm must be finite and >= 0');
  const limit = -Math.sin(thresholdDeg * Math.PI / 180); // dot(normal, up) below this = overhang
  let total = 0, over = 0, support = 0, overTris = 0, worst = 0;
  for (let t = 0; t < triCount(m); t++) {
    const area = faceArea(m, t); total += area;
    const d = dot(faceNormal(m, t), up);
    if (d < 0) worst = Math.max(worst, Math.asin(Math.min(1, -d)) * 180 / Math.PI);
    if (d < limit) {
      over += area; overTris++;
      // Resting on the plate means the WHOLE face is at plate level. A
      // slanted face that merely dips a corner/centroid to the plate still
      // overhangs over most of its area and needs support.
      let maxH = -Infinity;
      for (let k = 0; k < 3; k++)
        maxH = Math.max(maxH, dot(at(m.positions, m.indices[t * 3 + k]!), up) - plateLevel);
      if (maxH > plateTol) support += area;
    }
  }
  return { thresholdDeg, buildDirection: up, totalAreaMm2: total, overhangAreaMm2: over,
    overhangFraction: total ? over / total : 0, overhangTriangles: overTris, triangles: triCount(m),
    supportAreaMm2: support, supportFraction: total ? support / total : 0, worstAngleDeg: worst };
}

export type Mat3 = [Vec3, Vec3, Vec3]; // rows
export const applyMat3 = (r: Mat3, p: Vec3): Vec3 => [dot(r[0], p), dot(r[1], p), dot(r[2], p)];

/** The 24 axis-aligned rotations (signed permutations, det +1). */
export function axisRotations(): Mat3[] {
  const out: Mat3[] = [];
  const perms = [[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]];
  const parity = (p: number[]) => (p[0]! < p[1]! ? 0 : 1) + (p[0]! < p[2]! ? 0 : 1) + (p[1]! < p[2]! ? 0 : 1);
  for (const perm of perms) for (let mask = 0; mask < 8; mask++) {
    const signs = [0, 1, 2].map(k => (mask >> k) & 1 ? -1 : 1);
    const detSign = signs[0]! * signs[1]! * signs[2]! * (parity(perm) % 2 ? -1 : 1);
    if (detSign !== 1) continue;
    const rows: Mat3 = [0, 1, 2].map(r => { const row: Vec3 = [0, 0, 0]; row[perm[r]!] = signs[r]!; return row; }) as Mat3;
    out.push(rows);
  }
  return out;
}

export function rotateMesh(m: CadMesh, r: Mat3): CadMesh {
  validateMesh(m);
  const positions: number[] = [];
  for (let i = 0; i < vertCount(m); i++) positions.push(...applyMat3(r, at(m.positions, i)));
  return { ...m, positions, indices: m.indices.slice(),
    normals: m.normals ? Array.from({ length: vertCount(m) }, (_, i) => applyMat3(r, at(m.normals!, i))).flat() : undefined,
    uvs: m.uvs?.slice(), faceMaterials: m.faceMaterials?.slice() };
}

/** Sit the mesh on the build plate: min z = 0, centred in x/y. */
export function sitOnPlate(m: CadMesh): CadMesh {
  const s = meshStats(m);
  return translateMesh(m, [-(s.boundsMin[0] + s.boundsMax[0]) / 2, -(s.boundsMin[1] + s.boundsMax[1]) / 2, -s.boundsMin[2]]);
}

export interface OrientationCandidate {
  rotation: Mat3; label: string; heightMm: number; footprintMm: [number, number];
  supportAreaMm2: number; supportFraction: number; baseContactAreaMm2: number; score: number;
  /** Null when no build volume was given to check against. */
  fitsBuildVolume: boolean | null;
}
export interface OrientationReport { candidates: OrientationCandidate[]; best: OrientationCandidate; note: string }

const axisLabel = (r: Mat3) => r.map(row => {
  const k = row.findIndex(v => v !== 0);
  return (row[k]! < 0 ? '-' : '+') + 'xyz'[k];
}).join(',');

/** Rank the 24 axis-aligned orientations. Score (lower better) =
 * supportFraction*100 + height/maxHeight*10 - baseContact/totalArea*20.
 * Face normals/areas/centroids are computed once and rotated analytically
 * (no per-candidate mesh rebuild). Arbitrary-angle search is deferred. */
export function suggestOrientation(m: CadMesh, opts: { thresholdDeg?: number; buildVolumeMm?: Vec3 } = {}): OrientationReport {
  validateMesh(m);
  const thresholdDeg = opts.thresholdDeg ?? 45;
  if (!(thresholdDeg > 0 && thresholdDeg < 90)) throw new Error('thresholdDeg must be in (0, 90)');
  const buildVolumeMm = opts.buildVolumeMm;
  if (buildVolumeMm !== undefined && (!Array.isArray(buildVolumeMm) || buildVolumeMm.length !== 3
      || buildVolumeMm.some(v => typeof v !== 'number' || !Number.isFinite(v) || v <= 0)))
    throw new Error('buildVolumeMm must be three finite positive dimensions');
  const limit = -Math.sin(thresholdDeg * Math.PI / 180);
  const tris = triCount(m);
  const normals: Vec3[] = [], areas = new Float64Array(tris);
  let totalArea = 0;
  for (let t = 0; t < tris; t++) { normals.push(faceNormal(m, t)); areas[t] = faceArea(m, t); totalArea += areas[t]!; }
  const verts: Vec3[] = Array.from({ length: vertCount(m) }, (_, i) => at(m.positions, i));
  const raw = axisRotations().map(rotation => {
    const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const v of verts) { const r = applyMat3(rotation, v);
      for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], r[a]); hi[a] = Math.max(hi[a], r[a]); } }
    let support = 0, base = 0;
    for (let t = 0; t < tris; t++) {
      const nz = applyMat3(rotation, normals[t]!)[2];
      // Whole-face height above the plate (max vertex), matching
      // analyzeOverhang: a face dipping one corner to the plate is not
      // resting on it and is not base contact.
      let maxH = -Infinity;
      for (let k = 0; k < 3; k++)
        maxH = Math.max(maxH, applyMat3(rotation, verts[m.indices[t * 3 + k]!]!)[2] - lo[2]);
      if (nz < limit && maxH > 0.01) support += areas[t]!;
      if (maxH <= 0.01 && nz < -0.99) base += areas[t]!;
    }
    const footprintMm: [number, number] = [hi[0] - lo[0], hi[1] - lo[1]];
    const heightMm = hi[2] - lo[2];
    return { rotation, label: axisLabel(rotation), heightMm, footprintMm,
      supportAreaMm2: support, supportFraction: totalArea ? support / totalArea : 0,
      baseContactAreaMm2: base, score: 0,
      fitsBuildVolume: buildVolumeMm
        ? footprintMm[0] <= buildVolumeMm[0] && footprintMm[1] <= buildVolumeMm[1] && heightMm <= buildVolumeMm[2]
        : null };
  });
  const maxH = Math.max(...raw.map(c => c.heightMm), 1e-9);
  for (const c of raw) c.score = c.supportFraction * 100 + (c.heightMm / maxH) * 10
    - (totalArea ? c.baseContactAreaMm2 / totalArea : 0) * 20
    + (c.fitsBuildVolume === false ? 1000 : 0); // a fitting orientation always beats a non-fitting one
  raw.sort((a, b) => a.score - b.score);
  return { candidates: raw, best: raw[0]!,
    note: 'Axis-aligned candidates only (24 rotations). Score weights support area most, then height, then base contact. Arbitrary-angle search is deferred.' };
}

/* ---------------- wall thickness (BVH ray casting) ---------------- */

interface BvhNode { lo: Vec3; hi: Vec3; left: number; right: number; tris: number[] }
function buildBvh(m: CadMesh): BvhNode[] {
  const nodes: BvhNode[] = [];
  const centroids = Array.from({ length: triCount(m) }, (_, t) => faceCentroid(m, t));
  const build = (tris: number[]): number => {
    const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const t of tris) for (let k = 0; k < 3; k++) {
      const p = at(m.positions, m.indices[t * 3 + k]!);
      for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], p[a]); hi[a] = Math.max(hi[a], p[a]); }
    }
    const id = nodes.length;
    nodes.push({ lo, hi, left: -1, right: -1, tris: [] });
    if (tris.length <= 8) { nodes[id]!.tris = tris; return id; }
    const ext = sub(hi, lo); const axis = ext.indexOf(Math.max(...ext));
    const sorted = tris.slice().sort((a, b) => centroids[a]![axis] - centroids[b]![axis]);
    const mid = sorted.length >> 1;
    nodes[id]!.left = build(sorted.slice(0, mid));
    nodes[id]!.right = build(sorted.slice(mid));
    return id;
  };
  build(Array.from({ length: triCount(m) }, (_, t) => t));
  return nodes;
}

/** Scalar Möller–Trumbore over a flat triangle soup (no allocations). */
function rayTriSoup(soup: Float64Array, t: number, o: Vec3, d: Vec3): number | null {
  const i = t * 9;
  const ax = soup[i]!, ay = soup[i + 1]!, az = soup[i + 2]!;
  const e1x = soup[i + 3]! - ax, e1y = soup[i + 4]! - ay, e1z = soup[i + 5]! - az;
  const e2x = soup[i + 6]! - ax, e2y = soup[i + 7]! - ay, e2z = soup[i + 8]! - az;
  const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-12) return null;
  const inv = 1 / det;
  const tx = o[0] - ax, ty = o[1] - ay, tz = o[2] - az;
  const u = (tx * px + ty * py + tz * pz) * inv;
  if (u < -1e-9 || u > 1 + 1e-9) return null;
  const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
  const v = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
  if (v < -1e-9 || u + v > 1 + 1e-9) return null;
  const dist = (e2x * qx + e2y * qy + e2z * qz) * inv;
  return dist > 1e-7 ? dist : null;
}

function rayNearest(soup: Float64Array, nodes: BvhNode[], origin: Vec3, dir: Vec3, exclude: number): number | null {
  let best: number | null = null;
  const stack = [0];
  while (stack.length) {
    const node = nodes[stack.pop()!]!;
    let tmin = 0, tmax = best ?? Infinity, hit = true;
    for (let a = 0; a < 3; a++) {
      if (Math.abs(dir[a]) < 1e-12) { if (origin[a] < node.lo[a] || origin[a] > node.hi[a]) { hit = false; break; } }
      else {
        let t1 = (node.lo[a] - origin[a]) / dir[a], t2 = (node.hi[a] - origin[a]) / dir[a];
        if (t1 > t2) [t1, t2] = [t2, t1];
        tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
        if (tmin > tmax) { hit = false; break; }
      }
    }
    if (!hit) continue;
    if (node.tris.length) {
      for (const t of node.tris) {
        if (t === exclude) continue;
        const d = rayTriSoup(soup, t, origin, dir);
        if (d !== null && (best === null || d < best)) best = d;
      }
    } else { stack.push(node.left, node.right); }
  }
  return best;
}

export interface WallThicknessReport {
  sampledFaces: number; measuredFaces: number; unmeasuredFaces: number;
  minMm: number | null; p5Mm: number | null; medianMm: number | null; meanMm: number | null;
  thinThresholdMm: number; thinFaces: number; thinFraction: number;
  /** Area-weighted share of measured surface that is thin (face counts
   * over-weight finely tessellated regions). */
  thinAreaFraction: number;
  thinnest: { triangle: number; thicknessMm: number; atMm: Vec3 }[];
  method: string;
}

/** Wall thickness by casting a ray from each sampled face centroid along
 * the inward normal (-outward) to the nearest opposite surface. For a solid
 * this measures local material depth; for a hollow shell, the wall. Faces
 * whose ray escapes (open mesh) are reported unmeasured, never guessed. */
export function analyzeWallThickness(m: CadMesh, opts: { maxSamples?: number; thinThresholdMm?: number } = {}): WallThicknessReport {
  validateMesh(m);
  const maxSamples = opts.maxSamples ?? 4000;
  if (!Number.isSafeInteger(maxSamples) || maxSamples <= 0)
    throw new Error('maxSamples must be a positive integer');
  const thinThresholdMm = opts.thinThresholdMm ?? 0.8;
  if (!Number.isFinite(thinThresholdMm) || thinThresholdMm < 0)
    throw new Error('thinThresholdMm must be finite and >= 0');
  const tris = triCount(m);
  const stride = Math.max(1, Math.ceil(tris / maxSamples));
  const nodes = buildBvh(m);
  const soup = new Float64Array(tris * 9);
  for (let t = 0; t < tris; t++) for (let k = 0; k < 3; k++) {
    const p = at(m.positions, m.indices[t * 3 + k]!);
    soup.set(p, t * 9 + k * 3);
  }
  const values: { triangle: number; thicknessMm: number; atMm: Vec3; areaMm2: number }[] = [];
  let sampled = 0;
  for (let t = 0; t < tris; t += stride) {
    sampled++;
    const n = faceNormal(m, t);
    if (len(n) === 0) continue;
    const c = faceCentroid(m, t);
    const origin = add(c, scale(n, -1e-5));
    const d = rayNearest(soup, nodes, origin, scale(n, -1), t);
    if (d !== null) values.push({ triangle: t, thicknessMm: d + 1e-5, atMm: c, areaMm2: faceArea(m, t) });
  }
  const sorted = values.map(v => v.thicknessMm).sort((a, b) => a - b);
  const pct = (q: number) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]! : null;
  const thin = values.filter(v => v.thicknessMm < thinThresholdMm);
  return {
    sampledFaces: sampled, measuredFaces: values.length, unmeasuredFaces: sampled - values.length,
    minMm: sorted[0] ?? null, p5Mm: pct(0.05), medianMm: pct(0.5),
    meanMm: sorted.length ? sorted.reduce((s, x) => s + x, 0) / sorted.length : null,
    thinThresholdMm, thinFaces: thin.length,
    thinFraction: values.length ? thin.length / values.length : 0,
    thinAreaFraction: (() => { const tot = values.reduce((a, v) => a + v.areaMm2, 0);
      return tot ? thin.reduce((a, v) => a + v.areaMm2, 0) / tot : 0; })(),
    thinnest: values.slice().sort((a, b) => a.thicknessMm - b.thicknessMm).slice(0, 10)
      .map(({ triangle, thicknessMm, atMm }) => ({ triangle, thicknessMm, atMm })),
    method: 'inward-normal ray from sampled face centroids to nearest opposite surface (BVH accelerated)',
  };
}

/* ---------------- printability ---------------- */

export interface PrintMaterial {
  id: string; name: string; densityGPerCm3: number;
  nozzleTempC: [number, number] | null; bedTempC: [number, number] | null;
  shrinkagePct: number; minWallMm: number; maxOverhangDeg: number;
  preview: { colorHex: string; roughness: number; metalness: number; finish: string };
  notes: string;
}

export const PRINT_MATERIALS: Record<string, PrintMaterial> = {
  pla: { id: 'pla', name: 'PLA', densityGPerCm3: 1.24, nozzleTempC: [190, 220], bedTempC: [50, 65], shrinkagePct: 0.3, minWallMm: 0.8, maxOverhangDeg: 45, preview: { colorHex: '#d8d8d8', roughness: 0.55, metalness: 0, finish: 'matte, visible layer lines' }, notes: 'Easiest FDM material; low heat resistance.' },
  petg: { id: 'petg', name: 'PETG', densityGPerCm3: 1.27, nozzleTempC: [230, 250], bedTempC: [70, 85], shrinkagePct: 0.5, minWallMm: 0.9, maxOverhangDeg: 40, preview: { colorHex: '#c9d4dc', roughness: 0.4, metalness: 0, finish: 'semi-gloss' }, notes: 'Tougher than PLA, strings more, weaker bridging.' },
  abs: { id: 'abs', name: 'ABS', densityGPerCm3: 1.04, nozzleTempC: [240, 260], bedTempC: [95, 110], shrinkagePct: 0.8, minWallMm: 1.0, maxOverhangDeg: 45, preview: { colorHex: '#e8e2d4', roughness: 0.6, metalness: 0, finish: 'matte' }, notes: 'Needs enclosure; warps and fumes.' },
  tpu: { id: 'tpu', name: 'TPU 95A', densityGPerCm3: 1.21, nozzleTempC: [220, 240], bedTempC: [40, 60], shrinkagePct: 0.6, minWallMm: 1.2, maxOverhangDeg: 35, preview: { colorHex: '#3a3f44', roughness: 0.75, metalness: 0, finish: 'rubbery matte' }, notes: 'Flexible; slow print, poor overhangs.' },
  resin: { id: 'resin', name: 'Standard resin (SLA/MSLA)', densityGPerCm3: 1.15, nozzleTempC: null, bedTempC: null, shrinkagePct: 0.5, minWallMm: 0.5, maxOverhangDeg: 30, preview: { colorHex: '#b9c4c9', roughness: 0.3, metalness: 0, finish: 'smooth, near-injection-moulded' }, notes: 'Hollow + drain holes recommended; supports almost always.' },
};

export function materialPreviewMetadata(materialId: string, opts: { colorHex?: string } = {}) {
  // hasOwn: "__proto__"/"constructor" must be unknown materials, not
  // Object.prototype lookups.
  const key = typeof materialId === 'string' ? materialId.toLowerCase() : '';
  const mat = Object.hasOwn(PRINT_MATERIALS, key) ? PRINT_MATERIALS[key] : undefined;
  if (!mat) throw new Error(`unknown material "${materialId}"; known: ${Object.keys(PRINT_MATERIALS).join(', ')}`);
  const colorHex = opts.colorHex ?? mat.preview.colorHex;
  if (!/^#[0-9a-fA-F]{6}$/.test(colorHex)) throw new Error('colorHex must be #rrggbb');
  return {
    material: mat.id, name: mat.name, densityGPerCm3: mat.densityGPerCm3,
    nozzleTempC: mat.nozzleTempC, bedTempC: mat.bedTempC, shrinkagePct: mat.shrinkagePct,
    /** Scale the model by this factor so the cooled part matches nominal size. */
    shrinkageCompensationScale: 1 / (1 - mat.shrinkagePct / 100),
    minWallMm: mat.minWallMm, maxOverhangDeg: mat.maxOverhangDeg,
    preview: { ...mat.preview, colorHex },
    notes: mat.notes,
  };
}

export interface PrintabilityReport {
  printable: boolean; grade: 'ready' | 'printable-with-warnings' | 'not-printable';
  issues: { severity: 'error' | 'warning' | 'info'; code: string; message: string }[];
  dimensionsMm: Vec3; volumeMm3: number; surfaceAreaMm2: number;
  watertight: boolean; triangles: number; vertices: number;
  manifold: ManifoldReport;
  buildVolumeMm: Vec3; fitsBuildVolume: boolean;
  /** True when some axis-aligned reorientation fits the build volume. */
  fitsInAxisOrientation: boolean;
  overhang: OverhangReport; wallThickness: WallThicknessReport;
  material: ReturnType<typeof materialPreviewMetadata>;
  estimate: { filamentMassG: number; layers: number; layerHeightMm: number; infillPct: number; note: string };
}

/** Full printability verdict. Estimates are labelled estimates: mass assumes
 * solid volume x infill blend, not a slicer toolpath. */
export function analyzePrintability(m: CadMesh, opts: {
  material?: string; buildVolumeMm?: Vec3; layerHeightMm?: number; infillPct?: number;
  overhangThresholdDeg?: number; maxWallSamples?: number;
} = {}): PrintabilityReport {
  validateMesh(m);
  const material = materialPreviewMetadata(opts.material ?? 'pla');
  const buildVolumeMm = opts.buildVolumeMm ?? [220, 220, 250] as Vec3;
  if (!Array.isArray(buildVolumeMm) || buildVolumeMm.length !== 3
      || buildVolumeMm.some(v => typeof v !== 'number' || !Number.isFinite(v) || v <= 0))
    throw new Error('buildVolumeMm must be three finite positive dimensions');
  const layerHeightMm = opts.layerHeightMm ?? 0.2;
  const infillPct = opts.infillPct ?? 20;
  if (!(layerHeightMm > 0)) throw new Error('layerHeightMm must be positive');
  if (!(infillPct >= 0 && infillPct <= 100)) throw new Error('infillPct must be 0..100');
  const stats = meshStats(m);
  const dims: Vec3 = [stats.boundsMax[0] - stats.boundsMin[0], stats.boundsMax[1] - stats.boundsMin[1], stats.boundsMax[2] - stats.boundsMin[2]];
  const issues: PrintabilityReport['issues'] = [];
  if (!stats.watertight) issues.push({ severity: 'error', code: 'not-watertight',
    message: `Mesh is not watertight (${stats.boundaryEdges} boundary edges, ${stats.nonManifoldEdges} non-manifold edges, ${stats.degenerateTriangles} degenerate triangles). Slicers may produce broken toolpaths; repair first.` });
  if (stats.signedVolume < 0) issues.push({ severity: 'error', code: 'inverted-winding',
    message: 'Signed volume is negative: faces wind inward. Flip winding before slicing.' });
  if (stats.signedVolume === 0) issues.push({ severity: 'error', code: 'zero-volume', message: 'Mesh encloses zero volume.' });
  const manifold = analyzeManifold(m);
  if (manifold.watertight && !manifold.consistentlyOriented) issues.push({ severity: 'error', code: 'inconsistent-winding',
    message: `${manifold.inconsistentEdges} shared edge(s) are traversed in the same direction by both faces (flipped face(s)). Undirected watertightness and signed volume can look fine while the shell is not a valid solid; repair winding before slicing or STEP export.` });
  if (manifold.shells > 1) {
    // A shell whose lowest point floats above the part's lowest point will
    // print in mid-air unless it rests on another body — slicers do not
    // drop individual bodies to the plate.
    const shellMeshes = splitShells(m);
    const globalMinZ = stats.boundsMin[2];
    const shellStats = shellMeshes.map(sh => meshStats(sh));
    // A shell fully contained in another is a cavity wall, not floating.
    const contained = (i: number) => shellStats.some((o, j) => j !== i
      && [0, 1, 2].every(a => shellStats[i]!.boundsMin[a] >= o.boundsMin[a] - 0.01
        && shellStats[i]!.boundsMax[a] <= o.boundsMax[a] + 0.01));
    const floating = shellStats.filter((sh, i) => sh.boundsMin[2] > globalMinZ + 0.01 && !contained(i)).length;
    issues.push({ severity: floating ? 'warning' : 'info', code: 'multiple-shells',
      message: `Part has ${manifold.shells} separate bodies (${manifold.shellTriangles.join(', ')} triangles)${floating ? `; ${floating} float(s) above the lowest body and would print unsupported unless resting on another body` : ''}.` });
  }
  const fits = dims.every((d, i) => d <= buildVolumeMm[i]!);
  // A part too tall upright may fit lying down: that is a reorientation
  // warning, not "not printable". Only no-fitting-orientation is an error.
  const fitsInAxisOrientation = fits
    || suggestOrientation(m, { buildVolumeMm }).candidates.some(c => c.fitsBuildVolume);
  if (!fits && fitsInAxisOrientation) issues.push({ severity: 'warning', code: 'reorient-to-fit',
    message: `Part ${dims.map(d => d.toFixed(1)).join(' x ')} mm exceeds build volume ${buildVolumeMm.join(' x ')} mm in current orientation, but fits in an axis-aligned reorientation (see cad orient).` });
  else if (!fits) issues.push({ severity: 'error', code: 'exceeds-build-volume',
    message: `Part ${dims.map(d => d.toFixed(1)).join(' x ')} mm exceeds build volume ${buildVolumeMm.join(' x ')} mm in every axis-aligned orientation. Split the part or use a larger printer.` });
  const overhang = analyzeOverhang(m, { thresholdDeg: opts.overhangThresholdDeg ?? material.maxOverhangDeg });
  if (overhang.supportFraction > 0.02) issues.push({ severity: 'warning', code: 'supports-needed',
    message: `${(overhang.supportFraction * 100).toFixed(1)}% of surface area (${overhang.supportAreaMm2.toFixed(1)} mm2) overhangs past ${overhang.thresholdDeg} degrees and will need support material.` });
  const wall = analyzeWallThickness(m, { thinThresholdMm: material.minWallMm, maxSamples: opts.maxWallSamples });
  if (wall.thinFaces > 0) issues.push({ severity: 'warning', code: 'thin-walls',
    message: `${wall.thinFaces} sampled faces (${(wall.thinFraction * 100).toFixed(1)}%) are thinner than ${material.minWallMm} mm for ${material.name}; thinnest ${wall.minMm?.toFixed(2)} mm.` });
  if (wall.unmeasuredFaces > 0) issues.push({ severity: 'info', code: 'wall-unmeasured',
    message: `${wall.unmeasuredFaces} sampled faces had no opposite surface along the inward normal (open geometry); their thickness is unknown.` });
  if (Math.min(...dims) < layerHeightMm * 2) issues.push({ severity: 'warning', code: 'tiny-dimension',
    message: `Smallest dimension ${Math.min(...dims).toFixed(2)} mm is under two layers.` });
  const volumeMm3 = Math.abs(stats.signedVolume);
  // Rough mass: walls/shell ~35% of volume solid + infill on the rest.
  const solidFraction = 0.35 + 0.65 * (infillPct / 100);
  const filamentMassG = volumeMm3 / 1000 * material.densityGPerCm3 * solidFraction;
  const hasError = issues.some(i => i.severity === 'error');
  const hasWarning = issues.some(i => i.severity === 'warning');
  return {
    printable: !hasError,
    grade: hasError ? 'not-printable' : hasWarning ? 'printable-with-warnings' : 'ready',
    issues, dimensionsMm: dims, volumeMm3, surfaceAreaMm2: stats.surfaceArea,
    watertight: stats.watertight, triangles: stats.triangles, vertices: stats.vertices,
    manifold, buildVolumeMm, fitsBuildVolume: fits, fitsInAxisOrientation, overhang, wallThickness: wall, material,
    estimate: { filamentMassG, layers: Math.max(1, Math.ceil(dims[2] / layerHeightMm)), layerHeightMm, infillPct,
      note: 'Estimate only (solid-volume x shell/infill blend), not a slicer toolpath. Real mass/time come from the slicer.' },
  };
}
