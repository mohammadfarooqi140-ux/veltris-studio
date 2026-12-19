import { expect, test } from 'bun:test';
import { meshBoolean, BooleanError, type BooleanOperation } from './index';

const empty = { positions: new Float64Array(0), indices: new Uint32Array(0) };
const coords = [0,0,0, 1,0,0, 1,1,0, 0,1,0, 0,0,1, 1,0,1, 1,1,1, 0,1,1];
const faces = [0,2,1, 0,3,2, 4,5,6, 4,6,7, 0,1,5, 0,5,4, 3,7,6, 3,6,2, 0,4,7, 0,7,3, 1,2,6, 1,6,5];
for (const offset of [0, 1e9, -1e9]) test('unit cube with empty operand, offset ' + offset, () => {
  const cube = { positions: coords.map(n => n + offset), indices: faces };
  for (const emptyA of [false, true]) for (const op of ['union','intersection','difference'] as BooleanOperation[]) {
    const r = meshBoolean(emptyA ? empty : cube, emptyA ? cube : empty, op);
    const keep = op === 'union' || (op === 'difference' && !emptyA);
    expect(r.stats.aTriangles).toBe(emptyA ? 0 : 12);
    expect(r.stats.bTriangles).toBe(emptyA ? 12 : 0);
    expect(r.stats.aVolume).toBeCloseTo(emptyA ? 0 : 1, 12);
    expect(r.stats.bVolume).toBeCloseTo(emptyA ? 1 : 0, 12);
    expect(r.stats.outputVolume).toBeCloseTo(keep ? 1 : 0, 12);
    expect(r.validation.surfaceArea).toBe(keep ? 6 : 0);
    expect(r.stats.intersectingPairs).toBe(0);
    expect(r.stats.candidatePairs).toBe(0);
    expect(r.mesh.positions).toEqual(keep ? cube.positions : []);
    expect(r.mesh.indices).toEqual(keep ? cube.indices : []);
  }
});
test('invalid input cannot hide next to an empty mesh', () => {
  const open = { positions: coords, indices: faces.slice(3) };
  for (const op of ['union','intersection','difference'] as BooleanOperation[]) {
    for (const first of [true,false]) {
      let error: unknown;
      try { meshBoolean(first ? open : empty, first ? empty : open, op); } catch(e) { error=e; }
      expect(error).toBeInstanceOf(BooleanError); expect((error as BooleanError).code).toBe('NOT_WATERTIGHT');
    }
  }
});
