# Veltris Studio MCP tools

The MCP (Model Context Protocol) server exposes the headless engine to AI
coding agents over **stdio** — newline-delimited JSON-RPC 2.0, no network
listener, no shell, no eval. Stdout carries protocol messages exclusively.

```sh
veltris mcp [--workspace <directory>]           # portable install
bun --no-env-file run mcp -- --workspace <dir>  # source checkout
```

The workspace (default: current directory) is the only tree tools may
touch. It holds `projects/`, `exports/` and session journals. On the
portable route the workspace must sit outside the install directory, and
the bundled native worker is staged into `<workspace>/bin` once,
hash-verified, never overwriting a differing file. Client setup snippets
(Codex, Claude Code, Cursor) and the portable-installer route to a stable
launcher path for those snippets are in [mcp-clients.md](mcp-clients.md);
protocol, security model and the tool-registration contract are in
[mcp-architecture.md](mcp-architecture.md); geometry processing is in
[geometry-processing.md](geometry-processing.md); semantic geometry is in
[semantic-geometry.md](semantic-geometry.md).

## Tool count: 101

| Layer | Tools | What |
| --- | ---: | --- |
| Core (`headless/mcp/`) | 8 | Engine capabilities, project lifecycle, resources |
| Scene (`mcp/scene-tools.ts`) | 74 | Scene editing over the native engine |
| Geometry (`mcp/geometry-tools.ts`) | 6 | Diagnose, repair, optimise, LOD, collision, boolean |
| Semantic (`mcp/semantic-tools.ts`) | 8 | Select, align, snap, constraints, thickness, clearance, hole fill, UV |
| CAD (`cad09/cad-tools.ts`) | 5 | Printability, STL/3MF/STEP/SVG interchange, orientation |
| **Total advertised** | **101** | `tools/list` paginates (page size 50) — follow `nextCursor` |

The scene registry holds 80 tools for direct library use; six are not
advertised over MCP because they exactly duplicate a core tool or the
protocol itself, and two names for one operation desynchronise the project
state the server reports: `list_tools` → `tools/list`, `scene_create` →
`project.create`, `scene_save` → `project.save`, `scene_validate` →
`project.validate`, `scene_stats` → `project.inspect`, `render_stats` →
`project.inspect`. 8 + (80 − 6) + 6 + 8 + 5 = 101. There are no duplicate names.

All four layers share **one Engine and one scene** in one process: a
session started with `project.create` is the session `create_box` edits,
and `project.save` saves exactly that scene. Scene edits are pinned to the
live revision on every call.

## Workflow

1. `project.create` — start a session (blank, or fork a saved project with
   `source`). One session per server process; originals are never edited
   in place. Or `project.open` a saved project read-only for inspection.
2. Build with `create_*`, `material_*`, `camera_*`, `light_*` and the
   manipulate tools. Ids are caller-chosen stable slugs; every mutating
   tool is one atomic native transaction with a change summary
   (added/removed/changed ids, revision before/after) and supports
   `dry_run` preview where the native engine allows it.
3. Check with `scene_overview`, `object_bbox`, `render_preview` (returns
   the receipt plus a PNG image block when the host can display it).
4. `project.save` — always a **new** `projects/<name>.veltris.json`;
   existing files are never overwritten, by any tool.
5. `export_glb` / `export_exchange` for delivery; `validate_glb` and a
   fresh-process `project.open` to verify.
6. `geometry.diagnose` → `geometry.repair` → `geometry.optimise` /
   `geometry.lod` / `geometry.collision` / `geometry.boolean` for broken or delivery meshes
   (inline, saved project, or workspace GLB). Outputs are new files under
   `exports/geometry/` with SHA-256 receipts; whole-scene repair writes a
   new project file that `project.open` can reopen.

Units at the boundary: metres, degrees for rotation, `#RRGGBB` sRGB
colours. Results use workspace-relative paths and hashes, never absolute
host paths. Tool errors return `isError: true` with
`{"error": {"code", "message"}}` so the calling model can correct itself.

## Compact mode (the default, alpha.5 RC)

The compact 4-tool interface is the default surface: the same 101 tools
behind `veltris.discover/call/batch/scene`. `--full` advertises all 101
tools directly, unchanged (a superset of the alpha.3 84-tool surface;
the only schema change is the additive optional `max_faces` on
`geometry.collision`).

