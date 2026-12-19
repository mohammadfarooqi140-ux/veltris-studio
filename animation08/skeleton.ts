/**
 * Skeletal animation (Alpha.8): bone hierarchy, FK pose evaluation, clip
 * sampling, and CPU skinning (linear-blend + dual-quaternion).
 *
 * Completed: validation, rest/inverse-bind matrices, FK, clip sampling with
 * loop/clamp, LBS skinning of positions+normals, weight pruning/normalising,
 * distance-based auto-weights.
 * Experimental: dual-quaternion skinning (assumes ~uniform bone scale;
 * non-uniform scale is approximated, see skinVertices).
 * Deferred: morph targets in this module (existing authoring shapes cover
 * the native scene), GPU skinning, IK-driven pose write-back (ik.ts solves
 * joint positions; converting back to bone rotations is caller work).
 */
import {
  type Vec3, type Quat, type Mat4, V3, check, finiteNum, QUAT_IDENTITY,
  quatNorm, quatSlerp, matFromTRS, matMul, matPoint, matInvert,
  matTranslation, quatFromMat, quatMul, quatConj, clamp,
} from './math';

export interface BoneDef {
  name: string;
  parent: string | null;
  translation: Vec3;
  rotation?: Quat;   // rest local rotation, default identity
  scale?: Vec3;      // rest local scale, default [1,1,1]
}
export interface Skeleton {
  bones: BoneDef[];              // topologically sorted, parents first
  index: Map<string, number>;
  restLocal: Mat4[];
  restWorld: Mat4[];
  inverseBind: Mat4[];
  height: number;                // rest world Y span of bone origins
}
export type Pose = Record<string, { translation?: Vec3; rotation?: Quat; scale?: Vec3 }>;

const MAX_BONES = 512;
export function createSkeleton(defs: BoneDef[]): Skeleton {
  check(Array.isArray(defs) && defs.length > 0, 'skeleton needs at least one bone');
  check(defs.length <= MAX_BONES, `skeleton exceeds ${MAX_BONES} bones`);
  const byName = new Map<string, BoneDef>();
  for (const d of defs) {
    check(d && typeof d.name === 'string' && d.name.length > 0 && d.name.length <= 128,
      'bone name must be a non-empty string');
    check(!byName.has(d.name), `duplicate bone name ${d.name}`);
    check(V3.finite(d.translation), `bone ${d.name} translation must be finite Vec3`);
    if (d.rotation !== undefined)
      check(Array.isArray(d.rotation) && d.rotation.length === 4 &&
        d.rotation.every(Number.isFinite), `bone ${d.name} rotation must be finite Quat`);
    if (d.scale !== undefined) {
      check(V3.finite(d.scale) && d.scale.every(s => s !== 0),
        `bone ${d.name} scale must be finite and non-zero`);
    }
    byName.set(d.name, {
      name: d.name, parent: d.parent ?? null,
      translation: [...d.translation] as Vec3,
      rotation: d.rotation ? quatNorm(d.rotation) : [...QUAT_IDENTITY] as Quat,
      scale: d.scale ? [...d.scale] as Vec3 : [1, 1, 1],
    });
  }
  for (const d of byName.values())
    if (d.parent !== null) check(byName.has(d.parent), `bone ${d.name} parent ${d.parent} missing`);
  // Topological order with cycle detection (iterative DFS, input order kept).
  const bones: BoneDef[] = []; const state = new Map<string, 1 | 2>();
  const visit = (name: string, trail: string[]) => {
    const st = state.get(name);
    if (st === 2) return;
    check(st !== 1, `bone hierarchy cycle: ${[...trail, name].join(' -> ')}`);
    state.set(name, 1);
    const d = byName.get(name)!;
    if (d.parent !== null) visit(d.parent, [...trail, name]);
    state.set(name, 2); bones.push(d);
  };
  for (const d of defs) visit(d.name, []);
  const index = new Map(bones.map((b, i) => [b.name, i]));
  const restLocal = bones.map(b => matFromTRS(b.translation, b.rotation!, b.scale!));
  const restWorld: Mat4[] = [];
  bones.forEach((b, i) => {
    restWorld.push(b.parent === null ? restLocal[i]
      : matMul(restWorld[index.get(b.parent)!], restLocal[i]));
  });
  const ys = restWorld.map(m => m[13]);
  return {
    bones, index, restLocal, restWorld,
    inverseBind: restWorld.map(matInvert),
    height: Math.max(...ys) - Math.min(...ys),
  };
}

