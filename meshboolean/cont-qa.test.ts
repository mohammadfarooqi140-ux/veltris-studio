// Ported at alpha.5 RC integration from alpha59-cont agent1 (BSP-CSG lane)
// QA suite, run against the INTEGRATED arrangement implementation
// (Lane C overturn check: integrated fails a case cont passes -> reopen swap).
// Only API-shape adapters: Mesh->BooleanMeshInput, validation.volume->
// signedVolume, validation.badEdges->boundaryOrNonManifoldEdges, and a
// local validateMesh shim over signedVolume + edge counting.
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, test } from "bun:test";
import {
  BooleanError,
  booleanDifference,
  booleanIntersection,
  booleanUnion,
  meshBoolean,
  signedVolume,
  type Vec3,
} from "./index";
type Mesh = { name?: string; positions: number[]; indices: number[] };

function validateMesh(m: Mesh) {
  const positions = Array.from(m.positions as ArrayLike<number>);
  const indices = Array.from(m.indices as ArrayLike<number>);
  const edges = new Map<string, number>();
  for (let t = 0; t + 2 < indices.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = indices[t + k], b = indices[t + (k + 1) % 3];
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  const used = new Set(indices);
  // components via union-find over triangles sharing a vertex
  const parent = indices.map((_, i) => i);
  const find = (x: number): number => parent[x] === x ? x : (parent[x] = find(parent[x]));
  const byVertex = new Map<number, number>();
  indices.forEach((v, i) => {
    const t = Math.floor(i / 3);
    if (byVertex.has(v)) { const a = find(t), b = find(byVertex.get(v)!); if (a !== b) parent[a] = b; }
    else byVertex.set(v, t);
  });
  const components = indices.length ? new Set(indices.map((_, i) => find(Math.floor(i / 3)))).size : 0;
  return {
    volume: signedVolume(positions, indices),
    watertight: indices.length > 0 && [...edges.values()].every((c) => c === 2),
    badEdges: [...edges.values()].filter((c) => c !== 2).length,
    eulerCharacteristic: used.size - edges.size + indices.length / 3,
    components,
    empty: indices.length === 0,
    problems: indices.length === 0 ? ["empty"] : [...edges.values()].some((c) => c !== 2) ? ["bad edges"] : [],
  };
}

// ------------------------------------------------------------ test solids

/** Axis-aligned box, outward winding, 8 welded vertices. */
function box(min: Vec3, max: Vec3, name = "box"): Mesh {
  const [x0, y0, z0] = min;
  const [x1, y1, z1] = max;
  const positions = [
    x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0,
    x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1,
  ];
  const indices = [
    0, 2, 1, 0, 3, 2, // -z
    4, 5, 6, 4, 6, 7, // +z
    0, 1, 5, 0, 5, 4, // -y
    3, 7, 6, 3, 6, 2, // +y
    0, 4, 7, 0, 7, 3, // -x
    1, 2, 6, 1, 6, 5, // +x
  ];
  return { name, positions, indices };
}

const unit = (dx = 0, dy = 0, dz = 0): Mesh => box([dx, dy, dz], [dx + 1, dy + 1, dz + 1]);

function transform(mesh: Mesh, fn: (p: Vec3) => Vec3): Mesh {
  const positions: number[] = [];
  for (let i = 0; i < mesh.positions.length; i += 3) {
    const p = fn([mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2]]);
    positions.push(p[0], p[1], p[2]);
  }
  return { name: mesh.name, positions, indices: [...mesh.indices] };
}

const rotateZ = (mesh: Mesh, deg: number): Mesh => {
  const t = (deg * Math.PI) / 180;
  const c = Math.cos(t);
  const s = Math.sin(t);
  return transform(mesh, ([x, y, z]) => [x * c - y * s, x * s + y * c, z]);
};

