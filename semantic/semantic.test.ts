/**
 * Alpha.5 semantic geometry tests: selection, constraints/alignment/
 * snapping, thickness/clearance, hole reconstruction, UV projection,
 * malformed input, and the two worked examples as regression fixtures.
 */
import { test, expect } from 'bun:test';
import {
  SemanticError, alignObjects, architecturalWindow, boundaryLoops, checkConstraints,
  clearanceBetween, clearanceMatrix, distributeObjects, earClip2D, fillHoles,
  generateUvs, mechanicalFlange, minAreaTriangulation, selectFaces, snapPoint,
  solveConstraints, triangulateWithHoles2D, wallThickness,
  type SemanticMesh, type SemanticObject, type Vec3,
} from './index';

function box(name: string, center: Vec3, size: Vec3, material: string | null = null): SemanticMesh {
  const [cx, cy, cz] = center, [hx, hy, hz] = [size[0] / 2, size[1] / 2, size[2] / 2];
  const x0 = cx - hx, x1 = cx + hx, y0 = cy - hy, y1 = cy + hy, z0 = cz - hz, z1 = cz + hz;
  const quads: [Vec3, Vec3, Vec3, Vec3][] = [
    [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]],
    [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]],
    [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]],
    [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]],
    [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]],
    [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]],
  ];
  const positions: number[] = [], indices: number[] = [], faceMaterials: (string | null)[] = [];
  for (const [a, b, c, d] of quads) {
    const base = positions.length / 3;
    positions.push(...a, ...b, ...c, ...d);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    faceMaterials.push(material, material);
  }
  return { name, positions, indices, faceMaterials };
}
const obj = (mesh: SemanticMesh, position?: Vec3): SemanticObject =>
  ({ id: mesh.name, name: mesh.name, mesh, position });
const code = (fn: () => unknown): string => {
  try { fn(); return ''; } catch (e) { return (e as SemanticError).code ?? String(e); }
};

// --- selection ---------------------------------------------------------------
test('select by name glob, material, normal, area, region — with funnel', () => {
  const objects = [obj(box('panel-a', [0, 0, 0], [2, 1, 0.1], 'oak')),
                   obj(box('panel-b', [3, 0, 0], [2, 1, 0.1], 'pine'))];
  expect(selectFaces(objects, { namePattern: 'panel-*' }).totals.selectedFaces).toBe(24);
  expect(selectFaces(objects, { namePattern: 'PANEL-A' }).totals.selectedFaces).toBe(12);
  expect(selectFaces(objects, { materials: ['oak'] }).totals.selectedFaces).toBe(12);
  const front = selectFaces(objects, { normal: { direction: [0, 0, 1], maxAngleDeg: 1 } });
  expect(front.totals.selectedFaces).toBe(4); // +z quad of each panel
  expect(front.funnel.map((f) => f.criterion)).toEqual(['name', 'normal']);
  const big = selectFaces(objects, { area: { min: 0.9 } });
  expect(big.totals.selectedFaces).toBe(8); // 2x1 faces: 4 per panel
  const region = selectFaces(objects, { region: { type: 'sphere', center: [0, 0, 0], radius: 0.6 } });
  expect(region.objects[0]!.selectedFaces).toBeGreaterThan(0);
  expect(region.objects[1]!.selectedFaces).toBe(0);
  const half = selectFaces(objects, { region: { type: 'halfspace', point: [1.5, 0, 0], normal: [1, 0, 0] } });
  expect(half.objects[1]!.selectedFaces).toBe(12);
  const cyl = selectFaces(objects, { region: { type: 'cylinder', point: [0, -1, 0], axis: [0, 1, 0], radius: 0.4, height: 2 } });
  expect(cyl.totals.selectedFaces).toBeGreaterThan(0);
  const inverted = selectFaces(objects, { materials: ['oak'], invert: true });
  expect(inverted.totals.selectedFaces).toBe(12);
  const noMatch = selectFaces(objects, { namePattern: 'zzz*' });
  expect(noMatch.totals.selectedFaces).toBe(0);
  expect(noMatch.warnings[0]).toContain('matched no object');
});

