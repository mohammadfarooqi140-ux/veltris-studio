# Release notes

## Veltris Studio v0.1.0-alpha.3

**Portable prerelease** for **Windows x64 and Ubuntu 24.04 x64**
(packages built from commit `475ca72`, a packaging fix on top of
`96a447f`: the first-sealed archives were missing 8 files — the
`examples/forms.mjs` Marseille chain plus `app/index.html` and
`app/studio.css` — so the builder allowlist was fixed, a
dependency-closure guard added, and both archives resealed before
publication; installers unchanged). Consolidated release: the MCP
server and geometry processing (developed as the alpha.4 milestone)
ship together; there is no separate alpha.4 release. Download the
matching installer and archive plus `portable-release.json` and
`SHA256SUMS.txt` from the [v0.1.0-alpha.3 release](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/tag/v0.1.0-alpha.3)
only, and verify SHA-256 before running anything. Installers are not
code-signed; do not disable SmartScreen or any security protection.
No toolchain, `sudo` or elevation is needed. macOS, Windows/Linux ARM,
Ubuntu 22.04 and other distributions are not claimed. The engine
version probe and MCP `serverInfo` report `0.1.0-alpha.3`. The previous
prereleases v0.1.0-alpha.2 and v0.1.0-alpha.1-p1rc1 remain available
unchanged.

### MCP server (the alpha.3 headline)

- `veltris mcp [--workspace <directory>]` serves the headless engine to AI
  coding agents over stdio (newline-delimited JSON-RPC 2.0, no network
  listener). Dual-era protocol: modern stateless `2026-07-28`
  (`server/discover`, per-request `_meta`) and legacy handshake revisions
  `2025-11-25` / `2025-06-18` / `2025-03-26` / `2024-11-05`, zero runtime
  dependencies. Client snippets: [docs/mcp-clients.md](docs/mcp-clients.md).
- **84 tools advertised**: 8 core (engine capabilities, project
  create/open/save/inspect/list-objects/validate/list, plus capability
  and project resources), 71 scene tools (primitives, custom mesh,
  extrusion/revolution/tube, transforms, arrays, mirror, box boolean,
  mesh edit, materials incl. procedural craft, UV, cameras/lights,
  render preview/final, multi-view inspection, animation clips, GLB/OBJ
  import, GLB/exchange export and validation, checkpoints/undo/redo),
  and the 5 geometry tools below. The scene registry's 77 tools
  minus 6 exact duplicates of core tools/protocol = 71; the count is
  honest and duplicate-free ([docs/mcp.md](docs/mcp.md)).
- One shared Engine/scene per server process; scene edits are atomic
  native transactions with change summaries and `dry_run` previews,
  pinned to the live revision. Workspace-restricted file access
  (relative paths, symlink rejection, bounded reads), outputs are always
  new files with SHA-256 receipts, absolute host paths never leak.
- Portable payload now includes `mcp/`, `meshrepair/`, `optimise/` and
  the MCP docs; CI gains typecheck, bun + Rust tests, and a launcher MCP
  handshake smoke on both platforms.

### Geometry processing (developed as the alpha.4 milestone)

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

### Verification scope and known limits (alpha.3)

- Hosted CI (Windows + Ubuntu) green twice consecutively on the final
  revision (full Bun suite 421/0 on both platforms). Windows x64 offline
  acceptance PASS and Linux clean-HOME install + MCP smoke PASS —
  isolated/clean-environment tests, **not** pristine second-computer
  tests. A genuine Codex MCP session verified all 84 tools against the
  installed Windows build; Claude Code and Cursor snippets are
  format-checked only, no live session run yet.
- Local Windows source run, honestly: the standard serial Bun command
  completed **418 passed / 3 failed of 421** on that laptop — two
  failures were 5-second test deadlines under host load (the timed-out
  functional cases passed on retest with unchanged assertions; one
  far-origin hull case still takes ~7.6 s there), and the third was a
  fixture-creation error: Windows would not let that account create a
  true file symlink, so genuine file-symlink rejection is untested
  locally (directory-junction rejection passed; hosted Windows CI
  covers the suite green).
- Boolean is box-CSG only; GLB import is static only (textured
  base-colour included; genuine Tripo export support is partial and
  untested — verified on a constructed Tripo-shaped fixture);
  `validate_glb` is structural. One authoring session per MCP server
  process.
- Unsigned installers (hashes are the trust anchor); macOS/ARM
  unverified. Local CPU rendering; production GPU rendering in
  development. Godot 4.8 verified in the exact scope in
  [docs/compatibility.md](docs/compatibility.md); Unity/Blender/Unreal
  format only.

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
- **Import, added after alpha.2 (not in the alpha.2 packages; included in alpha.3):**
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
