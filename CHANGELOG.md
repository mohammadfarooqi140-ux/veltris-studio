# Release notes

## Veltris Studio Alpha.5.1 — INTERNAL RC, unpublished

Built on the sealed Alpha.5 candidate tree (`ab4b143`); package/engine
identity remains `0.1.0-alpha.5` until a publish decision renames it.
Not published, not pushed.

- Dots Advanced Engineering 01 patches applied in order: collision
  support cache (`optimise/collision.ts`), compound-Boolean shell
  classification, empty-operand Boolean identity (`meshboolean/`).
  Fixes silent wrong-volume results for mixed inside/outside compound
  shells and empty-operand algebra at far origins.
- STEP export backported from the alpha69-p4 lane (`cad09/index.ts`,
  `formats.ts`, `zip.ts`, README, `p4.test.ts`, examples; Alpha.5 lazy
  `cad-tools.ts` retained): manifold/orientation/shell analysis,
  one `MANIFOLD_SOLID_BREP` per body, standard AP214 product chain
  (the Alpha.5 writer transferred zero solids in OpenCascade),
  fail-closed on non-watertight/flipped/void shells.
- HIGH fix: MCP animation registry rehydrates from the native record
  before every animation read/write; creating a clip after reopen
  merges via `set_animation_clip` and preserves existing rigs/clips
  instead of replacing the record with `rigs: []`.
- PowerShell Restricted compatibility: execution-policy detection
  documented before choosing the script route (stock Windows
  PowerShell 5.1 defaults to Restricted); standalone installer is the
  supported alternative there. No policy change, override, unblock or
  other bypass is instructed anywhere.

## Veltris Studio v0.1.0-alpha.5 — UNRELEASED candidate, local only

**Not published.** Integration of the alpha.5–9 lanes with duplicate
consolidation (alpha59 base + alpha59-cont QA donors). Package, engine
and portable identity move to `0.1.0-alpha.5` together
(`tools/release-identity.ts` is the single source; the version probe and
MCP `serverInfo` report alpha.5 from source). No alpha.5 download exists
yet; the published portable route below is unchanged until a release is
cut, hash-recorded and verified.

- **Script installer is the preferred agent route for alpha.5** (ruling
  19 December 2026), with the standalone installer retained: at release
  time `tools/finalize-portable.ts` stamps
  `veltris-install-0.1.0-alpha.5-windows-x64.ps1` /
  `veltris-install-0.1.0-alpha.5-linux-x64.sh` with the exact version,
  archive name/size/SHA-256, manifest SHA-256 and pinned HTTPS URL, and
  records the script's own size/SHA-256 in `portable-release.json`.
  Total download is stated before anything runs: script (kilobytes) +
  archive, versus standalone installer (~110 MB class) + archive. The
  script verifies size and SHA-256 before extracting or executing,
  verifies every file against the hash-pinned manifest, health-checks
  the payload, then activates by atomic rename; a failure discards only
  its staging directory, leaves existing installs and projects
  untouched, and is safe to rerun. Both installers record the staging
  owner process and sweep staging left by an interrupted run (owner
  gone, or over an hour old) on the next run, sparing a concurrent
  install's live staging, so a recovery rerun leaves zero staging
  behind. Offline installs pass the verified
  local archive (`-Archive` / `--archive`, download total 0), or use
  the standalone installer exactly as before. Neither route changes or
  bypasses any OS security setting: if PowerShell policy or SmartScreen
  blocks the script, stop and use the standalone installer.

- Compact 4-tool MCP interface is now the **default** (485 o200k
  initial-schema tokens measured vs 26,573 full); `--full` /
  `VELTRIS_MCP_COMPACT=0` advertises all 101 tools unchanged.
- `geometry.collision` gains `max_faces`: a hard, conservative,
  verifiable per-hull face cap (previously a requested cap was silently
  ignored and hulls returned at up to 512 faces).
- Boolean local-frame fix (far-origin 1e9), empty-solid algebra,
  writeGlb guard, efficiency cache/LRU fixes, compact batch/discover
  QA fixes.
- Portable payload: unreachable cinema/art roots dropped, archive
  compression raised (zip Optimal, gzip -9).

## Veltris Studio Alpha.9 (CAD & print) — UNRELEASED, local only

**Not published.** Developed on branch `alpha9-cad`, integrated with
alpha.5/6/7/8 locally. Detail: [cad09/README.md](cad09/README.md).

- `cad09/`: STL (binary/ASCII), 3MF, faceted STEP AP214 subset and SVG
  drawing interchange; printability analysis (watertightness, overhang/
  support area, wall thickness by inward ray casting, orientation
  ranking, material presets with labelled mass/layer estimates).
