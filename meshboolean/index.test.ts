import { describe, expect, test } from 'bun:test';
import {
  BooleanError, booleanDifference, booleanIntersection, booleanUnion,
  meshBoolean, signedVolume, trianglesIntersect, type BooleanMeshInput,
} from './index';

// ------------------------------------------------------------- fixtures
type Mesh = { name: string; positions: number[]; indices: number[] };

/** Axis-aligned box, welded 8 verts, outward CCW. */
function box(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, name = 'box'): Mesh {
  const x0 = cx - sx / 2, x1 = cx + sx / 2, y0 = cy - sy / 2, y1 = cy + sy / 2, z0 = cz - sz / 2, z1 = cz + sz / 2;
  return {
    name,
    positions: [x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1],
    indices: [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 2, 3, 7, 2, 7, 6, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5],
  };
}

/** UV sphere (poles as single vertices), outward CCW. */
function sphere(cx: number, cy: number, cz: number, r: number, widthSegs = 24, heightSegs = 16, name = 'sphere'): Mesh {
  const positions: number[] = [cx, cy + r, cz];
  for (let j = 1; j < heightSegs; j++) {
    const phi = (Math.PI * j) / heightSegs;
    for (let i = 0; i < widthSegs; i++) {
      const theta = (2 * Math.PI * i) / widthSegs;
      positions.push(cx + r * Math.sin(phi) * Math.cos(theta), cy + r * Math.cos(phi), cz + r * Math.sin(phi) * Math.sin(theta));
    }
  }
  const bottom = positions.length / 3;
  positions.push(cx, cy - r, cz);
  const ring = (j: number, i: number) => 1 + (j - 1) * widthSegs + ((i % widthSegs) + widthSegs) % widthSegs;
  const indices: number[] = [];
  for (let i = 0; i < widthSegs; i++) indices.push(0, ring(1, i + 1), ring(1, i));
  for (let j = 1; j < heightSegs - 1; j++)
    for (let i = 0; i < widthSegs; i++) {
      const a = ring(j, i), b = ring(j, i + 1), c = ring(j + 1, i + 1), d = ring(j + 1, i);
      indices.push(a, b, c, a, c, d);
    }
  for (let i = 0; i < widthSegs; i++) indices.push(bottom, ring(heightSegs - 1, i), ring(heightSegs - 1, i + 1));
  return { name, positions, indices };
}

/** Capped cylinder along Y, outward CCW. */
function cylinder(cx: number, cy: number, cz: number, r: number, h: number, segs = 24, name = 'cylinder'): Mesh {
  const positions: number[] = [];
  for (let i = 0; i < segs; i++) {
    const t = (2 * Math.PI * i) / segs;
    positions.push(cx + r * Math.cos(t), cy - h / 2, cz + r * Math.sin(t));
  }
  for (let i = 0; i < segs; i++) {
    const t = (2 * Math.PI * i) / segs;
    positions.push(cx + r * Math.cos(t), cy + h / 2, cz + r * Math.sin(t));
  }
  const bottomC = positions.length / 3; positions.push(cx, cy - h / 2, cz);
  const topC = positions.length / 3; positions.push(cx, cy + h / 2, cz);
  const indices: number[] = [];
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % segs;
    indices.push(i, segs + i, segs + j, i, segs + j, j); // side
    indices.push(bottomC, i, j); // bottom cap (normal -Y)
    indices.push(topC, segs + j, segs + i); // top cap (normal +Y)
  }
  return { name, positions, indices };
}

/** Concave L-prism: L cross-section in XZ extruded along Y. */
function lPrism(name = 'l-prism'): Mesh {
  // L polygon (x,z), CCW seen from +Y is CW in XZ plane coords; build via
  // explicit faces and rely on volume sign check in the test below.
  const poly: [number, number][] = [[0, 0], [2, 0], [2, 1], [1, 1], [1, 2], [0, 2]];
  const positions: number[] = [];
  for (const y of [0, 1]) for (const [x, z] of poly) positions.push(x, y, z);
  const n = poly.length;
  const indices: number[] = [];
  // Caps: fan from vertex 0 (L is star-shaped w.r.t. (0,0)? fan triangles
  // (0,1,2),(0,2,3),(0,3,4),(0,4,5) all lie inside this L).
  for (let i = 1; i + 1 < n; i++) {
    indices.push(0, i, i + 1); // bottom cap, normal -Y (XZ polygon winds CW from +Y)
    indices.push(n, n + i + 1, n + i); // top cap, normal +Y
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    indices.push(i, n + j, j, i, n + i, n + j);
  }
  return { name, positions, indices };
}

