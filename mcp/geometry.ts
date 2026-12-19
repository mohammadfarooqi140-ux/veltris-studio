/**
 * Pure geometry builders for the agent scene tools.
 * Everything here emits plain {vertices, faces} polygon data for the native
 * `create_mesh` op — no engine state, fully unit-testable.
 * Units are metres, Y-up, matching the native scene model.
 */
export type V3 = [number, number, number];
export type MeshData = { vertices: V3[]; faces: number[][] };

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
export function assertVec3(v: unknown, name: string): V3 {
  if (!Array.isArray(v) || v.length !== 3 || !v.every(finite))
    throw new Error(`${name} must be [x,y,z] finite numbers`);
  return [v[0], v[1], v[2]];
}

/** Axis-aligned box mesh centred at `center` (local space). Used for boolean cutters. */
export function boxMesh(center: V3, size: V3): MeshData {
  const [cx, cy, cz] = center, [hx, hy, hz] = size.map((s) => s / 2) as V3;
  if (size.some((s) => !(s > 0))) throw new Error('box size components must be > 0');
  const vertices: V3[] = [
    [cx - hx, cy - hy, cz - hz], [cx + hx, cy - hy, cz - hz],
    [cx + hx, cy + hy, cz - hz], [cx - hx, cy + hy, cz - hz],
    [cx - hx, cy - hy, cz + hz], [cx + hx, cy - hy, cz + hz],
    [cx + hx, cy + hy, cz + hz], [cx - hx, cy + hy, cz + hz],
  ];
  const faces = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 4, 7, 3], [1, 2, 6, 5], [0, 1, 5, 4], [3, 7, 6, 2]];
  return { vertices, faces };
}

/**
 * Extrude a simple 2D polygon (XZ plane, [x,z] pairs) vertically by `height`.
 * Polygon must be simple (non-self-intersecting); winding is normalised so the
 * top face points +Y. Caps are ear-clipped, so concave profiles cap
 * correctly. For holes, taper or twist use the native create_extrusion op.
 */
export function extrudePolygon(profile: [number, number][], height: number, baseY = 0): MeshData {
  if (!Array.isArray(profile) || profile.length < 3) throw new Error('profile needs >= 3 [x,z] points');
  if (!finite(height) || height === 0) throw new Error('height must be a non-zero number');
  const pts = profile.map((p, i) => {
    if (!Array.isArray(p) || p.length !== 2 || !p.every(finite)) throw new Error(`profile[${i}] must be [x,z]`);
    return [p[0], p[1]] as [number, number];
  });
  // Signed area in XZ; we want CCW when viewed from +Y (x right, z toward viewer
  // means CCW from above is negative shoelace in (x,z) coords).
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, z1] = pts[i]!, [x2, z2] = pts[(i + 1) % pts.length]!;
    area += x1 * z2 - x2 * z1;
  }
  if (Math.abs(area) < 1e-12) throw new Error('profile polygon has zero area');
  const ordered = area > 0 ? [...pts].reverse() : pts;
  const n = ordered.length, y0 = baseY, y1 = baseY + height;
  const vertices: V3[] = [
    ...ordered.map(([x, z]): V3 => [x, y0, z]),
    ...ordered.map(([x, z]): V3 => [x, y1, z]),
  ];
  const faces: number[][] = [];
  // Ear-clip the cap (ordered is clockwise in xz, so ears turn clockwise).
  const cross = (a: number, b: number, c: number) =>
    (ordered[b]![0] - ordered[a]![0]) * (ordered[c]![1] - ordered[a]![1]) -
    (ordered[b]![1] - ordered[a]![1]) * (ordered[c]![0] - ordered[a]![0]);
  const live = ordered.map((_, i) => i);
  const capTris: [number, number, number][] = [];
  while (live.length > 3) {
    const m = live.length;
    let clipped = false;
    for (let i = 0; i < m; i++) {
      const a = live[(i + m - 1) % m]!, b = live[i]!, c = live[(i + 1) % m]!;
      if (cross(a, b, c) >= -1e-14) continue;
      const blocked = live.some((d) => d !== a && d !== b && d !== c &&
        cross(a, b, d) <= 1e-14 && cross(b, c, d) <= 1e-14 && cross(c, a, d) <= 1e-14);
      if (blocked) continue;
      capTris.push([a, b, c]);
      live.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) throw new Error('profile polygon is not simple (cap triangulation failed)');
  }
  if (cross(live[0]!, live[1]!, live[2]!) >= -1e-14)
    throw new Error('profile polygon is not simple (degenerate cap ear)');
  capTris.push([live[0]!, live[1]!, live[2]!]);
  for (const [a, b, c] of capTris) {
    faces.push([c, b, a]);                  // bottom, normal -Y (for height > 0)
    faces.push([n + a, n + b, n + c]);      // top, normal +Y
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    faces.push([i, j, n + j, n + i]);
  }
  if (height < 0) for (const f of faces) f.reverse();
  return { vertices, faces };
}

