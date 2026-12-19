import { describe, expect, test } from 'bun:test';
import {
  createSkeleton, evaluatePose, sampleClip, skinVertices, pruneWeights,
  autoWeights, boneWorldPositions, solveFABRIK, solveCCD, chainRotations,
  autoMapBones, retargetClip08, normalizeBoneName, RigidWorld, Cloth,
  CameraPath, CameraTimeline, orbitCamera, cameraShake, ParticleSystem,
  godotNodeName, godotAnimationName, godotBoneName, buildGodotManifest,
  godotConvexBodyTscn, toGodotPoint, quatAxisAngle, quatMul, quatRotate,
  quatAngleBetween, matFromTRS, V3, type BoneDef, type Clip08, type Vec3,
} from './index';
import { decomposeConvex, decompositionQuality } from '../optimise/collision';
import { lBracket } from '../optimise/fixtures';

const humanoid = (scale = 1, prefix = ''): BoneDef[] => [
  { name: `${prefix}Hips`, parent: null, translation: [0, 1 * scale, 0] },
  { name: `${prefix}Spine`, parent: `${prefix}Hips`, translation: [0, 0.3 * scale, 0] },
  { name: `${prefix}Head`, parent: `${prefix}Spine`, translation: [0, 0.5 * scale, 0] },
  { name: `${prefix}LeftArm`, parent: `${prefix}Spine`, translation: [0.25 * scale, 0.35 * scale, 0] },
  { name: `${prefix}LeftForeArm`, parent: `${prefix}LeftArm`, translation: [0.3 * scale, 0, 0] },
  { name: `${prefix}LeftHand`, parent: `${prefix}LeftForeArm`, translation: [0.28 * scale, 0, 0] },
];