test('select largest component and truncation accounting', () => {
  const two = box('a', [0, 0, 0], [1, 1, 1]);
  const other = box('b', [5, 0, 0], [0.5, 0.5, 0.5]);
  const merged: SemanticMesh = {
    name: 'merged',
    positions: [...two.positions, ...other.positions],
    indices: [...two.indices, ...other.indices.map((i) => i + two.positions.length / 3)],
  };
  // Both components have 12 faces: tie keeps both, with a warning.
  const tied = selectFaces([obj(merged)], { component: 'largest' });
  expect(tied.totals.selectedFaces).toBe(24);
  expect(tied.warnings.join(' ')).toContain('tied');
  const capped = selectFaces([obj(merged)], { maxReturn: 5 });
  expect(capped.objects[0]!.faceIndices.length).toBe(5);
  expect(capped.objects[0]!.truncated).toBe(true);
  expect(capped.objects[0]!.selectedFaces).toBe(24);
});

// --- alignment / snapping / constraints ---------------------------------------
test('align and distribute produce exact translations', () => {
  const objects = [obj(box('a', [0, 0, 0], [1, 1, 1])), obj(box('b', [2, 0.3, 0], [1, 2, 1])),
                   obj(box('c', [5, -0.2, 0], [1, 1, 1]))];
  const aligned = alignObjects(objects, { axis: 'y', mode: 'min', reference: 'a' });
  expect(aligned.moves.find((m) => m.id === 'b')!.translation[1]).toBeCloseTo(0.2, 12);
  expect(aligned.moves.find((m) => m.id === 'a')!.translation).toEqual([0, 0, 0]);
  const dist = distributeObjects(objects, 'x');
  expect(dist.spacing).toBeCloseTo(2.5, 12);
  expect(dist.moves.find((m) => m.id === 'b')!.translation[0]).toBeCloseTo(0.5, 12);
});

test('snap to grid, vertex, edge and face; maxDistance respected', () => {
  const objects = [obj(box('cube', [0, 0, 0], [1, 1, 1]))];
  const grid = snapPoint([0.13, 0.24, 0], [], { modes: ['grid'], gridSize: 0.1 });
  expect(grid.snapped).toEqual([0.1, 0.2, 0]);
  const vertex = snapPoint([0.52, 0.51, 0.49], objects, { modes: ['vertex'] });
  expect(vertex.snappedTo.kind).toBe('vertex');
  expect(vertex.snapped).toEqual([0.5, 0.5, 0.5]);
  const face = snapPoint([0, 0, 0.9], objects, { modes: ['face'], maxDistance: 1 });
  expect(face.snapped).toEqual([0, 0, 0.5]);
  const edge = snapPoint([0.6, 0.1, 0.6], objects, { modes: ['edge'], maxDistance: 1 });
  expect(edge.snapped[0]).toBeCloseTo(0.5, 9);
  expect(edge.snapped[2]).toBeCloseTo(0.5, 9);
  const none = snapPoint([5, 5, 5], objects, { modes: ['vertex'], maxDistance: 0.1 });
  expect(none.snappedTo.kind).toBe('none');
  expect(none.snapped).toEqual([5, 5, 5]);
  const axisOnly = snapPoint([0.13, 0.24, 0], [], { modes: ['grid'], gridSize: 0.1, axes: ['x'] });
  expect(axisOnly.snapped).toEqual([0.1, 0.24, 0]);
});

test('constraints check exactly and solver converges / reports conflicts', () => {
  const objects = [obj(box('a', [0, 0, 0], [1, 1, 1])), obj(box('b', [1.4, 0.2, 0], [1, 1, 1]))];
  const checked = checkConstraints(objects, [
    { type: 'minClearance', a: 'a', b: 'b', distance: 0.5 },
    { type: 'aligned', objects: ['a', 'b'], axis: 'y', mode: 'min' },
    { type: 'parallel', a: 'a', b: 'b' },
    { type: 'inside', object: 'b', region: { min: [-2, -2, -2], max: [2, 2, 2] } },
  ]);
  expect(checked[0]!.satisfied).toBe(false);
  expect(checked[0]!.measured).toBeCloseTo(0.4, 9);
  expect(checked[1]!.satisfied).toBe(false);
  expect(checked[2]!.satisfied).toBe(true);
  expect(checked[3]!.satisfied).toBe(true);

  const solved = solveConstraints(objects, [
    { type: 'minClearance', a: 'a', b: 'b', distance: 0.5 },
    { type: 'aligned', objects: ['a', 'b'], axis: 'y', mode: 'min' },
  ], { movable: ['b'] });
  expect(solved.converged).toBe(true);
  expect(solved.translations.find((t) => t.id === 'a')!.translation).toEqual([0, 0, 0]);

  // Impossible: b must be inside a small box and 5 m from a.
  const conflict = solveConstraints(objects, [
    { type: 'inside', object: 'b', region: { min: [0.9, -0.6, -0.6], max: [2.1, 0.8, 0.6] } },
    { type: 'centroidDistance', a: 'a', b: 'b', distance: 5 },
  ], { movable: ['b'], maxIterations: 20 });
  expect(conflict.converged).toBe(false);
  expect(conflict.unsolved.length).toBeGreaterThan(0);
});

