import { describe, expect, test } from 'bun:test';
import {
  type CadMesh, readStl, writeStlAscii, writeStlBinary, analyzeOverhang, analyzeWallThickness,
  analyzePrintability, suggestOrientation, rotateMesh, sitOnPlate, axisRotations,
  materialPreviewMetadata, scaleMesh, translateMesh,
} from './index';
import { read3mf, write3mf, writeStepAp214, writeDrawingSvg } from './formats';
import { readZip, writeZip } from './zip';
import { bracket, extrudeProfile } from './examples/printable-bracket';
import { meshStats } from '../optimise/mesh';

/** Axis-aligned box, outward winding, min corner at origin. */
function box(name: string, sx: number, sy: number, sz: number): CadMesh {
  const p: [number, number, number][] = [
    [0,0,0],[sx,0,0],[sx,sy,0],[0,sy,0],[0,0,sz],[sx,0,sz],[sx,sy,sz],[0,sy,sz]];
  const quads = [[0,3,2,1],[4,5,6,7],[0,1,5,4],[2,3,7,6],[1,2,6,5],[3,0,4,7]];
  const indices: number[] = [];
  for (const [a,b,c,d] of quads) indices.push(a!,b!,c!, a!,c!,d!);
  return { name, positions: p.flat(), indices };
}
const cube = box('cube-20', 20, 20, 20);

describe('STL', () => {
  test('binary roundtrip preserves geometry and watertightness', () => {
    const { mesh, format } = readStl(writeStlBinary(cube));
    expect(format).toBe('binary');
    const s = meshStats(mesh);
    expect(s.watertight).toBe(true);
    expect(s.signedVolume).toBeCloseTo(8000, 3);
    expect(s.triangles).toBe(12);
  });
  test('ascii roundtrip', () => {
    const text = writeStlAscii(cube);
    expect(text.startsWith('solid cube-20')).toBe(true);
    const { mesh, format } = readStl(new TextEncoder().encode(text));
    expect(format).toBe('ascii');
    expect(meshStats(mesh).signedVolume).toBeCloseTo(8000, 3);
  });
  test('binary file whose header starts with "solid" is still binary', () => {
    const bytes = writeStlBinary(cube, { name: 'solid trick' });
    expect(new TextDecoder().decode(bytes.subarray(0, 5))).toBe('Veltr'); // our header
    bytes.set(new TextEncoder().encode('solid'), 0);
    expect(readStl(bytes).format).toBe('binary');
  });
  test('malformed inputs throw specific errors', () => {
    expect(() => readStl(new Uint8Array([1, 2, 3]))).toThrow(/solid/);
    expect(() => readStl(new TextEncoder().encode('solid x\nendsolid x\n'))).toThrow(/no facets/);
    expect(() => readStl(new TextEncoder().encode(
      'solid x\n facet normal 0 0 1\n  outer loop\n   vertex 0 0 0\n   vertex 1 0 0\n  endloop\n endfacet\nendsolid x\n'))).toThrow(/vertex/);
    const truncated = writeStlBinary(cube).subarray(0, 200);
    expect(() => readStl(truncated)).toThrow();
    const nan = writeStlBinary(cube).slice();
    new DataView(nan.buffer).setFloat32(84 + 12, NaN, true);
    expect(() => readStl(nan)).toThrow(/non-finite/);
  });
});

