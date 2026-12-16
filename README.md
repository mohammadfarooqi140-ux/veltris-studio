# ![Veltris Studio](docs/media/veltris-studio.svg)

Veltris Studio is a **standalone, AI-first 3D creation engine**. Coding agents and developers can build, edit, animate and render 3D scenes through code. The headless workflow runs locally.

**v0.1.0-alpha.1** · [Install](docs/setup.md) · [Agent guide](AGENTS.md) · [CLI](docs/cli.md) · [TypeScript API](docs/api.md) · [Release notes](CHANGELOG.md)

[![Drift 35, a brass camera with knurled dials, a walnut grip and a teal lens](docs/media/drift-35.png)](docs/media/brass-and-tides.mp4)

**[Watch Brass & Tides (MP4)](docs/media/brass-and-tides.mp4)** · 15 s · 608 × 342 · 30 FPS · silent · [Recreate the scenes](examples/showcase091/README.md) · [Film source](examples/showreel/README.md)

## Why an editable scene matters

“Raise the lamp arm 35 degrees. Leave the desk and base alone.” A picture can show that the shade moved. The scene file lets you check whether anything else changed.

A coding agent supplies the plan. Veltris exposes the scene as named objects, materials, meshes and animation tracks. You can inspect an object, preview the effect of a change, apply it against a known revision and reopen the result. You can also call the interface yourself, without a model account, browser or hosted service.

## Quick start

**Using a coding agent?** Give it this repository and the following brief.

> Read AGENTS.md, check the local tools and run setup. Choose a starting compute profile for this machine and my task. Apply it in the working session, verify it and tell me which limits you selected. Use only the brief I supply. Keep hardware details local.

After setup, `bun --no-env-file tools/auto-plan.ts` prints a JSONL command for a new session. The agent submits it before other work. It uses current CPU, memory and disk headroom to choose Eco or a bounded Custom profile. This is a starting estimate. Time a representative preview before scaling up.

From a fresh, writable checkout with **Bun, Rust, Cargo and a native linker**, run each command from the repository root. Stop on the first error.

~~~sh
bun --no-env-file run setup --check
bun --no-env-file run setup
bun --no-env-file run version
~~~

Setup installs locked dependencies, builds the native worker and runs [a first example](examples/first-scene.ts). It makes a fluted ceramic paperweight, raises the profile from 60 to 75 mm, saves it and opens the file in a fresh engine before exporting it.

| Look for these paths in the output | Keep this file for |
| --- | --- |
| `projects/drop-<id>.veltris.json` | The next edit, including the modeling recipe |
| `exports/drop-<id>.glb` | Exchange with a glTF viewer or editor |