// --- thickness / clearance ------------------------------------------------------
test('wall thickness: plate, thin detection, open shell honesty', () => {
  const plate = box('plate', [0, 0, 0], [1, 1, 0.02], 'steel');
  const report = wallThickness(plate, { thinThreshold: 0.05 });
  expect(report.thickness.min).toBeCloseTo(0.02, 9);
  expect(report.areaWeighted.median).toBeCloseTo(0.02, 9);
  expect(report.thinFaceCount).toBeGreaterThan(0);
  expect(report.byMaterial['steel']!.measured).toBe(report.measured);
  // Open shell: single quad — inward ray escapes.
  const quad: SemanticMesh = { name: 'quad', positions: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], indices: [0, 1, 2, 0, 2, 3] };
  const open = wallThickness(quad);
  expect(open.measured).toBe(0);
  expect(open.noHit).toBe(2);
  expect(open.warnings.join(' ')).toContain('escaped');
});

test('clearance: exact distance, intersection, threshold band, matrix', () => {
  const a = box('a', [0, 0, 0], [1, 1, 1]);
  const b = box('b', [1.3, 0, 0], [1, 1, 1]);
  const c = box('c', [0.4, 0, 0], [1, 1, 1]);
  const gap = clearanceBetween(a, b, { threshold: 0.5 });
  expect(gap.distance).toBeCloseTo(0.3, 9);
  expect(gap.intersecting).toBe(false);
  expect(gap.closePairs!).toBeGreaterThan(0);
  const hit = clearanceBetween(a, c);
  expect(hit.intersecting).toBe(true);
  expect(hit.distance).toBe(0);
  expect(hit.intersectingPairs).toBeGreaterThan(0);
  const matrix = clearanceMatrix([a, b, c]);
  expect(matrix.pairs.length).toBe(3);
  expect(matrix.anyIntersecting).toBe(true);
  expect(matrix.closest!.distance).toBe(0);
});

// --- holes ----------------------------------------------------------------------
test('hole reconstruction: concave loop beats centroid fan, watertight after', () => {
  // Cube missing its top two triangles -> square hole.
  const cube = box('cube', [0, 0, 0], [1, 1, 1], 'mat');
  const damaged: SemanticMesh = {
    name: 'damaged', positions: cube.positions,
    indices: cube.indices.slice(0, 30), faceMaterials: cube.faceMaterials!.slice(0, 10),
  };
  expect(boundaryLoops(damaged).length).toBe(1);
  const filled = fillHoles(damaged);
  expect(filled.filled).toBe(1);
  expect(filled.watertightAfter).toBe(true);
  expect(filled.holes[0]!.fillArea).toBeCloseTo(1, 9);

  // Concave L-shaped loop: min-area DP area must equal true L area (3),
  // a centroid fan would overfill.
  const loop: Vec3[] = [[0, 0, 0], [2, 0, 0], [2, 1, 0], [1, 1, 0], [1, 2, 0], [0, 2, 0]];
  const tris = minAreaTriangulation(loop);
  const area = tris.reduce((s, [x, y, z]) => {
    const a = loop[x]!, b = loop[y]!, c = loop[z]!;
    return s + Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
  }, 0);
  expect(area).toBeCloseTo(3, 9);
  expect(earClip2D(loop.map(([x, y]) => [x, y] as [number, number])).length).toBe(4);

  // Mixed-material loop is skipped unless caller picks a material.
  const mixed: SemanticMesh = { ...damaged, faceMaterials: damaged.faceMaterials!.map((_, i) => (i % 2 ? 'x' : 'y')) };
  // Top hole touches side faces of both materials in this construction only
  // if adjacent faces differ; force by checking the skip path via options:
  const refused = fillHoles(mixed, { maxEdges: 3 });
  expect(refused.skipped).toBe(1);
  expect(refused.holes[0]!.reason).toContain('maxEdges');
});

