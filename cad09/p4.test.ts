/**
 * P4 CAD/fabrication completion tests: manifold/orientation/shell analysis,
 * STL/3MF malformed + round-trip volume/manifold preservation, STEP
 * structure gates (third-party OpenCascade verification lives in
 * ../../verify/, run outside bun test), printability orientation fit.
 */
import { describe, expect, test } from 'bun:test';
import {
  type CadMesh, readStl, writeStlAscii, writeStlBinary, analyzeManifold,
  analyzeOverhang, analyzePrintability, analyzeWallThickness,
  suggestOrientation, splitShells, scaleMesh,
} from './index';
import { read3mf, write3mf, writeStepAp214 } from './formats';
import { readZip, writeZip } from './zip';
import { bracket } from './examples/printable-bracket';
import { meshStats } from '../optimise/mesh';

function box(name: string, sx: number, sy: number, sz: number, o: [number, number, number] = [0, 0, 0]): CadMesh {
  const p: [number, number, number][] = [
    [0,0,0],[sx,0,0],[sx,sy,0],[0,sy,0],[0,0,sz],[sx,0,sz],[sx,sy,sz],[0,sy,sz],
  ].map(([x, y, z]) => [x! + o[0], y! + o[1], z! + o[2]]);
  const quads = [[0,3,2,1],[4,5,6,7],[0,1,5,4],[2,3,7,6],[1,2,6,5],[3,0,4,7]];
  const indices: number[] = [];
  for (const [a,b,c,d] of quads) indices.push(a!,b!,c!, a!,c!,d!);
  return { name, positions: p.flat(), indices };
}
const cube = box('cube-20', 20, 20, 20);

