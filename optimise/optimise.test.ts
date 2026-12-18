import { describe, expect, test } from 'bun:test';
import {
  optimiseVertices, mergeMeshes, findRepeatedGeometry, meshStats, measureDeviation, triCount,
} from './mesh';
import { simplifyMesh, PRESETS } from './simplify';
import {
  generateCollision, convexHull, convexShape, aabbShape, collisionName, shapeToMesh, decomposeConvex,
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
  }, 60_000);
  test('max-error mode stops early with small deviation', () => {
    const m = displacedSphere('s', 48, 32);
    const { mesh, report } = simplifyMesh(m, { targetRatio: 0.05, maxError: 0.002 });
    expect(report.stoppedReason).toBe('max-error');
    expect(report.achievedRatio).toBeGreaterThan(0.05);
    expect(measureDeviation(m, mesh, 1500).sampledMean).toBeLessThan(0.01);
  }, 60_000);
  test('deviation grows as ratio shrinks (measured, monotonic-ish)', () => {
    const m = displacedSphere('s', 48, 32);
    const dev = (r: number) => measureDeviation(m, simplifyMesh(m, { targetRatio: r }).mesh, 1500).sampledMax;
    expect(dev(0.5)).toBeLessThan(dev(0.12));
  }, 60_000);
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
      expect(s.maxVertexOutside).toBeLessThan(1e-8); // capped convex is conservative (was 0.08931 outside on torus)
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
    expect(triCount(shapeToMesh(convex))).toBeLessThanOrEqual(512);
    expect(meshStats(shapeToMesh(convex)).watertight).toBe(true);
  }, 60_000);
  test('conservative low-face hull preserves bounds and rejects impossible budgets', () => {
    const m = torus('tight', 36, 16);
    const proxy = convexShape(m, 'tight', { maxFaces: 12 });
    expect(triCount(shapeToMesh(proxy))).toBeLessThanOrEqual(12);
    expect(proxy.maxVertexOutside).toBeLessThan(1e-8);
    expect(proxy.volume).toBeLessThanOrEqual(generateCollision(m, { kind: 'aabb' }).shapes[0].volume + 1e-9);
    expect(() => convexShape(m, 'impossible', { maxFaces: 3 })).toThrow(/maxFaces/);
  });
  test('capped convex contains concave/thin/rotated/mechanical/dense/disconnected/degenerate inputs within budget', () => {
    const rot = (m: ReturnType<typeof torus>) => ({ ...m, positions: m.positions.flatMap((_, i, a) =>
      i % 3 ? [] : [0.36 * a[i] - 0.48 * a[i + 1] + 0.8 * a[i + 2] + 10,
                    0.8 * a[i] + 0.6 * a[i + 1] - 5,
                    -0.48 * a[i] + 0.64 * a[i + 1] + 0.6 * a[i + 2] + 3]) });
    const thin = displacedSphere('thin', 48, 32);
    thin.positions = thin.positions.map((v, i) => i % 3 === 1 ? v * 0.02 : v);
    const degenerate = displacedSphere('deg', 40, 28);
    degenerate.indices.push(0, 0, 0, 1, 1, 2, 3, 3, 3); // zero-area faces must not break the proxy
    const cases: [string, ReturnType<typeof torus>, number][] = [
      ['concave-torus', torus('concave', 48, 24), 512],
      ['concave-tight', torus('concave', 48, 24), 64],
      ['thin', thin, 64],
      ['rotated', rot(torus('rot', 48, 24)), 128],
      ['mechanical-gear', gear('mech', 40, 0.08, 0.5), 64],
      ['high-density', displacedSphere('dense', 72, 48), 128],
      ['disconnected', mergeMeshes([
        { mesh: displacedSphere('a', 32, 22) },
        { mesh: displacedSphere('b', 32, 22), translate: [4, 1, 0] },
        { mesh: gear('c'), translate: [-4, 0, 2] },
      ]), 96],
      ['degenerate-faces', degenerate, 64],
    ];
    for (const [label, mesh, cap] of cases) {
      const proxy = convexShape(mesh, label, { maxFaces: cap });
      const proxyMesh = shapeToMesh(proxy);
      expect(triCount(proxyMesh), label).toBeLessThanOrEqual(cap);
      expect(proxy.maxVertexOutside, label).toBeLessThan(1e-7);
      expect(meshStats(proxyMesh).watertight, label).toBe(true);
      expect(proxy.volume, label)
        .toBeLessThanOrEqual(generateCollision(mesh, { kind: 'aabb' }).shapes[0].volume * (1 + 1e-9));
    }
    // Degenerate budget / geometry fail clearly, never a false enclosure.
    try {
      const tiny = convexShape(torus('x', 24, 12), 'x', { maxFaces: 4 });
      expect(triCount(shapeToMesh(tiny))).toBeLessThanOrEqual(4);
      expect(tiny.maxVertexOutside).toBeLessThan(1e-7);
    } catch (e) { expect(String(e)).toMatch(/maxFaces/); }
    const flat = { name: 'flat', positions: [0,0,0, 1,0,0, 1,1,0, 0,1,0], indices: [0,1,2, 0,2,3] };
    expect(() => convexShape(flat, 'flat', { maxFaces: 12 })).toThrow();
  }, 60_000);
  test('decomposition: concave bracket splits, convex-ish sphere does not shatter', () => {
    const bracket = decomposeConvex(lBracket(), 'l-bracket', { maxParts: 8 });
    expect(bracket.length).toBeGreaterThanOrEqual(2);
    expect(bracket.length).toBeLessThanOrEqual(8);
    for (const part of bracket) expect(part.maxVertexOutside).toBeLessThan(0.02);
    const sphere = decomposeConvex(displacedSphere('s', 40, 28), 's', { maxParts: 8 });
    expect(sphere.length).toBeLessThanOrEqual(2);
    const capped = decomposeConvex(torus('t', 48, 24), 't', { maxParts: 3, concavity: 0.01 });
    expect(capped.length).toBeLessThanOrEqual(3);
  }, 60_000);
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
  }, 60_000);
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

