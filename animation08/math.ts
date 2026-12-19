/**
 * Alpha.8 animation math: metres, +Y up, -Z forward (glTF / Godot basis).
 * Mat4 is column-major number[16], matching glTF node matrices.
 * Quat is [x, y, z, w]. Everything here is pure and deterministic.
 */
export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];
export type Mat4 = number[]; // column-major, length 16

export const V3 = {
  add: (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  scale: (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a: Vec3, b: Vec3): Vec3 => [
    a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: (a: Vec3) => Math.hypot(a[0], a[1], a[2]),
  dist: (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]),
  norm: (a: Vec3, fallback: Vec3 = [0, 1, 0]): Vec3 => {
    const l = Math.hypot(a[0], a[1], a[2]);
    return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [...fallback] as Vec3;
  },
  lerp: (a: Vec3, b: Vec3, t: number): Vec3 =>
    [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t],
  finite: (a: unknown): a is Vec3 =>
    Array.isArray(a) && a.length === 3 && a.every(x => Number.isFinite(x)),
};
export const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
export function check(ok: unknown, msg: string): asserts ok {
  if (!ok) throw new Error(`animation08: ${msg}`);
}
export function finiteNum(x: unknown, name: string, lo = -1e9, hi = 1e9): number {
  check(typeof x === 'number' && Number.isFinite(x) && x >= lo && x <= hi,
    `${name} must be a finite number in [${lo}, ${hi}], got ${String(x)}`);
  return x as number;
}

export const QUAT_IDENTITY: Quat = [0, 0, 0, 1];
export function quatNorm(q: Quat): Quat {
  const l = Math.hypot(q[0], q[1], q[2], q[3]);
  check(l > 1e-12 && Number.isFinite(l), 'zero or non-finite quaternion');
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}
export function quatMul(a: Quat, b: Quat): Quat { // apply b, then a
  const [ax, ay, az, aw] = a, [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}
export const quatConj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];
export function quatAxisAngle(axis: Vec3, radians: number): Quat {
  const a = V3.norm(axis, [1, 0, 0]); const s = Math.sin(radians / 2);
  return [a[0] * s, a[1] * s, a[2] * s, Math.cos(radians / 2)];
}
export function quatRotate(q: Quat, v: Vec3): Vec3 {
  const u: Vec3 = [q[0], q[1], q[2]];
  const t = V3.scale(V3.cross(u, v), 2);
  return V3.add(v, V3.add(V3.scale(t, q[3]), V3.cross(u, t)));
}
export function quatSlerp(aIn: Quat, bIn: Quat, t: number): Quat {
  const a = quatNorm(aIn); let b = quatNorm(bIn);
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  if (d < 0) { b = [-b[0], -b[1], -b[2], -b[3]]; d = -d; }
  if (d > 0.9995) return quatNorm([
    a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t]);
  const theta = Math.acos(clamp(d, -1, 1)), s = Math.sin(theta);
  const wa = Math.sin((1 - t) * theta) / s, wb = Math.sin(t * theta) / s;
  return [a[0] * wa + b[0] * wb, a[1] * wa + b[1] * wb,
          a[2] * wa + b[2] * wb, a[3] * wa + b[3] * wb];
}
/** Shortest-arc rotation taking unit-ish `from` to `to`. */
export function quatFromTo(from: Vec3, to: Vec3): Quat {
  const f = V3.norm(from), t = V3.norm(to);
  const d = clamp(V3.dot(f, t), -1, 1);
  if (d > 1 - 1e-10) return [...QUAT_IDENTITY] as Quat;
  if (d < -1 + 1e-10) { // opposite: any orthogonal axis, chosen deterministically
    const axis = Math.abs(f[0]) < 0.9 ? V3.cross(f, [1, 0, 0]) : V3.cross(f, [0, 1, 0]);
    return quatAxisAngle(axis, Math.PI);
  }
  const c = V3.cross(f, t);
  return quatNorm([c[0], c[1], c[2], 1 + d]);
}
export function quatAngleBetween(a: Quat, b: Quat): number {
  const d = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
  return 2 * Math.acos(clamp(d, 0, 1));
}

export const matIdentity = (): Mat4 => [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
export function matFromTRS(t: Vec3, qIn: Quat, s: Vec3 = [1, 1, 1]): Mat4 {
  const [x, y, z, w] = quatNorm(qIn);
  const xx = x*x, yy = y*y, zz = z*z, xy = x*y, xz = x*z, yz = y*z, wx = w*x, wy = w*y, wz = w*z;
  return [
    (1 - 2*(yy+zz)) * s[0], (2*(xy+wz)) * s[0], (2*(xz-wy)) * s[0], 0,
    (2*(xy-wz)) * s[1], (1 - 2*(xx+zz)) * s[1], (2*(yz+wx)) * s[1], 0,
    (2*(xz+wy)) * s[2], (2*(yz-wx)) * s[2], (1 - 2*(xx+yy)) * s[2], 0,
    t[0], t[1], t[2], 1,
  ];
}
export function matMul(a: Mat4, b: Mat4): Mat4 { // a * b (b applied first)
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++)
    o[c*4+r] = a[r]*b[c*4] + a[4+r]*b[c*4+1] + a[8+r]*b[c*4+2] + a[12+r]*b[c*4+3];
  return o;
}
export function matPoint(m: Mat4, p: Vec3): Vec3 {
  const w = m[3]*p[0] + m[7]*p[1] + m[11]*p[2] + m[15] || 1;
  return [
    (m[0]*p[0] + m[4]*p[1] + m[8]*p[2] + m[12]) / w,
    (m[1]*p[0] + m[5]*p[1] + m[9]*p[2] + m[13]) / w,
    (m[2]*p[0] + m[6]*p[1] + m[10]*p[2] + m[14]) / w,
  ];
}
export function matDir(m: Mat4, p: Vec3): Vec3 {
  return [
    m[0]*p[0] + m[4]*p[1] + m[8]*p[2],
    m[1]*p[0] + m[5]*p[1] + m[9]*p[2],
    m[2]*p[0] + m[6]*p[1] + m[10]*p[2],
  ];
}
export const matTranslation = (m: Mat4): Vec3 => [m[12], m[13], m[14]];
/** General 4x4 inverse (Gauss-Jordan); throws on singular input. */
export function matInvert(m: Mat4): Mat4 {
  check(m.length === 16 && m.every(Number.isFinite), 'matrix must be 16 finite numbers');
  const a: number[][] = [];
  for (let r = 0; r < 4; r++) {
    a.push([m[r], m[4+r], m[8+r], m[12+r], ...( [0,1,2,3].map(c => c === r ? 1 : 0) )]);
  }
  for (let col = 0; col < 4; col++) {
    let pivot = col;
    for (let r = col + 1; r < 4; r++) if (Math.abs(a[r][col]) > Math.abs(a[pivot][col])) pivot = r;
    check(Math.abs(a[pivot][col]) > 1e-14, 'singular matrix cannot be inverted');
    [a[col], a[pivot]] = [a[pivot], a[col]];
    const d = a[col][col];
    for (let k = 0; k < 8; k++) a[col][k] /= d;
    for (let r = 0; r < 4; r++) {
      if (r === col) continue;
      const f = a[r][col];
      for (let k = 0; k < 8; k++) a[r][k] -= f * a[col][k];
    }
  }
  const o = new Array(16).fill(0);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) o[c*4+r] = a[r][4+c];
  return o;
}
/** Rotation quaternion from a matrix assumed to carry at most uniform scale. */
export function quatFromMat(m: Mat4): Quat {
  const sx = Math.hypot(m[0], m[1], m[2]) || 1;
  const sy = Math.hypot(m[4], m[5], m[6]) || 1;
  const sz = Math.hypot(m[8], m[9], m[10]) || 1;
  const r00 = m[0]/sx, r10 = m[1]/sx, r20 = m[2]/sx;
  const r01 = m[4]/sy, r11 = m[5]/sy, r21 = m[6]/sy;
  const r02 = m[8]/sz, r12 = m[9]/sz, r22 = m[10]/sz;
  const tr = r00 + r11 + r22;
  let q: Quat;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    q = [(r21-r12)/s, (r02-r20)/s, (r10-r01)/s, s/4];
  } else if (r00 > r11 && r00 > r22) {
    const s = Math.sqrt(1 + r00 - r11 - r22) * 2;
    q = [s/4, (r01+r10)/s, (r02+r20)/s, (r21-r12)/s];
  } else if (r11 > r22) {
    const s = Math.sqrt(1 + r11 - r00 - r22) * 2;
    q = [(r01+r10)/s, s/4, (r12+r21)/s, (r02-r20)/s];
  } else {
    const s = Math.sqrt(1 + r22 - r00 - r11) * 2;
    q = [(r02+r20)/s, (r12+r21)/s, s/4, (r10-r01)/s];
  }
  return quatNorm(q);
}
/** Deterministic seeded RNG (mulberry32). Same seed => same stream, always. */
export function rng(seed: number): () => number {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
