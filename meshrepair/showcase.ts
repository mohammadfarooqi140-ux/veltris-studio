/**
 * Broken-mesh showcase: intentionally damage a sphere, diagnose, repair,
 * render before/after with a tiny software rasteriser, and write a JSON
 * report. Optionally also diagnose+repair a real GLB (e.g. Lantern Isle)
 * passed as the second argument.
 *
 * Usage: bun meshrepair/showcase.ts <output-dir> [asset.glb]
 * The GLB reader here is showcase-only (static triangles, POSITION/NORMAL/
 * TEXCOORD_0, one primitive per mesh — the same subset world/import.ts
 * accepts); it is not a general importer.
 */
import { deflateSync } from 'node:zlib';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { diagnoseMesh, formatReport, repairMesh, type MeshInput } from './index';

const outDir = process.argv[2] ?? 'meshrepair/showcase-output';
mkdirSync(outDir, { recursive: true });

// ---------- damaged sphere fixture ----------
function sphere(subdivisions = 3): MeshInput {
  // Welded icosphere: no poles, no seam column, no inherent degenerates.
  const t = (1 + Math.sqrt(5)) / 2;
  let verts: [number, number, number][] = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ].map(v => { const l = Math.hypot(...v); return [v[0] / l, v[1] / l, v[2] / l] as [number, number, number]; });
  let faces: [number, number, number][] = [
    [0,11,5],[0,5,1],[0,1,7],[0,7,10],[0,10,11],[1,5,9],[5,11,4],[11,10,2],[10,7,6],[7,1,8],
    [3,9,4],[3,4,2],[3,2,6],[3,6,8],[3,8,9],[4,9,5],[2,4,11],[6,2,10],[8,6,7],[9,8,1],
  ];
  for (let s = 0; s < subdivisions; s++) {
    const cache = new Map<string, number>();
    const mid = (a: number, b: number) => {
      const k = Math.min(a, b) + '_' + Math.max(a, b);
      let i = cache.get(k);
      if (i === undefined) {
        const m: [number, number, number] = [(verts[a][0] + verts[b][0]) / 2, (verts[a][1] + verts[b][1]) / 2, (verts[a][2] + verts[b][2]) / 2];
        const l = Math.hypot(...m);
        i = verts.push([m[0] / l, m[1] / l, m[2] / l]) - 1;
        cache.set(k, i);
      }
      return i;
    };
    const next: [number, number, number][] = [];
    for (const [a, b, c] of faces) {
      const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
      next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    faces = next;
  }
  const positions = verts.flat();
  const uvs = verts.flatMap(v => [Math.atan2(v[2], v[0]) / (2 * Math.PI) + 0.5, Math.acos(Math.max(-1, Math.min(1, v[1]))) / Math.PI]);
  return { id: 'damaged-sphere', positions, indices: faces.flat(), uvs, materialId: 'showcase-mat' };
}