describe('skeleton + skinning', () => {
  test('FK: rest world positions and inverse-bind identity at rest pose', () => {
    const skel = createSkeleton(humanoid());
    const pos = boneWorldPositions(skel);
    expect(pos[skel.index.get('Head')!][1]).toBeCloseTo(1.8, 9);
    pos[skel.index.get('LeftHand')!].forEach((v, i) =>
      expect(v).toBeCloseTo([0.83, 1.65, 0][i], 9));
    expect(skel.height).toBeCloseTo(0.8, 9);
    const verts = [0.1, 1.2, 0, 0.5, 1.65, 0.1];
    const weights = pruneWeights([[{ bone: 1, weight: 1 }], [{ bone: 4, weight: 2 }, { bone: 5, weight: 1 }]]);
    const skinned = skinVertices(verts, null, weights, evaluatePose(skel).skin);
    skinned.positions.forEach((v, i) => expect(v).toBeCloseTo(verts[i], 9));
  });
  test('FK rotation carries children; LBS rotates a rigidly bound vertex', () => {
    const skel = createSkeleton([
      { name: 'root', parent: null, translation: [0, 0, 0] },
      { name: 'tip', parent: 'root', translation: [0, 1, 0] },
    ]);
    const pose = { root: { rotation: quatAxisAngle([0, 0, 1], Math.PI / 2) } };
    const tip = boneWorldPositions(skel, pose)[1];
    expect(tip[0]).toBeCloseTo(-1, 9); expect(tip[1]).toBeCloseTo(0, 9);
    const weights = pruneWeights([[{ bone: 0, weight: 1 }]]);
    const out = skinVertices([0, 1, 0], [1, 0, 0], weights, evaluatePose(skel, pose).skin);
    expect(out.positions[0]).toBeCloseTo(-1, 9);
    expect(out.normals![1]).toBeCloseTo(1, 9); // normal rotated +X -> +Y
  });
  test('DQS preserves twist volume where LBS collapses', () => {
    const mats = [matFromTRS([0, 0, 0], [0, 0, 0, 1]),
                  matFromTRS([0, 0, 0], quatAxisAngle([0, 1, 0], Math.PI))];
    const weights = pruneWeights([[{ bone: 0, weight: 1 }, { bone: 1, weight: 1 }]]);
    const lbs = skinVertices([1, 0, 0], null, weights, mats, 'lbs').positions;
    const dqs = skinVertices([1, 0, 0], null, weights, mats, 'dqs').positions;
    expect(Math.hypot(...lbs)).toBeLessThan(0.01);          // collapsed to axis
    expect(Math.hypot(...dqs)).toBeCloseTo(1, 6);           // radius preserved
    expect(Math.abs(dqs[2])).toBeCloseTo(1, 6);             // rotated 90 degrees
  });
  test('clip sampling: slerp midpoint, loop wrap, clamp', () => {
    const skel = createSkeleton(humanoid());
    const clip: Clip08 = { name: 'wave', duration: 2, loop: true, tracks: [
      { bone: 'LeftArm', channel: 'rotation', times: [0, 2],
        values: [[0, 0, 0, 1], quatAxisAngle([0, 0, 1], Math.PI)] },
      { bone: 'Hips', channel: 'translation', times: [0, 2], values: [[0, 1, 0], [0, 1.2, 0]] },
    ]};
    const mid = sampleClip(skel, clip, 1);
    expect(quatAngleBetween(mid.LeftArm.rotation!, quatAxisAngle([0, 0, 1], Math.PI / 2))).toBeLessThan(1e-6);
    expect(mid.Hips.translation![1]).toBeCloseTo(1.1, 9);
    expect(sampleClip(skel, clip, 3).Hips.translation![1]).toBeCloseTo(1.1, 9); // looped
    const clamped = sampleClip(skel, { ...clip, loop: false }, 99);
    expect(clamped.Hips.translation![1]).toBeCloseTo(1.2, 9);
  });
  test('weight pruning keeps top-4 renormalised; auto-weights bind nearest', () => {
    const w = pruneWeights([[
      { bone: 0, weight: 1 }, { bone: 1, weight: 2 }, { bone: 2, weight: 3 },
      { bone: 3, weight: 4 }, { bone: 4, weight: 5 }, { bone: 4, weight: 5 },
    ]]);
    expect(w.joints).toEqual([4, 3, 2, 1]);
    expect(w.weights.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    const auto = autoWeights([0, 0, 0, 10, 0, 0], [[0, 0, 0], [1, 0, 0]], { radius: 0.5 });
    expect(auto.joints[0]).toBe(0);
    expect(auto.joints[4]).toBe(1); // outside radius: rigid to nearest, never unbound
  });
  test('malformed skeletons/clips/weights throw, never silently repair', () => {
    expect(() => createSkeleton([])).toThrow();
    expect(() => createSkeleton([
      { name: 'a', parent: 'b', translation: [0, 0, 0] },
      { name: 'b', parent: 'a', translation: [0, 0, 0] }])).toThrow(/cycle/);
    expect(() => createSkeleton([
      { name: 'a', parent: null, translation: [0, 0, 0] },
      { name: 'a', parent: null, translation: [0, 1, 0] }])).toThrow(/duplicate/);
    expect(() => createSkeleton([
      { name: 'a', parent: 'ghost', translation: [0, 0, 0] }])).toThrow(/missing/);
    expect(() => createSkeleton([
      { name: 'a', parent: null, translation: [NaN, 0, 0] }])).toThrow();
    const skel = createSkeleton(humanoid());
    expect(() => evaluatePose(skel, { Nope: {} })).toThrow(/unknown bone/);
    expect(() => sampleClip(skel, { name: 'x', duration: 1, tracks: [
      { bone: 'Hips', channel: 'rotation', times: [0.5, 0.25],
        values: [[0, 0, 0, 1], [0, 0, 0, 1]] }] }, 0)).toThrow(/increase/);
    expect(() => pruneWeights([[{ bone: 0, weight: 0 }]])).toThrow();
    expect(() => skinVertices([0, 0], null,
      pruneWeights([[{ bone: 0, weight: 1 }]]), evaluatePose(skel).skin)).toThrow();
  });
});

describe('IK CCD + FABRIK', () => {
  const chain: Vec3[] = [[0, 0, 0], [1, 0, 0], [2, 0, 0], [3, 0, 0]];
  const lengths = (p: Vec3[]) => p.slice(1).map((q, i) => V3.dist(q, p[i]));
  test('both solvers reach, keep root + segment lengths, deterministic', () => {
    for (const solve of [solveFABRIK, solveCCD]) {
      const a = solve(chain, { target: [1.5, 1.2, 0.5], pole: [1.5, -1, 0] });
      const b = solve(chain, { target: [1.5, 1.2, 0.5], pole: [1.5, -1, 0] });
      expect(a.reached).toBe(true);
      expect(a.error).toBeLessThan(1e-3);
      expect(a.positions[0]).toEqual([0, 0, 0]);
      lengths(a.positions).forEach(l => expect(l).toBeCloseTo(1, 6));
      expect(a.positions).toEqual(b.positions);
    }
  });
  test('unreachable target stretches toward it with honest error', () => {
    const r = solveFABRIK(chain, { target: [10, 0, 0] });
    expect(r.reached).toBe(false);
    expect(r.error).toBeCloseTo(7, 6);
    expect(r.positions[3][0]).toBeCloseTo(3, 6);
  });
  test('pole hint bends the elbow toward the pole side', () => {
    const arm: Vec3[] = [[0, 0, 0], [1, 0, 0], [2, 0, 0]];
    const r = solveFABRIK(arm, { target: [1, 1, 0], pole: [1, 0, 5] });
    expect(r.reached).toBe(true);
    expect(r.positions[1][2]).toBeGreaterThan(0.05);
  });
  test('FABRIK bend limit is respected even when target is unreachable under it', () => {
    const arm: Vec3[] = [[0, 0, 0], [1, 0, 0], [2, 0, 0]];
    const r = solveFABRIK(arm, { target: [0.2, 0, 0], maxBendDeg: 30 });
    const a = V3.norm(V3.sub(r.positions[1], r.positions[0]));
    const b = V3.norm(V3.sub(r.positions[2], r.positions[1]));
    const bend = Math.acos(Math.max(-1, Math.min(1, V3.dot(a, b))));
    expect(bend).toBeLessThanOrEqual((30 * Math.PI) / 180 + 1e-6);
    expect(r.reached).toBe(false); // cannot fold back that far — reported, not faked
  });
  test('chainRotations aim rest segments at solved segments', () => {
    const solved = solveFABRIK(chain, { target: [1.5, 1.5, 0] }).positions;
    const rots = chainRotations(chain, solved);
    expect(rots.length).toBe(3);
    // First joint world delta takes +X to the solved first segment direction.
    const dir = quatRotate(rots[0], [1, 0, 0]);
    const want = V3.norm(V3.sub(solved[1], solved[0]));
    dir.forEach((v, i) => expect(v).toBeCloseTo(want[i], 6));
  });
  test('malformed chains throw', () => {
    expect(() => solveFABRIK([[0, 0, 0]], { target: [1, 0, 0] })).toThrow();
    expect(() => solveCCD([[0, 0, 0], [0, 0, 0]], { target: [1, 0, 0] })).toThrow(/zero length/);
    expect(() => solveFABRIK(chain, { target: [NaN, 0, 0] })).toThrow();
  });
});

describe('retargeting', () => {
  test('auto-map handles Mixamo prefixes and synonyms; reports unmapped', () => {
    const source = createSkeleton(humanoid(1, 'mixamorig:'));
    const target = createSkeleton([
      ...humanoid(2).map(b => b.name === 'LeftForeArm' ? { ...b, name: 'LeftElbow' } : b)
        .map(b => b.parent === 'LeftForeArm' ? { ...b, parent: 'LeftElbow' } : b),
      { name: 'Tail', parent: 'Hips', translation: [0, 0, -0.4] },
    ]);
    const mapping = autoMapBones(source, target);
    expect(mapping.map.get('mixamorig:LeftForeArm')).toBe('LeftElbow');
    expect(mapping.unmappedTarget).toContain('Tail');
    expect(normalizeBoneName('mixamorig:LeftArm')).toBe('leftarm');
  });
  test('rotation transfer is rest-relative; root translation scales by height', () => {
    const source = createSkeleton(humanoid(1, 'mixamorig:'));
    const targetDefs = humanoid(2);
    targetDefs[0].rotation = quatAxisAngle([0, 0, 1], 0.2); // different rest
    const target = createSkeleton(targetDefs);
    const pose = quatAxisAngle([1, 0, 0], 0.5);
    const clip: Clip08 = { name: 'bow', duration: 1, tracks: [
      { bone: 'mixamorig:Hips', channel: 'rotation', times: [0, 1],
        values: [[0, 0, 0, 1], pose] },
      { bone: 'mixamorig:Hips', channel: 'translation', times: [0, 1],
        values: [[0, 1, 0], [0, 0.8, 0]] },
      { bone: 'mixamorig:Spine', channel: 'translation', times: [0],
        values: [[0, 0.9, 0]] }, // non-root: dropped, proportions preserved
    ]};
    const result = retargetClip08(source, target, clip);
    expect(result.rootScale).toBeCloseTo(2, 1); // ~2x; target rest tilt shifts height slightly
    const rot = result.clip.tracks.find(t => t.channel === 'rotation')!;
    // Identity source pose -> exactly target rest.
    expect(quatAngleBetween(rot.values[0] as never, targetDefs[0].rotation!)).toBeLessThan(1e-6);
    const want = quatMul(targetDefs[0].rotation!, pose);
    expect(quatAngleBetween(rot.values[1] as never, want)).toBeLessThan(1e-6);
    const trans = result.clip.tracks.filter(t => t.channel === 'translation');
    expect(trans.length).toBe(1);
    expect((trans[0].values[1] as Vec3)[1]).toBeCloseTo(2 + (0.8 - 1) * result.rootScale, 9);
  });
  test('malformed mappings throw', () => {
    const source = createSkeleton(humanoid(1, 'mixamorig:'));
    const target = createSkeleton(humanoid(2));
    const clip: Clip08 = { name: 'x', duration: 1, tracks: [] };
    expect(() => retargetClip08(source, target, clip,
      { mapping: new Map([['mixamorig:Hips', 'Hips'], ['mixamorig:Spine', 'Hips']]) }))
      .toThrow(/twice/);
    expect(() => retargetClip08(source, target, clip, { mapping: new Map() })).toThrow(/empty/);
  });
});

describe('rigid bodies', () => {
  test('sphere drops, bounces, settles and sleeps on the ground', () => {
    const world = new RigidWorld();
    const ball = world.add({ id: 'ball', shape: 'sphere', radius: 0.25, mass: 1,
      position: [0, 2, 0], velocity: [0, 0, 0], restitution: 0.6 });
    let rebounded = false;
    for (let i = 0; i < 60 * 6; i++) {
      world.step(1 / 60);
      if (ball.position[1] > 0.6 && ball.velocity[1] > 0.5) rebounded = true;
      expect(ball.position[1]).toBeGreaterThanOrEqual(0.25 - 1e-9);
    }
    expect(rebounded).toBe(true);
    expect(ball.position[1]).toBeCloseTo(0.25, 6);
    expect(ball.sleeping).toBe(true);
  });
  test('elastic head-on collision conserves momentum and swaps velocities', () => {
    const world = new RigidWorld({ gravity: [0, 0, 0], groundY: null });
    const a = world.add({ id: 'a', shape: 'sphere', radius: 0.5, mass: 1,
      position: [-2, 0, 0], velocity: [2, 0, 0], restitution: 1, friction: 0 });
    const b = world.add({ id: 'b', shape: 'sphere', radius: 0.5, mass: 1,
      position: [2, 0, 0], velocity: [-1, 0, 0], restitution: 1, friction: 0 });
    const before = world.momentum();
    for (let i = 0; i < 120; i++) world.step(1 / 60);
    expect(world.momentum()[0]).toBeCloseTo(before[0], 6);
    expect(a.velocity[0]).toBeCloseTo(-1, 3);
    expect(b.velocity[0]).toBeCloseTo(2, 3);
  });
  test('box rests on ground; sphere collides with box; friction slows sliding', () => {
    const world = new RigidWorld();
    const crate = world.add({ id: 'crate', shape: 'box', halfExtents: [0.5, 0.5, 0.5],
      mass: 2, position: [0, 1.5, 0], velocity: [3, 0, 0], friction: 0.8 });
    for (let i = 0; i < 60 * 4; i++) world.step(1 / 60);
    expect(crate.position[1]).toBeCloseTo(0.5, 6);
    expect(Math.abs(crate.velocity[0])).toBeLessThan(0.2);
    const world2 = new RigidWorld({ gravity: [0, 0, 0], groundY: null });
    world2.add({ id: 'wall', shape: 'box', halfExtents: [0.5, 2, 2], mass: 0,
      position: [2, 0, 0], velocity: [0, 0, 0] });
    const shot = world2.add({ id: 'shot', shape: 'sphere', radius: 0.25, mass: 1,
      position: [0, 0, 0], velocity: [4, 0, 0], restitution: 0.5, friction: 0 });
    for (let i = 0; i < 60; i++) world2.step(1 / 60);
    expect(shot.velocity[0]).toBeLessThan(0); // bounced off the static box
    expect(shot.position[0]).toBeLessThan(1.5);
  });
  test('deterministic: identical worlds evolve identically; malformed throws', () => {
    const run = () => {
      const world = new RigidWorld();
      for (let i = 0; i < 12; i++)
        world.add({ id: `s${i}`, shape: 'sphere', radius: 0.2, mass: 1,
          position: [(i % 4) * 0.45, 1 + Math.floor(i / 4) * 0.45, 0], velocity: [0.1 * i, 0, 0] });
      for (let i = 0; i < 180; i++) world.step(1 / 60);
      return world.bodies.map(b => b.position);
    };
    expect(run()).toEqual(run());
    const world = new RigidWorld();
    world.add({ id: 'x', shape: 'sphere', radius: 1, mass: 1, position: [0, 1, 0], velocity: [0, 0, 0] });
    expect(() => world.add({ id: 'x', shape: 'sphere', radius: 1, mass: 1,
      position: [0, 1, 0], velocity: [0, 0, 0] })).toThrow(/duplicate/);
    expect(() => world.add({ id: 'y', shape: 'sphere', radius: -1, mass: 1,
      position: [0, 1, 0], velocity: [0, 0, 0] })).toThrow();
    expect(() => world.step(1)).toThrow();
    expect(() => world.step(NaN)).toThrow();
  });
});

describe('cloth verlet', () => {
  test('pinned top row holds, cloth hangs with bounded strain, deterministic', () => {
    const run = () => {
      const cloth = new Cloth({ cols: 10, rows: 10, spacing: 0.1, origin: [0, 1, 0] });
      for (let i = 0; i < 180; i++) cloth.step(1 / 60, { iterations: 5 });
      return cloth;
    };
    const a = run(), b = run();
    expect(a.positions).toEqual(b.positions);
    for (let c = 0; c < 10; c++) expect(a.positions[c]).toEqual([c * 0.1, 1, 0]);
    expect(a.maxStrain()).toBeLessThan(0.15);
    const bottom = a.positions[a.positions.length - 1];
    expect(bottom[1]).toBeLessThan(0.25); // hangs down ~0.9m below the pins
    const mesh = a.mesh();
    expect(mesh.indices.length).toBe(9 * 9 * 6);
    const n0 = Math.hypot(mesh.normals[0], mesh.normals[1], mesh.normals[2]);
    expect(n0).toBeCloseTo(1, 6);
  });
  test('wind deflects, sphere collider keeps particles outside, tearing works', () => {
    const cloth = new Cloth({ cols: 8, rows: 8, spacing: 0.1, origin: [0, 1, 0] });
    for (let i = 0; i < 180; i++) cloth.step(1 / 60, { wind: [0, 0, 6], iterations: 5 });
    expect(cloth.positions[cloth.positions.length - 1][2]).toBeGreaterThan(0.1);
    const drape = new Cloth({ cols: 9, rows: 9, spacing: 0.12,
      origin: [-0.48, 1.4, -0.48], axisV: [0, 0, 1], pinTopRow: false });
    const sphere = { kind: 'sphere' as const, center: [0, 0.5, 0] as Vec3, radius: 0.5 };
    for (let i = 0; i < 240; i++) drape.step(1 / 60, { colliders: [sphere], iterations: 5 });
    for (const p of drape.positions)
      expect(V3.dist(p, sphere.center)).toBeGreaterThanOrEqual(0.5 - 1e-6);
    const torn = new Cloth({ cols: 6, rows: 6, spacing: 0.1, origin: [0, 1, 0] });
    const yank = new Map<number, Vec3>();
    for (let c = 0; c < 6; c++) yank.set(c, [c * 0.1 + 2, 1, 0]);
    torn.step(1 / 60, { pinPositions: yank, tearStrain: 1.5 });
    expect(torn.tornCount).toBeGreaterThan(0);
  });
  test('malformed cloth throws', () => {
    expect(() => new Cloth({ cols: 1, rows: 4 })).toThrow();
    expect(() => new Cloth({ cols: 4, rows: 4, pins: [99] })).toThrow();
    const cloth = new Cloth({ cols: 4, rows: 4 });
    expect(() => cloth.step(1)).toThrow();
    expect(() => cloth.step(1 / 60, { pinPositions: new Map([[5, [0, 0, 0] as Vec3]]) }))
      .toThrow(/not pinned/);
  });
});

describe('camera paths + timelines', () => {
  test('path endpoints, arc length, uniform sampling, closed loop', () => {
    const path = new CameraPath([[0, 0, 0], [1, 0, 0], [2, 0, 0], [3, 0, 0]]);
    expect(path.sample(0)).toEqual([0, 0, 0]);
    expect(path.sample(1)).toEqual([3, 0, 0]);
    expect(path.length).toBeCloseTo(3, 3);
    expect(path.sampleUniform(0.5)[0]).toBeCloseTo(1.5, 2);
    const loop = new CameraPath([[1, 0, 0], [0, 0, 1], [-1, 0, 0], [0, 0, -1]], true);
    const a = loop.sample(0), b = loop.sample(1);
    a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 9));
    expect(V3.len(loop.tangent(0.25))).toBeCloseTo(1, 6);
  });
  test('timeline interpolates position/target/fov, loops, bakes frames', () => {
    const tl = new CameraTimeline([
      { time: 0, position: [0, 1.6, 5], target: [0, 1, 0], fov: 50 },
      { time: 2, position: [5, 1.6, 0], target: [0, 1.4, 0], fov: 35, easing: 'linear' },
    ], { loop: true });
    const mid = tl.sample(1);
    expect(mid.position[0]).toBeCloseTo(2.5, 9);
    expect(mid.fov).toBeCloseTo(42.5, 9);
    expect(mid.target[1]).toBeCloseTo(1.2, 9);
    // Quaternion really aims -Z along forward.
    const aimed = quatRotate(mid.quaternion, [0, 0, -1]);
    aimed.forEach((v, i) => expect(v).toBeCloseTo(mid.forward[i], 6));
    expect(tl.sample(3).position).toEqual(mid.position); // looped
    expect(tl.bake(10).length).toBe(21);
    const orbit = orbitCamera([0, 1, 0], 4, 1, 0);
    expect(V3.dist(orbit.position, [0, 1, 0])).toBeCloseTo(Math.hypot(4, 1), 9);
  });
  test('shake is deterministic and bounded; malformed timelines throw', () => {
    expect(cameraShake(1.23, 7, 0.02)).toEqual(cameraShake(1.23, 7, 0.02));
    expect(cameraShake(1.23, 7, 0.02)).not.toEqual(cameraShake(1.23, 8, 0.02));
    for (let t = 0; t < 5; t += 0.1)
      cameraShake(t, 3, 0.02).forEach(v => expect(Math.abs(v)).toBeLessThanOrEqual(0.02));
    expect(() => new CameraTimeline([
      { time: 1, position: [0, 0, 5], target: [0, 0, 0] },
      { time: 0.5, position: [0, 0, 5], target: [0, 0, 0] }])).toThrow(/increase/);
    expect(() => new CameraTimeline([
      { time: 0, position: [0, 0, 5], target: [0, 0, 0], fov: 200 }])).toThrow();
    expect(() => new CameraPath([[0, 0, 0]])).toThrow();
  });
});

