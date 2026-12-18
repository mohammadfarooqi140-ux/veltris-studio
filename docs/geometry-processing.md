# Geometry processing: diagnose, repair, optimise, LOD, collision

Geometry work developed as the alpha.4 milestone, shipped in the
consolidated alpha.3 release (see
[CHANGELOG.md](../CHANGELOG.md)). Two dependency-free TypeScript libraries
plus five MCP tools wrapping them:

- `meshrepair/` — diagnostics and repair for **broken** meshes.
- `optimise/` — vertex optimisation, QEM simplification, LOD chains,
  collision proxies, GLB writing.
- MCP tools `geometry.diagnose`, `geometry.repair`, `geometry.optimise`,
  `geometry.lod`, `geometry.collision` (see [mcp.md](mcp.md)).

Units: metres, Y up, CCW front faces (repo convention).

## Sources and outputs (MCP tools)

Every geometry tool takes exactly one source:

| Source | Meaning |
| --- | --- |
| `mesh` | Inline `{name?, positions, indices, normals?, uvs?, faceMaterialIds?}` (`faceMaterialIds`: one material label or `null` per triangle, as returned by `geometry.repair` with `include_mesh`); may be deliberately broken |
| `project` | Saved project basename; `mesh_id`/`object_id` select one mesh, otherwise diagnose/repair cover the whole scene |
| `glb` | Workspace-relative `.glb` path; primitives merged, per-face materials preserved, node **world transforms baked** into the merged coordinates (hierarchy, TRS/matrix, instancing, mirrored winding; skinning/morphs use bind/base pose with a warning) |

For a `project` source, optimise/LOD/collision bake the chosen object's
world transform (parent chain included); give `object_id` when a mesh is
shared by several objects. Diagnose/repair keep local coordinates so the
editable scene is preserved, and warn when a transform exists.

Outputs are always **new files, never overwrites**, with
`{file, bytes, sha256}` receipts and workspace-relative paths:

- `exports/geometry/<output_name>-repaired.glb` (+ `-repair.json` report
  with vertex/face source maps)
- `exports/geometry/<output_name>-optimised.glb` / `-lod.glb` /
  `-collision.glb` (+ matching JSON reports)
- Whole-scene repair instead writes `projects/<output_name>.veltris.json`,
  a new editable project that `project.open` can reopen. The source
  project is never modified.
- A trailing suffix in `output_name` is not doubled: `output_name:
  "prop-repaired"` writes `prop-repaired.glb`, not `prop-repaired-repaired.glb`
  (same for `-optimised`, `-lod`, `-collision`, `-diagnose`).

All file access goes through the MCP workspace guard: relative paths only,
no traversal, no symlinks, bounded reads (32 MiB), 1M-triangle tool cap.

## Diagnose (`meshrepair/`)

`diagnoseMesh` never throws on broken mesh content (only on invalid
options). NaN/Inf, out-of-range indices, wrong-length arrays and empty
meshes are reported, not raised. Each issue carries severity
(`error|warning|info`), category, count, bounded samples, a recommended
repair, whether the conservative pass fixes it safely, and export/render
impact. Categories include duplicate vertices/faces, degenerate faces,
isolated vertices, non-manifold edges/vertices, open boundaries, small
holes, inconsistent winding, missing/invalid normals and UVs, invalid
materials, disconnected components, excessive triangles and suspicious
scale.

Missing normals/UVs are one `info` issue each (count 1) unless the caller
passes `require_normals`/`require_uvs` — position-only GLB is a legitimate
export state, not thousands of per-vertex warnings. Seam-split duplicate
vertices and geometrically-closed indexed boundaries are likewise `info`.
`open-boundaries` counts geometric boundary edges, so one missing triangle
reads as 3, not as every seam copy around it.

Topology is measured on two bases because each alone lies: **indexed**
(as authored/exported — a 24-vertex hard-edge cube has 24 indexed
boundary edges but is a good render mesh) and **geometric**
(position-welded — that cube is closed, but coincident separate solids
look non-manifold). Severity follows the basis; both are reported in
`stats.topology`. Known limit: a geometric boundary edge lying along
another solid's face (T-junction from overlapping boxes) cannot be
distinguished from a real opening, so exported scenes with overlapping
authored boxes can report `open-boundaries` warnings that are
coincident-geometry artefacts, not visible holes.

