<p align="center">
  <img src="assets/readme/hero-banner.jpg" alt="Veltris Studio — an editable 3D world created through code" width="100%">
</p>

<p align="center">
  <img src="assets/readme/logo-mark.svg" alt="Veltris Studio twin-spire logo mark" width="64">
</p>

<h1 align="center">VELTRIS STUDIO</h1>

<p align="center"><strong>Give your AI agent a 3D engine.</strong></p>

<p align="center">
  Create, edit, animate and render 3D worlds through code.<br>
  Open source. Local. Built for AI agents.
</p>

<p align="center">
  <a href="https://studio.veltris.uk">Website</a> ·
  <a href="#get-started">Get Started</a> ·
  <a href="#gallery">Gallery</a> ·
  <a href="#documentation">Documentation</a> ·
  <a href="CHANGELOG.md">Changelog</a> ·
  <a href="ROADMAP.md">Roadmap</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/licence-Apache--2.0-blue" alt="Licence: Apache 2.0">
  <img src="https://img.shields.io/badge/version-v0.1.0--alpha.3-orange" alt="Version: v0.1.0-alpha.3 portable prerelease">
  <img src="https://img.shields.io/badge/platform-Windows%20x64%20%7C%20Ubuntu%2024.04%20x64%20portable-lightgrey" alt="Platforms: Windows x64 and Ubuntu 24.04 x64 portable published (v0.1.0-alpha.3); Linux also verified from source">
</p>

<p align="center">
  <img src="assets/readme/divider.svg" alt="" width="70%">
</p>

Veltris Studio is a standalone, AI-first 3D creation engine. Your coding agent supplies the plan; Veltris exposes the scene as named objects, materials, meshes and animation tracks that the agent — or you, directly — can inspect, change, validate, save, reopen and export. The headless workflow runs locally on your machine. Veltris is not a hosted AI model, and the normal workflow needs no model account, browser or hosted service.