function rotate(mesh: Mesh, ax: number, ay: number, az: number): Mesh {
  const [cx, sx, cy, sy, cz, sz] = [Math.cos(ax), Math.sin(ax), Math.cos(ay), Math.sin(ay), Math.cos(az), Math.sin(az)];
  const positions: number[] = [];
  for (let i = 0; i < mesh.positions.length; i += 3) {
    let [x, y, z] = [mesh.positions[i]!, mesh.positions[i + 1]!, mesh.positions[i + 2]!];
    [y, z] = [y * cx - z * sx, y * sx + z * cx];
    [x, z] = [x * cy + z * sy, -x * sy + z * cy];
    [x, y] = [x * cz - y * sz, x * sz + y * cz];
    positions.push(x, y, z);
  }
  return { ...mesh, positions };
}

const vol = (m: BooleanMeshInput) => signedVolume(m.positions, m.indices);
const close = (actual: number, expected: number, tol = 1e-6) =>
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tol);

// ------------------------------------------------------------ primitives
describe('fixtures are valid solids', () => {
  test('box/sphere/cylinder/L-prism volumes', () => {
    close(vol(box(0, 0, 0, 2, 2, 2)), 8, 1e-9);
    const s = sphere(0, 0, 0, 1, 48, 32);
    expect(vol(s)).toBeGreaterThan(4.1);
    expect(vol(s)).toBeLessThan((4 / 3) * Math.PI);
    const c = cylinder(0, 0, 0, 1, 2, 48);
    expect(vol(c)).toBeGreaterThan(6.2);
    expect(vol(c)).toBeLessThan(Math.PI * 2);
    close(vol(lPrism()), 3, 1e-9); // L area 3 x height 1
  });

  test('trianglesIntersect: piercing, coplanar, disjoint', () => {
    expect(trianglesIntersect([0, 0, 0], [2, 0, 0], [0, 2, 0], [0.2, 0.2, -1], [0.2, 0.2, 1], [0.2, 1, 0])).toBeTrue();
    expect(trianglesIntersect([0, 0, 0], [2, 0, 0], [0, 2, 0], [0.5, 0.5, 0], [2.5, 0.5, 0], [0.5, 2.5, 0])).toBeTrue();
    expect(trianglesIntersect([0, 0, 0], [2, 0, 0], [0, 2, 0], [0, 0, 1], [2, 0, 1], [0, 2, 1])).toBeFalse();
    expect(trianglesIntersect([0, 0, 0], [1, 0, 0], [0, 1, 0], [5, 5, 0], [6, 5, 0], [5, 6, 0])).toBeFalse();
  });
});