## Repair

`repairMesh` works on a copy; the original is never mutated, and
id/name/material/transform/metadata are preserved. It returns a change
summary, vertex/face source maps (`-1` = created), skipped operations
with reasons, warnings, and before/after reports. Partial repair is
labelled partial (`partial: true` in the MCP result).

| Operation | Conservative (default) | Advanced |
| --- | --- | --- |
| Drop invalid-index / non-finite faces | yes | yes |
| Merge duplicate vertices | compatible only (seams preserved) | compatible only; `force_merge_seams` destroys seams with a warning |
| Remove duplicate / degenerate faces, unused vertices | yes (duplicates matched geometrically, through seam copies) | yes |
| Fix winding (parity BFS, volume-anchored) | yes | yes |
| Fill small holes (centroid fan, fan-validated) | opt-in | yes (≤24 edges, out-of-plane deviation ≤25% of perimeter, non-planar fills warned; seam-aware — fan triangles reuse each boundary edge's own seam copies, so hard-edge/normal-split holes fill) |
| Recalculate normals (angle-weighted, crease-split) | if missing/invalid | if missing/invalid |
| Remove small fragments, generate missing UVs (planar, not an unwrap), fallback material | request only | request only |

No decimation, remeshing, self-intersection removal, UV unwrapping or
rescaling is performed or claimed; those are reported with a
recommendation. Hole fill is a closure, not surface reconstruction — the
fan patch is visible as a star.

## Optimise, LOD, collision (`optimise/`)

- **Vertex optimisation** is lossless: welds identical
  position+uv+normal vertices (seams survive), drops degenerate/duplicate
  triangles and unused vertices, reorders for cache locality.
- **Simplification** is QEM edge collapse (Garland & Heckbert) on
  position-welded nodes. Boundary, material-boundary and sharp edges add
  penalty quadrics and can be locked; collapses that flip a face or
  violate the link condition are rejected and counted. A triangle's
  material never changes.
- **Presets** are plain data, overridable field by field:
  `max-fidelity`, `balanced` (default), `game-ready`, `mobile`, `web`.
  Explicit `target_ratio` / `target_triangles` / `max_error` stop modes
  combine with a preset; with none given, the preset's middle LOD ratio
  is the target. `lossless_only` skips simplification.
- **LOD** generates LOD0 (vertex-optimised original) plus LOD1–3, each
  simplified from LOD0 (not chained), with sampled deviation and a
  suggested switch distance, written as `<name>_LOD0..3` nodes in one GLB.
- **Collision** kinds: `aabb`, `obb`, `sphere`, `capsule`, `convex`,
  `decomposition` (approximate convex decomposition by recursive plane
  splitting — not V-HACD; parts may overlap). `auto` picks from `usage`
  (static → decomposition, dynamic → convex, character → capsule,
  trigger → obb) and returns its reasoning in `guidance`. Every shape
  reports volume, volume ratio (closed meshes only) and the worst vertex
  outside the proxy. Naming: Godot `-convcolonly`/`-colonly` by default
  (verified convention for convex vs trimesh import), Unreal
  `UCX_`/`UBX_`/`USP_`/`UCP_` on request, plain otherwise. Generate
  collision per prop, not per merged scene.

## Honest limits

- Deviation is a **sampled estimate**, not a Hausdorff bound.
- Feature preservation is penalty/lock based, not a guarantee; at
  aggressive ratios features still go. No view-dependent silhouette
  preservation, no texture-space distortion optimisation.
- Skinning/morphs are not carried through simplification.
- Large-mesh performance is **partial**: diagnosis is O(n) with
  string-keyed maps and single-threaded JS; an 80k-triangle grid takes
  roughly 2–3 s to diagnose on the reference VM, and simplification of
  ~22k triangles roughly 1–2 s. Authoring-time tools, not per-frame.
- Broken meshes are **rejected** by optimise/LOD/collision (error code
  `broken_mesh`, listing the offending categories) with a pointer to
  diagnose/repair; they never silently "fix" input. Rejection triggers on
  any error-severity issue plus duplicate/degenerate faces, open
  boundaries/small holes and pinched vertices. Lesser warnings proceed
  and are returned in `warnings`. `allow_broken: true` is the explicit
  override; the result then states loudly that broken input was accepted.