function damage(mesh: MeshInput): MeshInput {
  const positions = Array.from(mesh.positions), uvs = [...(mesh.uvs as number[])];
  let indices = Array.from(mesh.indices);
  const triCount = indices.length / 3;
  // 1. Punch a hole: drop a patch of faces facing the camera (+Z, upper right).
  const kept: number[] = [];
  for (let f = 0; f < triCount; f++) {
    const c = [0, 0, 0];
    for (let k = 0; k < 3; k++) for (let d = 0; d < 3; d++) c[d] += positions[3 * indices[3 * f + k] + d] / 3;
    const inPatch = c[2] > 0.72 && c[0] > 0.25 && c[0] < 0.62 && c[1] > 0.18 && c[1] < 0.55;
    if (!inPatch) kept.push(indices[3 * f], indices[3 * f + 1], indices[3 * f + 2]);
  }
  indices = kept;
  // 2. Flip a band of faces (inconsistent winding).
  for (let f = 0; f < indices.length / 3; f += 37) {
    const t = indices[3 * f + 1]; indices[3 * f + 1] = indices[3 * f + 2]; indices[3 * f + 2] = t;
  }
  // 3. Duplicate some faces, add degenerates, invalid and NaN faces.
  indices.push(...indices.slice(0, 30)); // 10 duplicate faces
  indices.push(0, 1, 1, 5, 5, 5); // degenerate
  indices.push(0, 1, 999999); // invalid index
  const nanVertex = positions.length / 3;
  positions.push(NaN, 0, 0); uvs.push(0, 0);
  indices.push(0, 1, nanVertex);
  // 4. Near-duplicate vertices used by a few faces, plus isolated vertices.
  for (let i = 0; i < 12; i++) {
    positions.push(positions[3 * i] + 5e-7, positions[3 * i + 1], positions[3 * i + 2]);
    uvs.push(uvs[2 * i], uvs[2 * i + 1]);
  }
  positions.push(3, 3, 3, -3, 0, 0); uvs.push(0, 0, 0, 0); // isolated
  // 5. A small floating fragment (debris tetrahedron).
  const base = positions.length / 3;
  positions.push(1.5, -1.2, 0.4, 1.7, -1.2, 0.4, 1.5, -1.0, 0.4, 1.5, -1.2, 0.6);
  uvs.push(0, 0, 0, 0, 0, 0, 0, 0);
  indices.push(base, base + 2, base + 1, base, base + 1, base + 3, base, base + 3, base + 2, base + 1, base + 2, base + 3);
  // 6. Corrupt normals: present but zero/reversed in places.
  const normals = new Array(positions.length).fill(0);
  for (let i = 0; i < positions.length / 3; i++) {
    const p = positions.slice(3 * i, 3 * i + 3);
    const l = Math.hypot(...p) || 1;
    const sign = i >= 100 && i < 220 ? 0 : 1;
    normals[3 * i] = (sign * p[0]) / l; normals[3 * i + 1] = (sign * p[1]) / l; normals[3 * i + 2] = (sign * p[2]) / l;
  }
  return { ...mesh, positions, indices, uvs, normals };
}

// ---------- tiny software renderer (flat shading, z-buffer, PNG out) ----------
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function png(width: number, height: number, rgba: Uint8Array): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    raw[y * (1 + width * 4)] = 0;
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (1 + width * 4) + 1);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

function render(mesh: MeshInput, width = 640, height = 480): { png: Buffer; drawnFaces: number; skippedFaces: number } {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) { rgba[4 * i] = 18; rgba[4 * i + 1] = 20; rgba[4 * i + 2] = 28; rgba[4 * i + 3] = 255; }
  const zbuf = new Float64Array(width * height).fill(-Infinity);
  const pos = mesh.positions, idx = mesh.indices;
  const light = [0.5, 0.7, 0.8];
  const ll = Math.hypot(...light);
  let drawn = 0, skipped = 0;
  // Fixed camera: slight orbit so the hole/flips/fragment are visible.
  const cy = Math.cos(0.5), sy = Math.sin(0.5), cx = Math.cos(0.35), sx = Math.sin(0.35);
  const project = (i: number): [number, number, number] | null => {
    let [x, y, z] = [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]];
    if (![x, y, z].every(Number.isFinite)) return null;
    [x, z] = [x * cy - z * sy, x * sy + z * cy];
    [y, z] = [y * cx - z * sx, y * sx + z * cx];
    const scale = height * 0.34;
    return [width / 2 + x * scale, height / 2 - y * scale, z];
  };
  for (let f = 0; f < idx.length / 3; f++) {
    const ids = [idx[3 * f], idx[3 * f + 1], idx[3 * f + 2]];
    if (ids.some(i => !Number.isInteger(i) || i < 0 || i >= pos.length / 3)) { skipped++; continue; }
    const pts = ids.map(project);
    if (pts.some(p => p === null)) { skipped++; continue; }
    const [a, b, c] = pts as [number, number, number][];
    const [A, B, C] = ids.map(i => [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]]);
    const e = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], g = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
    const n = [e[1] * g[2] - e[2] * g[1], e[2] * g[0] - e[0] * g[2], e[0] * g[1] - e[1] * g[0]];
    const nl = Math.hypot(...n);
    if (nl < 1e-30) { skipped++; continue; }
    const diffuse = Math.max(0, (n[0] * light[0] + n[1] * light[1] + n[2] * light[2]) / (nl * ll));
    const shade = 0.15 + 0.85 * diffuse;
    const colour: [number, number, number] = [Math.round(90 * shade + 40), Math.round(160 * shade + 30), Math.round(220 * shade + 20)];
    const minX = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0])));
    const maxX = Math.min(width - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
    const minY = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1])));
    const maxY = Math.min(height - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
    const denom = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
    if (Math.abs(denom) < 1e-12) { skipped++; continue; }
    drawn++;
    for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
      const w0 = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / denom;
      const w1 = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / denom;
      const w2 = 1 - w0 - w1;
      if (w0 < 0 || w1 < 0 || w2 < 0) continue;
      const z = w0 * a[2] + w1 * b[2] + w2 * c[2];
      const px = y * width + x;
      if (z <= zbuf[px]) continue;
      zbuf[px] = z;
      rgba[4 * px] = colour[0]; rgba[4 * px + 1] = colour[1]; rgba[4 * px + 2] = colour[2]; rgba[4 * px + 3] = 255;
    }
  }
  return { png: png(width, height, rgba), drawnFaces: drawn, skippedFaces: skipped };
}

