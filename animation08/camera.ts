/**
 * Camera paths + timelines (Alpha.8).
 * Completed: Catmull-Rom path with arc-length reparameterisation, keyframed
 * camera timeline (position/target/fov, per-key easing, loop or clamp),
 * look-at quaternion/matrix, orbit helper, deterministic handheld shake.
 * Partial: path is uniform Catmull-Rom (not centripetal — tight point
 * clusters can overshoot); no collision avoidance / framing solver.
 * Deferred: depth-of-field / focus pulling, multi-camera edit decision lists
 * (cinema07 editorial already covers shot lists).
 */
import {
  type Vec3, type Quat, type Mat4, V3, check, finiteNum, clamp,
  quatFromTo, quatMul, quatAxisAngle, matFromTRS, rng,
} from './math';

export type Easing = 'linear' | 'smooth' | 'ease-in' | 'ease-out' | 'ease-in-out';
export const EASINGS: Record<Easing, (t: number) => number> = {
  linear: t => t,
  smooth: t => t * t * (3 - 2 * t),
  'ease-in': t => t * t,
  'ease-out': t => 1 - (1 - t) * (1 - t),
  'ease-in-out': t => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
};
function catmull(p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, t: number): Vec3 {
  const t2 = t * t, t3 = t2 * t;
  return [0, 1, 2].map(i => 0.5 * (
    2 * p1[i] + (-p0[i] + p2[i]) * t +
    (2 * p0[i] - 5 * p1[i] + 4 * p2[i] - p3[i]) * t2 +
    (-p0[i] + 3 * p1[i] - 3 * p2[i] + p3[i]) * t3)) as Vec3;
}
export class CameraPath {
  private points: Vec3[];
  private table: { u: number; length: number }[] = [];
  readonly length: number;
  constructor(points: Vec3[], private closed = false) {
    check(Array.isArray(points) && points.length >= 2, 'camera path needs >= 2 points');
    check(points.length <= 1024, 'camera path exceeds 1024 points');
    points.forEach((p, i) => check(V3.finite(p), `path point ${i} not finite Vec3`));
    this.points = points.map(p => [...p] as Vec3);
    // Arc-length table: 16 samples per segment, deterministic.
    let total = 0; let prev = this.sample(0);
    this.table.push({ u: 0, length: 0 });
    const samples = (this.points.length - (closed ? 0 : 1)) * 16;
    for (let s = 1; s <= samples; s++) {
      const u = s / samples;
      const p = this.sample(u);
      total += V3.dist(prev, p); prev = p;
      this.table.push({ u, length: total });
    }
    this.length = total;
  }
  /** Position at parameter u in [0,1] (not arc-length uniform). */
  sample(uIn: number): Vec3 {
    const n = this.points.length;
    const segments = this.closed ? n : n - 1;
    let u = this.closed ? ((uIn % 1) + 1) % 1 : clamp(uIn, 0, 1);
    if (!this.closed && u === 1) return [...this.points[n - 1]] as Vec3;
    const scaled = u * segments;
    const seg = Math.min(Math.floor(scaled), segments - 1);
    const t = scaled - seg;
    const at = (i: number): Vec3 => this.closed
      ? this.points[((i % n) + n) % n]
      : this.points[clamp(i, 0, n - 1)];
    return catmull(at(seg - 1), at(seg), at(seg + 1), at(seg + 2), t);
  }
  /** Position at constant-speed parameter u in [0,1] (arc-length mapped). */
  sampleUniform(uIn: number): Vec3 {
    const u = this.closed ? ((uIn % 1) + 1) % 1 : clamp(uIn, 0, 1);
    const target = u * this.length;
    let lo = 0, hi = this.table.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (this.table[mid].length < target) lo = mid + 1; else hi = mid; }
    const b = this.table[lo], a = this.table[Math.max(0, lo - 1)];
    const span = b.length - a.length;
    const mapped = span > 1e-12 ? a.u + (b.u - a.u) * ((target - a.length) / span) : b.u;
    return this.sample(mapped);
  }
  tangent(u: number): Vec3 {
    const e = 1e-4;
    return V3.norm(V3.sub(this.sampleUniform(u + e), this.sampleUniform(u - e)), [0, 0, -1]);
  }
}

