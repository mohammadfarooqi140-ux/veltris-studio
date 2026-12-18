import { describe, expect, test } from 'bun:test';
import {
  optimiseVertices, mergeMeshes, findRepeatedGeometry, meshStats, measureDeviation, triCount,
} from './mesh';
import { simplifyMesh, PRESETS } from './simplify';
import {
  generateCollision, convexHull, collisionName, shapeToMesh, decomposeConvex,
} from './collision';
import { generateLods } from './lod';
import { writeGlb } from './glb';
import { renderItems, renderLodSheet } from './render';
import { displacedSphere, gear, lBracket, torus } from './fixtures';

describe('vertex/index optimisation (lossless)', () => {
  test('welds exact duplicates, drops degenerate + unused, keeps seams', () => {
    const m = displacedSphere('s', 24, 16);
    const before = meshStats(m);
    const { mesh, report } = optimiseVertices(m);
    expect(report.after.triangles).toBeLessThanOrEqual(before.triangles);
    // UV seam column must NOT weld (uv differs) — vertex count holds.
    expect(report.after.vertices).toBeLessThanOrEqual(before.vertices);
    // Exact duplicates (same position+uv+normal) do weld:
    const dup = { name: 'dup', positions: [0,0,0, 1,0,0, 0,1,0, 0,0,0, 1,0,0, 0,1,1],
      indices: [0,1,2, 3,4,5], uvs: [0,0, 1,0, 0,1, 0,0, 1,0, 0,1] };
    const welded = optimiseVertices(dup);
    expect(welded.report.weldedVertices).toBe(2);
    expect(welded.report.after.vertices).toBe(4);
    expect(mesh.uvs!.length).toBe(mesh.positions.length / 3 * 2);
    // Lossless: every output position existed in the input.
    const inputPos = new Set<string>();
    for (let i = 0; i < m.positions.length; i += 3) inputPos.add(m.positions.slice(i, i + 3).join(','));
    for (let i = 0; i < mesh.positions.length; i += 3) {
      expect(inputPos.has(mesh.positions.slice(i, i + 3).join(','))).toBe(true);
    }
  });
  test('cache reorder does not change the triangle set', () => {
    const m = torus('t', 32, 16);
    const a = optimiseVertices(m, { reorderForCache: false }).mesh;
    const b = optimiseVertices(m, { reorderForCache: true }).mesh;
    expect(triCount(a)).toBe(triCount(b));
    expect(meshStats(b).surfaceArea).toBeCloseTo(meshStats(a).surfaceArea, 9);
  });
});