// ------------------------------------------------------------------ boxes
describe('overlapping boxes (exact volumes)', () => {
  const a = box(0, 0, 0, 2, 2, 2, 'a'); // [-1,1]^3, vol 8
  const b = box(1, 0, 0, 2, 2, 2, 'b'); // [0,2]x[-1,1]^2, vol 8, overlap vol 4

  test('union = 12, watertight, euler 2', () => {
    const r = booleanUnion(a, b);
    close(r.stats.outputVolume, 12, 1e-9);
    expect(r.validation.watertight).toBeTrue();
    expect(r.validation.eulerCharacteristic).toBe(2);
    expect(r.stats.intersectingPairs).toBeGreaterThan(0);
    expect(r.stats.method).toBe('arrangement');
  });
  test('intersection = 4', () => {
    const r = booleanIntersection(a, b);
    close(r.stats.outputVolume, 4, 1e-9);
    expect(r.validation.watertight).toBeTrue();
  });
  test('difference a-b = 4 and b-a = 4', () => {
    close(booleanDifference(a, b).stats.outputVolume, 4, 1e-9);
    close(booleanDifference(b, a).stats.outputVolume, 4, 1e-9);
  });
  test('volume identity: union + intersection = a + b', () => {
    const u = booleanUnion(a, b).stats.outputVolume;
    const i = booleanIntersection(a, b).stats.outputVolume;
    close(u + i, 16, 1e-9);
  });
  test('offset in all three axes', () => {
    const c = box(1, 1, 1, 2, 2, 2);
    close(booleanIntersection(a, c).stats.outputVolume, 1, 1e-9);
    close(booleanUnion(a, c).stats.outputVolume, 15, 1e-9);
    close(booleanDifference(a, c).stats.outputVolume, 7, 1e-9);
  });
  test('rotated box vs box stays watertight with sane volume', () => {
    const r = booleanUnion(a, rotate(box(0.8, 0, 0, 2, 2, 2), 0.4, 0.7, 0.2));
    expect(r.validation.watertight).toBeTrue();
    expect(r.stats.outputVolume).toBeGreaterThan(8);
    expect(r.stats.outputVolume).toBeLessThan(16);
  });
});

// ------------------------------------------------------- containment cases
describe('disjoint / contained (containment path, exact)', () => {
  const a = box(0, 0, 0, 2, 2, 2);
  const far = box(10, 0, 0, 2, 2, 2);
  const inner = box(0, 0, 0, 1, 1, 1);

  test('disjoint union = 16, two components', () => {
    const r = booleanUnion(a, far);
    expect(r.stats.method).toBe('containment');
    close(r.stats.outputVolume, 16, 1e-12);
    expect(r.validation.components).toBe(2);
    expect(r.validation.watertight).toBeTrue();
  });
  test('disjoint intersection = empty, not an error', () => {
    const r = booleanIntersection(a, far);
    expect(r.mesh.indices.length).toBe(0);
    close(r.stats.outputVolume, 0, 1e-12);
    expect(r.validation.watertight).toBeTrue();
  });
  test('disjoint difference = a unchanged', () => {
    close(booleanDifference(a, far).stats.outputVolume, 8, 1e-12);
  });
  test('contained: union = outer, intersection = inner, diff = shell 7', () => {
    close(booleanUnion(a, inner).stats.outputVolume, 8, 1e-12);
    close(booleanIntersection(a, inner).stats.outputVolume, 1, 1e-12);
    const shell = booleanDifference(a, inner);
    close(shell.stats.outputVolume, 7, 1e-12);
    expect(shell.validation.components).toBe(2); // outer + cavity shell
    expect(shell.validation.watertight).toBeTrue();
    close(booleanDifference(inner, a).stats.outputVolume, 0, 1e-12);
  });
});

// ---------------------------------------------------------------- coplanar
describe('coplanar contact', () => {
  const a = box(0, 0, 0, 2, 2, 2); // x in [-1,1]

  test('face-to-face touching boxes: union = 16 single solid', () => {
    const b = box(2, 0, 0, 2, 2, 2); // x in [1,3], shares the x=1 face
    const r = booleanUnion(a, b);
    close(r.stats.outputVolume, 16, 1e-9);
    expect(r.validation.watertight).toBeTrue();
    expect(r.validation.components).toBe(1);
  });
  test('face-to-face touching: intersection empty, difference = a', () => {
    const b = box(2, 0, 0, 2, 2, 2);
    close(booleanIntersection(a, b).stats.outputVolume, 0, 1e-9);
    close(booleanDifference(a, b).stats.outputVolume, 8, 1e-9);
  });
  test('partial coplanar overlap (shared top/bottom planes)', () => {
    const b = box(1, 0.5, 0, 2, 2, 2); // same z planes, y offset
    const u = booleanUnion(a, b);
    const i = booleanIntersection(a, b);
    close(i.stats.outputVolume, 1 * 1.5 * 2, 1e-9);
    close(u.stats.outputVolume + i.stats.outputVolume, 16, 1e-9);
    expect(u.validation.watertight).toBeTrue();
  });
  test('identical boxes: union/intersection = 8, difference empty', () => {
    close(booleanUnion(a, box(0, 0, 0, 2, 2, 2)).stats.outputVolume, 8, 1e-9);
    close(booleanIntersection(a, box(0, 0, 0, 2, 2, 2)).stats.outputVolume, 8, 1e-9);
    close(booleanDifference(a, box(0, 0, 0, 2, 2, 2)).stats.outputVolume, 0, 1e-9);
  });
  test('box flush inside a bigger box face (coplanar wall)', () => {
    const big = box(0, 0, 0, 4, 4, 4);
    const plug = box(1, 0, 0, 2, 2, 2); // x in [0,2], flush with big x=2 wall
    const r = booleanDifference(big, plug);
    close(r.stats.outputVolume, 64 - 8, 1e-9);
    expect(r.validation.watertight).toBeTrue();
  });
});