- 5 MCP tools `cad.analyze/export/import/orient/drawing` (millimetres,
  new files under `exports/cad/` only): 96 → **101 tools advertised**.

## Veltris Studio Alpha.7 (rendering) — UNRELEASED, local only

**Not published.** Developed on branch `alpha7-rendering`, integrated
with alpha.5/6/8/9 locally. Detail:
[docs/rendering-alpha7.md](docs/rendering-alpha7.md).

- `render07/`: HDRI roughness sampling, height fog, vertex-AO routes,
  bilateral/SSAO/DOF post, PCF shadows and a progressive accumulator,
  wired into the `render04` CPU ray worker. Library + render routes;
  no new MCP tools.

## Veltris Studio Alpha.8 (animation & game systems) — UNRELEASED, local only

**Not published.** Developed on branch `alpha8-animation`, integrated
with alpha.5/6/7/9 locally; no release, download, or
editor-verification claim. Full status table:
[animation08/README.md](animation08/README.md).

- `animation08/`: skeletal FK + clip sampling, LBS skinning (dual-quaternion
  mode experimental), CCD + FABRIK IK with pole hint and bend limits,
  retargeting basics (Mixamo/synonym auto-map, rest-relative rotation
  transfer, height-scaled root), rigid bodies (spheres + AABB boxes,
  partial — boxes do not rotate), verlet cloth, camera paths/timelines,
  seeded CPU particles, and Godot export conventions (naming/manifest;
  `-navmesh`/`-occ`/`-loop` hints experimental, not editor-verified).
- Collision decomposition improvement in `optimise/collision.ts`:
  contained-part pruning, greedy part merging, option validation, and a
  measured `decompositionQuality()` report. Still not V-HACD.
- Deterministic throughout; malformed input throws. 33 new tests
  (`animation08/animation08.test.ts`) plus the existing optimise suite;
  benchmarks in `animation08/bench.ts`. These are library modules — not yet
  wired into the native scene format or MCP tools.

## Veltris Studio v0.1.0-alpha.3 — UNRELEASED candidate

**Not published.** Local candidate only; nothing here is a download claim.
The published prerelease remains v0.1.0-alpha.2 (Windows x64 + Ubuntu
24.04 x64). Package/engine version moves to `0.1.0-alpha.3`, so the
version probe and the MCP `serverInfo` report alpha.3.

### MCP server (the alpha.3 headline)

- `veltris mcp [--workspace <directory>]` serves the headless engine to AI
  coding agents over stdio (newline-delimited JSON-RPC 2.0, no network
  listener). Dual-era protocol: modern stateless `2026-07-28`
  (`server/discover`, per-request `_meta`) and legacy handshake revisions
  `2025-11-25` / `2025-06-18` / `2025-03-26` / `2024-11-05`, zero runtime
  dependencies. Client snippets: [docs/mcp-clients.md](docs/mcp-clients.md).
- **101 tools advertised**: 8 core (engine capabilities, project
  create/open/save/inspect/list-objects/validate/list, plus capability
  and project resources), 74 scene tools (primitives, custom mesh,
  extrusion/revolution/tube, transforms, arrays, mirror, box boolean,
  mesh edit, materials incl. procedural craft, UV, cameras/lights,
  render preview/final, multi-view inspection, animation clips, GLB/OBJ
  import, GLB/exchange export and validation, checkpoints/undo/redo),
  the 6 geometry tools (5 alpha.4 + alpha.5 `geometry.boolean`), the 8
  alpha.5 semantic tools and the 5 alpha.9 `cad.*` tools below. The scene registry's 80 tools
  minus 6 exact duplicates of core tools/protocol = 74; the count is
  honest and duplicate-free ([docs/mcp.md](docs/mcp.md)).
- One shared Engine/scene per server process; scene edits are atomic
  native transactions with change summaries and `dry_run` previews,
  pinned to the live revision. Workspace-restricted file access
  (relative paths, symlink rejection, bounded reads), outputs are always
  new files with SHA-256 receipts, absolute host paths never leak.
- Portable payload now includes `mcp/`, `meshrepair/`, `optimise/`,
  `meshboolean/`, `semantic/`, `efficiency/` (incl. the WASM prototype),
  `render07/`, `animation08/`, `cad09/`
  and the MCP/modelling/semantic docs; CI gains typecheck, bun + Rust
  tests, and a launcher MCP handshake smoke on both platforms.

### Semantic geometry (alpha.5, unreleased)

- `semantic/` library + 8 `semantic.*` MCP tools:
  selection by name/material/region/normal/area/component, alignment and
  distribution, grid/vertex/edge/face snapping, spatial constraints with a
  translation solver, wall-thickness and clearance analysis, hole
  reconstruction by minimum-area triangulation, and planar/box/cylindrical/
  spherical UV projection with seam reports. Worked examples: architectural
  window and mechanical flange (`examples/semantic/`). See
  [docs/semantic-geometry.md](docs/semantic-geometry.md).

