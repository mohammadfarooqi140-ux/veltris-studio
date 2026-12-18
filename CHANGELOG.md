# Release notes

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