describe('3MF', () => {
  test('roundtrip with materials, unit and metadata', () => {
    const m = { ...cube, faceMaterials: Array.from({ length: 12 }, (_, i) => i < 6 ? 'pla' : 'petg') };
    const { meshes, unit, metadata } = read3mf(write3mf([m], { material: 'pla', title: 'Cube' }));
    expect(unit).toBe('millimeter');
    expect(metadata.Title).toBe('Cube');
    expect(meshes).toHaveLength(1);
    expect(meshStats(meshes[0]!).signedVolume).toBeCloseTo(8000, 3);
    expect(new Set(meshes[0]!.faceMaterials)).toEqual(new Set(['pla', 'petg']));
  });
  test('multi-object + build transform + inch unit conversion', () => {
    const enc = new TextEncoder();
    const model = `<?xml version="1.0"?><model unit="inch" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">` +
      `<resources><object id="2" name="unit-cube"><mesh><vertices>` +
      cube.positions.reduce<string[]>((acc, _v, i) => i % 3 === 0
        ? [...acc, `<vertex x="${cube.positions[i]! / 20}" y="${cube.positions[i + 1]! / 20}" z="${cube.positions[i + 2]! / 20}"/>`] : acc, []).join('') +
      `</vertices><triangles>` +
      Array.from({ length: 12 }, (_, t) => `<triangle v1="${cube.indices[t * 3]}" v2="${cube.indices[t * 3 + 1]}" v3="${cube.indices[t * 3 + 2]}"/>`).join('') +
      `</triangles></mesh></object></resources>` +
      `<build><item objectid="2" transform="1 0 0 0 1 0 0 0 1 2 0 0"/></build></model>`;
    const pkg = writeZip([
      { name: '[Content_Types].xml', data: enc.encode('<Types/>') },
      { name: '_rels/.rels', data: enc.encode('<Relationships><Relationship Target="/3D/3dmodel.model" Id="r" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>') },
      { name: '3D/3dmodel.model', data: enc.encode(model) },
    ]);
    const { meshes, unit } = read3mf(pkg);
    expect(unit).toBe('inch');
    const s = meshStats(meshes[0]!);
    expect(s.boundsMax[0] - s.boundsMin[0]).toBeCloseTo(25.4, 4); // 1 inch cube
    expect(s.boundsMin[0]).toBeCloseTo(50.8, 4);                   // +2 inch translation
  });
  test('malformed packages throw', () => {
    expect(() => read3mf(new TextEncoder().encode('not a zip'))).toThrow(/zip/);
    const enc = new TextEncoder();
    const noModel = writeZip([{ name: 'x.txt', data: enc.encode('hi') }]);
    expect(() => read3mf(noModel)).toThrow(/not found/);
    const badIndex = writeZip([{ name: '3D/3dmodel.model', data: enc.encode(
      '<model unit="millimeter"><resources><object id="2"><mesh><vertices><vertex x="0" y="0" z="0"/></vertices>' +
      '<triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh></object></resources><build><item objectid="2"/></build></model>') }]);
    expect(() => read3mf(badIndex)).toThrow(/out of range/);
    const corrupt = write3mf([cube]).slice();
    corrupt[corrupt.length - 30] ^= 0xff;
    expect(() => read3mf(corrupt)).toThrow();
  });
  test('zip reader verifies CRC', () => {
    const pkg = writeZip([{ name: 'a.txt', data: new TextEncoder().encode('hello') }]);
    expect(new TextDecoder().decode(readZip(pkg)[0]!.data)).toBe('hello');
    const bad = pkg.slice(); bad[35] ^= 0xff;
    expect(() => readZip(bad)).toThrow(/CRC/);
  });
});