// ------------------------------------------------- spheres and cylinders
describe('faceted spheres / cylinders', () => {
  test('two overlapping spheres: volume identity + watertight', () => {
    const a = sphere(0, 0, 0, 1, 32, 24);
    const b = sphere(1, 0, 0, 1, 32, 24);
    const u = booleanUnion(a, b);
    const i = booleanIntersection(a, b);
    const d = booleanDifference(a, b);
    expect(u.validation.watertight).toBeTrue();
    expect(i.validation.watertight).toBeTrue();
    expect(d.validation.watertight).toBeTrue();
    close(u.stats.outputVolume + i.stats.outputVolume, vol(a) + vol(b), 1e-6);
    close(d.stats.outputVolume + i.stats.outputVolume, vol(a), 1e-6);
    // Analytic lens volume for r=1, d=1 is ~1.309; faceted slightly less.
    expect(i.stats.outputVolume).toBeGreaterThan(1.15);
    expect(i.stats.outputVolume).toBeLessThan(1.32);
  });

  test('sphere minus cylinder (drilled ball) watertight', () => {
    const ball = sphere(0, 0, 0, 1, 32, 24);
    const drill = cylinder(0, 0, 0, 0.4, 3, 32);
    const r = booleanDifference(ball, drill);
    expect(r.validation.watertight).toBeTrue();
    expect(r.stats.outputVolume).toBeLessThan(vol(ball));
    expect(r.stats.outputVolume).toBeGreaterThan(vol(ball) - Math.PI * 0.16 * 2);
    expect(r.validation.eulerCharacteristic).toBe(0); // genus-1 through-hole
  });

  test('cylinder union cylinder (crossed axes)', () => {
    const a = cylinder(0, 0, 0, 0.5, 3, 32);
    const b = rotate(cylinder(0, 0, 0, 0.5, 3, 32), Math.PI / 2, 0, 0);
    const u = booleanUnion(a, b);
    const i = booleanIntersection(a, b);
    expect(u.validation.watertight).toBeTrue();
    close(u.stats.outputVolume + i.stats.outputVolume, vol(a) + vol(b), 1e-6);
  });

  test('box minus sphere (spherical cavity breaking the surface)', () => {
    const r = booleanDifference(box(0, 0, 0, 2, 2, 2), sphere(1, 1, 1, 1, 32, 24));
    expect(r.validation.watertight).toBeTrue();
    expect(r.stats.outputVolume).toBeGreaterThan(8 - (4 / 3) * Math.PI);
    expect(r.stats.outputVolume).toBeLessThan(8);
  });
});