export interface EvaluatedPose { local: Mat4[]; world: Mat4[]; skin: Mat4[] }
export function evaluatePose(skel: Skeleton, pose: Pose = {}): EvaluatedPose {
  for (const name of Object.keys(pose))
    check(skel.index.has(name), `pose references unknown bone ${name}`);
  const local: Mat4[] = [], world: Mat4[] = [], skin: Mat4[] = [];
  skel.bones.forEach((b, i) => {
    // hasOwn: a bone named '__proto__'/'constructor' must not read the
    // inherited Object.prototype members as its pose entry.
    const p = (Object.hasOwn(pose, b.name) ? pose[b.name] : undefined) ?? {};
    if (p.translation !== undefined) check(V3.finite(p.translation), `pose ${b.name} translation`);
    if (p.scale !== undefined)
      check(V3.finite(p.scale) && p.scale.every(s => s !== 0), `pose ${b.name} scale`);
    local.push(matFromTRS(p.translation ?? b.translation,
      p.rotation ?? b.rotation!, p.scale ?? b.scale!));
    world.push(b.parent === null ? local[i]
      : matMul(world[skel.index.get(b.parent)!], local[i]));
    skin.push(matMul(world[i], skel.inverseBind[i]));
  });
  return { local, world, skin };
}
export const boneWorldPositions = (skel: Skeleton, pose: Pose = {}): Vec3[] =>
  evaluatePose(skel, pose).world.map(matTranslation);

// ---------------------------------------------------------------- clips
export type Channel = 'translation' | 'rotation' | 'scale';
export interface ClipTrack {
  bone: string; channel: Channel;
  times: number[]; values: (Vec3 | Quat)[];
}
export interface Clip08 {
  name: string; duration: number; loop?: boolean; tracks: ClipTrack[];
}
export function validateClip(skel: Skeleton, clip: Clip08): Clip08 {
  check(clip && typeof clip.name === 'string' && clip.name.length > 0, 'clip needs a name');
  finiteNum(clip.duration, 'clip duration', 0, 3600);
  check(Array.isArray(clip.tracks), 'clip tracks must be an array');
  const seen = new Set<string>();
  for (const t of clip.tracks) {
    check(skel.index.has(t.bone), `clip ${clip.name} track bone ${t.bone} not in skeleton`);
    check(['translation', 'rotation', 'scale'].includes(t.channel), `bad channel ${t.channel}`);
    const key = `${t.bone}:${t.channel}`;
    check(!seen.has(key), `duplicate track ${key}`); seen.add(key);
    check(Array.isArray(t.times) && t.times.length > 0 &&
      t.times.length === t.values.length, `track ${key} times/values length mismatch`);
    const want = t.channel === 'rotation' ? 4 : 3;
    t.times.forEach((time, i) => {
      finiteNum(time, `track ${key} time`, 0, Math.max(clip.duration, 0));
      if (i > 0) check(time > t.times[i - 1], `track ${key} times must strictly increase`);
      const v = t.values[i];
      check(Array.isArray(v) && v.length === want && v.every(Number.isFinite),
        `track ${key} value ${i} must be ${want} finite numbers`);
    });
  }
  return clip;
}
/** Sample a clip at `time` seconds into a Pose. Loops or clamps per clip. */
export function sampleClip(skel: Skeleton, clip: Clip08, time: number): Pose {
  validateClip(skel, clip);
  finiteNum(time, 'sample time');
  let t = time;
  if (clip.duration > 0 && clip.loop) t = ((time % clip.duration) + clip.duration) % clip.duration;
  else t = clamp(time, 0, clip.duration);
  // Null-prototype: assigning pose['__proto__'] on a plain object would
  // mutate Object.prototype instead of recording that bone's channel.
  const pose: Pose = Object.create(null);
  for (const track of clip.tracks) {
    const { times, values } = track;
    let v: Vec3 | Quat;
    if (t <= times[0]) v = values[0];
    else if (t >= times[times.length - 1]) v = values[values.length - 1];
    else {
      let hi = 1; while (times[hi] < t) hi++;
      const lo = hi - 1, u = (t - times[lo]) / (times[hi] - times[lo]);
      v = track.channel === 'rotation'
        ? quatSlerp(values[lo] as Quat, values[hi] as Quat, u)
        : V3.lerp(values[lo] as Vec3, values[hi] as Vec3, u);
    }
    (pose[track.bone] ??= {})[track.channel] = [...v] as never;
  }
  return pose;
}