export interface CameraKey {
  time: number; position: Vec3; target: Vec3;
  fov?: number;            // vertical degrees, default 50
  roll?: number;           // radians around view axis, default 0
  easing?: Easing;         // easing INTO this key from the previous
}
export interface CameraPose {
  position: Vec3; target: Vec3; fov: number; roll: number;
  quaternion: Quat; matrix: Mat4; forward: Vec3;
}
export function lookAtQuat(position: Vec3, target: Vec3, roll = 0): Quat {
  check(V3.finite(position) && V3.finite(target), 'lookAt needs finite Vec3s');
  const forward = V3.sub(target, position);
  check(V3.len(forward) > 1e-9, 'camera position equals target');
  // Camera looks down -Z; rotate -Z onto the view direction, then roll.
  const q = quatFromTo([0, 0, -1], forward);
  return roll ? quatMul(q, quatAxisAngle([0, 0, 1], roll)) : q;
}
export function makeCameraPose(
  position: Vec3, target: Vec3, fov = 50, roll = 0,
): CameraPose {
  finiteNum(fov, 'fov', 1, 179);
  const quaternion = lookAtQuat(position, target, roll);
  return {
    position: [...position] as Vec3, target: [...target] as Vec3, fov, roll,
    quaternion, matrix: matFromTRS(position, quaternion),
    forward: V3.norm(V3.sub(target, position), [0, 0, -1]),
  };
}
export class CameraTimeline {
  readonly duration: number;
  constructor(private keys: CameraKey[], private opts: { loop?: boolean; smoothPath?: boolean } = {}) {
    check(Array.isArray(keys) && keys.length >= 1, 'camera timeline needs >= 1 key');
    keys.forEach((k, i) => {
      finiteNum(k.time, `key ${i} time`, 0, 36000);
      check(V3.finite(k.position) && V3.finite(k.target), `key ${i} position/target`);
      if (k.fov !== undefined) finiteNum(k.fov, `key ${i} fov`, 1, 179);
      if (k.easing !== undefined) check(Object.hasOwn(EASINGS, k.easing), `key ${i} bad easing ${k.easing}`); // hasOwn: '__proto__' in {} is true
      if (i > 0) check(k.time > keys[i - 1].time, 'camera key times must strictly increase');
    });
    this.duration = keys[keys.length - 1].time;
  }
  sample(time: number): CameraPose {
    finiteNum(time, 'sample time');
    const keys = this.keys;
    let t = time;
    if (this.opts.loop && this.duration > 0)
      t = ((time % this.duration) + this.duration) % this.duration;
    else t = clamp(time, 0, this.duration);
    if (keys.length === 1 || t <= keys[0].time)
      return makeCameraPose(keys[0].position, keys[0].target, keys[0].fov ?? 50, keys[0].roll ?? 0);
    let hi = 1; while (hi < keys.length - 1 && keys[hi].time < t) hi++;
    const a = keys[hi - 1], b = keys[hi];
    const raw = (t - a.time) / (b.time - a.time);
    const u = EASINGS[b.easing ?? 'smooth'](clamp(raw, 0, 1));
    let position: Vec3;
    if (this.opts.smoothPath && keys.length > 2) {
      const at = (i: number) => keys[clamp(i, 0, keys.length - 1)].position;
      position = catmull(at(hi - 2), a.position, b.position, at(hi + 1), u);
    } else position = V3.lerp(a.position, b.position, u);
    const target = V3.lerp(a.target, b.target, u);
    const fov = (a.fov ?? 50) + ((b.fov ?? 50) - (a.fov ?? 50)) * u;
    const roll = (a.roll ?? 0) + ((b.roll ?? 0) - (a.roll ?? 0)) * u;
    return makeCameraPose(position, target, fov, roll);
  }
  /** Bake poses at fps for [start, end] — deterministic frame list. */
  bake(fps: number, start = 0, end = this.duration): CameraPose[] {
    finiteNum(fps, 'fps', 0.01, 480);
    check(end >= start, 'bake end before start');
    const frames = Math.floor((end - start) * fps) + 1;
    check(frames <= 100_000, 'bake exceeds 100k frames');
    return Array.from({ length: frames }, (_, i) => this.sample(start + i / fps));
  }
}
export function orbitCamera(
  center: Vec3, radius: number, height: number, angleRad: number, fov = 50,
): CameraPose {
  finiteNum(radius, 'radius', 1e-6, 1e6); finiteNum(height, 'height');
  finiteNum(angleRad, 'angle');
  const position: Vec3 = [
    center[0] + Math.sin(angleRad) * radius, center[1] + height,
    center[2] + Math.cos(angleRad) * radius];
  return makeCameraPose(position, center, fov);
}
/** Deterministic handheld shake offset (seeded value noise, smooth). */
export function cameraShake(time: number, seed = 1, amplitude = 0.01, frequency = 2): Vec3 {
  finiteNum(time, 'time'); finiteNum(amplitude, 'amplitude', 0, 10);
  finiteNum(frequency, 'frequency', 0, 60);
  const out: Vec3 = [0, 0, 0];
  for (let axis = 0; axis < 3; axis++) {
    const r = rng(seed * 7919 + axis * 104729);
    // Sum of two sines with seeded phases — smooth, bounded, reproducible.
    const p1 = r() * Math.PI * 2, p2 = r() * Math.PI * 2;
    out[axis] = amplitude * (
      0.7 * Math.sin(time * frequency * Math.PI * 2 + p1) +
      0.3 * Math.sin(time * frequency * 2.7 * Math.PI * 2 + p2));
  }
  return out;
}