describe('STEP AP214 subset', () => {
  test('writes faceted AP214 with closed shell and mm units', () => {
    const step = writeStepAp214(cube);
    expect(step).toContain("FILE_SCHEMA(('AUTOMOTIVE_DESIGN");
    expect(step).toContain('MANIFOLD_SOLID_BREP');
    expect(step).toContain('CLOSED_SHELL');
    expect(step).toContain('SI_UNIT(.MILLI.,.METRE.)');
    expect(step.match(/ADVANCED_FACE/g)).toHaveLength(12);
    expect(step.match(/EDGE_CURVE/g)).toHaveLength(18); // 12 cube edges + 6 face diagonals
    expect(step.trimEnd().endsWith('END-ISO-10303-21;')).toBe(true);
    // Every entity reference resolves.
    const ids = new Set([...step.matchAll(/^#(\d+)=/gm)].map(m => Number(m[1])));
    for (const ref of step.matchAll(/#(\d+)/g)) expect(ids.has(Number(ref[1]))).toBe(true);
  });
  test('refuses open or inverted meshes honestly', () => {
    const open = { ...cube, indices: cube.indices.slice(0, 30) };
    expect(() => writeStepAp214(open)).toThrow(/watertight/);
    const inverted = { ...cube, indices: cube.indices.slice() };
    for (let t = 0; t < inverted.indices.length; t += 3) { const x = inverted.indices[t + 1]!; inverted.indices[t + 1] = inverted.indices[t + 2]!; inverted.indices[t + 2] = x; }
    expect(() => writeStepAp214(inverted)).toThrow(/outward/);
  });
});

describe('analysis', () => {
  test('overhang: cube needs no support, inverted pyramid does', () => {
    expect(analyzeOverhang(cube).supportAreaMm2).toBe(0);
    const pyr = extrudeProfile('wedge', [[0, 20], [20, 20], [10, 0]], 20); // point-down prism
    const r = analyzeOverhang(pyr);
    expect(r.supportFraction).toBeGreaterThan(0.1);
  });
  test('wall thickness: solid cube measures 20mm, thin plate measures its thickness', () => {
    const c = analyzeWallThickness(cube);
    expect(c.minMm!).toBeCloseTo(20, 1);
    const plate = box('plate', 40, 40, 0.6);
    const p = analyzeWallThickness(plate, { thinThresholdMm: 0.8 });
    expect(p.minMm!).toBeCloseTo(0.6, 2);
    expect(p.thinFaces).toBeGreaterThan(0);
  });
  test('printability grades and material metadata', () => {
    const good = analyzePrintability(cube, { material: 'pla' });
    expect(good.grade).toBe('ready');
    expect(good.estimate.layers).toBe(100);
    expect(good.estimate.filamentMassG).toBeGreaterThan(0);
    const huge = analyzePrintability(scaleMesh(cube, 20));
    expect(huge.grade).toBe('not-printable');
    expect(huge.issues.some(i => i.code === 'exceeds-build-volume')).toBe(true);
    const open = analyzePrintability({ ...cube, indices: cube.indices.slice(0, 30) });
    expect(open.printable).toBe(false);
    expect(materialPreviewMetadata('petg').shrinkageCompensationScale).toBeGreaterThan(1);
    expect(() => materialPreviewMetadata('unobtanium')).toThrow(/unknown material/);
  });
  test('orientation: 24 candidates, flat plate lies flat', () => {
    expect(axisRotations()).toHaveLength(24);
    const plate = box('plate', 60, 40, 4);
    const r = suggestOrientation(plate);
    expect(r.candidates).toHaveLength(24);
    expect(r.best.heightMm).toBeCloseTo(4, 6);
    expect(r.best.supportAreaMm2).toBe(0);
    const oriented = sitOnPlate(rotateMesh(plate, r.best.rotation));
    expect(meshStats(oriented).boundsMin[2]).toBeCloseTo(0, 9);
  });
  test('bracket example is printable', () => {
    const r = analyzePrintability(bracket);
    expect(r.watertight).toBe(true);
    expect(r.printable).toBe(true);
    expect(r.dimensionsMm).toEqual([60, 45, 24]);
  });
});

describe('drawing', () => {
  test('SVG has three views, dimensions and title block, escapes title', () => {
    const svg = writeDrawingSvg(cube, { title: 'Cube <20> & "co"', material: 'pla' });
    expect(svg).toContain('FRONT (X-Z)');
    expect(svg).toContain('TOP (X-Y)');
    expect(svg).toContain('SIDE (Y-Z)');
    expect(svg).toContain('20.00');
    expect(svg).toContain('TITLE BLOCK');
    expect(svg).toContain('Cube &lt;20&gt; &amp; &quot;co&quot;');
    expect(svg).not.toContain('<20>');
  });
});


describe('QA regressions', () => {
  const enc = new TextEncoder();
  const pkgOf = (model: string) => writeZip([
    { name: '[Content_Types].xml', data: enc.encode('<Types/>') },
    { name: '_rels/.rels', data: enc.encode('<Relationships><Relationship Target="/3D/3dmodel.model" Id="r" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>') },
    { name: '3D/3dmodel.model', data: enc.encode(model) },
  ]);
  const cubeObject = (id: number) =>
    `<object id="${id}" name="c"><mesh><vertices>` +
    Array.from({ length: 8 }, (_, i) =>
      `<vertex x="${cube.positions[i * 3]! / 20}" y="${cube.positions[i * 3 + 1]! / 20}" z="${cube.positions[i * 3 + 2]! / 20}"/>`).join('') +
    `</vertices><triangles>` +
    Array.from({ length: 12 }, (_, t) =>
      `<triangle v1="${cube.indices[t * 3]}" v2="${cube.indices[t * 3 + 1]}" v3="${cube.indices[t * 3 + 2]}"/>`).join('') +
    `</triangles></mesh></object>`;

  test('3MF resolved instance triangles are capped, not just source triangles', () => {
    // One 12-triangle source object instanced 100x via build items = 1200
    // resolved triangles; a cap of 100 must reject it.
    const items = Array.from({ length: 100 }, () => '<item objectid="2"/>').join('');
    const model = `<model unit="millimeter"><resources>${cubeObject(2)}</resources><build>${items}</build></model>`;
    expect(() => read3mf(pkgOf(model), { maxTriangles: 100 })).toThrow(/resolved triangle count/);
    expect(read3mf(pkgOf(model), { maxTriangles: 1200 }).meshes).toHaveLength(100);
    // Component fan-out multiplies too.
    const comps = Array.from({ length: 50 }, () => '<component objectid="2"/>').join('');
    const nested = `<model unit="millimeter"><resources>${cubeObject(2)}` +
      `<object id="3" name="asm"><components>${comps}</components></object></resources>` +
      `<build><item objectid="3"/></build></model>`;
    expect(() => read3mf(pkgOf(nested), { maxTriangles: 100 })).toThrow(/resolved/);
    for (const maxTriangles of [NaN, 0, -1, 1.5])
      expect(() => read3mf(pkgOf(model), { maxTriangles })).toThrow(/maxTriangles/);
  });

  test('zip traversal spellings, duplicates, count and name limits rejected', () => {
    const data = enc.encode('x');
    for (const name of ['../evil', 'a/../../evil', '..\\evil', 'a\\..\\evil', 'C:/evil', 'C:\\evil', '/evil', 'a\0b'])
      expect(() => writeZip([{ name, data }])).toThrow(/unsafe|over/);
    expect(() => writeZip([{ name: 'a.txt', data }, { name: 'a.txt', data }])).toThrow(/duplicate/);
    expect(() => writeZip([{ name: 'x'.repeat(1025), data }])).toThrow(/over/);
    expect(() => writeZip(Array.from({ length: 10_001 }, (_, i) => ({ name: `f${i}`, data }))))
      .toThrow(/entry count/);
    // Reader side: patch a valid entry name to a backslash traversal.
    const zip = writeZip([{ name: 'a234567', data }]).slice();
    const evil = enc.encode('..\\evil');
    for (let i = 0; i + evil.length <= zip.length; i++)
      if (zip.subarray(i, i + evil.length).every((b, k) => b === 'a234567'.charCodeAt(k)))
        zip.set(evil, i);
    expect(() => readZip(zip)).toThrow(/unsafe/);
    // Reader entry-count limit via patched EOCD count.
    const zip2 = writeZip([{ name: 'a.txt', data }]).slice();
    new DataView(zip2.buffer).setUint16(zip2.length - 22 + 10, 10_001, true);
    expect(() => readZip(zip2)).toThrow(/entry count/);
  });

  test('__proto__ material/unit/metadata do not resolve through prototypes', () => {
    expect(() => materialPreviewMetadata('__proto__')).toThrow(/unknown material/);
    expect(() => materialPreviewMetadata('constructor')).toThrow(/unknown material/);
    const model = `<model unit="__proto__"><resources>${cubeObject(2)}</resources><build><item objectid="2"/></build></model>`;
    expect(() => read3mf(pkgOf(model))).toThrow(/unsupported unit/);
    const meta = `<model unit="millimeter"><metadata name="__proto__">polluted</metadata>` +
      `<resources>${cubeObject(2)}</resources><build><item objectid="2"/></build></model>`;
    const { metadata } = read3mf(pkgOf(meta));
    expect(Object.hasOwn(metadata, '__proto__')).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    // Face material named __proto__ exports without crashing.
    const m = { ...cube, faceMaterials: new Array(12).fill('__proto__') };
    expect(read3mf(write3mf([m])).meshes[0]!.faceMaterials).toContain('__proto__');
  });

  test('STEP reals always carry a decimal point in the mantissa', () => {
    const tiny = translateMesh(cube, [1e-7, 0, 0]);
    const step = writeStepAp214(tiny);
    expect(step).toContain('1.0E-7');
    expect(step).not.toMatch(/[(,]-?\d+E-?\d+/); // no bare-integer mantissa exponent reals
    expect(step).not.toMatch(/[(,]-?\d+e[+-]?\d+/);
  });

  test('NaN translate and zero/NaN buildDirection rejected', () => {
    expect(() => translateMesh(cube, [NaN, 0, 0])).toThrow(/finite/);
    expect(() => translateMesh(cube, [0, Infinity, 0])).toThrow(/finite/);
    expect(translateMesh(cube, [1, 2, 3]).positions.slice(0, 3)).toEqual([1, 2, 3]);
    expect(() => analyzeOverhang(cube, { buildDirection: [0, 0, 0] })).toThrow(/buildDirection/);
    expect(() => analyzeOverhang(cube, { buildDirection: [NaN, 0, 1] })).toThrow(/buildDirection/);
    expect(analyzeOverhang(cube, { buildDirection: [0, 0, 2] }).buildDirection).toEqual([0, 0, 1]);
  });
});
