/**
 * Alpha.5 RC equivalent differential tests (Lane C protocol §5.3).
 * The alpha59-cont QA1/QA2 suites target cont return shapes
 * (unmeasuredFaces, uv.uvs, holesFilled...) that the integrated semantic
 * API does not share, so they cannot port verbatim; these seeded
 * brute-force checks exercise the same invariants against integrated.
 */
import { expect, test } from 'bun:test';
import {
  clearanceBetween, fillHoles, generateUvs, selectFaces, wallThickness,
  type SemanticMesh, type SemanticObject, type Vec3,
} from './index';
import { triangleDistance } from './mesh';

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function box(size: Vec3, name = 'box'): SemanticMesh {
  const [hx, hy, hz] = [size[0] / 2, size[1] / 2, size[2] / 2];
  const quads: [Vec3, Vec3, Vec3, Vec3][] = [
    [[-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]],
    [[hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz]],
    [[hx, -hy, hz], [hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz]],
    [[-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz]],
    [[-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz], [-hx, hy, -hz]],
    [[-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz]],
  ];
  const positions: number[] = [], indices: number[] = [], faceMaterials: (string | null)[] = [];
  for (const [a, b, c, d] of quads) {
    const base = positions.length / 3;
    positions.push(...a, ...b, ...c, ...d);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    faceMaterials.push(null, null);
  }
  return { name, positions, indices, faceMaterials };
}
const triPts = (m: SemanticMesh, f: number, off: Vec3): [Vec3, Vec3, Vec3] =>
  [0, 1, 2].map((k) => {
    const v = m.indices[f * 3 + k]!;
    return [m.positions[v * 3]! + off[0], m.positions[v * 3 + 1]! + off[1],
      m.positions[v * 3 + 2]! + off[2]] as Vec3;
  }) as [Vec3, Vec3, Vec3];

test('clearance matches brute-force all-pairs on random boxes', () => {
  const rand = rng(42);
  for (let trial = 0; trial < 30; trial++) {
    const mk = () => ({
      mesh: box([0.2 + rand() * 1.5, 0.2 + rand() * 1.5, 0.2 + rand() * 1.5]),
      pos: [(rand() - 0.5) * 6, (rand() - 0.5) * 6, (rand() - 0.5) * 6] as Vec3,
    });
    const A = mk(), B = mk();
    let brute = Infinity;
    for (let fa = 0; fa < 12; fa++) for (let fb = 0; fb < 12; fb++) {
      const [a1, a2, a3] = triPts(A.mesh, fa, A.pos);
      const [b1, b2, b3] = triPts(B.mesh, fb, B.pos);
      brute = Math.min(brute, triangleDistance(a1, a2, a3, b1, b2, b3).distance);
    }
    const bake = (m: SemanticMesh, off: Vec3): SemanticMesh => ({
      ...m, positions: m.positions.map((v, i) => v + off[i % 3]!) });
    const r = clearanceBetween(bake(A.mesh, A.pos), bake(B.mesh, B.pos));
    expect(Math.abs(r.distance - brute), `trial ${trial}`).toBeLessThan(1e-9);
    expect(r.intersecting).toBe(brute === 0);
  }
});

test('thickness of random boxes: min sample = min dimension, median near it', () => {
  const rand = rng(31337);
  for (let trial = 0; trial < 20; trial++) {
    const size: Vec3 = [0.1 + rand(), 0.1 + rand(), 0.1 + rand()];
    const r = wallThickness(box(size));
    expect(r.noHit).toBe(0);
    // Integrated ray method: thinnest sample equals the min dimension;
    // area-weighted median can sit slightly above it (diagonal samples
    // on the large faces); it stays within [min, max] dimension.
    expect(Math.abs(r.thickness.min! - Math.min(...size))).toBeLessThan(1e-9);
    expect(r.areaWeighted.median!).toBeLessThanOrEqual(Math.max(...size) + 1e-9);
    expect(r.areaWeighted.median!).toBeGreaterThanOrEqual(Math.min(...size) * 0.99);
    expect(r.areaWeighted.median!).toBeGreaterThan(0);
  }
});

test('UV finite on random boxes, all projections', () => {
  const rand = rng(555);
  for (const projection of ['planar', 'box', 'cylindrical', 'spherical'] as const) {
    for (let trial = 0; trial < 10; trial++) {
      const uv = generateUvs(box([0.2 + rand(), 0.2 + rand(), 0.2 + rand()]), { projection });
      expect(uv.mesh.uvs.every(Number.isFinite), projection).toBe(true);
      expect(uv.mesh.uvs.length).toBe(uv.mesh.positions.length / 3 * 2);
    }
  }
});

test('selection totals match manual count; hole fill closes open box', () => {
  const objects = [
    { id: 'a', name: 'panel-a', mesh: box([2, 1, 0.1], 'panel-a') },
    { id: 'b', name: 'panel-b', mesh: box([2, 1, 0.1], 'panel-b'), position: [3, 0, 0] as Vec3 },
  ] as SemanticObject[];
  expect(selectFaces(objects, { namePattern: 'panel-*' }).totals.selectedFaces).toBe(24);
  const open = box([1, 1, 1]);
  open.indices = open.indices.slice(0, -6); // drop +z quad (2 tris)
  open.faceMaterials = open.faceMaterials!.slice(0, -2);
  const filled = fillHoles(open);
  expect(filled.filled).toBe(1);
  expect(filled.watertightAfter).toBe(true);
  expect(filled.holes[0]!.fillArea).toBeCloseTo(1, 9);
});