// ----------------------------------------------------------------- concave
describe('concave operands', () => {
  test('L-prism union box filling the notch = 2x2x1 block', () => {
    const notch = box(1.5, 0.5, 1.5, 1, 1, 1); // fills x[1,2] z[1,2]
    const r = booleanUnion(lPrism(), notch);
    close(r.stats.outputVolume, 4, 1e-9);
    expect(r.validation.watertight).toBeTrue();
  });
  test('L-prism minus box through the corner', () => {
    const cutter = box(0, 0.5, 0, 1, 2, 1); // x[-0.5,0.5] z[-0.5,0.5], removes 0.25
    const r = booleanDifference(lPrism(), cutter);
    close(r.stats.outputVolume, 3 - 0.25, 1e-9);
    expect(r.validation.watertight).toBeTrue();
  });
  test('concave minus concave', () => {
    const a = lPrism();
    const mirrored = rotate(lPrism(), 0, Math.PI, 0);
    // Mirrored L shifted to overlap A (unshifted they would touch only
    // along an edge — a genuinely non-manifold union). Caps stay coplanar.
    const b = { ...mirrored, positions: mirrored.positions.map((v, i) => v + (i % 3 === 1 ? 0 : 1.5)) };
    const u = booleanUnion(a, b);
    const i = booleanIntersection(a, b);
    expect(u.validation.watertight).toBeTrue();
    close(u.stats.outputVolume + i.stats.outputVolume, vol(a) + vol(b), 1e-6);
  });
});

// --------------------------------------------------------------- malformed
describe('genus-1 operand (torus)', () => {
  function torus(R: number, r: number, W: number, H: number): Mesh {
    const positions: number[] = [], indices: number[] = [];
    for (let i = 0; i < W; i++) for (let j = 0; j < H; j++) {
      const u = (2 * Math.PI * i) / W, v = (2 * Math.PI * j) / H;
      positions.push((R + r * Math.cos(v)) * Math.cos(u), r * Math.sin(v), (R + r * Math.cos(v)) * Math.sin(u));
    }
    const id = (i: number, j: number) => (((i % W) + W) % W) * H + (((j % H) + H) % H);
    for (let i = 0; i < W; i++) for (let j = 0; j < H; j++)
      indices.push(id(i, j), id(i + 1, j + 1), id(i + 1, j), id(i, j), id(i, j + 1), id(i + 1, j + 1));
    return { name: 'torus', positions, indices };
  }

  test('rotated torus vs box: all ops watertight, volume identities hold', () => {
    const a = rotate(torus(1, 0.35, 32, 16), 0.7, 0.3, 1.1);
    const b = box(0.4, -0.2, 0.1, 1.4, 1.2, 1.6);
    const u = booleanUnion(a, b), i = booleanIntersection(a, b), d = booleanDifference(a, b);
    for (const r of [u, i, d]) expect(r.validation.watertight).toBeTrue();
    close(u.stats.outputVolume + i.stats.outputVolume, vol(a) + vol(b), 1e-6);
    close(d.stats.outputVolume + i.stats.outputVolume, vol(a), 1e-6);
  });
});

describe('non-manifold results are structured errors, not silent garbage', () => {
  test('solids touching only along an edge: union throws NON_WATERTIGHT_RESULT', () => {
    const a = box(0, 0, 0, 2, 2, 2);
    const b = box(2, 2, 0, 2, 2, 2); // touches a along the x=1,y=1 edge line
    let code = '';
    try { booleanUnion(a, b); } catch (e) { code = (e as BooleanError).code; }
    expect(code).toBe('NON_WATERTIGHT_RESULT');
    const relaxed = booleanUnion(a, b, { requireWatertight: false });
    expect(relaxed.validation.watertight).toBeFalse();
    close(relaxed.stats.outputVolume, 16, 1e-9);
  });
});