test('triangulateWithHoles2D: annulus and multi-hole areas exact', () => {
  const circ = (r: number, n: number, c: [number, number] = [0, 0]): [number, number][] =>
    Array.from({ length: n }, (_, i) => {
      const a = (i / n) * Math.PI * 2;
      return [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)];
    });
  const area = (pts: [number, number][], tris: [number, number, number][]) =>
    tris.reduce((s, [a, b, c]) => s + Math.abs(
      (pts[b]![0] - pts[a]![0]) * (pts[c]![1] - pts[a]![1]) -
      (pts[b]![1] - pts[a]![1]) * (pts[c]![0] - pts[a]![0])) / 2, 0);
  const annulus = triangulateWithHoles2D(circ(1, 64), [circ(0.4, 32)]);
  expect(annulus.triangles.length).toBe(annulus.points.length - 2);
  expect(area(annulus.points, annulus.triangles)).toBeCloseTo(Math.PI * (1 - 0.16), 2);
  const square = triangulateWithHoles2D(
    [[0, 0], [4, 0], [4, 4], [0, 4]],
    [[[0.5, 0.5], [1.5, 0.5], [1.5, 1.5], [0.5, 1.5]],
     [[2.5, 2.5], [3.5, 2.5], [3.5, 3.5], [2.5, 3.5]]]);
  expect(area(square.points, square.triangles)).toBeCloseTo(14, 9);
});

// --- UV ---------------------------------------------------------------------------
test('UV projections: planar/box/cylindrical/spherical + seam reports', () => {
  const cube = box('cube', [0, 0, 0], [1, 1, 1]);
  const planar = generateUvs(cube, { projection: 'planar', axis: [0, 0, 1] });
  expect(planar.mesh.uvs.length).toBe(planar.mesh.positions.length / 3 * 2);
  expect(planar.seamReport.uvBounds.max[0]).toBeCloseTo(1, 9);
  expect(planar.seamReport.mirroredFaces).toBe(2); // back face
  const boxed = generateUvs(cube, { projection: 'box' });
  expect(Object.keys(boxed.seamReport.regionFaces).length).toBe(6);
  expect(boxed.seamReport.seamEdges).toBe(12); // every cube edge is a seam
  expect(boxed.seamReport.splitVertices).toBeGreaterThan(0);
  expect(boxed.seamReport.degenerateUvFaces).toBe(0);

  // Open cylinder tube.
  const tube = (() => {
    const positions: number[] = [], indices: number[] = [];
    const segs = 32;
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      positions.push(Math.cos(a), 0, Math.sin(a), Math.cos(a), 2, Math.sin(a));
    }
    for (let i = 0; i < segs; i++) {
      const a = i * 2;
      indices.push(a, a + 2, a + 3, a, a + 3, a + 1);
    }
    return { name: 'tube', positions, indices } as SemanticMesh;
  })();
  const cyl = generateUvs(tube, { projection: 'cylindrical', axis: [0, 1, 0] });
  expect(cyl.seamReport.degenerateUvFaces).toBe(0);
  expect(cyl.seamReport.uvBounds.max[0]).toBeCloseTo(1, 6);

  const sphere = (() => {
    const positions: number[] = [], indices: number[] = [];
    const lat = 16, lon = 32;
    for (let i = 0; i <= lat; i++) {
      const phi = (i / lat) * Math.PI;
      for (let j = 0; j <= lon; j++) {
        const theta = (j / lon) * Math.PI * 2;
        positions.push(Math.sin(phi) * Math.cos(theta), Math.cos(phi), Math.sin(phi) * Math.sin(theta));
      }
    }
    for (let i = 0; i < lat; i++) for (let j = 0; j < lon; j++) {
      const a = i * (lon + 1) + j, b = a + lon + 1;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
    return { name: 'sphere', positions, indices } as SemanticMesh;
  })();
  const sph = generateUvs(sphere, { projection: 'spherical' });
  expect(sph.seamReport.regionFaces['spherical']).toBe(sphere.indices.length / 3);
  expect(sph.seamReport.areaDistortion.median!).toBeGreaterThan(0);
  const world = generateUvs(cube, { projection: 'planar', axis: [0, 0, 1], scaleMode: 'world', uvScale: 2 });
  expect(world.seamReport.uvBounds.max[0] - world.seamReport.uvBounds.min[0]).toBeCloseTo(2, 9);
});

