# Brass & Tides

Three original, editable studies. No stock geometry, photographic plates, generative images, model account or external 3D authoring app.

| Study | What to look for | Where to edit |
| --- | --- | --- |
| [Drift 35](../../docs/media/drift-35.png) | Walnut grip, engraved dials, knurled focus ring, layered aperture | [drift.mjs](drift.mjs), especially `lens` and `controls` |
| Tidekeeper [before](../../docs/media/tidekeeper-before.png) · [after](../../docs/media/tidekeeper-after.png) | Raise the upper assembly 35° at a single hinge. The atlas and lower links stay fixed. | [tidekeeper.mjs](tidekeeper.mjs) and the `elbowDegrees` curve in [hero.mjs](hero.mjs) |
| [Cala](../../docs/media/cala.png) | Copper cupola, tiled eaves, hillside planting, sailboats and offshore ridges | [cala.mjs](cala.mjs), including the seed in `cala` |

## Rebuild the masters

Follow [setup](../../docs/setup.md) in a clean, trusted local checkout. Run from the repository root after building the native core and installing locked dependencies. This first command **does not render**.

```sh
bun --no-env-file examples/showcase091/generate.mjs
```

To work on just one study, append `camera`, `lamp` or `coast`. The lamp option builds both poses. The script uses the [headless Engine](../../headless/engine.ts): create a session, preview command batches, commit at the observed revision, validate and save. The camera and coast use one pose each. The lamp is first saved at −12°; a single local Z rotation moves the elbow to +23°. The script compares both serialized scenes, allowing no other object, mesh or material changes. It then opens each master in a **fresh** engine, validates the scene and exports a GLB with the archive profile. GLB headers are checked; run the independent [validator](../../geometry/check-glb.ts) for conformance testing.

The JSON receipts print the actual paths and SHA-256 digests. Expect a unique suffix for each run, e.g. `projects/tidekeeper-after-<suffix>.veltris.json` and `exports/tidekeeper-after-<suffix>.glb`. Other stems are `drift-35`, `tidekeeper-before` and `cala`. Keep the native project for editing. Learn the operation names in the [agent guide](../../AGENTS.md). Generated files are local operator output, not additions to source control.

## Reproduce the gallery

The gallery is an explicit, separate CPU job. Estimate the **entire** intended workload and observe your [render policy](../../docs/agent/performance.md) before starting it. First inspect the plan without starting a job:

```sh
bun --no-env-file examples/showcase091/stills.mjs
```

Only when authorized for this four-image bundle:

```sh
bun --no-env-file examples/showcase091/stills.mjs --render
```

This invokes the [showreel renderer](../showreel/film.mjs) for four native 1280 × 720 PNGs, four coverage samples per pixel, one worker. An elapsed-time guard stops at a 150-second allocation, leaving incomplete output if the machine is too slow. Look in the printed `deliveries/brass-and-tides-<suffix>` directory for images and `receipt.json`. Times vary with the machine and concurrent work. Do not infer throughput on other hardware.

The supplied gallery shows the code-defined poses, not arbitrary edits in a subsequently saved project. [workshop.mjs](workshop.mjs) uses the engine's Composer and modeling forms; native transactions and Stage previews share the same authored triangle arrays, materials and transforms. The scene clock `u` runs from 0 to 1. `hero('camera', .23)` and `hero('coast', .53)` select the still cameras. `hero('lamp', 0)` and `hero('lamp', 1)` retain a fixed view. The camera and lamp use millimetre construction dimensions under a 0.001 root scale. The coast is in metres.

## What these images do and don't demonstrate

* Drift’s coated element, iris, index marks and glints are modeled surfaces, not physically solved transmission or view-dependent reflections. The camera is a visual study, not a functional optical design.
* The lamp is a hierarchical rigid assembly, not a spring or cloth simulation. Only the desk section of the cable is modeled. The shade rotates with the upper linkage.
* Cala is a composed architectural exterior. It uses seeded planting, layered landforms, stylized water and a visible telescope. No interior, dynamic ocean or weather simulation is implied.
* These are render-oriented models. Sharp edges may use coincident vertices for hard normals, and component shells may overlap. Grain coordinates are not a packed lightmap atlas. GLB interchange preserves supported geometry and transforms, not the exact studio display transform, shadows or atmospheric treatment.