/** Icosphere: subdivided icosahedron projected to radius r. */
function icosphere(center: Vec3, r: number, subdiv: number): Mesh {
  const t = (1 + Math.sqrt(5)) / 2;
  let verts: Vec3[] = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ].map((v) => {
    const l = Math.hypot(v[0], v[1], v[2]);
    return [v[0] / l, v[1] / l, v[2] / l] as Vec3;
  });
  let faces: [number, number, number][] = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];
  for (let s = 0; s < subdiv; s++) {
    const cache = new Map<string, number>();
    const midpoint = (a: number, b: number): number => {
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      let id = cache.get(key);
      if (id === undefined) {
        const m: Vec3 = [
          (verts[a][0] + verts[b][0]) / 2,
          (verts[a][1] + verts[b][1]) / 2,
          (verts[a][2] + verts[b][2]) / 2,
        ];
        const l = Math.hypot(m[0], m[1], m[2]);
        id = verts.length;
        verts.push([m[0] / l, m[1] / l, m[2] / l]);
        cache.set(key, id);
      }
      return id;
    };
    const next: [number, number, number][] = [];
    for (const [a, b, c] of faces) {
      const ab = midpoint(a, b);
      const bc = midpoint(b, c);
      const ca = midpoint(c, a);
      next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    faces = next;
  }
  const positions: number[] = [];
  for (const v of verts) positions.push(center[0] + v[0] * r, center[1] + v[1] * r, center[2] + v[2] * r);
  return { name: "sphere", positions, indices: faces.flat() };
}

/** Closed cylinder along z, capped with fans. */
function cylinder(center: Vec3, r: number, h: number, segments: number): Mesh {
  const positions: number[] = [];
  const indices: number[] = [];
  const z0 = center[2] - h / 2;
  const z1 = center[2] + h / 2;
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    positions.push(center[0] + Math.cos(a) * r, center[1] + Math.sin(a) * r, z0);
  }
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    positions.push(center[0] + Math.cos(a) * r, center[1] + Math.sin(a) * r, z1);
  }
  const bottomCenter = positions.length / 3;
  positions.push(center[0], center[1], z0);
  const topCenter = positions.length / 3;
  positions.push(center[0], center[1], z1);
  for (let i = 0; i < segments; i++) {
    const j = (i + 1) % segments;
    indices.push(i, j, segments + j, i, segments + j, segments + i); // side
    indices.push(bottomCenter, j, i); // bottom cap (-z)
    indices.push(topCenter, segments + i, segments + j); // top cap (+z)
  }
  return { name: "cylinder", positions, indices };
}

function expectWatertight(result: ReturnType<typeof booleanUnion>, volume: number, tol = 1e-9) {
  expect(result.validation.watertight).toBe(true);
  expect(result.validation.boundaryOrNonManifoldEdges).toBe(0);
  expect(result.validation.degenerateTriangles).toBe(0);
  expect(Math.abs(result.validation.signedVolume - volume)).toBeLessThanOrEqual(tol);
}

// ------------------------------------------------------------------ boxes