// ---------- showcase-only GLB reader ----------
function readGlbMeshes(path: string): MeshInput[] {
  const buf = readFileSync(path);
  if (buf.toString('ascii', 0, 4) !== 'glTF' || buf.readUInt32LE(4) !== 2) throw new Error('not a GLB v2: ' + path);
  const jsonLen = buf.readUInt32LE(12);
  const doc = JSON.parse(buf.toString('utf8', 20, 20 + jsonLen));
  const binStart = 20 + jsonLen + 8;
  const accessor = (index: number): number[] => {
    const acc = doc.accessors[index];
    const view = doc.bufferViews[acc.bufferView];
    const comp = acc.componentType, unit = comp === 5126 || comp === 5125 ? 4 : comp === 5123 ? 2 : 1;
    const width = acc.type === 'VEC3' ? 3 : acc.type === 'VEC2' ? 2 : 1;
    const stride = view.byteStride ?? unit * width;
    const out: number[] = [];
    for (let i = 0; i < acc.count; i++) for (let k = 0; k < width; k++) {
      const p = binStart + (view.byteOffset ?? 0) + (acc.byteOffset ?? 0) + i * stride + k * unit;
      out.push(comp === 5126 ? buf.readFloatLE(p) : buf.readUIntLE(p, unit));
    }
    return out;
  };
  const meshes: MeshInput[] = [];
  (doc.meshes ?? []).forEach((m: { name?: string; primitives: { attributes: Record<string, number>; indices?: number; material?: number }[] }, mi: number) => {
    m.primitives.forEach((prim, pi) => {
      meshes.push({
        id: `${m.name ?? 'mesh-' + mi}#${pi}`,
        positions: accessor(prim.attributes.POSITION),
        indices: prim.indices !== undefined ? accessor(prim.indices) : [],
        normals: prim.attributes.NORMAL !== undefined ? accessor(prim.attributes.NORMAL) : null,
        uvs: prim.attributes.TEXCOORD_0 !== undefined ? accessor(prim.attributes.TEXCOORD_0) : null,
        materialId: prim.material !== undefined ? (doc.materials?.[prim.material]?.name ?? 'material-' + prim.material) : null,
      });
    });
  });
  return meshes;
}

// ---------- run ----------
const damaged = damage(sphere());
const t0 = performance.now();
const before = diagnoseMesh(damaged, { knownMaterialIds: ['showcase-mat'] });
const diagnoseMs = performance.now() - t0;
console.log('BEFORE\n' + formatReport(before));

const t1 = performance.now();
const result = repairMesh(damaged, {
  mode: 'advanced',
  removeSmallFragments: { minFaces: 8 },
  knownMaterialIds: ['showcase-mat'],
});
const repairMs = performance.now() - t1;
console.log('\nAFTER (advanced + removeSmallFragments minFaces=8)\n' + formatReport(result.after));
console.log('\nChanges:', JSON.stringify(result.changes, null, 1));
console.log(`Timings: diagnose ${diagnoseMs.toFixed(1)}ms, repair ${repairMs.toFixed(1)}ms`);