The version probe reports `0.1.0-alpha.1` in `result.release`. The separate `project: 6` value tracks [interface compatibility](docs/cli.md#identify-the-build).

The reference build uses **Windows x64 GNU**, Bun 1.4.5 and Rust/Cargo 1.90.0. Linux, macOS and Windows MSVC remain unverified. For cached installs, the optional ray backend, validation and removal, see [setup](docs/setup.md) and [troubleshooting](docs/troubleshooting.md).

## Give a coding agent a task

> Build a hinged case. Open the lid 55 degrees over one second without moving the base. Save both poses. Reopen the second project and check that the exported GLB rotation targets the hinge. Estimate the preview cost without rendering.

Run the [worked example](docs/agent/quickstart.md) yourself:

~~~sh
bun --no-env-file docs/agent/hinge.mjs
~~~

Look for **14 objects**, two project paths and **one clip**. The [script](docs/agent/hinge.mjs) compares the base before and after the edit, checks the reopened hinge and reads the rotation channel from the exported file. For your own task, start with the [operation index](docs/agent/capabilities.json) and [three copyable requests](docs/agent/requests.md).

## Brass & Tides

| Tidekeeper · original | Same camera · elbow raised 35° |
| :---: | :---: |
| ![Tidekeeper desk lamp with its upper arm lowered](docs/media/tidekeeper-before.png) | ![Tidekeeper with its upper arm raised, base and worktable unchanged](docs/media/tidekeeper-after.png) |

The [three studies](docs/showcase.md) share a scene generator. Run the following for just the **Tidekeeper** lamp:

~~~sh
bun --no-env-file examples/showcase091/generate.mjs lamp
~~~

The elbow turns from −12° to +23°. The shade follows the arm. The [generator](examples/showcase091/generate.mjs) compares the two native saves: 63 other local transforms, 41 meshes and 14 materials stay unchanged. Both poses reopen in fresh engines and export to separate GLBs.

Replace `lamp` with `camera` for the **Drift 35** or `coast` for **Cala**, a cliffside observatory. These commands build editable assets. They do not start a movie render.

![Cala observatory with a teal dome, sunlit steps and sailboats below](docs/media/cala.png)

*Cala* · [Explore the architecture and coastline](examples/showcase091/cala.mjs)

## The Black Citadel

[![Lanterns along a stone bridge lead to a Gothic fortress above a misty ravine](docs/media/black-citadel.png)](docs/media/black-citadel.png)

Follow the bridge from the first lantern to the gate. The stonework, towers, bridge and distant ridges are all editable geometry. The full scene contains **93,050 triangles**. [Open the native scene](examples/black-citadel/README.md) or [download the GLB](examples/black-citadel/black-citadel.glb).

This 1920 × 1080 still took about **53 seconds** on one CPU worker, including scene setup and PNG output. The renderer used four samples per pixel. The final image adds procedural clouds, depth fog and a warm glow around the windows. The GLB carries the geometry, materials, camera and directional light. Other viewers will light it differently.

## Inside the engine

| Layer | What you can do |
| --- | --- |
| [JSON Lines CLI](headless/cli.ts) or [TypeScript engine](headless/engine.ts) | Discover operations, inspect revisions and preview a transaction before committing it. |
| [Rust core](core/) and [procedural geometry](geometry04/) | Build a loft, sweep or curved surface. Rebuild a supported recipe without replacing the scene. |
| [Materials](materials04/) and [rendering](inspection/) | Assign finishes and render CPU raster views. Add the optional [ray backend](render04/) for bounded optical work. |
| [Animation](animation/) and [editorial](cinema07/editorial/) | Target a part with a clip, time a shot and [review a single cut](docs/agent/cinematics.md). Some cinematic tools are separate TypeScript modules. |
| [Interchange](interop06/) and [delivery](output06/) | Export supported glTF, GLB or OBJ assets. Write JPEG, PNG or Radiance RGBE images. Assemble movies with external FFmpeg. |

## Choose a compute budget

Start on a modest laptop with a single CPU worker and a small inspection view. On a mainstream computer or workstation, measure a representative shot before spending more on resolution, sampling or concurrency. For a larger pipeline, isolate inputs and outputs and test cache reuse. The [compute profiles](docs/agent/performance.md) set limits. A profile name does not establish GPU acceleration or multi-machine scaling.

**Measured example:** six 160 × 120 JPEG views of a 768-triangle dial on a Windows laptop with an AMD A8-6410 and four logical cores. Including startup and writes, the batch took **3.259 s with one process**, 4.268 s with two and 5.221 s with three. One run per setting on a shared host. These are local processes, not a render farm. [Timing breakdown and codec comparison](docs/showcase.md#dial-six-camera-poses)

## Limits and next steps

- Thin edges can shimmer. Low-sample optical shots can be noisy. Inspect frames in motion, not just a single still.
- [Character posing and contact](cinema07/desk/README.md) remain experimental. Check feet, grips and clothing from more than one view.
- Keep the native project. A valid GLB does not guarantee the same result in every editor.
- Reusing a raw frame does not guarantee identical pixels after lossy video encoding.

The [roadmap](ROADMAP.md) covers platform verification, editing, motion and render quality. See the [contribution guide](CONTRIBUTING.md) and [code of conduct](CODE_OF_CONDUCT.md). Report vulnerabilities **privately** using the [security policy](SECURITY.md), never in a public issue.

## License

[Apache License 2.0](LICENSE) covers the project code, documentation, original examples and original demonstration assets. [Third-party terms](THIRD_PARTY_NOTICES.md) remain in force. No separate trademark rights in the Veltris name or logo are granted.
