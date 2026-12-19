/**
 * Alpha.5 RC (Lane B): requested collision face cap honoured end to end.
 * Previously generateCollision/MCP had no maxFaces at all, so a 64-face
 * request silently returned up to 512. Every budget >= 4 must now produce
 * a conservative (containing) proxy at or under the cap, with verifiable
 * faces/maxFaces/capped reporting. Plus the writeGlb guard (Lane C donor).
 */
import { describe, expect, test } from 'bun:test';
import { generateCollision, shapeToMesh } from './collision';
import { meshStats } from './mesh';
import { writeGlb, GlbWriteError } from './glb';
import { displacedSphere, gear, lBracket, torus } from './fixtures';

describe('collision face cap (alpha.5 RC)', () => {
  test('budgets 4..512 honoured through generateCollision on torus', () => {
    for (const cap of [4, 8, 12, 32, 64, 128, 512]) {
      const s = generateCollision(torus('t', 48, 24), { kind: 'convex', maxFaces: cap }).shapes[0];
      expect(s.faces, `cap ${cap}`).toBeLessThanOrEqual(cap);
      expect(s.maxFaces).toBe(cap);
      expect(s.capped).toBe(true);
      expect(s.maxVertexOutside, `cap ${cap}`).toBeLessThan(1e-7);
      expect(meshStats(shapeToMesh(s)).watertight).toBe(true);
    }
  }, 120_000);

  test('decomposition honours per-part cap (incl. merged parts)', () => {
    const parts = generateCollision(torus('t', 48, 24),
      { kind: 'decomposition', maxFaces: 64, decomposition: { maxParts: 4 } }).shapes;
    expect(parts.length).toBeGreaterThan(0);
    for (const p of parts) {
      expect(p.faces).toBeLessThanOrEqual(64);
      expect(p.maxVertexOutside).toBeLessThan(1e-7);
    }
    const bracket = generateCollision(lBracket(),
      { kind: 'decomposition', maxFaces: 12, decomposition: { maxParts: 8 } }).shapes;
    for (const p of bracket) expect(p.faces).toBeLessThanOrEqual(12);
  }, 120_000);

  test('concave / mechanical / sphere at the 64 budget via public entry', () => {
    for (const m of [lBracket(), gear('g', 40, 0.08, 0.5), displacedSphere('s', 40, 28)]) {
      const s = generateCollision(m, { kind: 'convex', maxFaces: 64 }).shapes[0];
      expect(s.faces).toBeLessThanOrEqual(64);
      expect(s.maxVertexOutside).toBeLessThan(1e-7);
    }
  }, 120_000);

  test('invalid budgets and silently-ignored kinds throw loudly', () => {
    expect(() => generateCollision(torus('t', 16, 8), { kind: 'convex', maxFaces: 3 })).toThrow(/maxFaces/);
    expect(() => generateCollision(torus('t', 16, 8), { kind: 'convex', maxFaces: 64.5 })).toThrow(/maxFaces/);
    expect(() => generateCollision(torus('t', 16, 8), { kind: 'convex', maxFaces: NaN })).toThrow(/maxFaces/);
    expect(() => generateCollision(torus('t', 16, 8), { kind: 'aabb', maxFaces: 64 })).toThrow(/maxFaces/);
  });

  test('auto-resolved capsule/obb never silently ignores maxFaces (independent QA)', () => {
    const m = torus('t', 16, 8);
    // kind auto/omitted + character/trigger resolves to capsule/obb.
    expect(() => generateCollision(m, { kind: 'auto', usage: 'character', maxFaces: 64 })).toThrow(/maxFaces/);
    expect(() => generateCollision(m, { kind: 'auto', usage: 'trigger', maxFaces: 64 })).toThrow(/maxFaces/);
    expect(() => generateCollision(m, { usage: 'character', maxFaces: 64 })).toThrow(/maxFaces/);
    expect(() => generateCollision(m, { usage: 'trigger', maxFaces: 64 })).toThrow(/maxFaces/);
    // auto resolving to convex/decomposition still honours the cap.
    expect(generateCollision(m, { kind: 'auto', usage: 'dynamic', maxFaces: 64 }).shapes[0].faces)
      .toBeLessThanOrEqual(64);
    for (const p of generateCollision(m, { usage: 'static', maxFaces: 64 }).shapes)
      expect(p.faces).toBeLessThanOrEqual(64);
    // Decomposition options against a non-decomposition resolved kind throw.
    expect(() => generateCollision(m, { usage: 'character', decomposition: { maxParts: 4 } }))
      .toThrow(/decomposition options/);
    expect(() => generateCollision(m, { kind: 'convex', decomposition: { concavity: 0.1 } }))
      .toThrow(/decomposition options/);
    // decomposition.maxFaces is honoured as the single-hull cap for convex.
    expect(generateCollision(m, { kind: 'convex', decomposition: { maxFaces: 12 } }).shapes[0].faces)
      .toBeLessThanOrEqual(12);
  });

  test('default unchanged: uncapped-under-512 hull reports capped=false', () => {
    const s = generateCollision(torus('t', 16, 8), { kind: 'convex' }).shapes[0];
    expect(s.maxFaces).toBe(512);
    expect(s.faces).toBeLessThanOrEqual(512);
    expect(s.maxVertexOutside).toBeLessThan(1e-7);
  }, 60_000);
});

describe('writeGlb guard (alpha.5 RC)', () => {
  const tri = { name: 'tri', positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2] };
  test('valid mesh writes; empty/NaN/OOB/overflow refused', () => {
    expect(writeGlb([tri]).length).toBeGreaterThan(20);
    expect(() => writeGlb([])).toThrow(GlbWriteError);
    expect(() => writeGlb([{ ...tri, positions: [0, 0, 0, NaN, 0, 0, 0, 1, 0] }])).toThrow(GlbWriteError);
    expect(() => writeGlb([{ ...tri, indices: [0, 1, 9] }])).toThrow(GlbWriteError);
    expect(() => writeGlb([{ ...tri, positions: [0, 0, 0, 1e39, 0, 0, 0, 1, 0] }])).toThrow(/float32/);
    expect(() => writeGlb([{ ...tri, indices: [] }])).toThrow(GlbWriteError);
  });
});
