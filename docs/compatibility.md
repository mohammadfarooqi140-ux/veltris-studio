# Editor and format compatibility

Veltris Studio exports GLB/glTF 2.0 and static OBJ, and imports a narrow
static subset (see Import limits). A valid GLB does not guarantee the
same result in every editor. Quote only the exact verified scope below,
with engine, version and renderer named.

Status words: **VERIFIED** = actually loaded/rendered in that target in
the stated scope. **FORMAT ONLY** = a standard format is emitted; the
target editor has never been tested with Veltris files. **UNTESTED** =
no evidence either way.

## Godot 4.8 — VERIFIED (exact scope, 18 December 2026)

Tested in the genuine Godot **4.8.stable** editor on Linux x86_64 with
the **Compatibility (OpenGL)** renderer, using four GLBs (Lantern Isle,
Black Citadel, an animated hinge mechanism, a paperweight) and one plain
`.gltf`:

- Editor import of all GLBs and the `.gltf` completed with **zero errors
  or warnings**; the editor GUI opened the saved Lantern Isle scene with
  hierarchy and 3D viewport rendering correctly.
- Hierarchy, meshes and materials preserved (Lantern Isle: 69 nodes /
  55 mesh instances / 24 materials; Black Citadel: 308 nodes / 267 mesh
  instances / 43 materials / 15 textures bound). Names preserved.
- Cameras and `KHR_lights_punctual` lights imported (Lantern Isle:
  1 camera, 3 lights; Black Citadel: 1 camera, 1 light). Light intensity
  units and exact camera FOV fidelity were not separately verified.
- The hinge **"Swing" animation** imported as an AnimationPlayer clip
  (2.0 s, 1 track, 33 keys) and plays in the running game
  (0° → 68.17° → 0° sampled).
- Scenes instantiate twice at runtime; wrapper scenes **save, reopen and
  run** with matching mesh counts. Plain `.gltf` imports the same as GLB.
- Headless regression: **29/29 checks passed**, exit 0. Scale is metres,
  Y-up, preserved 1:1.

Caveats, part of the claim:

- Black Citadel spans about **450 m** (450 × 94 × 291 m including its
  backdrop) and renders as **267 draw calls** (one per mesh instance, no
  merging). Expect to rescale or frame it manually; the same one-draw-
  call-per-mesh behaviour applies to other scenes.
- Lantern Isle's GLB carries POSITION-only vertex attributes; Godot
  generates normals on import and the flat-shaded result looks correct,
  but smooth-shaded intent would not survive that export profile.
- **Untested:** Forward+/Vulkan renderer, Windows/macOS Godot editor,
  skeletal and morph-target animation, BLEND alpha and emissive above 1,
  OBJ import in Godot, and game export templates.

## Unity — FORMAT ONLY, editor unverified

The `unity` exchange preset is a budget profile over the same GLB/glTF
and OBJ writer; there is no Unity-specific conversion. Structural
inspection of Unity-target exports passed (valid glTF 2.0, hierarchy,
PBR materials, embedded textures, cameras, punctual lights, TRS
animation), but **no genuine Unity Editor import has been run** — the
Editor install/licence step has not been done, so nothing here is a
"works with Unity" claim. Note that a stock Unity install has no
built-in glTF importer; a package such as Unity's glTFast is normally
required before a `.glb` opens at all. OBJ carries geometry only (no
materials, skin or animation). Flat-normal appearance, light intensity
units, animation clip mode and texture colour space in Unity are all
unverified until a real Editor test runs.

## Blender and Unreal — FORMAT ONLY

GLB/glTF and OBJ are standard interchange formats those tools can read
in principle, but **no Blender or Unreal import of Veltris files has
been tested**. Do not quote Blender or Unreal compatibility until a
live editor test exists. There is no FBX or USD/USDZ export.

## Import limits, including Tripo

Import into Veltris is deliberately narrow: static GLB only (not plain
`.gltf`, no external buffers or images), bounded node/mesh/material
counts, and OBJ as geometry only (UVs, normals, materials and groups
are discarded).

Textured GLB **base-colour** import is included in alpha.3 (it was not
in the alpha.2 packages, which were built earlier) and was
verified on 18 December 2026 against a **constructed Tripo-shaped
fixture** — two single-primitive meshes with hierarchy and transforms,
embedded PNG and JPEG base-colour textures, double-sided and emissive
materials — including byte-identical texture round-trip through export
and re-import, and a Godot headless check of the exported file. **Support for a
genuine Tripo export is partial and has not been tested yet**, so
"Tripo verified" is not claimed; run a real Tripo GLB before quoting
it as working.

What import accepts and rejects today:

- Embedded PNG/JPEG/WebP base-colour textures only (bufferView, no
  external or data URIs), at most 4 MiB and 4096 × 4096 per image and
  6 MiB of textures in total. Double-sided materials and emissive
  factors are accepted.
- Normal, occlusion, emissive and metallic-roughness maps have no
  native slot: they are **dropped with a warning**, not imported, and
  the preview may show flat colour until a preview is generated.
  Non-repeat sampler wrap modes are likewise warned about, not kept.
- **Rejected with a clear message:** animated, rigged/skinned and
  morph-target assets; multi-primitive meshes; vertex colours;
  `TEXCOORD_1`; alpha MASK/cutoff; material extensions and
  `KHR_texture_transform`.
- The geometry caps remain (at most 60k values per accessor, 230k
  attribute numbers and 192 nodes/meshes in the transaction), so a
  dense textured mesh can still exceed the import budget even though
  its texture would be accepted. Tripo FBX/USDZ/STL/3MF have no
  importer; an untextured, unanimated Tripo OBJ imports as grey
  geometry only.

## Alpha.3 matrix (consolidated release; geometry developed as alpha.4)

Alpha.3 ships the MCP server and the geometry tools together (no
separate alpha.4 release). Nothing below upgrades an editor claim;
editor rows stay exactly as verified above until a genuine editor test
runs on the alpha.3 build.

| Surface | Status | Evidence / limit |
| --- | --- | --- |
| MCP stdio, legacy `2025-11-25` (+ `2025-06-18`, `2025-03-26`, `2024-11-05`) | VERIFIED locally | Genuine client-handshake protocol tests (`headless/mcp/mcp.test.ts`), QA harness, full workflow E2E over stdio |
| MCP stdio, modern `2026-07-28` (stateless, `server/discover`) | VERIFIED locally | Same protocol tests, modern-era cases; no third-party modern client tested yet |
| Codex (genuine installed CLI, Windows) | VERIFIED for exercised subset | Live discovery of 84 tools, 7 real MCP calls, authored objects, one isolated edit, saved project, native preview (installed Windows alpha.3 build, offline acceptance). Other Codex workflows not inferred |
| Claude Code / Cursor config snippets | FORMAT ONLY / UNTESTED | Snippets documented in [mcp-clients.md](mcp-clients.md); no live Claude or Cursor session verified yet |
| Geometry GLB outputs (repair/optimise/LOD/collision) | FORMAT ONLY | Structural GLB validation + reopen checks locally; Godot LOD/collision naming follows the verified `-convcolonly` convention, but alpha.3 outputs have not been re-imported into Godot/Unity/Blender/Unreal |
| Godot 4.8 / Unity / Blender / Unreal (scene export) | Unchanged | Exactly the verified scope at the top of this page; alpha.3 does not change the scene exporter |