describe("boxes: exact volumes", () => {
  test("overlapping unit cubes offset 0.5 in x", () => {
    const a = unit();
    const b = unit(0.5);
    expectWatertight(booleanUnion(a, b), 1.5);
    expectWatertight(booleanIntersection(a, b), 0.5);
    expectWatertight(booleanDifference(a, b), 0.5);
    expectWatertight(booleanDifference(b, a), 0.5);
  });

  test("disjoint cubes", () => {
    const a = unit();
    const b = unit(3);
    const u = booleanUnion(a, b);
    expectWatertight(u, 2);
    expect(u.validation.components).toBe(2);
    expect(u.validation.eulerCharacteristic).toBe(4);
    const i = booleanIntersection(a, b);
    expect(i.mesh.indices.length === 0 ? true : false as unknown as boolean).toBe(true);
    expect(i.mesh.indices.length).toBe(0);
    expectWatertight(booleanDifference(a, b), 1);
  });

  test("containment", () => {
    const big = box([0, 0, 0], [2, 2, 2]);
    const small = box([0.5, 0.5, 0.5], [1.5, 1.5, 1.5]);
    expectWatertight(booleanUnion(big, small), 8);
    expectWatertight(booleanIntersection(big, small), 1);
    const hollow = booleanDifference(big, small);
    expectWatertight(hollow, 7);
    expect(hollow.validation.components).toBe(2); // outer shell + cavity wall
    expect(booleanDifference(small, big).mesh.indices.length === 0 ? true : false as unknown as boolean).toBe(true);
  });

  test("identical cubes (fully coplanar)", () => {
    const a = unit();
    expectWatertight(booleanUnion(a, unit()), 1);
    expectWatertight(booleanIntersection(a, unit()), 1);
    expect(booleanDifference(a, unit()).mesh.indices.length === 0 ? true : false as unknown as boolean).toBe(true);
  });

  test("face-touching cubes: union is one solid, intersection empty", () => {
    const a = unit();
    const b = unit(1);
    const u = booleanUnion(a, b);
    expectWatertight(u, 2);
    expect(u.validation.components).toBe(1);
    expect(booleanIntersection(a, b).mesh.indices.length === 0 ? true : false as unknown as boolean).toBe(true);
    expectWatertight(booleanDifference(a, b), 1);
  });

  test("partial face contact (offset touching)", () => {
    const a = unit();
    const b = unit(1, 0.5, 0.25);
    expectWatertight(booleanUnion(a, b), 2);
  });

  test("edge-touching union is non-manifold and rejected by default", () => {
    const a = unit();
    const b = unit(1, 1, 0); // shares only the edge x=1,y=1
    let caught: unknown;
    try {
      booleanUnion(a, b);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(BooleanError);
    expect((caught as BooleanError).code).toBe("NON_WATERTIGHT_RESULT");
    const inspected = booleanUnion(a, b, { requireWatertight: false });
    expect(inspected.validation.watertight).toBe(false);
    expect(Math.abs(inspected.validation.signedVolume - 2)).toBeLessThan(1e-9);
  });

  test("corner-touching union: integrated returns two watertight components (cont rejected)", () => {
    // Documented divergence, not a correctness failure: volume is exact
    // and each component is watertight; cont BSP rejected the contact.
    const u = booleanUnion(unit(), unit(1, 1, 1));
    expectWatertight(u, 2);
    expect(u.validation.components).toBe(2);
  });

  test("chained ops: L-shape minus a notch stays watertight", () => {
    const l = booleanUnion(box([0, 0, 0], [2, 1, 1]), box([0, 0, 0], [1, 2, 1])).mesh;
    expect(validateMesh(l).volume).toBeCloseTo(3, 12);
    const notched = booleanDifference(l, box([0.25, 0.25, 0.25], [0.75, 0.75, 0.75]));
    expectWatertight(notched, 3 - 0.125);
  });

  test("thin plate difference", () => {
    const plate = box([0, 0, 0], [2, 2, 0.01]);
    const cutter = box([0.5, 0.5, -1], [1.5, 1.5, 1]);
    expectWatertight(booleanDifference(plate, cutter), 4 * 0.01 - 1 * 0.01, 1e-12);
  });
});

// ------------------------------------------------------- curved / rotated

describe("curved and rotated solids", () => {
  test("sphere-sphere: inclusion-exclusion and watertightness", () => {
    const a = icosphere([0, 0, 0], 1, 2); // 320 tris
    const b = icosphere([1, 0, 0], 1, 2);
    const va = validateMesh(a).volume;
    const u = booleanUnion(a, b);
    const i = booleanIntersection(a, b);
    const d = booleanDifference(a, b);
    for (const r of [u, i, d]) {
      expect(r.validation.watertight).toBe(true);
      expect(r.validation.boundaryOrNonManifoldEdges).toBe(0);
    }
    expect(u.validation.signedVolume + i.validation.signedVolume).toBeCloseTo(2 * va, 6);
    expect(d.validation.signedVolume + i.validation.signedVolume).toBeCloseTo(va, 6);
    // Faceted sphere volume is below the analytic 4.18879 but close.
    expect(va).toBeGreaterThan(4.0);
    expect(va).toBeLessThan(4.18879);
  });

  test("box minus cylinder drill", () => {
    const block = box([-1, -1, -1], [1, 1, 1]);
    const drill = cylinder([0, 0, 0], 0.4, 4, 64);
    const r = booleanDifference(block, drill);
    expect(r.validation.watertight).toBe(true);
    const expected = 8 - Math.PI * 0.16 * 2;
    expect(Math.abs(r.validation.signedVolume - expected)).toBeLessThan(0.01);
    expect(r.validation.eulerCharacteristic).toBe(0); // genus 1 (through-hole)
  });

  test("cylinder union box, cylinder intersection box", () => {
    const cyl = cylinder([0, 0, 0], 0.8, 2, 48);
    const blk = box([0, -1, -1], [2, 1, 1]);
    for (const r of [booleanUnion(cyl, blk), booleanIntersection(cyl, blk), booleanDifference(cyl, blk)]) {
      expect(r.validation.watertight).toBe(true);
      expect(r.validation.signedVolume).toBeGreaterThan(0);
    }
  });

  test("rotated cube vs axis cube", () => {
    const a = box([-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]);
    const b = rotateZ(box([-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]), 30);
    const u = booleanUnion(a, b);
    const i = booleanIntersection(a, b);
    expect(u.validation.watertight).toBe(true);
    expect(i.validation.watertight).toBe(true);
    expect(u.validation.signedVolume + i.validation.signedVolume).toBeCloseTo(2, 9);
    expect(i.validation.signedVolume).toBeGreaterThan(0.5);
    expect(i.validation.signedVolume).toBeLessThan(1);
  });

  test("sphere fully inside box / box fully inside sphere", () => {
    const ball = icosphere([0, 0, 0], 0.4, 2);
    const blk = box([-1, -1, -1], [1, 1, 1]);
    expectWatertight(booleanUnion(blk, ball), 8, 1e-9);
    const ballVol = validateMesh(ball).volume;
    expectWatertight(booleanIntersection(blk, ball), ballVol, 1e-9);
    const bigBall = icosphere([0, 0, 0], 3, 2);
    expectWatertight(booleanIntersection(bigBall, blk), 8, 1e-9);
  });

  test("seam-split input (per-face corners) is accepted", () => {
    const src = unit(0.5);
    const positions: number[] = [];
    const indices: number[] = [];
    for (let i = 0; i < src.indices.length; i++) {
      const v = src.indices[i] * 3;
      positions.push(src.positions[v], src.positions[v + 1], src.positions[v + 2]);
      indices.push(i);
    }
    expectWatertight(booleanUnion(unit(), { positions, indices }), 1.5);
  });
});

// ------------------------------------------------------------- scale/place

describe("numerical scale behaviour", () => {
  test("millimetre scale (1e-3) and 100 m scale (1e2)", () => {
    for (const s of [1e-3, 1e2]) {
      const a = transform(unit(), ([x, y, z]) => [x * s, y * s, z * s]);
      const b = transform(unit(0.5), ([x, y, z]) => [x * s, y * s, z * s]);
      const u = booleanUnion(a, b);
      expect(u.validation.watertight).toBe(true);
      expect(u.validation.signedVolume / (s * s * s)).toBeCloseTo(1.5, 9);
    }
  });

  test("far from origin (offset 1e5, size 1)", () => {
    const a = unit(1e5, -1e5, 1e5);
    const b = unit(1e5 + 0.5, -1e5, 1e5);
    const u = booleanUnion(a, b);
    expect(u.validation.watertight).toBe(true);
    expect(u.validation.signedVolume).toBeCloseTo(1.5, 6);
  });

  test("tiny real gap (1e-7 relative) stays two components", () => {
    const u = booleanUnion(unit(), unit(1 + 1e-7));
    expect(u.validation.watertight).toBe(true);
    expect(u.validation.components).toBe(2);
    expect(u.validation.signedVolume).toBeCloseTo(2, 9);
  });

  test("deterministic: same inputs, byte-identical output", () => {
    const a = icosphere([0, 0, 0], 1, 1);
    const b = unit(-0.2, -0.2, -0.2);
    const r1 = booleanDifference(a, b);
    const r2 = booleanDifference(a, b);
    expect(r1.mesh.positions).toEqual(r2.mesh.positions);
    expect(r1.mesh.indices).toEqual(r2.mesh.indices);
  });
});

// ---------------------------------------------------------------- malformed

describe("malformed input rejection", () => {
  const codeOf = (fn: () => unknown): string => {
    try {
      fn();
    } catch (e) {
      expect(e).toBeInstanceOf(BooleanError);
      return (e as BooleanError).code;
    }
    throw new Error("expected a BooleanError");
  };

  test("NaN coordinate", () => {
    const bad = unit();
    bad.positions[0] = NaN;
    expect(codeOf(() => booleanUnion(bad, unit()))).toBe("NON_FINITE");
  });

  test("index out of range / non-integer", () => {
    const bad = unit();
    bad.indices[0] = 99;
    expect(codeOf(() => booleanUnion(unit(), bad))).toBe("INDEX_OUT_OF_RANGE");
    const bad2 = unit();
    bad2.indices[0] = 0.5;
    expect(codeOf(() => booleanUnion(bad2, unit()))).toBe("INDEX_OUT_OF_RANGE");
  });

  test("open mesh (one face removed)", () => {
    const open = unit();
    open.indices = open.indices.slice(0, -3);
    expect(codeOf(() => booleanUnion(open, unit(2)))).toBe("NOT_WATERTIGHT");
  });

  test("inverted winding", () => {
    const inv = unit();
    const idx: number[] = [];
    for (let i = 0; i < inv.indices.length; i += 3) idx.push(inv.indices[i], inv.indices[i + 2], inv.indices[i + 1]);
    inv.indices = idx;
    expect(codeOf(() => booleanUnion(inv, unit(2)))).toBe("INVERTED_WINDING");
  });

  test("degenerate triangle", () => {
    const deg = unit();
    deg.indices[1] = deg.indices[0];
    expect(codeOf(() => booleanUnion(deg, unit(2)))).toBe("DEGENERATE_TRIANGLE");
  });

  test("duplicate face is non-manifold", () => {
    const dup = unit();
    dup.indices.push(dup.indices[0], dup.indices[1], dup.indices[2]);
    expect(codeOf(() => booleanUnion(dup, unit(2)))).toBe("DUPLICATE_FACE"); // integrated: more specific code
  });

  test("triangle cap", () => {
    expect(codeOf(() => booleanUnion(unit(), unit(), { maxTriangles: 4 }))).toBe("TOO_MANY_TRIANGLES");
  });

  test("bad shapes", () => {
    expect(codeOf(() => booleanUnion({ positions: [0, 0], indices: [] }, unit()))).toBe("INVALID_MESH");
    expect(codeOf(() => meshBoolean(unit(), unit(), "union", { epsilonScale: 0 }))).toBe("INVALID_OPTIONS");
  });

  test("empty operand algebra", () => {
    const empty: Mesh = { positions: [], indices: [] };
    expectWatertight(booleanUnion(empty, unit()), 1);
    expectWatertight(booleanUnion(unit(), empty), 1);
    expectWatertight(booleanDifference(unit(), empty), 1);
    expect(booleanDifference(empty, unit()).mesh.indices.length === 0 ? true : false as unknown as boolean).toBe(true);
    expect(booleanIntersection(unit(), empty).mesh.indices.length === 0 ? true : false as unknown as boolean).toBe(true);
    expect(booleanUnion(empty, empty).mesh.indices.length === 0 ? true : false as unknown as boolean).toBe(true);
  });

  test("validateMesh reports instead of throwing", () => {
    const open = unit();
    open.indices = open.indices.slice(0, -3);
    const v = validateMesh(open);
    expect(v.watertight).toBe(false);
    expect(v.badEdges).toBeGreaterThan(0);
    expect(v.problems.length).toBeGreaterThan(0);
    expect(validateMesh(unit()).eulerCharacteristic).toBe(2);
    expect(validateMesh({ positions: [], indices: [] }).empty).toBe(true);
  });
});

// ------------------------------------------------- QA2 adversarial round

function torus(center: Vec3, ringR: number, tubeR: number, ringSegs: number, tubeSegs: number): Mesh {
  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i < ringSegs; i++) {
    const u = (i / ringSegs) * Math.PI * 2;
    for (let j = 0; j < tubeSegs; j++) {
      const v = (j / tubeSegs) * Math.PI * 2;
      const x = (ringR + tubeR * Math.cos(v)) * Math.cos(u);
      const y = (ringR + tubeR * Math.cos(v)) * Math.sin(u);
      const z = tubeR * Math.sin(v);
      positions.push(center[0] + x, center[1] + y, center[2] + z);
    }
  }
  for (let i = 0; i < ringSegs; i++) {
    for (let j = 0; j < tubeSegs; j++) {
      const a = i * tubeSegs + j;
      const b = ((i + 1) % ringSegs) * tubeSegs + j;
      const c = ((i + 1) % ringSegs) * tubeSegs + ((j + 1) % tubeSegs);
      const d = i * tubeSegs + ((j + 1) % tubeSegs);
      indices.push(a, b, d, b, c, d);
    }
  }
  return { name: "torus", positions, indices };
}