describe('malformed input: structured errors', () => {
  const good = box(0, 0, 0, 2, 2, 2);
  const codeOf = (fn: () => unknown): string => {
    try { fn(); } catch (e) {
      expect(e).toBeInstanceOf(BooleanError);
      return (e as BooleanError).code;
    }
    throw new Error('expected BooleanError');
  };

  test('open mesh (missing face) -> NOT_WATERTIGHT', () => {
    const open = { ...good, indices: good.indices.slice(0, -3) };
    expect(codeOf(() => booleanUnion(open, good))).toBe('NOT_WATERTIGHT');
  });
  test('inverted winding -> INVERTED_WINDING', () => {
    const inv = { ...good, indices: [...good.indices] };
    for (let i = 0; i < inv.indices.length; i += 3)
      [inv.indices[i + 1], inv.indices[i + 2]] = [inv.indices[i + 2]!, inv.indices[i + 1]!];
    expect(codeOf(() => booleanUnion(inv, good))).toBe('INVERTED_WINDING');
  });
  test('NaN vertex -> NON_FINITE; bad index -> INDEX_OUT_OF_RANGE', () => {
    const nan = { ...good, positions: [...good.positions] };
    nan.positions[0] = NaN;
    expect(codeOf(() => booleanUnion(nan, good))).toBe('NON_FINITE');
    const bad = { ...good, indices: [...good.indices, 0, 1, 999].slice(3) };
    expect(codeOf(() => booleanUnion(bad, good))).toBe('INDEX_OUT_OF_RANGE');
  });
  test('degenerate / duplicate faces rejected', () => {
    const deg = { ...good, indices: [...good.indices.slice(0, -3), 0, 0, 1] };
    expect(codeOf(() => booleanUnion(deg, good))).toBe('DEGENERATE_TRIANGLE');
    const dup = { ...good, indices: [...good.indices, good.indices[0]!, good.indices[1]!, good.indices[2]!] };
    expect(codeOf(() => booleanUnion(dup, good))).toBe('DUPLICATE_FACE');
  });
  test('bad operation, triangle cap, empty-solid algebra', () => {
    expect(codeOf(() => meshBoolean(good, good, 'xor' as never))).toBe('INVALID_OPERATION');
    expect(codeOf(() => booleanUnion(sphere(0, 0, 0, 1, 32, 24), good, { maxTriangles: 100 })))
      .toBe('TOO_MANY_TRIANGLES');
    // Alpha.5 RC: empty solid is the union identity (cont QA donor),
    // no longer INVALID_MESH; malformed shapes still throw (see cont-qa).
    expect(booleanUnion({ positions: [], indices: [] }, good).validation.signedVolume)
      .toBeCloseTo(booleanUnion(good, good).validation.signedVolume, 12);
  });
  test('seam-split vertices (24-vertex box) accepted via geometric weld', () => {
    // Explode the box into per-face vertices.
    const positions: number[] = [], indices: number[] = [];
    for (let t = 0; t < good.indices.length; t += 3) {
      for (let k = 0; k < 3; k++) {
        const vi = good.indices[t + k]!;
        positions.push(good.positions[vi * 3]!, good.positions[vi * 3 + 1]!, good.positions[vi * 3 + 2]!);
        indices.push(positions.length / 3 - 1);
      }
    }
    const r = booleanUnion({ positions, indices }, box(1, 0, 0, 2, 2, 2));
    close(r.stats.outputVolume, 12, 1e-9);
  });
});

// -------------------------------------------------------------- regression
describe('regression / stability', () => {
  test('chained booleans: (a union b) minus c', () => {
    const a = box(0, 0, 0, 2, 2, 2);
    const b = box(1, 0, 0, 2, 2, 2);
    const c = cylinder(0.5, 0, 0, 0.4, 4, 24);
    const step1 = booleanUnion(a, b);
    const step2 = booleanDifference(step1.mesh, c);
    expect(step2.validation.watertight).toBeTrue();
    expect(step2.stats.outputVolume).toBeLessThan(12);
    expect(step2.stats.outputVolume).toBeGreaterThan(12 - Math.PI * 0.16 * 2);
  });
  test('tiny scale (millimetre box) and large scale (100 m box)', () => {
    const tiny = booleanUnion(box(0, 0, 0, 0.002, 0.002, 0.002), box(0.001, 0, 0, 0.002, 0.002, 0.002));
    close(tiny.stats.outputVolume, 12e-9, 1e-15);
    const big = booleanUnion(box(0, 0, 0, 200, 200, 200), box(100, 0, 0, 200, 200, 200));
    close(big.stats.outputVolume, 12e6, 1e-3);
  });
  test('far-from-origin operands', () => {
    const a = box(1000, -500, 250, 2, 2, 2);
    const b = box(1001, -500, 250, 2, 2, 2);
    close(booleanUnion(a, b).stats.outputVolume, 12, 1e-6);
  });
  test('deterministic: same inputs, identical output', () => {
    const a = sphere(0, 0, 0, 1, 24, 16);
    const b = sphere(0.9, 0.2, 0, 1, 24, 16);
    const r1 = booleanUnion(a, b);
    const r2 = booleanUnion(a, b);
    expect(r1.mesh.indices).toEqual(r2.mesh.indices);
    expect(r1.mesh.positions).toEqual(r2.mesh.positions);
  });
  test('inputs are not mutated', () => {
    const a = box(0, 0, 0, 2, 2, 2);
    const b = sphere(0.5, 0, 0, 1, 16, 12);
    const aCopy = JSON.stringify(a), bCopy = JSON.stringify(b);
    booleanDifference(a, b);
    expect(JSON.stringify(a)).toBe(aCopy);
    expect(JSON.stringify(b)).toBe(bCopy);
  });
});

