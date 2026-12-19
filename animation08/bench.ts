/**
 * Alpha.8 benchmarks: `bun --no-env-file animation08/bench.ts`
 * Wall-clock on this machine only — not a cross-machine performance claim.
 * Workloads are fixed and deterministic; results print as JSON lines.
 */
import {
  createSkeleton, evaluatePose, skinVertices, autoWeights, boneWorldPositions,
  solveFABRIK, solveCCD, RigidWorld, Cloth, ParticleSystem, CameraTimeline,
  quatAxisAngle, type BoneDef, type Vec3,
} from './index';

function bench(name: string, iterations: number, fn: () => void) {
  fn(); // warm-up, untimed
  const start = performance.now();
  for (let i = 0; i < iterations; i++) fn();
  const ms = performance.now() - start;
  console.log(JSON.stringify({
    bench: name, iterations, totalMs: Number(ms.toFixed(2)),
    perIterationUs: Number((ms * 1000 / iterations).toFixed(1)),
  }));
}
// 65-bone chain skeleton + 10k-vertex skin.
const bones: BoneDef[] = [{ name: 'root', parent: null, translation: [0, 0, 0] }];
for (let i = 1; i < 65; i++)
  bones.push({ name: `bone${i}`, parent: i === 1 ? 'root' : `bone${i - 1}`, translation: [0, 0.05, 0] });
const skel = createSkeleton(bones);
const positions: number[] = [];
for (let i = 0; i < 10_000; i++) positions.push((i % 100) * 0.01, Math.floor(i / 100) * 0.03, 0);
const weights = autoWeights(positions, boneWorldPositions(skel));
const pose = { bone32: { rotation: quatAxisAngle([1, 0, 0], 0.5) } };
bench('fk-65-bones', 2000, () => { evaluatePose(skel, pose); });
const skinMats = evaluatePose(skel, pose).skin;
bench('skin-lbs-10k-verts', 200, () => { skinVertices(positions, null, weights, skinMats, 'lbs'); });
bench('skin-dqs-10k-verts', 200, () => { skinVertices(positions, null, weights, skinMats, 'dqs'); });

const chain: Vec3[] = Array.from({ length: 8 }, (_, i) => [i * 0.3, 0, 0]);
bench('ik-fabrik-8-joints', 2000, () => { solveFABRIK(chain, { target: [1.2, 0.9, 0.4], pole: [1, -1, 0] }); });
bench('ik-ccd-8-joints', 2000, () => { solveCCD(chain, { target: [1.2, 0.9, 0.4], pole: [1, -1, 0] }); });

bench('rigid-64-spheres-1s', 20, () => {
  const world = new RigidWorld();
  for (let i = 0; i < 64; i++)
    world.add({ id: `s${i}`, shape: 'sphere', radius: 0.15, mass: 1,
      position: [(i % 8) * 0.4, 1 + Math.floor(i / 8) * 0.4, (i % 4) * 0.4], velocity: [0, 0, 0] });
  for (let s = 0; s < 60; s++) world.step(1 / 60);
});
bench('cloth-24x24-1s', 20, () => {
  const cloth = new Cloth({ cols: 24, rows: 24, spacing: 0.05 });
  for (let s = 0; s < 60; s++) cloth.step(1 / 60, { wind: [1, 0, 0.5] });
});
bench('particles-4096-1s', 20, () => {
  const ps = new ParticleSystem({ seed: 7, rate: 2000, life: 3, maxParticles: 4096 });
  for (let s = 0; s < 60; s++) ps.step(1 / 60);
});
const timeline = new CameraTimeline([
  { time: 0, position: [0, 1.6, 5], target: [0, 1, 0] },
  { time: 2, position: [4, 2, 2], target: [0, 1.2, 0], fov: 40 },
  { time: 4, position: [0, 3, -5], target: [0, 1, 0], fov: 55 },
], { smoothPath: true });
bench('camera-timeline-sample', 20000, () => { timeline.sample(1.37); });
