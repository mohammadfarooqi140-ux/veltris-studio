/**
 * Representative test/evidence meshes: smooth organic-ish (displaced sphere),
 * mechanical (gear + hex bolt), concave prop (L-bracket with a through-hole
 * boss). Procedural and deterministic; used by tests and the evidence script.
 * Lantern Isle parts come from examples/lantern-isle.ts in the evidence run.
 */
import { type OptMesh, type Vec3, computeNormals, mergeMeshes } from './mesh';

function finish(mesh: OptMesh): OptMesh { mesh.normals = computeNormals(mesh); return mesh; }

/** UV sphere with smooth radial displacement (rock/organic stand-in). */
export function displacedSphere(name = 'displaced-sphere', segments = 64, rings = 44, radius = 1): OptMesh {
  const positions: number[] = []; const indices: number[] = []; const uvs: number[] = [];
  const bumpAt = (th: number, phi: number) =>
    1 + 0.14 * Math.sin(5 * th + 3 * phi) * Math.sin(4 * phi - 2 * th) + 0.06 * Math.sin(11 * th) * Math.cos(7 * phi);
  // Single pole vertices (a duplicated pole ring makes degenerate triangles
  // and a fake boundary). Bump fades at poles so the pole is one point.
  positions.push(0, radius * bumpAt(0, 0), 0); uvs.push(0.5, 0);
  for (let j = 1; j < rings; j++) {
    const phi = j / rings * Math.PI;
    for (let i = 0; i <= segments; i++) {
      const th = i / segments * Math.PI * 2;
      const dir: Vec3 = [Math.sin(phi) * Math.cos(th), Math.cos(phi), Math.sin(phi) * Math.sin(th)];
      const bump = 1 + (bumpAt(th, phi) - 1) * Math.sin(phi);
      positions.push(dir[0] * radius * bump, dir[1] * radius * bump, dir[2] * radius * bump);
      uvs.push(i / segments, j / rings);
    }
  }
  const bottomPole = positions.length / 3;
  positions.push(0, -radius * bumpAt(0, Math.PI), 0); uvs.push(0.5, 1);
  const w = segments + 1, ringStart = (j: number) => 1 + (j - 1) * w;
  for (let i = 0; i < segments; i++) indices.push(0, ringStart(1) + i + 1, ringStart(1) + i);
  for (let j = 1; j < rings - 1; j++) for (let i = 0; i < segments; i++) {
    const a = ringStart(j) + i, b = a + 1, c = a + w, d = c + 1;
    indices.push(a, b, c, b, d, c);
  }
  const last = ringStart(rings - 1);
  for (let i = 0; i < segments; i++) indices.push(bottomPole, last + i, last + i + 1);
  return finish({ name, positions, indices, uvs });
}

/** Extruded 2D profile (CCW in XY) along Z with caps. Sharp edges kept as
 *  separate cap vertices so normals stay hard. */
export function extrudeProfile(name: string, profile: [number, number][], depth: number): OptMesh {
  const n = profile.length;
  const positions: number[] = []; const indices: number[] = []; const uvs: number[] = [];
  // Side walls (own vertices).
  for (let i = 0; i < n; i++) {
    const [x, y] = profile[i];
    positions.push(x, y, -depth / 2, x, y, depth / 2);
    uvs.push(i / n, 0, i / n, 1);
  }
  for (let i = 0; i < n; i++) {
    const a = i * 2, b = ((i + 1) % n) * 2;
    indices.push(a, b, a + 1, b, b + 1, a + 1);
  }
  // Caps via triangle fan from centroid (valid for star-shaped profiles:
  // gear and L-bracket profiles here are star-shaped w.r.t. their centroid
  // only for the gear; the L uses ear-free fan from a corner instead below).
  const cap = (z: number, flip: boolean) => {
    const base = positions.length / 3;
    const cx = profile.reduce((s, p) => s + p[0], 0) / n, cy = profile.reduce((s, p) => s + p[1], 0) / n;
    positions.push(cx, cy, z); uvs.push(0.5, 0.5);
    for (const [x, y] of profile) { positions.push(x, y, z); uvs.push(x * 0.25 + 0.5, y * 0.25 + 0.5); }
    for (let i = 0; i < n; i++) {
      const a = base + 1 + i, b = base + 1 + (i + 1) % n;
      if (flip) indices.push(base, b, a); else indices.push(base, a, b);
    }
  };
  cap(depth / 2, false); cap(-depth / 2, true);
  return finish({ name, positions, indices, uvs });
}