// ------------------------------------------------------------- skinning
export interface SkinWeights {
  /** Flat per-vertex bone indices, `influences` per vertex. */
  joints: number[]; weights: number[]; influences: number;
}
/** Prune arbitrary influence lists to top-K, renormalised. Deterministic ties. */
export function pruneWeights(
  perVertex: { bone: number; weight: number }[][], maxInfluences = 4,
): SkinWeights {
  check(Number.isInteger(maxInfluences) && maxInfluences >= 1 && maxInfluences <= 8,
    'maxInfluences must be 1..8');
  const joints: number[] = [], weights: number[] = [];
  perVertex.forEach((list, vi) => {
    check(Array.isArray(list) && list.length > 0, `vertex ${vi} has no influences`);
    const merged = new Map<number, number>();
    for (const { bone, weight } of list) {
      check(Number.isInteger(bone) && bone >= 0, `vertex ${vi} bad bone index ${bone}`);
      check(Number.isFinite(weight) && weight >= 0, `vertex ${vi} bad weight ${weight}`);
      if (weight > 0) merged.set(bone, (merged.get(bone) ?? 0) + weight);
    }
    const rows = [...merged].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, maxInfluences);
    const total = rows.reduce((n, r) => n + r[1], 0);
    check(total > 0, `vertex ${vi} weights sum to zero`);
    for (let k = 0; k < maxInfluences; k++) {
      joints.push(rows[k]?.[0] ?? 0);
      weights.push(rows[k] ? rows[k][1] / total : 0);
    }
  });
  return { joints, weights, influences: maxInfluences };
}
/** Basic binding: inverse-distance weights to the nearest bones. A starting
 *  point for hand cleanup, not production auto-rigging. */
export function autoWeights(
  positions: number[], bonePositions: Vec3[],
  opts: { maxInfluences?: number; power?: number; radius?: number } = {},
): SkinWeights {
  check(positions.length % 3 === 0 && positions.every(Number.isFinite), 'positions malformed');
  check(bonePositions.length > 0 && bonePositions.every(V3.finite), 'bone positions malformed');
  const power = opts.power ?? 2, radius = opts.radius ?? Infinity;
  finiteNum(power, 'power', 0.01, 16);
  const perVertex: { bone: number; weight: number }[][] = [];
  for (let i = 0; i < positions.length / 3; i++) {
    const p: Vec3 = [positions[i*3], positions[i*3+1], positions[i*3+2]];
    const list = bonePositions.map((b, bone) => {
      const d = V3.dist(p, b);
      return { bone, weight: d > radius ? 0 : 1 / Math.pow(d + 1e-4, power) };
    }).filter(r => r.weight > 0);
    // Outside every radius: bind rigidly to the nearest bone, never unbound.
    if (!list.length) {
      let best = 0, bd = Infinity;
      bonePositions.forEach((b, bone) => { const d = V3.dist(p, b); if (d < bd) { bd = d; best = bone; } });
      list.push({ bone: best, weight: 1 });
    }
    perVertex.push(list);
  }
  return pruneWeights(perVertex, opts.maxInfluences ?? 4);
}

export interface SkinnedMesh { positions: number[]; normals?: number[] }
/**
 * Skin vertices by evaluated skin matrices.
 * mode 'lbs': linear blend (exact for rigid/single-bone, volume loss on twist).
 * mode 'dqs': dual-quaternion blend (better twist volume; EXPERIMENTAL —
 * assumes near-uniform bone scale, scale is folded in approximately).
 */