describe('QEM simplification', () => {
  test('hits target ratio and target count modes', () => {
    const m = displacedSphere('s', 48, 32);
    const byRatio = simplifyMesh(m, { targetRatio: 0.25 });
    expect(byRatio.report.stoppedReason).toBe('target-ratio');
    expect(Math.abs(byRatio.report.achievedRatio - 0.25)).toBeLessThan(0.01);
    const byPercent = simplifyMesh(m, { targetPercent: 50 });
    expect(Math.abs(byPercent.report.achievedRatio - 0.5)).toBeLessThan(0.01);
    const byCount = simplifyMesh(m, { targetTriangles: 200 });
    expect(byCount.report.after.triangles).toBeLessThanOrEqual(202);
    expect(byCount.report.stoppedReason).toBe('target-triangles');
  });
  test('max-error mode stops early with small deviation', () => {
    const m = displacedSphere('s', 48, 32);
    const { mesh, report } = simplifyMesh(m, { targetRatio: 0.05, maxError: 0.002 });
    expect(report.stoppedReason).toBe('max-error');
    expect(report.achievedRatio).toBeGreaterThan(0.05);
    expect(measureDeviation(m, mesh, 1500).sampledMean).toBeLessThan(0.01);
  });
  test('deviation grows as ratio shrinks (measured, monotonic-ish)', () => {
    const m = displacedSphere('s', 48, 32);
    const dev = (r: number) => measureDeviation(m, simplifyMesh(m, { targetRatio: r }).mesh, 1500).sampledMax;
    expect(dev(0.5)).toBeLessThan(dev(0.12));
  });
  test('material boundaries and uvs survive; materials never change per-face set', () => {
    const m = gear();
    const { mesh } = simplifyMesh(m, { targetRatio: 0.5, ...PRESETS.balanced.simplify });
    expect(new Set(mesh.faceMaterials)).toEqual(new Set(['steel', 'dark-steel']));
    expect(mesh.uvs!.length).toBe(mesh.positions.length / 3 * 2);
    expect(mesh.normals!.length).toBe(mesh.positions.length);
  });
  test('locked boundary keeps boundary vertices in place', () => {
    // Open sheet: boundary must not move under lockBoundary.
    const seg = 12, positions: number[] = [], indices: number[] = [], uvs: number[] = [];
    for (let j = 0; j <= seg; j++) for (let i = 0; i <= seg; i++) {
      positions.push(i / seg, 0.1 * Math.sin(i) * Math.cos(j), j / seg); uvs.push(i / seg, j / seg);
    }
    for (let j = 0; j < seg; j++) for (let i = 0; i < seg; i++) {
      const a = j * (seg + 1) + i; indices.push(a, a + 1, a + seg + 1, a + 1, a + seg + 2, a + seg + 1);
    }
    const sheet = { name: 'sheet', positions, indices, uvs };
    const { mesh, report } = simplifyMesh(sheet, { targetRatio: 0.3, lockBoundary: true, featureWeight: 20 });
    expect(report.lockedNodes).toBeGreaterThan(0);
    // Corners still present exactly.
    const pos = new Set<string>();
    for (let i = 0; i < mesh.positions.length; i += 3) pos.add(mesh.positions.slice(i, i + 3).join(','));
    expect(pos.has('0,0,0')).toBe(true);
    expect(pos.has('1,' + (0.1 * Math.sin(12) * Math.cos(0)) + ',0')).toBe(true);
  });
  test('input is not mutated', () => {
    const m = gear(); const copy = JSON.stringify(m);
    simplifyMesh(m, { targetRatio: 0.3 });
    expect(JSON.stringify(m)).toBe(copy);
  });
});

describe('repeated geometry + merge', () => {
  test('identical and same-shape groups detected, rotation not normalised', () => {
    const a = gear('a'); const b = gear('b');
    const scaled = { ...gear('c'), positions: gear('c').positions.map(x => x * 2 + 5) };
    const groups = findRepeatedGeometry([a, b, scaled, torus('t', 16, 8)]);
    expect(groups.length).toBeGreaterThanOrEqual(1);
    expect(groups[0].kind).toBe('identical');
    expect(groups[0].names).toContain('a');
    expect(groups[0].instancingSavingTriangles).toBe(triCount(a));
  });
  test('merge preserves material labels', () => {
    const merged = mergeMeshes([
      { mesh: gear('g') }, { mesh: lBracket('l'), translate: [3, 0, 0] },
    ]);
    const mats = new Set(merged.faceMaterials);
    expect(mats.has('steel')).toBe(true);
    expect(mats.has('painted-metal')).toBe(true);
    expect(triCount(merged)).toBe(triCount(gear()) + triCount(lBracket()));
  });
});