/**
 * Revolve a profile of [radius, y] points around the Y axis.
 * Radius 0 points collapse to a pole vertex. `segments` around, capped only
 * where the profile itself reaches radius 0 (open otherwise — by design, so
 * tubes/vases can stay open; close the profile to close the solid).
 */
export function revolveProfile(profile: [number, number][], segments = 32): MeshData {
  if (!Array.isArray(profile) || profile.length < 2) throw new Error('profile needs >= 2 [radius,y] points');
  if (!Number.isInteger(segments) || segments < 3 || segments > 256)
    throw new Error('segments must be an integer 3..256');
  const pts = profile.map((p, i) => {
    if (!Array.isArray(p) || p.length !== 2 || !p.every(finite)) throw new Error(`profile[${i}] must be [radius,y]`);
    if (p[0] < 0) throw new Error(`profile[${i}] radius must be >= 0`);
    return [p[0], p[1]] as [number, number];
  });
  const vertices: V3[] = [], faces: number[][] = [], rings: number[][] = [];
  for (const [r, y] of pts) {
    if (r === 0) { rings.push([vertices.push([0, y, 0]) - 1]); continue; }
    const ring: number[] = [];
    for (let s = 0; s < segments; s++) {
      const a = (s / segments) * Math.PI * 2;
      ring.push(vertices.push([r * Math.cos(a), y, r * Math.sin(a)]) - 1);
    }
    rings.push(ring);
  }
  for (let i = 0; i < rings.length - 1; i++) {
    const a = rings[i]!, b = rings[i + 1]!;
    if (a.length === 1 && b.length === 1) continue;
    for (let s = 0; s < segments; s++) {
      const t = (s + 1) % segments;
      if (a.length === 1) faces.push([a[0]!, b[t]!, b[s]!]);
      else if (b.length === 1) faces.push([a[s]!, a[t]!, b[0]!]);
      else faces.push([a[s]!, a[t]!, b[t]!, b[s]!]);
    }
  }
  return { vertices, faces };
}

/** Validate caller-supplied custom mesh data before it reaches the engine. */
export function validateMeshData(vertices: unknown, faces: unknown): MeshData {
  if (!Array.isArray(vertices) || vertices.length < 3 || vertices.length > 200_000)
    throw new Error('vertices must be an array of 3..200000 [x,y,z]');
  const vs = vertices.map((v, i) => assertVec3(v, `vertices[${i}]`));
  if (!Array.isArray(faces) || faces.length < 1 || faces.length > 200_000)
    throw new Error('faces must be an array of 1..200000 index lists');
  const fs = faces.map((f, i) => {
    if (!Array.isArray(f) || f.length < 3 || f.length > 64) throw new Error(`faces[${i}] must list 3..64 indices`);
    return f.map((ix) => {
      if (!Number.isInteger(ix) || ix < 0 || ix >= vs.length)
        throw new Error(`faces[${i}] index ${ix} out of range 0..${vs.length - 1}`);
      return ix as number;
    });
  });
  return { vertices: vs, faces: fs };
}

/** Native transform application, mirroring core/src/model.rs exactly:
 * scale, then intrinsic XYZ rotation (Z applied first), then translate. */
export function applyTransform(p: V3, t: { position: V3; rotation: V3; scale: V3 }): V3 {
  const q: V3 = [p[0] * t.scale[0], p[1] * t.scale[1], p[2] * t.scale[2]];
  for (const i of [2, 1, 0]) {
    const a = (i + 1) % 3, b = (i + 2) % 3;
    const s = Math.sin(t.rotation[i]!), c = Math.cos(t.rotation[i]!);
    const qa = q[a]! * c - q[b]! * s, qb = q[a]! * s + q[b]! * c;
    q[a] = qa; q[b] = qb;
  }
  return [q[0] + t.position[0], q[1] + t.position[1], q[2] + t.position[2]];
}

export type Bounds = { min: V3; max: V3 };
export function boundsOf(points: V3[]): Bounds {
  const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
  for (const p of points) for (let i = 0; i < 3; i++) {
    if (p[i]! < min[i]!) min[i] = p[i]!;
    if (p[i]! > max[i]!) max[i] = p[i]!;
  }
  return { min, max };
}
export function mergeBounds(list: Bounds[]): Bounds | null {
  if (!list.length) return null;
  return boundsOf(list.flatMap((b) => [b.min, b.max]));
}
export const boundsCenter = (b: Bounds): V3 =>
  [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
export const boundsSize = (b: Bounds): V3 =>
  [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];

/** sRGB hex (#RRGGBB) -> linear RGBA 0..1 as native materials expect. */
export function hexToLinearRgba(hex: string, alpha = 1): [number, number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) throw new Error(`color must be #RRGGBB, got ${JSON.stringify(hex)}`);
  const n = parseInt(m[1]!, 16);
  const lin = (c: number) => { const s = c / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return [lin(n >> 16), lin((n >> 8) & 255), lin(n & 255), alpha];
}
export function linearToHex(rgba: number[]): string {
  const enc = (c: number) => {
    const s = c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
    return Math.max(0, Math.min(255, Math.round(s * 255))).toString(16).padStart(2, '0');
  };
  return '#' + rgba.slice(0, 3).map(enc).join('');
}
