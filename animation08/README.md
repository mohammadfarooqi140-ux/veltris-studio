# Alpha.8 — animation & game systems

General-purpose animation/game modules, independent of the native scene
format: metres, +Y up, -Z forward (glTF/Godot basis), column-major matrices,
quaternions `[x,y,z,w]`. Everything is deterministic: same inputs (and seed,
where relevant) give byte-identical outputs. Malformed input throws with a
named reason; nothing is silently repaired.

```ts
import { createSkeleton, sampleClip, evaluatePose, skinVertices,
         solveFABRIK, retargetClip08, RigidWorld, Cloth,
         CameraTimeline, ParticleSystem, buildGodotManifest }
  from './animation08/index';
```

Run tests: `bun test animation08/animation08.test.ts` ·
Benchmarks: `bun --no-env-file animation08/bench.ts`

## Honest status

| System | Status | What actually works | Limits |
| --- | --- | --- | --- |
| Skeletal FK + clips (`skeleton.ts`) | **Completed** | Validated hierarchy (cycles/dupes/unknown parents rejected), rest + inverse-bind matrices, FK pose evaluation, clip sampling (slerp/lerp, loop/clamp) | No morph targets here (native authoring shapes cover those); no GPU skinning |
| Skinning (`skeleton.ts`) | **Completed** (LBS) / **Experimental** (DQS) | Linear-blend positions+normals, top-K weight pruning/renormalising, inverse-distance auto-weights | Dual-quaternion mode assumes near-uniform bone scale and is ~6x slower than LBS; auto-weights are a starting point, not production auto-rigging |
| IK (`ik.ts`) | **Completed** (position solvers) / **Partial** (write-back) | CCD + FABRIK, pole hint, FABRIK bend limits, CCD step cap, unreachable-target stretch with honest error | `chainRotations()` is aim-only (twist not preserved); no full-body IK or foot locking |
| Retargeting (`retarget.ts`) | **Completed** (basics) | Mixamo/synonym auto-mapping, rest-relative rotation transfer, root translation scaled by height ratio, unmapped-bone reporting | Assumes shared world basis and roughly similar rest poses; no contact/foot cleanup |
| Rigid bodies (`rigid.ts`) | **Partial** | Spheres + AABB boxes, gravity, ground plane, restitution, Coulomb friction, sleeping, momentum/energy helpers, deterministic substeps | Boxes do not rotate; no OBB/convex bodies, joints, or CCD (fast bodies can tunnel; substeps only bound it) |
| Cloth (`cloth.ts`) | **Completed** (verlet grid) / **Partial** (collision) | Structural+shear+bend constraints, static/moving pins, wind, sphere+AABB colliders, tearing by strain, normals | No self-collision or thickness; stiffness depends on iteration count |
| Camera (`camera.ts`) | **Completed** | Catmull-Rom path with arc-length sampling, keyframed timeline (position/target/fov/roll, easing, loop, bake), orbit, seeded shake | Uniform Catmull-Rom can overshoot tight point clusters; no collision avoidance or focus pulling |
| Particles (`particles.ts`) | **Completed** (CPU) | Seeded determinism, rate+burst, cone/sphere/box spawn, gravity/drag/wind, floor bounce, size/colour-over-life, pool cap with drop accounting | Point particles, floor-plane collision only; no GPU path, trails, or sub-emitters |
| Collision decomposition (`optimise/collision.ts`) | **Improved** | Alpha.8 adds contained-part pruning, greedy part merging (`mergeFactor`), option validation, and `decompositionQuality()` (coverage / volume ratio / overlap) | Still a plane-split approximation, not V-HACD; parts may overlap; quality distances are sampled plane distances |
| Godot conventions (`godot.ts`) | **Completed** (naming/manifest) / **Experimental** (some suffixes) | Collision suffixes (`-convcolonly`/`-colonly` verified on Godot 4.8 headless in Alpha.4), humanoid bone mapping, axis/unit conventions, manifest with duplicate detection, convex `.tscn` snippet | `-navmesh`, `-occ`, and the `-loop` animation hint follow documented import conventions but were **not** re-verified in a Godot editor this milestone; no full `.tscn` scene writer |

Deferred across the board: GPU compute paths, native-scene/MCP integration
of these modules (they are a library today, not engine operations), and any
publication — Alpha.8 is an unpublished local candidate.

## Benchmarks (this VM, shared CPU — indicative only)

From `animation08/bench.ts`, one run after optimisation; re-run locally
before quoting. Workloads are fixed and deterministic.

| Bench | Result |
| --- | --- |
| FK, 65 bones | ~0.15–0.30 ms / pose |
| LBS skinning, 10k vertices | ~3.9 ms |
| DQS skinning, 10k vertices | ~25 ms |
| IK FABRIK / CCD, 8 joints | ~0.20 / ~0.30–0.54 ms |
| Rigid, 64 spheres, 1 s sim | ~160 ms |
| Cloth 24x24, 1 s sim | ~260 ms |
| Particles, 4096 cap, 1 s sim | ~50–110 ms |
| Camera timeline sample | ~15 µs |

Ranges reflect run-to-run variance on a shared host, not measurement error
bars. CPU skinning/cloth are authoring/preview speed, not a 60 fps
character pipeline at production vertex counts.