const beforeRender = render(damaged);
const afterRender = render(result.mesh);
writeFileSync(join(outDir, 'before.png'), beforeRender.png);
writeFileSync(join(outDir, 'after.png'), afterRender.png);
console.log(`Renders: before drawn=${beforeRender.drawnFaces} skipped=${beforeRender.skippedFaces}; ` +
  `after drawn=${afterRender.drawnFaces} skipped=${afterRender.skippedFaces}`);

const report: Record<string, unknown> = {
  damagedSphere: {
    diagnoseMs, repairMs,
    before: { stats: before.stats, issues: before.issues },
    after: { stats: result.after.stats, issues: result.after.issues },
    changes: result.changes,
    renders: { before: { drawnFaces: beforeRender.drawnFaces, skippedFaces: beforeRender.skippedFaces },
               after: { drawnFaces: afterRender.drawnFaces, skippedFaces: afterRender.skippedFaces } },
  },
};

// Large-mesh timing honesty check: 80k-triangle grid.
{
  const n = 200, positions: number[] = [], indices: number[] = [];
  for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) positions.push(x / n, y / n, Math.sin(x / 9) * Math.cos(y / 7) * 0.05);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const a = y * (n + 1) + x, b = a + 1, c = a + n + 1, d = c + 1;
    indices.push(a, b, c, b, d, c);
  }
  const grid: MeshInput = { id: 'grid-80k', positions, indices };
  const g0 = performance.now();
  const gridReport = diagnoseMesh(grid);
  const gridMs = performance.now() - g0;
  console.log(`\nGrid ${gridReport.stats.triangles} tris: diagnose ${gridMs.toFixed(1)}ms, healthy=${gridReport.healthy}`);
  report.largeGrid = { triangles: gridReport.stats.triangles, diagnoseMs: gridMs };
}

if (process.argv[3]) {
  const meshes = readGlbMeshes(process.argv[3]);
  const known = [...new Set(meshes.map(m => m.materialId).filter(Boolean))] as string[];
  const g0 = performance.now();
  const reports = meshes.map(m => diagnoseMesh(m, { knownMaterialIds: known }));
  const gDiagnoseMs = performance.now() - g0;
  const g1 = performance.now();
  const repairs = meshes.map(m => repairMesh(m, { knownMaterialIds: known }));
  const gRepairMs = performance.now() - g1;
  const totals = {
    meshes: meshes.length,
    triangles: reports.reduce((n, r) => n + r.stats.triangles, 0),
    vertices: reports.reduce((n, r) => n + r.stats.vertices, 0),
  };
  const issueTotals: Record<string, number> = {};
  for (const r of reports) for (const i of r.issues) issueTotals[`${i.category}/${i.severity}`] = (issueTotals[`${i.category}/${i.severity}`] ?? 0) + i.count;
  const afterErrors = repairs.reduce((n, r) => n + r.after.issues.filter(i => i.severity === 'error').reduce((m, i) => m + i.count, 0), 0);
  console.log(`\nGLB ${process.argv[3]}: ${totals.meshes} primitives, ${totals.vertices} verts, ${totals.triangles} tris`);
  console.log('Issues:', JSON.stringify(issueTotals));
  console.log(`Diagnose ${gDiagnoseMs.toFixed(1)}ms, conservative repair ${gRepairMs.toFixed(1)}ms, error-issue count after repair: ${afterErrors}`);
  report.glb = { path: process.argv[3], totals, issueTotals, diagnoseMs: gDiagnoseMs, repairMs: gRepairMs, afterErrors,
    perMesh: reports.map((r, i) => ({ mesh: r.meshId, triangles: r.stats.triangles, healthy: r.healthy,
      issues: r.issues.map(x => ({ category: x.category, severity: x.severity, count: x.count })),
      changes: repairs[i].changes })) };
}

writeFileSync(join(outDir, 'report.json'), JSON.stringify(report, null, 1));
console.log('\nWrote ' + join(outDir, 'before.png') + ', after.png, report.json');