// --- examples as regression fixtures ------------------------------------------------
test('architectural window example: selection, thickness, clearance, UV', () => {
  const w = architecturalWindow();
  expect(w.objects.map((o) => o.id)).toEqual(['wall', 'frame', 'mullion', 'sill', 'glass']);
  for (const o of w.objects) expect(boundaryLoops(o.mesh).length).toBe(0);
  expect(selectFaces(w.objects, { materials: ['glass'] }).totals.selectedFaces).toBe(12);
  expect(selectFaces(w.objects, { namePattern: 'wall', normal: { direction: [0, 0, 1], maxAngleDeg: 1 } })
    .objects[0]!.selectedFaces).toBe(8);
  const glass = w.objects.find((o) => o.id === 'glass')!;
  const frame = w.objects.find((o) => o.id === 'frame')!;
  expect(wallThickness(glass.mesh).thickness.min).toBeCloseTo(0.006, 9);
  expect(clearanceBetween(glass.mesh, frame.mesh).distance).toBeCloseTo(0.005, 6);
  const wall = w.objects[0]!;
  expect(wallThickness(wall.mesh).thickness.min).toBeCloseTo(0.2, 9);
  const uv = generateUvs(wall.mesh, { projection: 'box' });
  expect(uv.seamReport.regionFaces['+z']).toBe(8);
  // Glass must sit inside the opening region and clear the frame by >= 3 mm.
  const checked = checkConstraints(w.objects, [
    { type: 'minClearance', a: 'glass', b: 'frame', distance: 0.003 },
    { type: 'inside', object: 'glass', region: { min: [0.9, 0.9, -0.1], max: [2.1, 2.1, 0.1] } },
  ]);
  expect(checked.every((c) => c.satisfied)).toBe(true);
});

test('mechanical flange example: watertight, thickness, bolt clearance, holes', () => {
  const f = mechanicalFlange();
  for (const o of f.objects) expect(boundaryLoops(o.mesh).length).toBe(0);
  const flange = f.objects[0]!, bolt = f.objects[2]!;
  const thickness = wallThickness(flange.mesh);
  expect(thickness.areaWeighted.median).toBeCloseTo(0.024, 9);
  const clearance = clearanceBetween(bolt.mesh, flange.mesh);
  expect(clearance.intersecting).toBe(false);
  expect(clearance.distance).toBeGreaterThan(0.0008);
  expect(clearance.distance).toBeLessThan(0.0011); // ~1 mm radial, polygonised
  // Damage: drop 30 cap faces, reconstruct to watertight.
  const damaged: SemanticMesh = {
    name: 'flange-damaged', positions: flange.mesh.positions,
    indices: flange.mesh.indices.slice(90),
    faceMaterials: flange.mesh.faceMaterials!.slice(30),
  };
  const filled = fillHoles(damaged);
  expect(filled.filled).toBeGreaterThan(0);
  expect(filled.watertightAfter).toBe(true);
  const cyl = generateUvs(flange.mesh, { projection: 'cylindrical' });
  expect(cyl.seamReport.seamEdges).toBeGreaterThan(0);
  expect(selectFaces(f.objects, { materials: ['zinc'] }).totals.selectedFaces)
    .toBe(bolt.mesh.indices.length / 3);
});

// --- malformed / edge -----------------------------------------------------------------
test('malformed input is rejected with stable codes, never guessed', () => {
  const good = box('a', [0, 0, 0], [1, 1, 1]);
  expect(code(() => selectFaces([], {}))).toBe('invalid_arguments');
  expect(code(() => selectFaces([obj({ name: 'x', positions: [0, 0, NaN, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2] })], {})))
    .toBe('invalid_mesh');
  expect(code(() => wallThickness({ name: 'x', positions: good.positions, indices: [0, 1, 999] })))
    .toBe('invalid_mesh');
  expect(code(() => clearanceBetween(good, { name: 'x', positions: [0, 0], indices: [0, 1, 2] })))
    .toBe('invalid_mesh');
  expect(code(() => selectFaces([obj(good)], { normal: { direction: [0, 0, 0], maxAngleDeg: 10 } })))
    .toBe('invalid_arguments');
  expect(code(() => selectFaces([obj(good)], { area: { min: 2, max: 1 } }))).toBe('invalid_arguments');
  expect(code(() => selectFaces([obj(good), obj(good)], {}))).toBe('invalid_arguments'); // duplicate id
  expect(code(() => snapPoint([0, 0] as never, [], {}))).toBe('invalid_arguments');
  expect(code(() => snapPoint([0, 0, 0], [], { gridSize: 0 }))).toBe('invalid_arguments');
  expect(code(() => generateUvs(good, { projection: 'nope' as never }))).toBe('invalid_arguments');
  expect(code(() => checkConstraints([obj(good)], [{ type: 'minClearance', a: 'a', b: 'ghost', distance: 1 }])))
    .toBe('not_found');
  expect(code(() => fillHoles({ name: 'x', positions: [0, 0, 0], indices: [0, 0, 0] }))).toBe('invalid_mesh');
  // Degenerate-only mesh: thickness reports zero measured, no crash.
  const degenerate: SemanticMesh = { name: 'deg', positions: [0, 0, 0, 1, 0, 0, 2, 0, 0], indices: [0, 1, 2] };
  const report = wallThickness(degenerate);
  expect(report.measured).toBe(0);
  expect(report.degenerateFaces).toBe(1);
  // Inputs are never mutated.
  const before = JSON.stringify(good);
  fillHoles(good); generateUvs(good, { projection: 'box' }); wallThickness(good);
  expect(JSON.stringify(good)).toBe(before);
});

