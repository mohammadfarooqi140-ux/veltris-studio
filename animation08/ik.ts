/**
 * Inverse kinematics (Alpha.8): CCD and FABRIK over a joint-position chain.
 * Completed: both solvers, unreachable-target stretch, pole hint, FABRIK
 * per-joint bend limits, CCD per-step rotation cap, deterministic output.
 * Partial: solvers move joint positions; writing the result back as bone
 * rotations (with twist preservation) is not done here — see
 * chainRotations() for a basic aim-only conversion.
 * Deferred: full-body IK, foot locking, Jacobian/transpose solvers.
 */
import { type Vec3, type Quat, V3, check, finiteNum, clamp, quatFromTo, quatMul, quatNorm } from './math';

export interface IKOptions {
  target: Vec3;
  iterations?: number;     // default 32, cap 512
  tolerance?: number;      // metres, default 1e-4
  pole?: Vec3;             // hint point the chain should bend toward
  /** FABRIK: max bend angle at interior joints, degrees (default 180). */
  maxBendDeg?: number | number[];
  /** CCD: max rotation per joint per iteration, degrees (default 180). */
  maxStepDeg?: number;
}
export interface IKResult {
  positions: Vec3[]; reached: boolean; error: number; iterations: number;
}
function prepare(chain: Vec3[], opts: IKOptions) {
  check(Array.isArray(chain) && chain.length >= 2, 'IK chain needs at least 2 joints');
  check(chain.length <= 128, 'IK chain exceeds 128 joints');
  chain.forEach((p, i) => check(V3.finite(p), `chain joint ${i} not finite Vec3`));
  check(V3.finite(opts.target), 'IK target must be finite Vec3');
  if (opts.pole !== undefined) check(V3.finite(opts.pole), 'pole must be finite Vec3');
  const lengths: number[] = [];
  for (let i = 0; i < chain.length - 1; i++) {
    const l = V3.dist(chain[i], chain[i + 1]);
    check(l > 1e-9, `chain segment ${i} has zero length`);
    lengths.push(l);
  }
  const iterations = Math.floor(finiteNum(opts.iterations ?? 32, 'iterations', 1, 512));
  const tolerance = finiteNum(opts.tolerance ?? 1e-4, 'tolerance', 0, 10);
  const pos = chain.map(p => [...p] as Vec3);
  // Pole pre-bend: nudge interior joints toward the pole so a straight chain
  // has a defined bend direction. Small and proportional to sin(pi*u).
  if (opts.pole) {
    const root = pos[0], tip = pos[pos.length - 1];
    const axis = V3.norm(V3.sub(tip, root), [1, 0, 0]);
    const toPole = V3.sub(opts.pole, root);
    const perp = V3.sub(toPole, V3.scale(axis, V3.dot(toPole, axis)));
    const perpLen = V3.len(perp);
    if (perpLen > 1e-9) {
      const dir = V3.scale(perp, 1 / perpLen);
      const total = lengths.reduce((a, b) => a + b, 0);
      for (let i = 1; i < pos.length - 1; i++) {
        const u = i / (pos.length - 1);
        pos[i] = V3.add(pos[i], V3.scale(dir, Math.sin(Math.PI * u) * total * 0.05));
      }
      // Restore segment lengths root->tip after the nudge.
      for (let i = 1; i < pos.length; i++)
        pos[i] = V3.add(pos[i - 1], V3.scale(V3.norm(V3.sub(pos[i], pos[i - 1]),
          V3.sub(chain[i], chain[i - 1])), lengths[i - 1]));
    }
  }
  return { pos, lengths, iterations, tolerance, root: [...chain[0]] as Vec3 };
}
const bendLimit = (opts: IKOptions, joint: number): number => {
  const v = Array.isArray(opts.maxBendDeg) ? opts.maxBendDeg[joint - 1] : opts.maxBendDeg;
  return (finiteNum(v ?? 180, 'maxBendDeg', 0, 180) * Math.PI) / 180;
};
/** Clamp the bend at interior joint i by rotating the downstream segment
 *  direction toward the upstream direction until within `limit` radians. */
function clampBend(pos: Vec3[], i: number, limit: number) {
  if (limit >= Math.PI) return;
  const a = V3.norm(V3.sub(pos[i], pos[i - 1]));
  const segLen = V3.dist(pos[i], pos[i + 1]);
  const b = V3.norm(V3.sub(pos[i + 1], pos[i]), a);
  const angle = Math.acos(clamp(V3.dot(a, b), -1, 1));
  if (angle <= limit) return;
  // Slerp direction b toward a by the excess fraction.
  const u = (angle - limit) / angle;
  const sinA = Math.sin(angle) || 1;
  const dir = V3.norm(V3.add(
    V3.scale(b, Math.sin((1 - u) * angle) / sinA),
    V3.scale(a, Math.sin(u * angle) / sinA)), a);
  const delta = V3.sub(V3.add(pos[i], V3.scale(dir, segLen)), pos[i + 1]);
  for (let j = i + 1; j < pos.length; j++) pos[j] = V3.add(pos[j], delta);
}