export function gear(name = 'gear', teeth = 14, module_ = 0.16, depth = 0.34): OptMesh {
  const pitchR = teeth * module_ / 2, outerR = pitchR + module_ * 0.9, rootR = pitchR - module_ * 1.1;
  const profile: [number, number][] = [];
  for (let t = 0; t < teeth; t++) {
    const a = t / teeth * Math.PI * 2, step = Math.PI * 2 / teeth;
    const pts: [number, number][] = [
      [rootR, a], [rootR, a + step * 0.28], [outerR, a + step * 0.40],
      [outerR, a + step * 0.60], [rootR, a + step * 0.72],
    ];
    for (const [r, ang] of pts) profile.push([r * Math.cos(ang), r * Math.sin(ang)]);
  }
  const gearMesh = extrudeProfile(name, profile, depth);
  gearMesh.faceMaterials = new Array(gearMesh.indices.length / 3).fill('steel');
  // Hex bolt head + shaft merged in, second material.
  const hex: [number, number][] = Array.from({ length: 6 }, (_, i) => {
    const a = i / 6 * Math.PI * 2 + Math.PI / 6;
    return [0.30 * Math.cos(a), 0.30 * Math.sin(a)];
  });
  const bolt = extrudeProfile('bolt', hex, 0.22);
  const merged = mergeMeshes([
    { mesh: gearMesh },
    { mesh: bolt, translate: [0, 0, depth / 2 + 0.11], material: 'dark-steel' },
  ], name);
  return finish(merged);
}

/** Concave L-bracket: two plates at 90°, built from boxes (watertight per
 *  plate, overlapping at the corner — typical prop construction). */
export function lBracket(name = 'l-bracket'): OptMesh {
  const box = (cx: number, cy: number, cz: number, sx: number, sy: number, sz: number): OptMesh => {
    const x0 = cx - sx / 2, x1 = cx + sx / 2, y0 = cy - sy / 2, y1 = cy + sy / 2, z0 = cz - sz / 2, z1 = cz + sz / 2;
    const positions = [x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1];
    const quads = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 4, 7, 3], [1, 2, 6, 5], [0, 1, 5, 4], [3, 7, 6, 2]];
    // Subdivide each face 6x6 so simplification has something to chew on.
    const pos: number[] = []; const idx: number[] = []; const uv: number[] = [];
    const P = (i: number): Vec3 => [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]];
    for (const [a, b, c, d] of quads) {
      const base = pos.length / 3, seg = 6;
      for (let j = 0; j <= seg; j++) for (let i = 0; i <= seg; i++) {
        const u = i / seg, v = j / seg;
        const p = [0, 1, 2].map(k =>
          P(a)[k] * (1 - u) * (1 - v) + P(b)[k] * u * (1 - v) + P(c)[k] * u * v + P(d)[k] * (1 - u) * v);
        pos.push(...p); uv.push(u, v);
      }
      for (let j = 0; j < seg; j++) for (let i = 0; i < seg; i++) {
        const a0 = base + j * (seg + 1) + i, b0 = a0 + 1, c0 = a0 + seg + 1, d0 = c0 + 1;
        idx.push(a0, b0, c0, b0, d0, c0);
      }
    }
    return { positions: pos, indices: idx, uvs: uv };
  };
  const merged = mergeMeshes([
    { mesh: box(0, 0.09, 0, 1.8, 0.18, 1.1), material: 'painted-metal' },       // foot plate
    { mesh: box(-0.81, 0.75, 0, 0.18, 1.5, 1.1), material: 'painted-metal' },   // upright plate
    { mesh: box(0.45, 0.30, 0, 0.5, 0.24, 0.5), material: 'rubber-pad' },       // pad block
  ], name);
  return finish(merged);
}

/** Torus — concave everywhere, good hull/decomposition stress. */
export function torus(name = 'torus', segments = 72, rings = 36, R = 0.85, r = 0.32): OptMesh {
  const positions: number[] = []; const indices: number[] = []; const uvs: number[] = [];
  for (let j = 0; j <= rings; j++) {
    const phi = j / rings * Math.PI * 2;
    for (let i = 0; i <= segments; i++) {
      const th = i / segments * Math.PI * 2;
      positions.push(
        (R + r * Math.cos(phi)) * Math.cos(th),
        r * Math.sin(phi),
        (R + r * Math.cos(phi)) * Math.sin(th));
      uvs.push(i / segments, j / rings);
    }
  }
  const w = segments + 1;
  for (let j = 0; j < rings; j++) for (let i = 0; i < segments; i++) {
    const a = j * w + i, b = a + 1, c = a + w, d = c + 1;
    indices.push(a, c, b, b, c, d);
  }
  return finish({ name, positions, indices, uvs });
}