test('edge paths: refine fill, perpendicular, maxClearance solve, box region', () => {
  const cube = box('cube', [0, 0, 0], [2, 2, 2], 'mat');
  const damaged: SemanticMesh = {
    name: 'damaged', positions: cube.positions,
    indices: cube.indices.slice(0, 30), faceMaterials: cube.faceMaterials!.slice(0, 10),
  };
  const refined = fillHoles(damaged, { refine: true });
  expect(refined.watertightAfter).toBe(true);
  expect(refined.holes[0]!.addedVertices).toBeGreaterThan(0);

  const objects = [obj(box('a', [0, 0, 0], [2, 0.1, 1])), obj(box('b', [3, 0, 0], [0.1, 2, 1]))];
  const checked = checkConstraints(objects, [
    { type: 'perpendicular', a: 'a', b: 'b', toleranceDeg: 1 },
    { type: 'nonIntersecting', a: 'a', b: 'b' },
  ]);
  expect(checked[0]!.satisfied).toBe(true);
  expect(checked[1]!.satisfied).toBe(true);
  const solved = solveConstraints(objects, [
    { type: 'maxClearance', a: 'a', b: 'b', distance: 0.5 },
  ], { movable: ['b'] });
  expect(solved.converged).toBe(true);

  const boxed = selectFaces(objects, { region: { type: 'box', min: [-2, -1, -1], max: [1.1, 1, 1] } });
  expect(boxed.objects[0]!.selectedFaces).toBe(12);
  expect(boxed.objects[1]!.selectedFaces).toBe(0);
});

test('QA: semantic negative/inverted constraint validation', () => {
  const objects = [obj(box('a', [0, 0, 0], [1, 1, 1])), obj(box('b', [3, 0, 0], [1, 1, 1]))];
  // Inverted inside-region (min > max) rejected in check and solve paths.
  const inverted = { type: 'inside' as const, object: 'a', region: { min: [1, -1, -1] as Vec3, max: [-1, 1, 1] as Vec3 } };
  expect(code(() => checkConstraints(objects, [inverted]))).toBe('invalid_arguments');
  expect(code(() => solveConstraints(objects, [inverted]))).toBe('invalid_arguments');
  // Negative centroid distance / tolerance, same-object pair.
  expect(code(() => checkConstraints(objects,
    [{ type: 'centroidDistance', a: 'a', b: 'b', distance: -1 }]))).toBe('invalid_arguments');
  expect(code(() => checkConstraints(objects,
    [{ type: 'centroidDistance', a: 'a', b: 'b', distance: 3, tolerance: -0.1 }]))).toBe('invalid_arguments');
  expect(code(() => checkConstraints(objects,
    [{ type: 'centroidDistance', a: 'a', b: 'a', distance: 0 }]))).toBe('invalid_arguments');
  expect(checkConstraints(objects,
    [{ type: 'centroidDistance', a: 'a', b: 'b', distance: 3 }])[0]!.satisfied).toBe(true);
  // Bogus align mode in a constraint must not silently mean "center".
  expect(code(() => checkConstraints(objects,
    [{ type: 'aligned', objects: ['a', 'b'], axis: 'x', mode: 'bogus' as never }]))).toBe('invalid_arguments');
  // Negative/NaN dihedral weight and non-string fill material.
  const square: Vec3[] = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]];
  expect(code(() => minAreaTriangulation(square, -1))).toBe('invalid_arguments');
  expect(code(() => minAreaTriangulation(square, NaN))).toBe('invalid_arguments');
  expect(minAreaTriangulation(square, 0)).toHaveLength(2);
  expect(code(() => fillHoles(box('a', [0, 0, 0], [1, 1, 1]),
    { fillMaterial: 5 as never }))).toBe('invalid_arguments');
});