describe('particles', () => {
  test('seeded determinism, emission rate, expiry, cap accounting', () => {
    const run = (seed: number) => {
      const ps = new ParticleSystem({ seed, rate: 60, life: 10 });
      for (let i = 0; i < 60; i++) ps.step(1 / 60);
      return ps;
    };
    expect(run(42).snapshot()).toEqual(run(42).snapshot());
    expect(run(42).snapshot().positions).not.toEqual(run(43).snapshot().positions);
    expect(run(42).count).toBe(60);
    const capped = new ParticleSystem({ maxParticles: 10, rate: 0 });
    capped.burst(25);
    expect(capped.count).toBe(10);
    expect(capped.dropped).toBe(15);
    const dying = new ParticleSystem({ rate: 0, life: 0.5, lifeSpread: 0 });
    dying.burst(5);
    for (let i = 0; i < 40; i++) dying.step(1 / 60);
    expect(dying.count).toBe(0);
  });
  test('floor bounce keeps particles above floor; snapshot shapes line up', () => {
    const ps = new ParticleSystem({ seed: 5, rate: 0, life: 10, speed: 0,
      position: [0, 1, 0], floorY: 0, size: 0.1, sizeEnd: 0.02,
      color: [1, 0, 0], colorEnd: [0, 0, 1] });
    ps.burst(20);
    for (let i = 0; i < 180; i++) {
      ps.step(1 / 60);
      const snap = ps.snapshot();
      snap.positions.forEach((v, idx) => { if (idx % 3 === 1) expect(v).toBeGreaterThanOrEqual(0); });
    }
    const snap = ps.snapshot();
    expect(snap.positions.length).toBe(snap.count * 3);
    expect(snap.colors.length).toBe(snap.count * 3);
    expect(snap.sizes.length).toBe(snap.count);
    snap.opacities.forEach(o => { expect(o).toBeGreaterThanOrEqual(0); expect(o).toBeLessThanOrEqual(1); });
  });
  test('malformed emitter options throw', () => {
    expect(() => new ParticleSystem({ maxParticles: 0 })).toThrow();
    expect(() => new ParticleSystem({ direction: [0, 0, 0] })).toThrow();
    expect(() => new ParticleSystem({ life: -1 })).toThrow();
    const ps = new ParticleSystem();
    expect(() => ps.step(1)).toThrow();
    expect(() => ps.burst(-1)).toThrow();
  });
});