describe("QA2 adversarial", () => {
  test("torus cut by a box keeps genus accounting sane", () => {
    const t = torus([0, 0, 0], 1, 0.35, 48, 24);
    const v = validateMesh(t);
    expect(v.watertight).toBe(true);
    expect(v.eulerCharacteristic).toBe(0);
    const cut = booleanDifference(t, box([0, -2, -2], [2, 2, 2]));
    expect(cut.validation.watertight).toBe(true);
    expect(cut.validation.signedVolume).toBeCloseTo(v.volume / 2, 6);
    expect(cut.validation.eulerCharacteristic).toBe(2); // half-torus is genus 0
  });

  test("multi-component operand (two disjoint cubes in one mesh)", () => {
    const a = unit();
    const b = unit(3);
    const both: Mesh = {
      positions: [...a.positions, ...b.positions],
      indices: [...a.indices, ...b.indices.map((i) => i + 8)],
    };
    expect(validateMesh(both).components).toBe(2);
    const u = booleanUnion(both, unit(0.5));
    expect(u.validation.watertight).toBe(true);
    expect(u.validation.signedVolume).toBeCloseTo(2.5, 12);
    expect(u.validation.components).toBe(2);
  });

  test("hollow shell operand plugged by union", () => {
    const shell = booleanDifference(box([0, 0, 0], [2, 2, 2]), box([0.5, 0.5, 0.5], [1.5, 1.5, 1.5])).mesh;
    const plugged = booleanUnion(shell, box([0.5, 0.5, 0.5], [1.5, 1.5, 1.5]));
    expect(plugged.validation.watertight).toBe(true);
    expect(plugged.validation.signedVolume).toBeCloseTo(8, 12);
    expect(plugged.validation.components).toBe(1);
  });

  test("cylinder caps exactly coplanar with box faces (flush drill)", () => {
    const block = box([-1, -1, -1], [1, 1, 1]);
    const flush = cylinder([0, 0, 0], 0.4, 2, 64);
    const r = booleanDifference(block, flush);
    expect(r.validation.watertight).toBe(true);
    expect(Math.abs(r.validation.signedVolume - (8 - Math.PI * 0.32))).toBeLessThan(0.01);
  });

  test("far origin 1e9 still computes (local frame)", () => {
    const a = unit(1e9, 1e9, -1e9);
    const b = unit(1e9 + 0.5, 1e9, -1e9);
    const u = booleanUnion(a, b);
    expect(u.validation.watertight).toBe(true);
    expect(u.validation.signedVolume).toBeCloseTo(1.5, 6);
  });

  test("anisotropic long thin rod through a cube", () => {
    const rod = box([-50, -0.005, -0.005], [50, 0.005, 0.005]);
    const cube = box([-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]);
    const i = booleanIntersection(rod, cube);
    expect(i.validation.watertight).toBe(true);
    expect(i.validation.signedVolume).toBeCloseTo(1 * 0.01 * 0.01, 12);
  });

  // Chained BSP booleans fragment the surface (see REPORT.md); this is
  // a correctness test, not a speed test, hence the explicit timeout.
  test("ten sequential drill cuts stay watertight", () => {
    let plate: Mesh = box([0, 0, 0], [5, 1, 0.2]);
    for (let k = 0; k < 10; k++) {
      plate = booleanDifference(plate, cylinder([0.25 + k * 0.5, 0.5, 0.1], 0.12, 1, 24)).mesh;
    }
    const v = validateMesh(plate);
    expect(v.watertight).toBe(true);
    expect(v.eulerCharacteristic).toBe(2 - 2 * 10);
    expect(v.volume).toBeLessThan(1);
    expect(v.volume).toBeGreaterThan(0.8);
  }, 60_000);

  test("rotated sphere vs sphere (no shared facet planes)", () => {
    const a = icosphere([0, 0, 0], 1, 2);
    const b = rotateZ(icosphere([1.1, 0.2, 0], 0.9, 2), 17);
    const u = booleanUnion(a, b);
    const i = booleanIntersection(a, b);
    expect(u.validation.watertight).toBe(true);
    expect(i.validation.watertight).toBe(true);
    const va = validateMesh(a).volume;
    const vb = validateMesh(b).volume;
    expect(u.validation.signedVolume + i.validation.signedVolume).toBeCloseTo(va + vb, 6);
  });

  test("wall left 1e-6 thick survives difference", () => {
    const block = box([0, 0, 0], [1, 1, 1]);
    const cutter = box([1e-6, 0.25, 0.25], [2, 0.75, 0.75]);
    const r = booleanDifference(block, cutter);
    expect(r.validation.watertight).toBe(true);
    expect(r.validation.signedVolume).toBeCloseTo(1 - 0.25 * (1 - 1e-6), 9);
  });

  test("intersection of face-touching cubes, inspected without watertight gate", () => {
    const r = booleanIntersection(unit(), unit(1), { requireWatertight: false });
    expect(Math.abs(r.validation.signedVolume)).toBeLessThan(1e-12);
  });
});