```sh
bun --no-env-file run mcp -- --workspace <dir>          # compact (default)
bun --no-env-file run mcp -- --workspace <dir> --full   # all 101 tools
veltris mcp --workspace <dir> [--compact | --full]      # portable
# programmatic: createIntegratedMcpServer({workspaceRoot}) is compact;
# pass compact: false for the full registry. VELTRIS_MCP_COMPACT=0 also
# selects full on the source route.
```

| Tool | What |
| --- | --- |
| `veltris.discover` | Lazy discovery: no args = categories with counts; `{category}` = its tools (name, read-only, batchable, one-line description); `{tool}` = full schema; `{query}` = search |
| `veltris.call` | Dispatch one underlying tool: `{tool, args}`. Results truncate long arrays/strings (marked, with totals) unless `full: true`; render image blocks pass through |
| `veltris.batch` | Transactional batch of `{tool, args}` ops (max 64): all pre-validated, then all commit or all roll back |
| `veltris.scene` | Compact summary (revision, counts by kind, `[id, kind, parent]` tuples); `{since: <token>}` returns only the added/removed/changed diff |

Measured initial schema (initialize result + all `tools/list` pages,
compact JSON, exact tiktoken counts, alpha.5 RC): compact **2,058 bytes
= 485 o200k tokens** (481 cl100k; 515 by the bytes/4 estimate) vs full
111,760 bytes = 26,573 o200k — a 98.2% reduction. Discovery round-trips
(`veltris.discover` category/tool) add tokens the initial-schema number
excludes. Reproduce with `bun --no-env-file run bench:mcp-compact`
(also reports startup and dispatch overhead).

Batch rules, honestly: ops are pre-validated (existence, argument
schema, eligibility) before anything runs, so a malformed batch changes
nothing. File-writing and session-lifecycle ops (`project.create/open/save`,
renders, exports, `geometry.repair/optimise/lod/collision/boolean`, `semantic.fill_holes/uv` with `output_name`, undo/redo/
checkpoint/rollback, `cad.export/drawing`, `cad.import/orient` with `output_name`) cannot roll back and are rejected from batches —
run them via `veltris.call`. Scene mutations execute sequentially
(dependent ops see earlier ops); on failure the batch restores a
pre-batch checkpoint (falling back to one `scene_undo` per committed
mutating op), so rollback lands as a new revision with history kept —
the checkpoint itself also appears in scene history. `dry_run: true`
previews each mutating op against the current scene without committing;
dependent dry-run ops (e.g. transforming an object the same batch would
create) preview against pre-batch state and may fail validation.

Errors are structured for self-correction:
`{ok: false, error: {code, message, recovery: {action, hint, retryable}}}`
with `isError: true`. Scene diff tokens are process-local (last 8
snapshots); an unknown or expired token returns a labelled full summary.

## Resources

- `veltris://engine/capabilities` — release, native core, full operation registry (JSON).
- `veltris://projects/{name}` — every saved project (`application/json`),
  plus the matching resource template.

## Tool reference

Generated from the live registry (`createCoreTools` + scene adapter +
geometry tools); `*` marks a required argument. The authoritative schema
for every tool is its `tools/list` entry.