export function skinVertices(
  positions: number[], normals: number[] | null,
  skin: SkinWeights, skinMatrices: Mat4[], mode: 'lbs' | 'dqs' = 'lbs',
): SkinnedMesh {
  check(positions.length % 3 === 0 && positions.every(Number.isFinite), 'positions malformed');
  if (normals) check(normals.length === positions.length && normals.every(Number.isFinite),
    'normals must match positions');
  const verts = positions.length / 3, k = skin.influences;
  check(skin.joints.length === verts * k && skin.weights.length === verts * k,
    'skin weights do not match vertex count');
  // Inline checks in hot loops: check() template strings cost real time here.
  for (const j of skin.joints)
    if (!Number.isInteger(j) || j < 0 || j >= skinMatrices.length)
      throw new Error(`animation08: joint index ${j} out of range`);
  const out = new Array(positions.length).fill(0);
  const outN = normals ? new Array(normals.length).fill(0) : undefined;
  // Dual quaternions per bone, built once: [real(quat), dual(quat)].
  const duals = mode === 'dqs' ? skinMatrices.map(m => {
    const q = quatFromMat(m), t = matTranslation(m);
    const tq: Quat = [t[0], t[1], t[2], 0];
    const dual = quatMul(tq, q).map(x => x * 0.5) as unknown as Quat;
    return { q, dual };
  }) : null;
  for (let v = 0; v < verts; v++) {
    const p: Vec3 = [positions[v*3], positions[v*3+1], positions[v*3+2]];
    const n: Vec3 | null = normals ? [normals[v*3], normals[v*3+1], normals[v*3+2]] : null;
    let wsum = 0;
    for (let i = 0; i < k; i++) {
      const w = skin.weights[v*k+i];
      if (!Number.isFinite(w) || w < 0) throw new Error(`animation08: vertex ${v} bad weight`);
      wsum += w;
    }
    if (!(wsum > 1e-12)) throw new Error(`animation08: vertex ${v} weights sum to zero`);
    if (mode === 'lbs') {
      // Scalar inner loop: no per-influence allocation (bench-driven).
      let ax = 0, ay = 0, az = 0, nx = 0, ny = 0, nz = 0;
      for (let i = 0; i < k; i++) {
        const w = skin.weights[v*k+i] / wsum;
        if (!w) continue;
        const m = skinMatrices[skin.joints[v*k+i]];
        ax += w * (m[0]*p[0] + m[4]*p[1] + m[8]*p[2] + m[12]);
        ay += w * (m[1]*p[0] + m[5]*p[1] + m[9]*p[2] + m[13]);
        az += w * (m[2]*p[0] + m[6]*p[1] + m[10]*p[2] + m[14]);
        if (n) {
          nx += w * (m[0]*n[0] + m[4]*n[1] + m[8]*n[2]);
          ny += w * (m[1]*n[0] + m[5]*n[1] + m[9]*n[2]);
          nz += w * (m[2]*n[0] + m[6]*n[1] + m[10]*n[2]);
        }
      }
      out[v*3] = ax; out[v*3+1] = ay; out[v*3+2] = az;
      if (outN && n) { const nn = V3.norm([nx, ny, nz], n);
        outN[v*3] = nn[0]; outN[v*3+1] = nn[1]; outN[v*3+2] = nn[2]; }
    } else {
      // Blend dual quats with hemisphere alignment to the strongest influence.
      let ref = 0, refW = -1;
      for (let i = 0; i < k; i++) if (skin.weights[v*k+i] > refW) { refW = skin.weights[v*k+i]; ref = i; }
      const refQ = duals![skin.joints[v*k+ref]].q;
      const real: Quat = [0, 0, 0, 0], dual: Quat = [0, 0, 0, 0];
      for (let i = 0; i < k; i++) {
        const w = skin.weights[v*k+i] / wsum;
        if (!w) continue;
        const d = duals![skin.joints[v*k+i]];
        const sign = (d.q[0]*refQ[0] + d.q[1]*refQ[1] + d.q[2]*refQ[2] + d.q[3]*refQ[3]) < 0 ? -1 : 1;
        for (let c = 0; c < 4; c++) { real[c] += sign * w * d.q[c]; dual[c] += sign * w * d.dual[c]; }
      }
      const len = Math.hypot(...real) || 1;
      const q = real.map(x => x / len) as unknown as Quat;
      const dq = dual.map(x => x / len) as unknown as Quat;
      // translation = 2 * (dual * conj(real)).xyz
      const t = quatMul(dq, quatConj(q));
      const rotated = (() => {
        const u: Vec3 = [q[0], q[1], q[2]];
        const tt = V3.scale(V3.cross(u, p), 2);
        return V3.add(p, V3.add(V3.scale(tt, q[3]), V3.cross(u, tt)));
      })();
      out[v*3] = rotated[0] + 2*t[0]; out[v*3+1] = rotated[1] + 2*t[1];
      out[v*3+2] = rotated[2] + 2*t[2];
      if (outN && n) {
        const u: Vec3 = [q[0], q[1], q[2]];
        const tt = V3.scale(V3.cross(u, n), 2);
        const nn = V3.norm(V3.add(n, V3.add(V3.scale(tt, q[3]), V3.cross(u, tt))), n);
        outN[v*3] = nn[0]; outN[v*3+1] = nn[1]; outN[v*3+2] = nn[2];
      }
    }
  }
  return outN ? { positions: out, normals: outN } : { positions: out };
}