/** Icosphere, outward winding, radius r. */
function icosphere(r: number, subdiv: number): CadMesh {
  const t = (1 + Math.sqrt(5)) / 2;
  let verts: [number, number, number][] = [
    [-1,t,0],[1,t,0],[-1,-t,0],[1,-t,0],[0,-1,t],[0,1,t],[0,-1,-t],[0,1,-t],
    [t,0,-1],[t,0,1],[-t,0,-1],[-t,0,1],
  ].map(v => { const l = Math.hypot(...v); return [v[0]! / l * r, v[1]! / l * r, v[2]! / l * r]; });
  let faces: [number, number, number][] = [
    [0,11,5],[0,5,1],[0,1,7],[0,7,10],[0,10,11],[1,5,9],[5,11,4],[11,10,2],
    [10,7,6],[7,1,8],[3,9,4],[3,4,2],[3,2,6],[3,6,8],[3,8,9],[4,9,5],
    [2,4,11],[6,2,10],[8,6,7],[9,8,1],
  ];
  for (let s = 0; s < subdiv; s++) {
    const cache = new Map<string, number>();
    const mid = (a: number, b: number): number => {
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      let id = cache.get(key);
      if (id === undefined) {
        const m = [0, 1, 2].map(k => (verts[a]![k]! + verts[b]![k]!) / 2);
        const l = Math.hypot(m[0]!, m[1]!, m[2]!);
        id = verts.length;
        verts.push([m[0]! / l * r, m[1]! / l * r, m[2]! / l * r]);
        cache.set(key, id);
      }
      return id;
    };
    const next: [number, number, number][] = [];
    for (const [a, b, c] of faces) {
      const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
      next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    faces = next;
  }
  return { name: `icosphere-r${r}`, positions: verts.flat(), indices: faces.flat() };
}

const flippedFace = (): CadMesh => {
  const m = { ...cube, indices: cube.indices.slice() };
  [m.indices[4], m.indices[5]] = [m.indices[5]!, m.indices[4]!];
  return m;
};
const twoBodies = (): CadMesh => {
  const c2 = box('c2', 20, 20, 20, [30, 0, 0]);
  return { name: 'two', positions: [...cube.positions, ...c2.positions],
    indices: [...cube.indices, ...c2.indices.map(i => i + 8)] };
};

describe('manifold analysis', () => {
  test('cube is watertight, oriented, one shell, Euler 2', () => {
    const r = analyzeManifold(cube);
    expect(r.watertight).toBe(true);
    expect(r.consistentlyOriented).toBe(true);
    expect(r.shells).toBe(1);
    expect(r.eulerCharacteristic).toBe(2);
  });
  test('one flipped face: undirected watertight but inconsistently oriented', () => {
    const m = flippedFace();
    expect(meshStats(m).watertight).toBe(true); // the old check alone misses it
    const r = analyzeManifold(m);
    expect(r.consistentlyOriented).toBe(false);
    expect(r.inconsistentEdges).toBe(3);
    const report = analyzePrintability(m);
    expect(report.grade).toBe('not-printable');
    expect(report.issues.some(i => i.code === 'inconsistent-winding')).toBe(true);
    expect(() => writeStepAp214(m)).toThrow(/consistently oriented/);
  });
  test('two bodies are two shells; splitShells separates them', () => {
    const r = analyzeManifold(twoBodies());
    expect(r.shells).toBe(2);
    expect(r.shellTriangles).toEqual([12, 12]);
    expect(r.eulerCharacteristic).toBe(4);
    const parts = splitShells(twoBodies());
    expect(parts).toHaveLength(2);
    for (const part of parts) expect(meshStats(part).signedVolume).toBeCloseTo(8000, 6);
  });
  test('icosphere genus 0 at subdivision 3', () => {
    const r = analyzeManifold(icosphere(10, 3));
    expect(r.watertight).toBe(true);
    expect(r.consistentlyOriented).toBe(true);
    expect(r.eulerCharacteristic).toBe(2);
  });
});

describe('round-trip volume + manifold preservation', () => {
  const sphere = icosphere(10, 3); // 1280 tris
  const sphereVol = meshStats(sphere).signedVolume;
  test('fixture sanity: sphere volume near analytic', () => {
    expect(sphereVol).toBeGreaterThan(0.98 * 4 / 3 * Math.PI * 1000);
    expect(sphereVol).toBeLessThan(4 / 3 * Math.PI * 1000);
  });
  test('STL binary round-trip (float32) preserves volume/manifold', () => {
    const { mesh } = readStl(writeStlBinary(sphere));
    expect(Math.abs(meshStats(mesh).signedVolume - sphereVol) / sphereVol).toBeLessThan(1e-5);
    expect(analyzeManifold(mesh).consistentlyOriented).toBe(true);
    expect(analyzeManifold(mesh).shells).toBe(1);
  });
  test('STL ascii round-trip preserves volume/manifold', () => {
    const { mesh } = readStl(new TextEncoder().encode(writeStlAscii(sphere)));
    expect(Math.abs(meshStats(mesh).signedVolume - sphereVol) / sphereVol).toBeLessThan(1e-6);
    expect(analyzeManifold(mesh).watertight).toBe(true);
  });
  test('3MF round-trip preserves volume/manifold/materials', () => {
    const m = { ...sphere, faceMaterials: sphere.indices.filter((_, i) => i % 3 === 0)
      .map((_, t) => t % 2 ? 'petg' : null) };
    const { meshes } = read3mf(write3mf([m]));
    expect(Math.abs(meshStats(meshes[0]!).signedVolume - sphereVol) / sphereVol).toBeLessThan(1e-6);
    expect(analyzeManifold(meshes[0]!).consistentlyOriented).toBe(true);
    // null faces stay unassigned instead of being painted with a material
    expect(meshes[0]!.faceMaterials).toContain(null);
    expect(meshes[0]!.faceMaterials).toContain('petg');
  });
  test('bracket STL/3MF round-trips keep exact volume', () => {
    const vol = meshStats(bracket).signedVolume;
    expect(vol).toBeCloseTo(14256, 6);
    expect(meshStats(readStl(writeStlBinary(bracket)).mesh).signedVolume).toBeCloseTo(vol, 3);
    expect(meshStats(read3mf(write3mf([bracket])).meshes[0]!).signedVolume).toBeCloseTo(vol, 3);
  });
});

describe('STL malformed / edge cases', () => {
  test('multi-solid ASCII merges instead of dropping solids', () => {
    const text = writeStlAscii(cube) + writeStlAscii(box('c2', 20, 20, 20, [30, 0, 0]));
    const { mesh, warnings } = readStl(new TextEncoder().encode(text));
    expect(meshStats(mesh).triangles).toBe(24);
    expect(meshStats(mesh).signedVolume).toBeCloseTo(16000, 3);
    expect(warnings.some(w => /2 solids merged/.test(w))).toBe(true);
    expect(analyzeManifold(mesh).shells).toBe(2);
  });
  test('truncated binary and trailing bytes give specific errors', () => {
    const full = writeStlBinary(cube);
    expect(() => readStl(full.subarray(0, 300))).toThrow(/truncated binary/);
    const padded = new Uint8Array(full.length + 10); padded.set(full);
    expect(() => readStl(padded)).toThrow(/size\/count mismatch/);
  });
  test('multibyte name cannot overflow the 80-byte binary header', () => {
    const oneTri: CadMesh = { name: 'x', positions: [0,0,0, 1,0,0, 0,1,0], indices: [0,1,2] };
    const bytes = writeStlBinary(oneTri, { name: '😀'.repeat(80) });
    expect(bytes.length).toBe(84 + 50);
    expect(readStl(bytes).format).toBe('binary');
  });
  test('degenerate triangles are warned about, not silent', () => {
    const deg = 'solid d\n facet normal 0 0 0\n  outer loop\n   vertex 0 0 0\n' +
      '   vertex 1 0 0\n   vertex 2 0 0\n  endloop\n endfacet\nendsolid d\n';
    const { warnings } = readStl(new TextEncoder().encode(deg));
    expect(warnings.some(w => /zero-area/.test(w))).toBe(true);
  });
  test('empty and garbage inputs throw', () => {
    expect(() => readStl(new Uint8Array(0))).toThrow(/solid/);
    expect(() => readStl(new TextEncoder().encode('hello world'))).toThrow();
  });
});

describe('3MF malformed / slicer-shaped inputs', () => {
  const enc = new TextEncoder();
  const pkgOf = (model: string, rels?: string) => writeZip([
    { name: '[Content_Types].xml', data: enc.encode('<Types/>') },
    { name: '_rels/.rels', data: enc.encode(rels ??
      '<Relationships><Relationship Target="/3D/3dmodel.model" Id="r" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>') },
    { name: '3D/3dmodel.model', data: enc.encode(model) },
  ]);
  const cubeVerts = Array.from({ length: 8 }, (_, i) =>
    `<vertex x="${cube.positions[i * 3]}" y="${cube.positions[i * 3 + 1]}" z="${cube.positions[i * 3 + 2]}"/>`).join('');
  const cubeTris = (extra = '') => Array.from({ length: 12 }, (_, t) =>
    `<triangle v1="${cube.indices[t * 3]}" v2="${cube.indices[t * 3 + 1]}" v3="${cube.indices[t * 3 + 2]}"${extra}/>`).join('');
  const model = (inner: string, build = '<build><item objectid="2"/></build>') =>
    `<model unit="millimeter"><resources>${inner}</resources>${build}</model>`;

  test('object-level pid/pindex is the default material', () => {
    const xml = model(
      `<basematerials id="1"><base name="pla" displaycolor="#FFFFFFFF"/><base name="petg" displaycolor="#000000FF"/></basematerials>` +
      `<object id="2" name="c" pid="1" pindex="1"><mesh><vertices>${cubeVerts}</vertices><triangles>${cubeTris()}</triangles></mesh></object>`);
    const { meshes } = read3mf(pkgOf(xml));
    expect(new Set(meshes[0]!.faceMaterials)).toEqual(new Set(['petg']));
  });
  test('triangle pid/p1 overrides object default; bad p1 throws', () => {
    const xml = model(
      `<basematerials id="1"><base name="pla" displaycolor="#FFFFFFFF"/><base name="petg" displaycolor="#000000FF"/></basematerials>` +
      `<object id="2" name="c" pid="1" pindex="1"><mesh><vertices>${cubeVerts}</vertices><triangles>${cubeTris(' pid="1" p1="0"')}</triangles></mesh></object>`);
    expect(new Set(read3mf(pkgOf(xml)).meshes[0]!.faceMaterials)).toEqual(new Set(['pla']));
    const bad = model(
      `<basematerials id="1"><base name="pla" displaycolor="#FFFFFFFF"/></basematerials>` +
      `<object id="2" name="c"><mesh><vertices>${cubeVerts}</vertices><triangles>${cubeTris(' pid="1" p1="7"')}</triangles></mesh></object>`);
    expect(() => read3mf(pkgOf(bad))).toThrow(/out of range/);
  });
  test('colorgroup pid warns and imports without material name', () => {
    const xml = model(
      `<colorgroup id="5"><color color="#FF0000FF"/></colorgroup>` +
      `<object id="2" name="c" pid="5" pindex="0"><mesh><vertices>${cubeVerts}</vertices><triangles>${cubeTris()}</triangles></mesh></object>`);
    const { meshes, warnings } = read3mf(pkgOf(xml));
    expect(meshes[0]!.faceMaterials!.every(f => f === null)).toBe(true);
    expect(warnings.some(w => /not basematerials/.test(w))).toBe(true);
  });
  test('printable="0" items are skipped; all-skipped throws', () => {
    const obj = `<object id="2" name="c"><mesh><vertices>${cubeVerts}</vertices><triangles>${cubeTris()}</triangles></mesh></object>`;
    const skipped = model(obj, '<build><item objectid="2" printable="0"/><item objectid="2"/></build>');
    const { meshes, warnings } = read3mf(pkgOf(skipped));
    expect(meshes).toHaveLength(1);
    expect(warnings.some(w => /printable/.test(w))).toBe(true);
    const all = model(obj, '<build><item objectid="2" printable="0"/></build>');
    expect(() => read3mf(pkgOf(all))).toThrow(/printable/);
  });
  test('singular transform throws instead of flattening', () => {
    const obj = `<object id="2" name="c"><mesh><vertices>${cubeVerts}</vertices><triangles>${cubeTris()}</triangles></mesh></object>`;
    const flat = model(obj, '<build><item objectid="2" transform="1 0 0 0 1 0 0 0 0 0 0 0"/></build>');
    expect(() => read3mf(pkgOf(flat))).toThrow(/singular/);
  });
  test('namespace-prefixed elements, CDATA and numeric entities parse', () => {
    const xml = `<core:model unit="millimeter" xmlns:core="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">` +
      `<core:metadata name="Title"><![CDATA[A & B]]></core:metadata>` +
      `<core:metadata name="Designer">caf&#233; &#x2603;</core:metadata>` +
      `<core:resources><core:object id="2" name="c"><core:mesh><core:vertices>${cubeVerts}</core:vertices>` +
      `<core:triangles>${cubeTris()}</core:triangles></core:mesh></core:object></core:resources>` +
      `<core:build><core:item objectid="2"/></core:build></core:model>`;
    const { meshes, metadata } = read3mf(pkgOf(xml));
    expect(meshes).toHaveLength(1);
    expect(metadata.Title).toBe('A & B');
    expect(metadata.Designer).toBe('café ☃');
  });
  test('external model relationship is refused', () => {
    const obj = `<object id="2" name="c"><mesh><vertices>${cubeVerts}</vertices><triangles>${cubeTris()}</triangles></mesh></object>`;
    const rels = `<Relationships><Relationship Target="https://example.invalid/x.model" TargetMode="External" Id="r" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`;
    expect(() => read3mf(pkgOf(model(obj), rels))).toThrow(/external/);
  });
  test('zip entries deflate and round-trip; name mismatch rejected', () => {
    const big = enc.encode('x'.repeat(5000));
    const pkg = writeZip([{ name: 'a.txt', data: big }]);
    expect(pkg.length).toBeLessThan(1000);
    expect(readZip(pkg)[0]!.data).toEqual(big);
    // Patch central-directory name only -> local/central mismatch.
    const patched = pkg.slice();
    const centralAt = patched.length - 22 - 46 - 5;
    patched[centralAt + 46] = 'b'.charCodeAt(0);
    expect(() => readZip(patched)).toThrow(/mismatch/);
  });
});

describe('STEP writer gates + structure', () => {
  test('AP214 product-definition chain present (OCCT root path)', () => {
    const step = writeStepAp214(cube);
    for (const entity of ['APPLICATION_CONTEXT', 'APPLICATION_PROTOCOL_DEFINITION',
      'PRODUCT_CONTEXT', 'PRODUCT_DEFINITION_FORMATION', 'PRODUCT_DEFINITION(',
      'PRODUCT_DEFINITION_SHAPE', 'SHAPE_DEFINITION_REPRESENTATION',
      'ADVANCED_BREP_SHAPE_REPRESENTATION', 'MANIFOLD_SOLID_BREP', 'CLOSED_SHELL'])
      expect(step).toContain(entity);
    expect(step).toContain('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }');
  });
  test('two bodies write two solids, not one shell', () => {
    const step = writeStepAp214(twoBodies());
    expect(step.match(/MANIFOLD_SOLID_BREP/g)).toHaveLength(2);
    expect(step.match(/CLOSED_SHELL/g)).toHaveLength(2);
    expect(step.match(/ADVANCED_FACE/g)).toHaveLength(24);
  });
  test('hollow cavity shell is refused honestly', () => {
    const inner = box('inner', 16, 16, 16, [2, 2, 2]);
    const rev = inner.indices.slice();
    for (let t = 0; t < rev.length; t += 3) [rev[t + 1], rev[t + 2]] = [rev[t + 2]!, rev[t + 1]!];
    const hollow: CadMesh = { name: 'hollow', positions: [...cube.positions, ...inner.positions],
      indices: [...cube.indices, ...rev.map(i => i + 8)] };
    expect(analyzeManifold(hollow).consistentlyOriented).toBe(true);
    expect(() => writeStepAp214(hollow)).toThrow(/cavity|BREP_WITH_VOIDS/);
    // …but it is still a printable, analysable part with 2mm walls.
    const wall = analyzeWallThickness(hollow);
    expect(wall.minMm!).toBeCloseTo(2, 1);
    const report = analyzePrintability(hollow);
    expect(report.issues.some(i => i.code === 'multiple-shells' && i.severity === 'warning')).toBe(false);
  });
  test('unused vertices are pruned from STEP', () => {
    const withUnused: CadMesh = { ...cube, positions: [...cube.positions, 999, 999, 999] };
    const step = writeStepAp214(withUnused);
    expect(step).not.toContain('999');
  });
});

describe('printability / orientation / overhang completion', () => {
  test('tall part that fits lying down is a warning, not not-printable', () => {
    const tall = box('tall', 10, 10, 300);
    const report = analyzePrintability(tall, { buildVolumeMm: [320, 220, 250] });
    expect(report.fitsBuildVolume).toBe(false);
    expect(report.fitsInAxisOrientation).toBe(true);
    expect(report.grade).not.toBe('not-printable');
    expect(report.issues.some(i => i.code === 'reorient-to-fit')).toBe(true);
    const orient = suggestOrientation(tall, { buildVolumeMm: [320, 220, 250] });
    expect(orient.best.fitsBuildVolume).toBe(true);
    expect(orient.best.heightMm).toBe(10);
    expect(orient.candidates.some(c => c.fitsBuildVolume === false)).toBe(true);
  });
  test('part fitting in no orientation is an error', () => {
    const report = analyzePrintability(scaleMesh(cube, 20)); // 400mm cube
    expect(report.fitsInAxisOrientation).toBe(false);
    expect(report.grade).toBe('not-printable');
  });
  test('slanted face dipping to the plate still counts as support area', () => {
    // Downward face with centroid within plate tolerance (z=0.0067) but one
    // vertex raised: the old centroid rule excluded it from support area.
    const slanted: CadMesh = { name: 's',
      positions: [0,0,0, 0,20,0.02, 20,0,0], indices: [0,1,2] };
    expect(analyzeOverhang(slanted).supportAreaMm2).toBeGreaterThan(0);
    const flat: CadMesh = { name: 'f',
      positions: [0,0,0, 0,20,0, 20,0,0], indices: [0,1,2] };
    expect(analyzeOverhang(flat).supportAreaMm2).toBe(0);
  });
  test('wall thickness area-weighted thin fraction', () => {
    const plate = box('plate', 40, 40, 0.6);
    const r = analyzeWallThickness(plate, { thinThresholdMm: 0.8 });
    expect(r.thinAreaFraction).toBeGreaterThan(0.5);
    expect(r.sampledFaces).toBeLessThanOrEqual(4000);
  });
  test('floating second body warns', () => {
    const floating: CadMesh = { name: 'f',
      positions: [...cube.positions, ...box('b', 10, 10, 10, [0, 0, 50]).positions],
      indices: [...cube.indices, ...box('b', 10, 10, 10).indices.map(i => i + 8)] };
    const report = analyzePrintability(floating);
    expect(report.manifold.shells).toBe(2);
    expect(report.issues.some(i => i.code === 'multiple-shells' && i.severity === 'warning')).toBe(true);
  });
});