describe('Godot export conventions', () => {
  test('node suffixes never stack; bone + animation naming', () => {
    expect(godotNodeName('crate', 'convex-collision-only')).toBe('crate-convcolonly');
    expect(godotNodeName('crate-convcolonly', 'convex-collision-only')).toBe('crate-convcolonly');
    expect(godotNodeName('crate-col', 'visual')).toBe('crate');
    expect(godotNodeName('my mesh!', 'collision')).toBe('my_mesh_-col');
    expect(godotBoneName('mixamorig:LeftForeArm')).toBe('LeftLowerArm');
    expect(godotBoneName('LeftUpperLeg')).toBe('LeftUpperLeg');
    expect(godotBoneName('Tail')).toBeNull();
    expect(godotAnimationName('walk', true)).toBe('walk-loop');
    expect(godotAnimationName('walk-loop', true)).toBe('walk-loop');
    expect(godotAnimationName('walk-loop', false)).toBe('walk');
    expect(toGodotPoint([1, 2, 3], 'y-up')).toEqual([1, 2, 3]);
    expect(toGodotPoint([1, 2, 3], 'z-up')).toEqual([1, 3, -2]);
  });
  test('manifest flags duplicates, unmapped bones, experimental hints', () => {
    const manifest = buildGodotManifest({
      meshes: [{ name: 'crate', kind: 'visual' }, { name: 'crate', kind: 'visual' },
               { name: 'crate', kind: 'convex-collision-only' }],
      bones: ['mixamorig:Hips', 'Tail'],
      animations: [{ name: 'idle', loop: true }],
    });
    expect(manifest.conventions).toEqual(
      { units: 'metres', upAxis: '+Y', forwardAxis: '-Z', scale: 1 });
    expect(manifest.nodes[2].godot).toBe('crate-convcolonly');
    expect(manifest.bones[0].godot).toBe('Hips');
    expect(manifest.warnings.join(' ')).toMatch(/duplicate/);
    expect(manifest.warnings.join(' ')).toMatch(/Tail/);
    expect(manifest.warnings.join(' ')).toMatch(/experimental/);
    const tscn = godotConvexBodyTscn('crate', [[0,0,0],[1,0,0],[0,1,0],[0,0,1]]);
    expect(tscn).toContain('ConvexPolygonShape3D');
    expect(tscn).toContain('PackedVector3Array(0, 0, 0, 1, 0, 0');
    expect(() => godotConvexBodyTscn('x', [[0, 0, 0]])).toThrow();
  });
});

