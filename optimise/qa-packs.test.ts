/**
 * Alpha.5 RC: cont agent6 rendering/animation regression packs, adapted
 * to integrated paths (Lane C §5.6). Deterministic hashes, coverage
 * bounds, LOD monotonicity, animation sampling invariants.
 */
import { expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { renderItems, renderRaw } from './render';
import { displacedSphere, gear, lBracket, torus } from './fixtures';
import { generateLods } from './lod';
import { collisionName, generateCollision } from './collision';
import { sampleTrack, type Track } from '../animation/runtime';
import { blendShapes } from '../animation/authoring';

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex').slice(0, 16);

test('render pack: views distinct, coverage bounded, repeat identical', () => {
  const views = [{ yawDeg: 0, pitchDeg: 15 }, { yawDeg: 90, pitchDeg: 15 },
    { yawDeg: 45, pitchDeg: 60 }, { yawDeg: 180, pitchDeg: -20 }];
  for (const [name, mesh, color] of [
    ['gear', gear(), [210, 120, 50]], ['torus', torus('t', 48, 24), [60, 140, 220]],
    ['sphere', displacedSphere('s', 48, 32), [90, 200, 120]],
  ] as const) {
    const hashes = new Set<string>();
    for (const v of views) {
      const png = renderItems([{ mesh, color: color as never }], { width: 640, height: 480, ...v });
      hashes.add(sha(png));
      const raw = renderRaw([{ mesh, color: color as never }], { width: 160, height: 120, ...v });
      let nonBg = 0;
      for (let i = 0; i < raw.length; i += 4)
        if (raw[i] !== raw[0] || raw[i + 1] !== raw[1] || raw[i + 2] !== raw[2]) nonBg++;
      const coverage = nonBg / (160 * 120);
      expect(coverage, `${name} coverage`).toBeGreaterThan(0.02);
      expect(coverage, `${name} coverage`).toBeLessThan(0.95);
    }
    expect(hashes.size, `${name} distinct views`).toBe(views.length);
  }
  const a = renderItems([{ mesh: gear(), color: [1, 2, 3] }], { width: 320, height: 240, yawDeg: 33, pitchDeg: 22 });
  const b = renderItems([{ mesh: gear(), color: [1, 2, 3] }], { width: 320, height: 240, yawDeg: 33, pitchDeg: 22 });
  expect(sha(a)).toBe(sha(b));
}, 120_000);

test('animation pack: smoothstep, blendShapes, LOD monotonic, naming, containment', () => {
  const smooth: Track = { target: 'b', channel: 'rotation', interpolation: 'smooth',
    keys: [{ time: 0, value: [0, 0, 0] }, { time: 1, value: [1, 0, 0] }] };
  expect(sampleTrack(smooth, 0.25)[0]).toBeLessThan(0.25);
  expect(Math.abs(sampleTrack(smooth, 0.5)[0] - 0.5)).toBeLessThan(1e-9);
  let prev = -1;
  for (let i = 0; i <= 20; i++) {
    const v = sampleTrack(smooth, i / 20)[0];
    expect(v).toBeGreaterThanOrEqual(prev - 1e-12); prev = v;
  }
  expect(blendShapes([0, 0, 0, 1, 0, 0],
    [{ target: 'm', amount: 0.5, deltas: [{ vertex: 1, offset: [0, 2, 0] }] }]))
    .toEqual([0, 0, 0, 1, 1, 0]);
  const chain = generateLods(displacedSphere('s', 48, 32), { preset: 'balanced' } as never);
  const tris = chain.levels.map((l) => l.mesh.indices.length / 3);
  expect(tris.length).toBeGreaterThanOrEqual(3);
  expect(tris.every((v, i) => i === 0 || v < tris[i - 1]!)).toBe(true);
  expect(() => generateLods(displacedSphere('s', 16, 10), { ratios: [1.5] } as never)).toThrow();
  expect(collisionName('crate', 'convex')).toBe('crate-convcolonly');
  expect(collisionName('crate', 'aabb')).toBe('crate-colonly');
  const col = generateCollision(lBracket(), {});
  expect(col.shapes.length).toBeGreaterThan(0);
  expect(col.shapes.every((s) => s.maxVertexOutside < 1e-6)).toBe(true);
}, 120_000);