**Official website:** [studio.veltris.uk](https://studio.veltris.uk) — the product tour, gallery and one-prompt install.

## One prompt. Your first 3D world.

Copy this into a local coding agent with authorised filesystem and execution access:

```text
Install Veltris Studio locally from the official repository https://github.com/mohammadfarooqi140-ux/veltris-studio using its verified portable quick start. Make my first editable 3D scene: a floating island with a cottage, trees and a stone path. Show me the render and hand back the native project and GLB. Verify the files reopen and leave my existing work intact.
```

1. **Copy the prompt** above.
2. **Paste it into your coding agent.** It detects the platform first, then follows the [portable quick start](docs/portable-quick-start.md) ([machine-readable entry](docs/portable-quick-start.json)) — Windows x64 and Ubuntu 24.04 x64 are the published routes (v0.1.0-alpha.3), and macOS/ARM stop with an explanation instead of a source-build detour.
3. **Create your first editable 3D scene** — the Lantern Isle below: a floating island with a cottage, trees and a stone path, handed back as a render, a native project you can keep editing, and a GLB, verified by reopening.

![The Lantern Isle: a floating island with a cottage, warm windows, trees and a stone path with a lantern, rendered at dusk](assets/readme/first-scene-preview.png)

*The Lantern Isle, the actual first-run scene (640 × 360 native shading with a procedural dusk background). Its source is in [`examples/lantern-isle.ts`](examples/lantern-isle.ts).*

**Status, honestly:** the portable build is published as a public alpha prerelease for **Windows x64 and Ubuntu 24.04 x64**: [**Veltris Studio v0.1.0-alpha.3**](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/tag/v0.1.0-alpha.3). Download the matching installer, archive, [`portable-release.json`](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/download/v0.1.0-alpha.3/portable-release.json) and [`SHA256SUMS.txt`](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/download/v0.1.0-alpha.3/SHA256SUMS.txt) from that release only, and verify SHA-256 hashes before running anything (Windows installer `57cfe9c1cea0d8d1b459f0e2bcf18d1d2cbf2fe551bbb9b3e80c02accfba12b1`; Linux installer `89d9f61683f9c1a4a0a2fc916f6eb02ff69d9a6a01e078ba7fef7c8e9651b7e6`). Installers are **not code-signed**, so Windows SmartScreen may warn — expected for an unsigned alpha; do not disable SmartScreen or any security protection, and only run an installer whose hash matches exactly. Early alpha: local CPU rendering, production GPU rendering still in development. Linux is also verified from source (see [Supported environments](#supported-environments)). macOS and ARM are unsupported by the portable route. Alpha.3 is the consolidated release: the MCP server (84 tools) and geometry processing (diagnose/repair, optimise/LOD, collision proxies — developed as the alpha.4 milestone; there is no separate alpha.4 release) ship together. The alpha.3 packages were built from commit `475ca72` (a packaging fix on top of `96a447f`: the first-sealed archives were missing 8 files — the `examples/forms.mjs` Marseille chain plus `app/index.html`/`app/studio.css` — so the builder allowlist was fixed, a dependency-closure guard added, and both archives resealed before publication); later source and documentation changes on `main` are not in those packages. The engine version probe and MCP `serverInfo` report `0.1.0-alpha.3`. The previous prereleases v0.1.0-alpha.2 and v0.1.0-alpha.1-p1rc1 remain available unchanged. The source-build route in [Installation](#installation) below remains available too.

## Gallery

Scenes built with Veltris Studio. Captions state what each image actually is, including where a finished still adds post-processing on top of the native render. Where a native scene ships in this repository it is linked; where it does not, the caption says so and no download is promised.

### Medieval Gothic Cologne — day and night

![Medieval Gothic Cologne shown as a day and night pair from the same camera, twin cathedral spires above a lantern-lit street](assets/readme/gallery-01-cologne.jpg)

The same camera in daylight and at night. The R3 scene contains **1,171,626 placed triangles** (554,226 unique mesh triangles), **3,399 objects**, **715 native meshes** and **75 materials** — "placed" counts every placed instance, so it is larger than the unique-mesh count. The native Cologne scene and a GLB export are **not included in this public repository**, so there is nothing to download for this entry. A measured rendering comparison on this scene's Lantern Street shot is in [Technical credibility](#technical-credibility).

### The Black Citadel

![Lanterns along a stone bridge lead to a Gothic fortress above a misty ravine](assets/readme/gallery-02-black-citadel.jpg)

The fortress, bridge, approach and ravine are all editable geometry — **93,050 triangles** in the full scene. The 1920 × 1080 still took about **53 seconds** on one CPU worker at four samples per pixel, including scene setup and PNG output; the finished image adds procedural clouds, depth fog and a warm window glow as a separate atmosphere pass. Opening the scene or GLB does not replay that compositing. [Open the native scene](examples/black-citadel/README.md) or [download the GLB](examples/black-citadel/black-citadel.glb).

### Cala Observatory

![Cala observatory with a teal dome, sunlit steps and sailboats below](assets/readme/gallery-03-cala-observatory.jpg)

A cliffside observatory with a copper cupola, tiled eaves, hillside planting and sailboats below — generated from a seeded scene definition you can edit and rebuild. [Explore the architecture and coastline](examples/showcase091/cala.mjs)

### Pharaon

![Pharaon, a ship rendered in Veltris Studio](assets/readme/gallery-04-pharaon.jpg)

A full-rigged ship under sail, shown as a finished still. No native scene for Pharaon ships in this repository, and no scene statistics are claimed for it here.

### Tidekeeper — before and after

![Tidekeeper desk lamp before and after: the same camera with the lamp elbow raised 35 degrees](assets/readme/gallery-05-tidekeeper.jpg)

The same lamp from the same camera, before and after a single targeted edit: the elbow raised 35°. What stayed unchanged, and how that was checked, is in [Edit the scene, not the picture](#edit-the-scene-not-the-picture) below.

### Drift 35

![Drift 35, a brass camera with knurled dials, a walnut grip and a teal lens](assets/readme/gallery-06-drift-35.jpg)

An editable camera study — body, dials, grip and lens as named objects you can inspect and revise. Rebuild it, and the Tidekeeper and Cala studies, from the [showcase examples](examples/showcase091/README.md).

## Edit the scene, not the picture

> "Raise the lamp arm 35 degrees. Leave the desk and base alone."

A picture can show that the shade moved. The scene file lets you check whether anything else changed.

| Tidekeeper · original | Same camera · elbow raised 35° |
| :---: | :---: |
| ![Tidekeeper desk lamp with its upper arm lowered](docs/media/tidekeeper-before.png) | ![Tidekeeper with its upper arm raised, base and worktable unchanged](docs/media/tidekeeper-after.png) |

The elbow turns from −12° to +23° and the shade follows the arm. Comparing the two native saves, **63 other local transforms, 41 meshes and 14 materials stay unchanged**. Both poses reopen in fresh engines and export to separate GLBs. Run it yourself:

```sh
bun --no-env-file examples/showcase091/generate.mjs lamp
```

Replace `lamp` with `camera` for the Drift 35 or `coast` for Cala. These commands build editable assets; they do not start a movie render.

That is the working model throughout Veltris:

- **Geometry, materials, lighting and cameras live in one preserved scene.** An agent edits named objects against a known revision, previews the effect of a change, then commits it — or doesn't.
- **Edits are checkable.** Inspect an object, compare saved transforms and material assignments before and after, run `validate_scene`, reopen the result in a fresh engine.
- **Exports are copies, not the master.** Export GLB, glTF or OBJ for exchange; keep the native `.veltris.json` project for the next edit. A valid GLB does not guarantee the same result in every editor.
- **Animation targets parts, not pixels.** Clips bind to named objects and hinges, and the exported rotation channel can be read back and verified.

## Technical credibility

Measured results from Veltris scenes and the examples in this repository. Conditions are stated because they are part of the result — none of these numbers is a general performance claim.

| Result | Conditions |
| --- | --- |
| Cologne R3 scene scale | 1,171,626 **placed** triangles (554,226 unique mesh triangles), 3,399 objects, 715 native meshes, 75 materials. Native scene and GLB are not in this public repository. |
| Lantern Street rendering comparison, **53.21% less end-to-end time** | Same Cologne R3 shot B (the hero image above): 2560 × 1440 vs 3840 × 2160 internal rendering, both producing lossless 1920 × 1080 output. Median 77.036 s vs 164.635 s, n = 2 centre captures per mode, one CPU worker, AMD A8-6410 (4 cores), about 11.2 GB RAM, Windows x64, Bun 1.4.5. Observed range 48.44–57.86%; host background load varied during capture. **This shot and this laptop only** — not a universal speedup. |
| Black Citadel still, 1920 × 1080, ~53 s | One CPU worker, four samples per pixel, including scene setup and PNG output. Clouds, depth fog and window glow added in a separate atmosphere pass. |
| Black Citadel scene, 93,050 triangles | Full native scene: fortress, bridge, approach and ravine. Editable geometry, shipped in this repo with its GLB. |
| Tidekeeper edit, 35° elbow raise | 63 other local transforms, 41 meshes and 14 materials verified unchanged between the two native saves. |
| Hinged-case exercise, 14 objects, 1 clip | Closed and open poses saved, second project reopened in a fresh engine, GLB rotation channel checked against the hinge. |
| Six 160 × 120 JPEG views of a 768-triangle dial, 3.259 s | One process on a Windows laptop (AMD A8-6410, four logical cores), including startup and writes. Two processes took 4.268 s, three took 5.221 s — one run per setting on a shared host. Local processes, not a render farm. |

### How it works

| Layer | What you can do |
| --- | --- |
| [JSON Lines CLI](headless/cli.ts) or [TypeScript engine](headless/engine.ts) | Discover operations, inspect revisions and preview a transaction before committing it. |
| [Rust core](core/) and [procedural geometry](geometry04/) | Build a loft, sweep or curved surface. Rebuild a supported recipe without replacing the scene. |
| [Materials](materials04/) and [rendering](inspection/) | Assign finishes and render CPU raster views. Add the optional [ray backend](render04/) for bounded optical work. |
| [Animation](animation/) and [editorial](cinema07/editorial/) | Target a part with a clip, time a shot and [review a single cut](docs/agent/cinematics.md). Some cinematic tools are separate TypeScript modules. |
| [Interchange](interop06/) and [delivery](output06/) | Export supported glTF, GLB or OBJ assets. Write JPEG, PNG or Radiance RGBE images. Assemble movies with external FFmpeg. |

- **Headless and local.** The CLI is a line-oriented local process: no HTTP port, no browser, no prompt sent to an AI provider. Operation after setup is local; network access is needed only to acquire tools and locked dependencies you don't already have.
- **Procedural geometry.** Shapes are built from recipes — lofts, sweeps, curved surfaces — that can be revised and rebuilt in place, keeping the object and the rest of the scene intact.
- **Editable native scenes.** Sessions are revision-checked and journalled locally. Preview a transaction, commit it against the revision you inspected, save under a new name, reopen and validate.
- **Agent integration without lock-in.** Any coding agent that can read [AGENTS.md](AGENTS.md) and run shell commands can drive the engine through the JSON Lines CLI or the TypeScript API. You can also call the interface yourself, with no model at all.
- **Compute you control.** Compute profiles set explicit limits for a session. Start with a single CPU worker and a small inspection view; measure a representative shot before spending more. A profile name does not establish GPU acceleration or multi-machine scaling, and no high-end GPU or cluster performance claim is made.

### Current limitations

- This is an **early public alpha** (portable prerelease [`v0.1.0-alpha.3`](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/tag/v0.1.0-alpha.3) for **Windows x64 and Ubuntu 24.04 x64**, unsigned installers). The source reference build is **Windows x64 GNU** with Bun 1.4.5 and Rust/Cargo 1.90.0. **Linux is verified from source** on Ubuntu 24.04.5 LTS x86_64 (see [Supported environments](#supported-environments)). macOS, Windows ARM, Linux ARM, other Linux releases and Windows MSVC are **not verified**.
- Thin edges can shimmer; low-sample optical shots can be noisy. Inspect frames in motion, not just a single still.
- Character posing and contact remain experimental. Check feet, grips and clothing from more than one view.
- Exported material fidelity varies by reader. Keep the native project; a valid GLB does not guarantee the same result in every editor.
- The optional movie path needs locally installed FFmpeg and ffprobe. Reusing a raw frame does not guarantee identical pixels after lossy video encoding.

## Get started

### Installation

**Portable (Windows x64, no toolchain):** download the [installer](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/download/v0.1.0-alpha.3/veltris-install-0.1.0-alpha.3-windows-x64.exe) (115,398,656 bytes, SHA-256 `57cfe9c1cea0d8d1b459f0e2bcf18d1d2cbf2fe551bbb9b3e80c02accfba12b1`), the [portable ZIP](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/download/v0.1.0-alpha.3/veltris-studio-0.1.0-alpha.3-windows-x64.zip) (60,952,898 bytes, SHA-256 `3130da581ecdaab0d67e2f9616f06fcb0fa0ef34abcfc9acec4ab13059d24ac5`) and [`portable-release.json`](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/download/v0.1.0-alpha.3/portable-release.json) from the [v0.1.0-alpha.3 prerelease](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/tag/v0.1.0-alpha.3), verify hashes against [`SHA256SUMS.txt`](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/download/v0.1.0-alpha.3/SHA256SUMS.txt), then follow the [portable quick start](docs/portable-quick-start.md). The installer is unsigned, so SmartScreen may warn; do not disable any security protection. Standard user account, no elevation, no PATH changes, and no Git, Bun, Node, Rust, compiler, SDK or Blender needed — the runtime and native worker are bundled.

**Portable (Ubuntu 24.04 x64, no toolchain):** download the [installer](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/download/v0.1.0-alpha.3/veltris-install-0.1.0-alpha.3-linux-x64) (109,238,448 bytes, SHA-256 `89d9f61683f9c1a4a0a2fc916f6eb02ff69d9a6a01e078ba7fef7c8e9651b7e6`), the [portable tar.gz](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/download/v0.1.0-alpha.3/veltris-studio-0.1.0-alpha.3-linux-x64.tar.gz) (53,104,096 bytes, SHA-256 `a5c7d747dd912c8690a26a7dc3f2e8ee436b66614a31e195c74845cda30c0720`) and [`portable-release.json`](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/download/v0.1.0-alpha.3/portable-release.json) from the [v0.1.0-alpha.3 prerelease](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/tag/v0.1.0-alpha.3), verify hashes against [`SHA256SUMS.txt`](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/download/v0.1.0-alpha.3/SHA256SUMS.txt), `chmod +x` the installer, then follow the [portable quick start](docs/portable-quick-start.md). Standard user account, no `sudo`, no toolchain needed. Ubuntu 22.04, other distributions, ARM and macOS are not claimed.

**From source (Windows x64 and Linux):** from a fresh, writable checkout with **Bun, Rust, Cargo and a native linker**, run each command from the repository root. Stop on the first error.

On Ubuntu 24.04 (the verified source host; other Ubuntu releases and other distributions are not verified from source), install the prerequisites first (Bun's shell installer needs `unzip`):

```sh
sudo apt-get update && sudo apt-get install -y build-essential unzip curl
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --default-toolchain 1.90.0
curl -fsSL https://bun.sh/install | bash
```

Open a fresh terminal so `bun`, `rustc` and `cargo` are on PATH, then clone and set up:

```sh
bun --no-env-file run setup --check
bun --no-env-file run setup
bun --no-env-file run version
```

Setup installs locked dependencies, builds the native worker and runs [a first example](examples/first-scene.ts): a fluted ceramic paperweight whose profile is raised from 60 to 75 mm, saved, reopened in a fresh engine and exported.

| Look for these paths in the output | Keep this file for |
| --- | --- |
| `projects/drop-<id>.veltris.json` | The next edit, including the modeling recipe |
| `exports/drop-<id>.glb` | Exchange with a glTF viewer or editor |

The version probe reports `0.1.0-alpha.3` in `result.release`, from source and in the published alpha.3 packages. The separate `project: 6` value tracks [interface compatibility](docs/cli.md#identify-the-build). For cached/offline installs, the optional ray backend, validation and removal, see [setup](docs/setup.md) and [troubleshooting](docs/troubleshooting.md).

### MCP server and geometry processing (alpha.3)

Alpha.3 adds a local MCP server: `veltris mcp [--workspace <directory>]` serves the headless engine to AI coding agents over stdio (no network listener, no account), advertising **84 tools** — scene editing plus `geometry.diagnose`, `geometry.repair`, `geometry.optimise`, `geometry.lod` and `geometry.collision`. `tools/list` paginates at 50, so clients must follow `nextCursor`. Verified with a genuine Codex MCP session against the installed Windows build (all 84 tools discovered); Claude Code and Cursor snippets are format-checked only and no live session with those clients has been run yet. Boolean is box-CSG only. See [docs/mcp.md](docs/mcp.md), [docs/mcp-clients.md](docs/mcp-clients.md) and [docs/geometry-processing.md](docs/geometry-processing.md).

### Getting started

**With a coding agent:** use the [one prompt](#one-prompt-your-first-3d-world) at the top of this page, then give it a task with a checkable outcome:

> Build a hinged case. Open the lid 55 degrees over one second without moving the base. Save both poses. Reopen the second project and check that the exported GLB rotation targets the hinge. Estimate the preview cost without rendering.

**By hand:** run the same exercise yourself:

```sh
bun --no-env-file docs/agent/hinge.mjs
```

Look for **14 objects**, two project paths and **one clip**. The [script](docs/agent/hinge.mjs) compares the base before and after the edit, checks the reopened hinge and reads the rotation channel from the exported file. For your own task, start with the [operation index](docs/agent/capabilities.json) and [three copyable requests](docs/agent/requests.md).

### Example agent instructions

Good briefs name what must change, what must not, and how to prove it:

- "Rotate the lamp elbow 35 degrees. Keep the lower linkage and desk fixed. Compare the saved scene data before and after."
- "Change the colour of the gate banners in the Black Citadel. Keep the stone, bridge and camera untouched. Check for shared materials first."
- "Estimate the preview cost without rendering, then show me the estimate before you spend it."

The full operator rules your agent should follow are in [AGENTS.md](AGENTS.md); the worked walkthrough is the [agent quickstart](docs/agent/quickstart.md).

### CLI documentation

The headless CLI speaks JSON Lines over stdin/stdout — one UTF-8 JSON object per line, one reply per request. Discover what your build actually supports instead of guessing:

```sh
bun --no-env-file headless/cli.ts version
bun --no-env-file headless/cli.ts capabilities
bun --no-env-file headless/cli.ts describe model_rebuild
```

Full reference: [docs/cli.md](docs/cli.md).

### TypeScript API

For an in-process Bun script that branches on receipts and revisions, use the `Engine` class — the same command dispatcher as the CLI. These are source imports, not an installed npm SDK.

```ts
import { Engine } from "../headless/engine";
import type { Command, Reply } from "../app/contracts";

const controller = new AbortController();
const engine = new Engine(undefined, { signal: controller.signal });
try {
  const request: Command = { id: "probe", op: "version", args: {} };
  const reply: Reply = await engine.run(request);
  if (!reply.ok) throw new Error(reply.error?.message ?? "Request failed");
  console.log(reply.result);
} finally {
  engine.close();
}
```

Full reference, including export choices and the optional local viewer: [docs/api.md](docs/api.md).

### Supported environments

| Target | Status |
| --- | --- |
| Windows x64, portable | **Published:** [`v0.1.0-alpha.3`](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/tag/v0.1.0-alpha.3) installer + ZIP, no toolchain, SHA-256 recorded in `SHA256SUMS.txt`; offline acceptance passed in an isolated Windows profile (not a pristine clean-machine test, which remains unrun). Earlier isolated-profile tests of the alpha.2 / alpha.1-p1rc1 downloads are recorded in [portable-build.md](docs/portable-build.md) and are not alpha.3 evidence. |
| Windows x64, GNU toolchain (source) | Reference host: Bun 1.4.5, Rust/Cargo 1.90.0. Fresh project folder with existing tools and package caches. |
| Linux x86_64 (source) | **Verified 18 December 2026** on Ubuntu 24.04.5 LTS x86_64 (4 cores, 7.8 GiB RAM, Bun 1.4.4, Rust/Cargo 1.90.0, GCC 13.3) at commit `a737e33`: setup completed in 58 s including native compilation, Lantern Isle CPU-rendered in 1.2 s total, editable native project saved and GLB exported. |
| Ubuntu 24.04 x64, portable | **Published:** [`v0.1.0-alpha.3`](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/tag/v0.1.0-alpha.3) installer + `.tar.gz`, no `sudo`/toolchain, SHA-256 recorded in `SHA256SUMS.txt`. |
| Windows x64, MSVC | Intended; not verified here. |
| macOS | Unverified. |

No browser, GPU, account, model key or running service is required for the headless workflow. Details and toolchain preparation: [docs/setup.md](docs/setup.md).

### Editor and format compatibility

Exports are GLB/glTF 2.0 and static OBJ. **Godot 4.8 is verified** within
the exact scope in [docs/compatibility.md](docs/compatibility.md)
(genuine editor import, hierarchy/materials/textures/cameras/lights,
TRS animation, save/reopen/run, 29/29 headless regression; Compatibility
renderer on Linux). Unity, Blender and Unreal are **format only** — the
standard formats are emitted, but no genuine editor import has been
verified for them. Import into Veltris is a narrow static subset.
Textured GLB base-colour import is included in alpha.3 and verified on
a constructed Tripo-shaped fixture; support for a genuine Tripo export
is partial and still untested, normal/ORM maps are dropped with
a warning, and animated/rigged, multi-primitive and alpha-MASK assets
are rejected. See [compatibility](docs/compatibility.md) for the exact
verified scope, caveats and limits before quoting any of this.

### Example projects

| Example | What it proves |
| --- | --- |
| [First scene](examples/first-scene.ts) | Procedural paperweight, profile edit, save, fresh reopen, GLB export. Runs as part of setup. |
| [Hinged case](docs/agent/quickstart.md) | Targeted edit, two saved poses, exported rotation channel verified. |
| [Showcase studies](examples/showcase091/README.md) | Drift 35, Tidekeeper and Cala as rebuildable editable assets. |
| [The Black Citadel](examples/black-citadel/README.md) | A full environment scene: native project and GLB included. |

### Troubleshooting

Start in the actual checkout root, run `bun --no-env-file run setup --check`, and keep the first failed stage — don't retry blindly. The [troubleshooting guide](docs/troubleshooting.md) covers toolchain and linker mismatches, offline cache misses, stale revisions, export differences and missing video encoding.

## Repository map

The top level is grouped by subsystem rather than hidden behind a single `src/` folder. Start with the first row; most visitors never need the rest.

| Area | Folders | What lives there |
| --- | --- | --- |
| Start here | `docs/`, `examples/`, `tools/`, `headless/`, `app/` | Guides, runnable scenes (including Lantern Isle), setup/installer tooling, the headless CLI and engine entry, and the local app/agent layer |
| Engine core | `core/`, `geometry/`, `world/`, `modeling/`, `materials/`, `animation/`, `viewport/`, `compute/`, `simulation/` | Native Rust scene/geometry crates plus the TypeScript scene model, procedural modeling, materials, animation, CPU viewport/rendering, compute workers and simulation |
| Engine support | `craft/`, `delivery/`, `inspection/`, `refinement/`, `intelligence/`, `assets/`, `licenses/` | Authoring helpers, export/delivery, scene inspection, refinement passes, agent-facing helpers, README artwork and third-party licence texts |
| MCP + geometry | `mcp/`, `meshrepair/`, `optimise/` | The stdio MCP server (84 tools) and the geometry diagnose/repair, optimise/LOD and collision libraries shipped in alpha.3 |
| Numbered modules | `art06/`, `character05/`, `cinema07/`, `cinema08/`, `compute04/`, `core06/`, `environment05/`, `geometry04/`, `interop06/`, `lighting04/`, `materials04/`, `motion05/`, `motion06/`, `output06/`, `physics05/`, `render04/`, `rig05/`, `sculpt04/`, `world05/` | Successive subsystem generations (the number is the iteration), exposed through the engine's extension operations — art direction, characters, cinematics, lighting, physics, rigging, sculpting and similar. They are part of the engine, not separate projects; the un-numbered folder of the same name is the earlier/base layer |

Root files: `AGENTS.md` is the operator guide for coding agents, `CHANGELOG.md` / `ROADMAP.md` / `CONTRIBUTING.md` / `SECURITY.md` are the usual project documents, and `veltris.cmd` is the Windows launcher.

## Documentation

| Guide | Covers |
| --- | --- |
| [Setup](docs/setup.md) | Toolchains, install modes, offline/cached builds, validation, removal |
| [Agent guide](AGENTS.md) | Operator rules a coding agent follows in this repository |
| [Agent quickstart](docs/agent/quickstart.md) | The hinged-case walkthrough, step by step |
| [CLI reference](docs/cli.md) | Invocation, discovery, safe editing, output and failure rules |
| [TypeScript API](docs/api.md) | Engine class, wire format, procedural rebuilds, export choices |
| [Showcase notes](docs/showcase.md) | Scene and rendering notes, diagnostic views, measured timings |
| [Troubleshooting](docs/troubleshooting.md) | Installation, request, recovery and export problems |
| [Compatibility](docs/compatibility.md) | Verified Godot 4.8 scope; Unity/Blender/Unreal format-only status; import and Tripo limits |
| [Release notes](CHANGELOG.md) | What is in `v0.1.0-alpha.3`, `v0.1.0-alpha.2` and `v0.1.0-alpha.1`, and their known limits |

## Roadmap

Proposed priorities, not a shipping schedule: platform verification beyond the current Windows/Linux-source hosts, a tighter editing loop with clearer recovery, render-quality work on thin edges and optical sampling, and portability checks across Windows, Linux and macOS. A feature counts as supported when someone else can reproduce the result from a clean checkout. Full text: [ROADMAP.md](ROADMAP.md).

## Contributing

Start with a small, reproducible case, verify behaviour before changing it, and state what you verified and what you could not. See the [contribution guide](CONTRIBUTING.md) and [code of conduct](CODE_OF_CONDUCT.md). Report vulnerabilities **privately** using the [security policy](SECURITY.md), never in a public issue.

## Licence

[Apache License 2.0](LICENSE) covers the project code, documentation, original examples and original demonstration assets. [Third-party terms](THIRD_PARTY_NOTICES.md) remain in force. No separate trademark rights in the Veltris name or logo are granted.