### Mesh booleans (alpha.5, unreleased)

- `meshboolean/` + `geometry.boolean` MCP tool: general
  union/intersection/difference for closed, oriented, watertight triangle
  meshes (concave solids, faceted spheres/cylinders, coplanar contact),
  beyond the native axis-aligned box CSG. Operands must already be
  watertight; UVs/normals/materials are not carried through. See
  [meshboolean/README.md](meshboolean/README.md).

### Compact MCP + efficiency (alpha.6, unreleased)

- Opt-in compact interface (`--compact` / `VELTRIS_MCP_COMPACT=1`): the
  same 101 tools behind 4 advertised tools (`veltris.discover/call/batch/
  scene`), initial schema 515 estimated tokens (757 pessimistic count,
  under the 900 budget) vs 27,868 for the full interface (remeasured at
  101 tools). Default
  interface unchanged. See [docs/mcp.md](docs/mcp.md).
- Light discovery startup (capabilities/describe without the native core
  or `three`), geometry cache/instancing, modular package allowlist, and
  WASM/browser prototypes. See [efficiency/README.md](efficiency/README.md).

### Known limits (alpha.3)

- Scene boolean (`boolean_box`) is box-CSG only; general booleans are the
  `geometry.boolean` route above. GLB import is static only;
  `validate_glb` is structural. One authoring session per server process.
- Unsigned installers; macOS/ARM unverified. Local CPU rendering.

## Veltris Studio alpha.5 modelling — UNRELEASED, local candidate

Modelling operations in the native geometry kernel; parameters stay editable
in the saved scene (generator records + modifier stack). Detail and limits:
[docs/modelling.md](docs/modelling.md).

- `bevel_edges` grows up: multi-segment round/flat profiles, explicit edge
  or angle selection, non-convex solids, coplanar cap merging, partial
  terminations that stay indexed-closed. `chamfer_edges` is the single flat
  cut. The old convex-only all-edge chamfer result is unchanged.
- `inset_faces` gains absolute-distance in-plane offset (concave faces
  included) and recess/raise `depth`; legacy `factor` mode unchanged.
- `shell_mesh`: hollow solids to a wall thickness, outward growth, and
  `open_faces` containers with rimmed openings; sheets become slabs.
- `subdivide_surface` gains sharp `crease_edges` that propagate per level.
- `array_mesh` gains radial arrays and two-direction linear grids.
- `create_extrusion` is a native editable generator: ear-clipped caps,
  concave profiles, holes, taper and twist. The MCP `create_extrusion`
  tool and the pure TS builder cap concave profiles correctly too.
- New editable generators `create_gear` (involute, optional helix/bore),
  `create_bolt` and `create_nut` (helical trapezoidal threads, hex heads),
  exposed as MCP tools `create_gear`/`create_bolt`/`create_nut`.
- Benchmarks (`geometry/examples/model05_bench.rs`): M8 bolt+nut, 120 mm
  rounded enclosure, module-2 gears — all closed oriented manifolds.

## Veltris Studio v0.1.0-alpha.4 — UNRELEASED, included in the alpha.3 candidate

Geometry processing, developed as alpha.4 and shipped inside the alpha.3
candidate above (one candidate, documented as both). Not a separate
published release.

- `meshrepair/`: diagnostics that never throw on broken mesh content
  (duplicate/degenerate/invalid faces, non-manifold edges, holes, winding,
  normals/UVs, components, scale; indexed + geometric topology bases) and
  conservative/advanced repair on a copy with source maps and
  before/after reports. Partial repair is labelled.
- `optimise/`: lossless vertex optimisation, QEM simplification with
  feature penalties/locks, five transparent presets, LOD0–3 chains with
  sampled deviation and switch distances, and collision proxies
  (AABB/OBB/sphere/capsule/convex/approximate decomposition) with
  Godot/Unreal naming.
- MCP tools `geometry.diagnose`, `geometry.repair`, `geometry.optimise`,
  `geometry.lod`, `geometry.collision` over inline meshes, saved
  projects, or workspace GLBs; outputs are new files under
  `exports/geometry/` (whole-scene repair writes a new reopenable
  project). See [docs/geometry-processing.md](docs/geometry-processing.md).
- Limits: sampled deviation is not a Hausdorff bound, decomposition is
  not V-HACD, no remeshing/self-intersection removal/UV unwrapping,
  skinning/morphs are not carried, large-mesh performance is partial
  (single-threaded JS, authoring-time only).

## Veltris Studio v0.1.0-alpha.2