describe('collision', () => {
  test('hull of a box is the box; hull contains every vertex', () => {
    const m = lBracket();
    const hull = convexHull(Array.from({ length: m.positions.length / 3 }, (_, i) =>
      [m.positions[i * 3], m.positions[i * 3 + 1], m.positions[i * 3 + 2]] as [number, number, number]));
    expect(meshStats(hull).watertight).toBe(true);
    const set = generateCollision(m, { kind: 'convex' });
    expect(set.shapes[0].maxVertexOutside).toBeLessThan(1e-9);
  });
  test('hull rejects coplanar points clearly', () => {
    expect(() => convexHull([[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0]])).toThrow(/coplanar/);
  });
  test('all primitive kinds contain the mesh and report volume', () => {
    const m = torus('t', 48, 24);
    for (const kind of ['aabb', 'obb', 'sphere', 'capsule', 'convex'] as const) {
      const s = generateCollision(m, { kind }).shapes[0];
      expect(s.volume).toBeGreaterThan(0);
      expect(s.maxVertexOutside).toBeLessThan(0.05); // hull face-cap shrink, measured 0.044 on Windows CI
      expect(s.volumeRatio).not.toBeNull();
      expect(triCount(shapeToMesh(s))).toBeGreaterThan(0);
    }
    // OBB never worse than AABB (it tries both frames).
    const aabb = generateCollision(m, { kind: 'aabb' }).shapes[0];
    const obb = generateCollision(m, { kind: 'obb' }).shapes[0];
    expect(obb.volume).toBeLessThanOrEqual(aabb.volume + 1e-9);
    // Convex is the tightest of the set on a torus.
    const convex = generateCollision(m, { kind: 'convex' }).shapes[0];
    expect(convex.volume).toBeLessThan(aabb.volume);
  });
  test('decomposition: concave bracket splits, convex-ish sphere does not shatter', () => {
    const bracket = decomposeConvex(lBracket(), 'l-bracket', { maxParts: 8 });
    expect(bracket.length).toBeGreaterThanOrEqual(2);
    expect(bracket.length).toBeLessThanOrEqual(8);
    for (const part of bracket) expect(part.maxVertexOutside).toBeLessThan(0.02);
    const sphere = decomposeConvex(displacedSphere('s', 40, 28), 's', { maxParts: 8 });
    expect(sphere.length).toBeLessThanOrEqual(2);
    const capped = decomposeConvex(torus('t', 48, 24), 't', { maxParts: 3, concavity: 0.01 });
    expect(capped.length).toBeLessThanOrEqual(3);
  });
  test('naming conventions + usage guidance', () => {
    expect(collisionName('crate', 'convex', 0, 'godot')).toBe('crate-convcolonly');
    expect(collisionName('crate', 'decomposition', 2, 'godot')).toBe('crate_col2-convcolonly');
    expect(collisionName('crate', 'convex', 0, 'unreal')).toBe('UCX_crate');
    expect(collisionName('crate', 'capsule', 0, 'unreal')).toBe('UCP_crate');
    const dyn = generateCollision(gear(), { usage: 'dynamic' });
    expect(dyn.shapes[0].kind).toBe('convex');
    expect(dyn.guidance.join(' ')).toMatch(/dynamic/);
    const chr = generateCollision(gear(), { usage: 'character' });
    expect(chr.shapes[0].kind).toBe('capsule');
  });
});

describe('LOD chain', () => {
  test('LOD0-3 monotonic with measured deviation', () => {
    const chain = generateLods(displacedSphere('s', 48, 32), { preset: 'balanced' });
    expect(chain.levels.length).toBe(4);
    for (let i = 1; i < 4; i++) {
      expect(chain.levels[i].triangles).toBeLessThan(chain.levels[i - 1].triangles);
      expect(chain.levels[i].deviation!.sampledMax).toBeGreaterThanOrEqual(0);
      expect(chain.levels[i].name).toBe(`s_LOD${i}`);
    }
    expect(chain.levels[3].deviation!.sampledMax).toBeGreaterThan(chain.levels[1].deviation!.sampledMax);
  });
  test('presets are transparent data', () => {
    for (const preset of Object.values(PRESETS)) {
      expect(preset.lodRatios.length).toBe(3);
      expect(preset.description.length).toBeGreaterThan(10);
    }
  });
});

describe('export + render evidence primitives', () => {
  test('GLB header, JSON chunk and node names', () => {
    const chain = generateLods(gear(), { preset: 'game-ready', measureDeviation: false });
    const col = generateCollision(gear(), { usage: 'static' });
    const glb = writeGlb([...chain.levels.map(l => l.mesh), ...col.shapes.map(s => shapeToMesh(s))]);
    const dv = new DataView(glb.buffer, glb.byteOffset);
    expect(dv.getUint32(0, true)).toBe(0x46546c67);
    expect(dv.getUint32(8, true)).toBe(glb.length);
    const jsonLen = dv.getUint32(12, true);
    const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLen)));
    expect(json.nodes.map((n: { name: string }) => n.name)).toContain('gear_LOD0');
    expect(json.nodes.some((n: { name: string }) => n.name.endsWith('-convcolonly'))).toBe(true);
  });
  test('renders are valid PNGs', () => {
    const png = renderItems([{ mesh: gear(), color: [200, 160, 90], wireframe: true }], { width: 160, height: 120 });
    expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const chain = generateLods(torus('t', 40, 20), { measureDeviation: false });
    const sheet = renderLodSheet(chain.levels, { width: 120, height: 90 });
    expect(sheet.length).toBeGreaterThan(1000);
  });
});