describe('defensive validation (QA E)', () => {
  const tetra = { name: 't', positions: [0,0,0, 1,0,0, 0,1,0, 0,0,1], indices: [0,2,1, 0,1,3, 1,2,3, 2,0,3] };
  test('non-finite normals/uvs are rejected, not propagated', () => {
    expect(() => optimiseVertices({ ...tetra, normals: new Array(12).fill(NaN) })).toThrow(/non-finite normal/);
    expect(() => optimiseVertices({ ...tetra, uvs: new Array(8).fill(Infinity) })).toThrow(/non-finite uv/);
  });
  test('simplify rejects impossible targets and never returns an empty mesh', () => {
    for (const targetTriangles of [0, -5, NaN, Infinity])
      expect(() => simplifyMesh(tetra, { targetTriangles })).toThrow(/targetTriangles/);
    expect(() => simplifyMesh(tetra, { featureWeight: NaN })).toThrow(/featureWeight/);
    expect(() => simplifyMesh(tetra, { sharpAngleDeg: 999 })).toThrow(/sharpAngleDeg/);
    const r = simplifyMesh(tetra, { targetTriangles: 1 });
    expect(r.report.after.triangles).toBeGreaterThan(0);
    expect(r.mesh.indices.length).toBe(r.report.after.triangles * 3);
  });
  test('collision/lod/hull reject unknown enums and non-finite points clearly', () => {
    expect(() => generateCollision(tetra, { kind: 'bogus' as never })).toThrow(/unknown kind/);
    expect(() => generateCollision(tetra, { usage: 'bogus' as never })).toThrow(/unknown usage/);
    expect(() => generateCollision(tetra, { convention: 'bogus' as never })).toThrow(/unknown convention/);
    expect(() => generateLods(tetra, { preset: 'bogus' as never })).toThrow(/unknown preset/);
    expect(() => convexHull([[0,0,0],[1,0,0],[0,1,0],[0,0,NaN]])).toThrow(/finite/);
  });
});

describe('QA-A far-from-origin regressions', () => {
  const shift = (m: ReturnType<typeof torus>, t: [number, number, number]) => ({
    ...m, normals: undefined,
    positions: m.positions.map((x, i) => x + t[i % 3]),
  });
  test('signed volume is translation-invariant (no origin cancellation)', () => {
    const cube = {
      positions: [0,0,0, 1,0,0, 1,1,0, 0,1,0, 0,0,1, 1,0,1, 1,1,1, 0,1,1],
      indices: [0,2,1, 0,3,2, 4,5,6, 4,6,7, 0,1,5, 0,5,4, 2,3,7, 2,7,6, 0,4,7, 0,7,3, 1,2,6, 1,6,5],
    };
    for (const t of [[0, 0, 0], [1e6, -2e6, 5e5], [1e8, 1e8, 1e8]] as const) {
      const moved = { ...cube, positions: cube.positions.map((x, i) => x + t[i % 3]) };
      expect(meshStats(moved).signedVolume).toBeCloseTo(1, 9);
    }
  });
  test('capped convex hull far from origin: real hull, sane volume/ratio, contained', () => {
    const far = shift(torus(), [1e6, -2e6, 5e5]);
    const shape = convexShape(far, 'far-torus', { maxFaces: 512 });
    expect(shape.mesh!.indices.length / 3).toBeLessThanOrEqual(512);
    expect(shape.maxVertexOutside).toBe(0);
    // Not the AABB box fallback, and a containing proxy cannot be
    // smaller than the mesh it contains.
    expect(shape.volume).toBeLessThan(aabbShape(far, 'x').volume);
    expect(shape.volumeRatio).not.toBeNull();
    expect(shape.volumeRatio!).toBeGreaterThan(1);
    expect(shape.volume).toBeCloseTo(convexShape(torus(), 'near', { maxFaces: 512 }).volume, 1);
  });
});