describe('collision decomposition improvement (Alpha.8)', () => {
  test('prune+merge never worsens part count; quality reports full coverage', () => {
    const mesh = lBracket();
    const raw = decomposeConvex(mesh, 'bracket',
      { maxParts: 8, pruneContained: false, mergeFactor: 0 });
    const improved = decomposeConvex(mesh, 'bracket', { maxParts: 8 });
    expect(improved.length).toBeLessThanOrEqual(raw.length);
    expect(improved.length).toBeGreaterThanOrEqual(2);
    const quality = decompositionQuality(mesh, improved);
    expect(quality.parts).toBe(improved.length);
    expect(quality.vertexCoverage).toBeGreaterThan(0.99);
    expect(quality.maxVertexOutside).toBeLessThan(0.02);
    // lBracket fixture is overlapping boxes (not watertight): ratio may be null.
    expect(quality.volumeRatio === null || quality.volumeRatio > 0).toBe(true);
    expect(quality.totalProxyVolume).toBeGreaterThan(0);
    // Names renumbered after pruning/merging, Godot convention intact.
    improved.forEach((s, i) =>
      expect(s.name).toBe(`bracket_col${i}-convcolonly`));
  }, 60_000);
  test('malformed decomposition options throw', () => {
    const mesh = lBracket();
    expect(() => decomposeConvex(mesh, 'x', { mergeFactor: 0.5 })).toThrow(/mergeFactor/);
    expect(() => decomposeConvex(mesh, 'x', { maxParts: NaN })).toThrow(/maxParts/);
    expect(() => decompositionQuality(mesh, [])).toThrow();
  });
});