**Portable prerelease** for **Windows x64 and Ubuntu 24.04 x64**
(packages built from commit `939fffe`). Download the matching installer
and archive plus `portable-release.json` and `SHA256SUMS.txt` from the
[v0.1.0-alpha.2 release](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/tag/v0.1.0-alpha.2)
only, and verify SHA-256 before running anything. Installers are not
code-signed; do not disable SmartScreen or any security protection.
No toolchain, `sudo` or elevation is needed. macOS, Windows/Linux ARM,
Ubuntu 22.04 and other distributions are not claimed. The engine version
probe still reports `0.1.0-alpha.1`; alpha.2 is the portable packaging
release. Linux is also verified from source on Ubuntu 24.04.5 LTS x86_64
(18 December 2026). Public-download acceptance passed on both platforms
in isolated/clean environments (not pristine machines): first scene,
edit and warm reuse, with matching first/edit PNG and GLB hashes across
platforms.

### Compatibility (18 December 2026)

- **Godot 4.8 verified** in the exact scope documented in
  [docs/compatibility.md](docs/compatibility.md): genuine editor GLB/glTF
  import with zero errors, hierarchy/materials/textures/cameras/lights,
  the "Swing" TRS animation playing, save/reopen/run, and a 29/29
  headless regression (Linux, Compatibility renderer). Forward+/Vulkan,
  Windows/macOS editor and skeletal/morph animation are untested.
- **Unity, Blender and Unreal: format only.** GLB/glTF and OBJ are
  emitted; no genuine editor import has been verified. Unity in
  particular has no built-in glTF importer in a stock install (a package
  such as glTFast is normally required) and its Editor test has not run.
- **Import, on `main` since alpha.2 (not in the alpha.2 packages):**
  textured GLB base-colour import is implemented and verified on a
  constructed Tripo-shaped fixture (embedded PNG/JPEG base colour,
  hierarchy/transforms, double-sided and emissive materials, byte-identical
  texture round-trip, Godot headless check). A genuine Tripo export is
  still untested. Normal, occlusion, emissive and metallic-roughness maps
  are dropped with a warning; animated/rigged, multi-primitive and
  alpha-MASK assets are rejected, and the geometry caps remain. See
  [compatibility](docs/compatibility.md).

### Known limits

Early alpha: local CPU rendering, production GPU rendering in
development, unsigned installers (hashes are the trust anchor). Windows
MSVC, macOS and ARM are not verified. See
[compatibility](docs/compatibility.md) and the alpha.1 notes below for
engine limits that still apply.

## Veltris Studio v0.1.0-alpha.1

**Source alpha** for developers and coding agents. Build an editable scene locally, change a part, animate it and export a GLB. The normal headless workflow uses a local CPU process and does not require a hosted AI account or a desktop editor.

### Try it

- Read [installation](docs/setup.md), then run `bun --no-env-file run setup --check` and `bun --no-env-file run setup` from the source root. Setup builds the core, runs a version check and creates a [paperweight](examples/first-scene.ts). Keep the native save for editing.
- Run the [hinged case](docs/agent/quickstart.md) to check a targeted edit and the exported rotation channel.
- Watch [Brass & Tides](docs/media/brass-and-tides.mp4), then build the [examples](examples/showcase091/README.md). Rotate the Tidekeeper lamp's elbow and compare the saved scene data before and after the edit.
- Explore the [CLI](docs/cli.md) and [TypeScript API](docs/api.md). The version probe separates the product release `0.1.0-alpha.1` from the compatible `project: 6` and native module versions.

### What is included

- Revision-checked edits, procedural geometry and materials, animation, CPU inspection, optional ray rendering and asset exchange.
- Local setup and offline options, an [agent guide](AGENTS.md), operation discovery and public examples.
- A separate [experimental character study](cinema07/desk/README.md) checks a concierge's fingertip contact, gaze and balance over a two-second bell press.
- Invalid UTF-8 in a CLI JSON Lines record is isolated from neighboring records. The separate native response limit counts UTF-8 bytes per payload, excluding its terminating line feed.
- Interior sampling for curved surfaces with straight edges. Previously saved geometry needs an explicit rebuild to adopt the change.
- Wrapped and compound rotation interpolation, endpoint sampling and editorial invalidation for partial audio intervals. Sparse arrays are rejected as cache inputs.

### Known limits

At alpha.1, the reference host was Windows x64 GNU and Linux, macOS and Windows MSVC were not verified; Linux source verification and the Ubuntu 24.04 portable package arrived with alpha.2 above. macOS and Windows MSVC remain unverified. No high-end GPU or cluster performance claim is made. Fine edges, low-sample lighting, character motion and exported material fidelity still need visual review. The optional movie path needs external tools. [Roadmap](ROADMAP.md) · [Security](SECURITY.md) · [Apache-2.0](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