export function solveFABRIK(chain: Vec3[], opts: IKOptions): IKResult {
  const { pos, lengths, iterations, tolerance, root } = prepare(chain, opts);
  const total = lengths.reduce((a, b) => a + b, 0);
  const target = opts.target;
  if (V3.dist(root, target) > total) { // unreachable: stretch straight at it
    const dir = V3.norm(V3.sub(target, root), [1, 0, 0]);
    for (let i = 1; i < pos.length; i++) pos[i] = V3.add(pos[i - 1], V3.scale(dir, lengths[i - 1]));
    const error = V3.dist(pos[pos.length - 1], target);
    return { positions: pos, reached: error <= tolerance, error, iterations: 0 };
  }
  let used = 0;
  for (; used < iterations; used++) {
    if (V3.dist(pos[pos.length - 1], target) <= tolerance) break;
    pos[pos.length - 1] = [...target] as Vec3;
    for (let i = pos.length - 2; i >= 0; i--) // backward
      pos[i] = V3.add(pos[i + 1], V3.scale(
        V3.norm(V3.sub(pos[i], pos[i + 1]), [1, 0, 0]), lengths[i]));
    pos[0] = [...root] as Vec3;
    for (let i = 1; i < pos.length; i++) { // forward, with bend limits
      pos[i] = V3.add(pos[i - 1], V3.scale(
        V3.norm(V3.sub(pos[i], pos[i - 1]), [1, 0, 0]), lengths[i - 1]));
      if (i > 1 || pos.length > 2) {
        // Bend at joint i-1 is decided once segment i-1 is placed.
        if (i - 1 >= 1) clampBend(pos, i - 1, bendLimit(opts, i - 1));
      }
    }
  }
  const error = V3.dist(pos[pos.length - 1], target);
  return { positions: pos, reached: error <= tolerance, error, iterations: used };
}

export function solveCCD(chain: Vec3[], opts: IKOptions): IKResult {
  const { pos, lengths, iterations, tolerance } = prepare(chain, opts);
  const maxStep = (finiteNum(opts.maxStepDeg ?? 180, 'maxStepDeg', 0.01, 180) * Math.PI) / 180;
  const target = opts.target;
  let used = 0;
  for (; used < iterations; used++) {
    if (V3.dist(pos[pos.length - 1], target) <= tolerance) break;
    for (let i = pos.length - 2; i >= 0; i--) {
      const tip = pos[pos.length - 1];
      const toTip = V3.sub(tip, pos[i]), toTarget = V3.sub(target, pos[i]);
      if (V3.len(toTip) < 1e-12 || V3.len(toTarget) < 1e-12) continue;
      let q = quatFromTo(toTip, toTarget);
      const angle = 2 * Math.acos(clamp(Math.abs(q[3]), 0, 1));
      if (angle > maxStep) { // cap this joint's step, keep the axis
        const s = Math.hypot(q[0], q[1], q[2]) || 1;
        const axis: Vec3 = [q[0] / s, q[1] / s, q[2] / s];
        const half = maxStep / 2, sh = Math.sin(half);
        q = [axis[0] * sh, axis[1] * sh, axis[2] * sh, Math.cos(half)];
      }
      for (let j = i + 1; j < pos.length; j++) {
        const rel = V3.sub(pos[j], pos[i]);
        const u: Vec3 = [q[0], q[1], q[2]];
        const t = V3.scale(V3.cross(u, rel), 2);
        pos[j] = V3.add(pos[i], V3.add(rel, V3.add(V3.scale(t, q[3]), V3.cross(u, t))));
      }
    }
    void lengths;
  }
  const error = V3.dist(pos[pos.length - 1], target);
  return { positions: pos, reached: error <= tolerance, error, iterations: used };
}

/**
 * Basic aim-only conversion: per-joint world-space delta rotations that take
 * the rest chain directions to the solved chain directions. Twist around
 * each segment is not preserved — treat as experimental write-back.
 */
export function chainRotations(rest: Vec3[], solved: Vec3[]): Quat[] {
  check(rest.length === solved.length && rest.length >= 2, 'chain length mismatch');
  const out: Quat[] = [];
  let parentDelta: Quat = [0, 0, 0, 1];
  for (let i = 0; i < rest.length - 1; i++) {
    const restDir = V3.sub(rest[i + 1], rest[i]);
    const solvedDir = V3.sub(solved[i + 1], solved[i]);
    check(V3.len(restDir) > 1e-9 && V3.len(solvedDir) > 1e-9, `zero segment ${i}`);
    const worldDelta = quatFromTo(restDir, solvedDir);
    // Local delta relative to the parent's world delta.
    const local = quatNorm(quatMul(
      [-parentDelta[0], -parentDelta[1], -parentDelta[2], parentDelta[3]], worldDelta));
    out.push(local);
    parentDelta = worldDelta;
  }
  return out;
}