describe('benchmark smoke (fixed work, generous wall-clock bound)', () => {
  test('core loops complete fixed workloads quickly', () => {
    const start = performance.now();
    const skel = createSkeleton(humanoid());
    for (let i = 0; i < 2000; i++) evaluatePose(skel);
    const cloth = new Cloth({ cols: 16, rows: 16, spacing: 0.05 });
    for (let i = 0; i < 60; i++) cloth.step(1 / 60);
    const ps = new ParticleSystem({ seed: 1, rate: 1000, life: 2 });
    for (let i = 0; i < 60; i++) ps.step(1 / 60);
    const world = new RigidWorld();
    for (let i = 0; i < 32; i++)
      world.add({ id: `s${i}`, shape: 'sphere', radius: 0.15, mass: 1,
        position: [(i % 8) * 0.4, 1 + Math.floor(i / 8) * 0.4, 0], velocity: [0, 0, 0] });
    for (let i = 0; i < 60; i++) world.step(1 / 60);
    // Regression guard only — real numbers come from animation08/bench.ts.
    expect(performance.now() - start).toBeLessThan(10_000);
  }, 30_000);
});

describe('QA regressions: proto names, NaN angular, inverted collider', () => {
  test('__proto__/constructor easing, node kind and bone names are not prototype lookups', () => {
    expect(() => new CameraTimeline([
      { time: 0, position: [0, 0, 5], target: [0, 0, 0] },
      { time: 1, position: [1, 0, 5], target: [0, 0, 0], easing: '__proto__' as never },
    ])).toThrow(/bad easing/);
    expect(() => godotNodeName('rock', '__proto__' as never)).toThrow(/unknown Godot node kind/);
    expect(normalizeBoneName('constructor')).toBe('constructor');
    expect(godotBoneName('constructor')).toBeNull();
    expect(godotBoneName('Hips')).toBe('Hips');
  });
  test('bone named __proto__ samples and evaluates without polluting Object.prototype', () => {
    const skel = createSkeleton([
      { name: '__proto__', parent: null, translation: [0, 1, 0] },
      { name: 'tip', parent: '__proto__', translation: [0, 0.5, 0] },
    ]);
    const clip: Clip08 = {
      name: 'c', duration: 1,
      tracks: [{ bone: '__proto__', channel: 'translation', times: [0, 1], values: [[0, 1, 0], [0, 2, 0]] }],
    };
    const pose = sampleClip(skel, clip, 1);
    expect(Object.hasOwn(pose, '__proto__')).toBe(true);
    expect(pose['__proto__']!.translation).toEqual([0, 2, 0]);
    expect((Object.prototype as Record<string, unknown>).translation).toBeUndefined();
    expect(boneWorldPositions(skel, pose)[1]![1]).toBeCloseTo(2.5, 9);
    expect(boneWorldPositions(skel, {})[1]![1]).toBeCloseTo(1.5, 9);
  });
  test('NaN angular velocity rejected at add()', () => {
    const world = new RigidWorld();
    expect(() => world.add({
      id: 'ball', shape: 'sphere', position: [0, 1, 0], velocity: [0, 0, 0],
      radius: 0.5, mass: 1, angularVelocity: [NaN, 0, 0],
    })).toThrow(/angularVelocity/);
    const ok = world.add({
      id: 'ball', shape: 'sphere', position: [0, 1, 0], velocity: [0, 0, 0],
      radius: 0.5, mass: 1, angularVelocity: [1, 0, 0],
    });
    expect(ok.angularVelocity).toEqual([1, 0, 0]);
  });
  test('inverted cloth AABB collider and bad tearStrain rejected', () => {
    const cloth = new Cloth({ cols: 3, rows: 3 });
    expect(() => cloth.step(0.01, {
      colliders: [{ kind: 'aabb', min: [1, 1, 1], max: [-1, -1, -1] }],
    })).toThrow(/inverted collider/);
    expect(() => cloth.step(0.01, {
      colliders: [{ kind: 'cone' } as never],
    })).toThrow(/unknown collider/);
    expect(() => cloth.step(0.01, { tearStrain: NaN })).toThrow(/tearStrain/);
    cloth.step(0.01, { colliders: [{ kind: 'aabb', min: [-1, -1, -1], max: [1, 1, 1] }] });
  });
});