| Tool | Access | Arguments | Description |
| --- | --- | --- | --- |
| `engine.capabilities` | read | `filter`, `kind`, `offset`, `limit` | Report the Veltris Studio release, native core, MCP protocol versions and a page of the headless engine operations available in this build. Use filter/kind to page the operation registry. |
| `project.create` | write | `name`*, `brief`*, `source` | Start a durable authoring session for a new project, or fork a saved project with source. One session per server process; the session journal survives restarts and can be resumed by the headless CLI. Returns the session revision to pin later edits to. |
| `project.open` | write | `name`* | Load a saved project (projects/<name>.veltris.json) into the engine for inspection. Read-only: edits require project.create with source to fork a working copy. Cannot run while an authoring session is active. |
| `project.save` | write | `name`*, `expectedRevision` | Save the current scene as a NEW projects/<name>.veltris.json inside the workspace. Never overwrites an existing file; choose a fresh name for each save. expectedRevision defaults to the current scene revision. |
| `project.inspect` | read | `name` | Inspect the loaded scene (counts, revision, validity, session state), or, when name is given, summarize a saved project file on disk without loading it. |
| `project.list-objects` | read | `filter`, `kind`, `parentId`, `query`, `visible`, `offset`, `limit` | Page through objects in the loaded scene with hierarchy, kind, mesh/material links and local transforms. Filter by substring, kind, parent (null for roots) or a semantic query. |
| `project.validate` | read | — | Run the native scene validation and report counts, unique triangles, history and validity. |
| `project.list` | read | `filter`, `offset`, `limit` | Page through saved projects in the workspace projects/ folder, newest first. |
| `scene_status` | read | — | [scene] Session head, revision, checkpoint SHA and limits. |
| `scene_history` | read | `limit`, `versions_only` | [scene] Checkpoint/journal history, newest first (versions feed scene_rollback). |
| `scene_checkpoint` | write | `label`* | [scene] Label the current revision as a named rollback point. |
| `scene_rollback` | write | `version`* | [scene] Restore an earlier checkpoint version as a new revision (history is kept). |
| `scene_undo` | write | — | [scene] Undo the last committed transaction/tool call. |
| `scene_redo` | write | — | [scene] Redo an undone transaction. |
| `scene_overview` | read | — | [query] Compact scene map: counts plus every object id/name/kind/parent/material (paged internally, returned whole). |
| `object_list` | read | `kind`, `parent_id`, `filter`, `limit` | [query] List objects, optionally filtered by kind, parent or name substring. |
| `object_get` | read | `id`* | [query] One object: kind, parent, material/mesh links, local transform (rotation also in degrees). |
| `object_find` | read | `query`*, `limit` | [query] Semantic search across object/ancestor names and asset ids (native find_objects). |
| `object_links` | read | `id`*, `relation` | [query] Parent/ancestors/children and shared mesh/material users of an object. |
| `object_bbox` | read | `id`*, `descendants` | [query] World-space bounding box (min/max/center/size) incl. descendants by default. Exact native transform convention. |
| `mesh_inspect` | read | `id`* | [query] Topology report for one object mesh: manifold, volume, area, bounds, counts (native inspect_geometry + diagnose). |
| `create_box` | write | `id`*, `name`, `parent_id`, `position`, `rotation_deg`, `scale`, `material_id`, `visible`, `dry_run`, `size`, `radius`, `height`, `minor_radius`, `segments`, `rings` | [geometry] Create an editable parametric box with a stable id. Dimensions stay editable via resize_primitive. |
| `create_sphere` | write | `id`*, `name`, `parent_id`, `position`, `rotation_deg`, `scale`, `material_id`, `visible`, `dry_run`, `size`, `radius`, `height`, `minor_radius`, `segments`, `rings` | [geometry] Create an editable parametric sphere with a stable id. Dimensions stay editable via resize_primitive. |
| `create_cylinder` | write | `id`*, `name`, `parent_id`, `position`, `rotation_deg`, `scale`, `material_id`, `visible`, `dry_run`, `size`, `radius`, `height`, `minor_radius`, `segments`, `rings` | [geometry] Create an editable parametric cylinder with a stable id. Dimensions stay editable via resize_primitive. |
| `create_cone` | write | `id`*, `name`, `parent_id`, `position`, `rotation_deg`, `scale`, `material_id`, `visible`, `dry_run`, `size`, `radius`, `height`, `minor_radius`, `segments`, `rings` | [geometry] Create an editable parametric cone with a stable id. Dimensions stay editable via resize_primitive. |
| `create_plane` | write | `id`*, `name`, `parent_id`, `position`, `rotation_deg`, `scale`, `material_id`, `visible`, `dry_run`, `size`, `radius`, `height`, `minor_radius`, `segments`, `rings` | [geometry] Create an editable parametric plane with a stable id. Dimensions stay editable via resize_primitive. |
| `create_torus` | write | `id`*, `name`, `parent_id`, `position`, `rotation_deg`, `scale`, `material_id`, `visible`, `dry_run`, `size`, `radius`, `height`, `minor_radius`, `segments`, `rings` | [geometry] Create an editable parametric torus with a stable id. Dimensions stay editable via resize_primitive. |
| `create_group` | write | `id`*, `name`, `parent_id`, `position`, `rotation_deg`, `scale`, `material_id`, `visible`, `dry_run` | [geometry] Create an empty group (assembly node) with stable id. |
| `create_custom_mesh` | write | `id`*, `name`, `vertices`*, `faces`*, `parent_id`, `position`, `rotation_deg`, `scale`, `material_id`, `visible`, `dry_run` | [geometry] Create a mesh from explicit vertices + polygon faces (validated here first). |
| `create_extrusion` | write | `id`*, `name`, `profile`*, `holes`, `height`*, `base_y`, `top_scale`, `twist_deg`, `steps`, `parent_id`, `position`, `rotation_deg`, `scale`, `material_id`, `visible`, `dry_run` | [geometry] Extrude a 2D [x,z] profile vertically; ear-clipped caps, concave profiles and holes supported, parameters editable via set_generator. |
| `create_gear` | write | `id`*, `name`, `module`, `teeth`, `thickness`, `bore_diameter`, `pressure_angle_deg`, `backlash`, `helix_angle_deg`, `parent_id`, `position`, `rotation_deg`, `scale`, `material_id`, `visible`, `dry_run` | [geometry] Parametric involute gear, axis Y; parameters editable via set_generator. |
| `create_bolt` | write | `id`*, `name`, `diameter`, `pitch`, `length`, `thread_length`, `head_height`, `across_flats`, `segments`, `handedness`, `parent_id`, `position`, `rotation_deg`, `scale`, `material_id`, `visible`, `dry_run` | [geometry] Hex-head bolt with helical thread, axis Y; parameters editable via set_generator. |
| `create_nut` | write | `id`*, `name`, `diameter`, `pitch`, `height`, `across_flats`, `clearance`, `segments`, `handedness`, `parent_id`, `position`, `rotation_deg`, `scale`, `material_id`, `visible`, `dry_run` | [geometry] Hex nut with helical internal thread, axis Y; parameters editable via set_generator. |
| `create_revolution` | write | `id`*, `name`, `profile`*, `segments`, `parent_id`, `position`, `rotation_deg`, `scale`, `material_id`, `visible`, `dry_run` | [geometry] Revolve a [radius,y] profile around Y (bolts, knobs, vases, lamp shades). Radius 0 = pole; open unless profile closes. |
| `create_tube` | write | `id`*, `name`, `points`*, `radius`, `segments`, `parent_id`, `position`, `rotation_deg`, `scale`, `material_id`, `visible`, `dry_run` | [geometry] Swept capped tube along a 3D path (native create_curve): rails, handles, cables. |
| `resize_primitive` | write | `id`*, `dimensions`*, `dry_run` | [geometry] Change a parametric primitive's generator dimensions in place (id, material, transform preserved). |
| `transform_set` | write | `id`*, `position`, `rotation_deg`, `scale`, `dry_run` | [manipulate] Set local position / rotation_deg / scale fields (absolute, not deltas). |
| `translate` | write | `id`*, `delta`*, `dry_run` | [manipulate] Move an object by a local-space delta [dx,dy,dz] metres. |
| `rotate` | write | `id`*, `delta_deg`*, `dry_run` | [manipulate] Rotate by delta degrees [dx,dy,dz] added to current XYZ euler. |
| `scale_set` | write | `id`*, `scale`*, `dry_run` | [manipulate] Set local scale (uniform number or [x,y,z]). |
| `rename` | write | `id`*, `name`*, `dry_run` | [manipulate] Rename an object (id unchanged). |
| `set_visible` | write | `id`*, `visible`*, `dry_run` | [manipulate] Show/hide an object. |
| `duplicate` | write | `id`*, `new_id`*, `name`, `position`, `offset`, `dry_run` | [manipulate] Copy an object with independent mesh under a new stable id (optional offset). |
| `instance` | write | `id`*, `new_id`*, `name`, `position`, `rotation_deg`, `scale`, `dry_run` | [manipulate] Create a shared-geometry instance of an object under a new id (cheap copies). |
| `delete_object` | write | `id`*, `cascade`, `dry_run` | [manipulate] Delete an object. Descendants require cascade:true (explicit). |
| `reparent` | write | `id`*, `parent_id`*, `dry_run` | [manipulate] Move an object under a new parent (parent_id null = scene root). Local transform kept. |
| `group_objects` | write | `id`*, `name`, `object_ids`*, `position`, `dry_run` | [manipulate] Create a group and reparent the listed objects into it, atomically. |
| `align` | write | `id`*, `target_id`*, `axis`*, `mode`*, `dry_run` | [manipulate] Align an object's world bbox to a target object's bbox on one axis (min/center/max). Adjusts local position; assumes unrotated ancestors (verified, errors otherwise). |
| `array_linear` | write | `id`*, `count`*, `offset`*, `prefix`, `dry_run` | [manipulate] Linear array of shared-geometry instances: count copies (incl. original position) stepping by offset, ids <prefix>-1..n-1. |
| `array_radial` | write | `id`*, `count`*, `radius`*, `center`, `prefix`, `start_deg`, `dry_run` | [manipulate] Radial array of instances around a centre on the XZ plane, each rotated to face outward. Ids <prefix>-1..n-1. |
| `mirror_object` | write | `id`*, `new_id`*, `axis`*, `offset`, `dry_run` | [manipulate] Mirror-copy an object's geometry across a local axis plane (native mirror_mesh duplicate). New object keeps source transform/material. |
| `boolean_box` | write | `id`*, `operation`*, `center`*, `size`*, `dry_run` | [manipulate] Native box CSG: union/intersection/difference of an object with an axis-aligned box cutter in the object's LOCAL space. Not arbitrary mesh CSG. |
| `mesh_edit` | write | `id`*, `operator`*, `args`, `dry_run` | [manipulate] Native mesh operators in the editable modifier stack: extrude_faces, inset_faces, bevel_edges, chamfer_edges, shell_mesh, subdivide_surface, array_mesh, triangulate, repair_mesh, bake_modifiers. Pass operator args through. |
| `material_create` | write | `id`*, `name`, `color`*, `roughness`, `metallic`, `alpha`, `emissive`, `emissive_strength`, `dry_run` | [material] Create a PBR material from an sRGB hex colour. |
| `material_update` | write | `id`*, `name`, `color`, `roughness`, `metallic`, `alpha`, `emissive`, `emissive_strength`, `dry_run` | [material] Update a material in place — every object using it changes. Use material_assign with a fresh material to change one object only. |
| `material_assign` | write | `id`*, `material_id`*, `dry_run` | [material] Assign a material to one object (material_id null clears). |
| `material_recolor_object` | write | `id`*, `color`*, `material_id`, `roughness`, `metallic`, `dry_run` | [material] Recolour ONE object without touching others: clones its current material under <id>-mat (or given material_id), applies the new colour, assigns it. The shared original is preserved. |
| `material_list` | read | — | [material] All materials with sRGB hex, roughness, metallic and user-object counts. |
| `material_inspect` | read | `id`* | [material] One material plus every object using it. |
| `material_craft` | write | `id`*, `kind`*, `name`, `color`, `size`, `seed`, `wear`, `dirt`, `scratches`, `grain`, `patina`, `relief`, `repeat`, `roughness`, `metallic`, `replace`, `dry_run` | [material] Procedural textured material (native craft_material candidate, previewed then applied atomically): wood/brass/copper/iron/fabric/stone/paint with wear/dirt/grain. |
| `uv_inspect` | read | `id`* | [material] UV presence/range for one object mesh (evaluated UVs, so `uv_project` results are visible). |
| `uv_project` | write | `id`*, `projection`*, `scale`, `dry_run` | [material] Generate per-vertex UVs by projection (xy|xz|yz|spherical|cylindrical). |
| `uv_transform` | write | `id`*, `offset`, `scale`, `rotation_deg`, `dry_run` | [material] Offset/scale/rotate the whole UV map of an object. |
| `camera_create` | write | `id`*, `name`, `position`*, `target`*, `fov`, `dry_run` | [camera-light] Create a camera with stable id, position, target and fov. |
| `camera_update` | write | `id`*, `position`, `target`, `fov`, `dry_run` | [camera-light] Move/retarget an existing camera. |
| `light_create` | write | `id`*, `name`, `type`*, `position`*, `target`, `color`, `intensity`, `dry_run` | [camera-light] Create a directional/point/spot light with hex colour. |
| `light_update` | write | `id`*, `position`, `target`, `color`, `intensity`, `dry_run` | [camera-light] Change light position/target/colour/intensity. |
| `frame_object` | write | `id`*, `camera_id`*, `direction`, `margin`, `fov`, `dry_run` | [camera-light] Position a camera (created if missing) to frame an object's world bbox from a direction, with margin. |
| `render_preview` | write (files) | `camera_id`, `view`, `width`, `height`, `mode`, `time`, `clip_id` | [render] Fast CPU preview PNG (native render_view). Returns file path + sha256 + size; optional animation time/clip. |
| `render_final` | write (files) | `folder`*, `camera_id`, `width`, `height`, `backend`, `preset`, `format` | [render] Delivery-quality still via native project06_image (raster/ray, budget-checked; fails closed if over budget). |
| `inspect_views` | write (files) | `folder`*, `views`, `modes`, `width`, `height`, `focus_ids`, `quality` | [render] Multi-view inspection packet (front/top/isometric/... x beauty/silhouette/wireframe/normals/uv/...) written to deliveries/<folder>. |
| `animation_create_clip` | write | `id`*, `name`, `duration`*, `loop`, `tracks`*, `dry_run` | [animation] Create/replace a clip of position/rotation_deg/scale keyframe tracks. First clip installs the native animation record; later clips merge (registry kept in this layer). |
| `animation_set_key` | write | `clip_id`*, `target`*, `channel`*, `time`*, `value`*, `dry_run` | [animation] Insert/replace one key on an existing clip track. |
| `animation_list` | read | — | [animation] Clips authored through this layer (native query_scene does not expose the animation record — see README). |
| `animation_preview` | write (files) | `clip_id`*, `time`*, `camera_id`, `width`, `height` | [animation] Render one frame of a clip at a time (seconds) for visual check. |
| `animation_clear` | write | `dry_run` | [animation] Remove the native animation record entirely. |
| `export_glb` | write (files) | `name`*, `profile` | [io] Export living GLB (hierarchy, materials, animation) to exports/<name>.glb with stats + warnings. |
| `export_exchange` | write (files) | `folder`*, `format`, `target` | [io] Budgeted interchange export (glb|gltf|obj) to deliveries/<folder> with capability warnings (native project06_exchange). |
| `import_obj` | write | `source`*, `id`, `name`, `dry_run` | [io] Import inline OBJ polygon text as one object (no materials/external files). |
| `import_glb` | write | `bytes_base64`*, `namespace`*, `dry_run` | [io] Import STATIC GLB bytes (base64, <=8MiB, no external resources; animated/rigged GLB is rejected by the native importer) under a namespace prefix; candidate previewed then applied. |
| `validate_glb` | read | `bytes_base64`* | [io] Structural GLB validation of base64 bytes: magic, version, length, JSON chunk, node/mesh/material/animation counts. Not a full glTF validator. |
| `validate_export` | read | — | [io] Re-export check: stats + validate_scene + object/material counts in one receipt (pair with export_glb warnings). |
| `geometry.diagnose` | read (write with `output_name`) | `mesh`, `project`, `mesh_id`, `object_id`, `glb`, `weld_tolerance`, `max_triangles`, `require_uvs`, `require_normals`, `output_name` | Diagnose a broken or healthy mesh (inline, saved project, or workspace GLB) without modifying anything (unless `output_name` writes a JSON report). Reports duplicate/degenerate/invalid faces, non-manifold edges, open boundaries and small holes, winding conflicts, missing/invalid normals and UVs, disconnected components and suspicious scale, each with counts, samples, severity and a recommended repair. Never throws on broken mesh content. |
| `geometry.repair` | write | `mesh`, `project`, `mesh_id`, `object_id`, `glb`, `weld_tolerance`, `max_triangles`, `require_uvs`, `require_normals`, `output_name`*, `mode`, `fill_small_holes`, `force_merge_seams`, `generate_missing_uvs`, `fragment_min_faces`, `fallback_material_id`, `include_mesh` | Repair a copy of a broken mesh (the original is never mutated). Conservative mode merges compatible duplicate vertices (UV/normal seams preserved), drops invalid/degenerate/duplicate faces and unused vertices, fixes winding and recalculates invalid normals. Advanced mode also fills small holes (seam-aware centroid fan). Mesh/GLB sources write exports/geometry/<output_name>-repaired.glb plus a <output_name>-repair.json report (a trailing -repaired in output_name is not doubled); a whole-project source writes a new projects/<output_name>.veltris.json that project.open can reopen. Partial repair is labelled. |
| `geometry.optimise` | write | `mesh`, `project`, `mesh_id`, `object_id`, `glb`, `output_name`*, `preset`, `target_ratio`, `target_triangles`, `max_error`, `lossless_only`, `allow_broken` | Optimise one mesh for delivery: lossless vertex optimisation, then QEM simplification to a preset (max-fidelity, balanced, game-ready, mobile, web) and/or explicit target_ratio / target_triangles / max_error. Material boundaries and UV seams are preserved as features. Writes exports/geometry/<output_name>-optimised.glb plus a JSON report with measured counts and error. Broken meshes are rejected (error broken_mesh): run geometry.diagnose / geometry.repair first, or pass allow_broken:true to accept garbage-in output loudly. GLB node transforms and project object transforms are baked. |
| `geometry.lod` | write | `mesh`, `project`, `mesh_id`, `object_id`, `glb`, `output_name`*, `preset`, `ratios`, `allow_broken` | Generate LOD0-LOD3 for one mesh from a preset (or custom ratios). Each level is simplified from LOD0, with sampled deviation and a suggested switch distance. Writes one GLB with <name>_LOD0..3 nodes (Godot/Unreal LOD naming) plus a JSON report. Broken meshes are rejected (error broken_mesh) unless allow_broken:true; GLB/project transforms are baked. |
| `geometry.collision` | write | `mesh`, `project`, `mesh_id`, `object_id`, `glb`, `output_name`*, `kind`, `usage`, `convention`, `max_parts`, `concavity`, `allow_broken` | Generate collision proxies for one mesh: aabb, obb, sphere, capsule, convex hull, or approximate convex decomposition (auto-picked from usage: static/dynamic/character/trigger, reasoning included). Every shape reports volume and worst vertex outside the proxy. Writes a GLB of proxy meshes with engine naming (Godot -convcolonly/-colonly by default, Unreal UCX_/UBX_/USP_/UCP_ on request) plus a JSON report. Generate per prop, not per merged scene. Broken meshes are rejected (error broken_mesh) unless allow_broken:true; GLB/project transforms are baked. |
| `geometry.boolean` | write | `a_mesh`/`a_project`/`a_glb`, `b_mesh`/`b_project`/`b_glb` (one source per operand, `a_mesh_id`/`a_object_id` selectors), `operation`*, `output_name`*, `epsilon_scale` | General triangle-mesh boolean (union/intersection/difference) of two closed watertight solids — concave meshes, faceted spheres/cylinders, coplanar contact — beyond the axis-aligned `boolean_box`. Open/non-manifold/inverted operands are rejected with a structured error. Writes exports/geometry/<output_name>-boolean.glb (skipped when the result is empty) plus a JSON report with volumes, intersecting-pair count and result watertight validation. UVs/normals/materials are not carried through. |

## Honest limits

- **Boolean is box-CSG only** (native limit): `boolean_box` cutter is an
  axis-aligned box in the target's local space.
- **GLB import is static only**: animated/rigged GLB is rejected loudly;
  textured base-colour import exists natively (see
  [compatibility.md](compatibility.md)).
- `animation_list` reports clips authored through this layer in this
  process; clips from a reopened project still play and export but are
  not listed (native `query_scene` does not expose the animation record).
- `validate_glb` is structural, not a full glTF validator.
- Geometry tools bake GLB node world transforms (and, for
  optimise/LOD/collision, project object transforms) into the merged
  coordinates, and say so in `warnings`. Skinning and morph targets are
  not applied (bind/base pose, warned). Diagnose/repair of a project mesh
  keep local coordinates.
- One session per server process. Save, then restart the server to start
  another session or open a different project for editing.