describe('QA regression: boolean options validation', () => {
  const codeOf = (fn: () => unknown): string => {
    try { fn(); } catch (e) { return (e as BooleanError).code; }
    throw new Error('expected BooleanError');
  };
  const a = box(0, 0, 0, 2, 2, 2), b = box(1, 0, 0, 2, 2, 2);
  test('epsilonScale must be finite and positive', () => {
    for (const epsilonScale of [NaN, Infinity, -Infinity, 0, -1e-9, 'x' as never, 1e308])
      expect(codeOf(() => booleanUnion(a, b, { epsilonScale }))).toBe('INVALID_OPTIONS');
    expect(booleanUnion(a, b, { epsilonScale: 1e-7 }).validation.watertight).toBeTrue();
  });
  test('epsilonScale above 0.001 is rejected, not silently wrong (independent QA)', () => {
    // At 0.5 the union of overlapping unit cubes returned volume 0 and at
    // 1.0 volume 2 -- classification no longer describes the operands.
    for (const epsilonScale of [0.0011, 0.01, 0.1, 0.5, 1, 1e9])
      expect(codeOf(() => booleanUnion(a, b, { epsilonScale }))).toBe('INVALID_OPTIONS');
    expect(booleanUnion(a, b, { epsilonScale: 0.001 }).validation.watertight).toBeTrue();
  });
  test('empty-solid shortcut still validates operation and options (independent QA)', () => {
    const empty = { positions: [], indices: [] };
    expect(codeOf(() => meshBoolean(empty, a, 'xor' as never))).toBe('INVALID_OPERATION');
    expect(codeOf(() => meshBoolean(empty, empty, 'xor' as never))).toBe('INVALID_OPERATION');
    expect(codeOf(() => meshBoolean(empty, empty, 'union', { epsilonScale: NaN })))
      .toBe('INVALID_OPTIONS');
    expect(codeOf(() => meshBoolean(a, empty, 'union', { maxTriangles: NaN })))
      .toBe('INVALID_OPTIONS');
    // Empty typed-array operands are the empty solid, like typed arrays
    // everywhere else in this API.
    const typedEmpty = { positions: new Float64Array(0), indices: new Uint32Array(0) };
    close(booleanUnion(typedEmpty, a).stats.outputVolume, 8, 1e-9);
    expect(booleanIntersection(typedEmpty, a).mesh.indices.length).toBe(0);
  });
  test('maxTriangles must be a finite positive integer (NaN cannot disable the cap)', () => {
    for (const maxTriangles of [NaN, Infinity, 0, -5, 12.5, '100' as never])
      expect(codeOf(() => booleanUnion(a, b, { maxTriangles }))).toBe('INVALID_OPTIONS');
    expect(codeOf(() => booleanUnion(a, b, { maxTriangles: 4 }))).toBe('TOO_MANY_TRIANGLES');
  });
  test('requireWatertight must be boolean when given', () => {
    expect(codeOf(() => booleanUnion(a, b, { requireWatertight: 'yes' as never }))).toBe('INVALID_OPTIONS');
  });
});
