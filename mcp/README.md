# Agent scene tools + MCP server (`mcp/`)

Integrated MCP entry point: `server.ts` (`runMcpServer`, the callable
`tools/portable-first.ts` dispatches `veltris mcp` to) wires the 8 core
tools (`headless/mcp/`), 74 of the 80 scene tools below (6 exact
duplicates of core tools/protocol are not advertised — see
`scene-adapter.ts`), 6 geometry tools (`geometry-tools.ts` over
`../meshrepair/` + `../optimise/`), 8 semantic tools
(`semantic-tools.ts` over `../semantic/`) and 5 CAD tools
(`../cad09/cad-tools.ts`) onto one shared Engine. **101 tools**
advertised; reference in `docs/mcp.md`.

AI-agent tool layer for Veltris Studio alpha.3 (Agent 2). **80 tools** over the
existing headless engine (`headless/engine.ts`, protocol `veltris.headless/1`,
135 native ops). Nothing here reimplements the engine — geometry, materials,
rendering, animation and interchange all execute through native ops; this
layer adds the agent-facing contract the raw op vocabulary lacks.

## Files

| File | What |
|---|---|
| `server.ts` | Integrated MCP entry (`runMcpServer`, 101 tools, one shared Engine; compact 4-tool default, `--full` for all 101) |
| `semantic-tools.ts` | `semantic.*` MCP tools over `../semantic/` (alpha.5) |
| `compact.ts` | Compact interface: 101 tools behind discover/call/batch/scene (485 o200k initial-schema tokens measured; see `docs/mcp.md`) |
| `compact-bench.ts` | Schema-token / startup / dispatch-overhead benchmark (`bench:mcp-compact`) |
| `scene-adapter.ts` | Scene registry → MCP `extraTools` adapter + dedupe list |
| `geometry-tools.ts` | `geometry.diagnose/repair/optimise/lod/collision/boolean` MCP tools |
| `scene-tools.ts` | `SceneTools` class + the full tool registry + `validateGlb` |
| `geometry.ts` | Pure builders: extrusion, revolution, box cutter, custom-mesh validation, native-convention transforms, sRGB↔linear |
| `index.ts` | Public exports |
| `scene-tools.test.ts` | 12 tests (pure builders + live engine + Lantern Isle targeted edit) |
| `demo.ts` | Evidence demo: Lantern Isle edit + procedural bracket/bolt/lamp, renders + GLB + `receipt.json` |

## Registry contract

```ts
import { SceneTools } from './mcp/index';

const tools = new SceneTools(repoRoot);        // owns one Engine + session
tools.listTools();                            // [{name, category, description, mutating, inputSchema}]
tools.describeTool('create_box');             // one tool's schema
await tools.call('scene_create', { name: 'my-scene', request: 'a bracket' });
const r = await tools.call('create_box', { id: 'plate', size: [0.12, 0.008, 0.08], material_id: 'steel' });
r.summary; // {tool, dry_run, revision_before, revision_after, added, removed, changed:[{id,fields}], native:{...}}
await tools.close();
```

Guarantees every mutating tool gives:

- **Stable IDs/names** — caller-chosen slug ids on everything created; ids are
  never rewritten by edits (rename changes the display name only).
- **Atomicity** — one native `transaction` per tool call (exception:
  `import_obj`, which the native engine rejects inside transactions; it runs
  as a single direct op with the same summary). A tool lands completely or
  not at all; `scene_undo` reverses exactly one tool call.
- **Change summary** — added/removed/changed object ids with the fields that
  moved, diffed from the object catalog before/after, plus native
  affected/changed-material/changed-mesh lists and revision before/after.
  Unrelated objects are provably untouched (asserted in tests).
- **Dry-run** — `dry_run: true` on mutating tools routes to native
  `preview_transaction`: fully validated, nothing committed, revision
  unchanged. (`import_obj` dry-run is rejected loudly — native preview
  refuses it. Candidate tools `material_craft`/`import_glb` stage + preview
  without applying.)
- **Rollback** — `scene_undo`/`scene_redo`, plus `scene_checkpoint` +
  `scene_history` (versions surfaced top-level) + `scene_rollback`
  (native `session_restore`, history kept).
- **Friendly units** — metres, degrees for rotation, `#RRGGBB` sRGB colours;
  converted to native radians / linear RGBA at the boundary.
- **Targeted recolour** — `material_recolor_object` clones the object's
  material under a fresh id (collision-guarded: never overwrites the current
  or any shared material) so one object changes and the original is preserved.
- **World bbox** — `object_bbox` composes ancestor transforms with the exact
  native convention (scale → intrinsic XYZ rotation, Z first → translate,
  mirroring `core/src/model.rs`) over native `inspect_geometry` local bounds.
- **Large reads** — `bigRead()` assembles `result_page` token chunks
  (e.g. `query_scene` on big scenes) transparently.

## Tool catalogue (80)

- **scene (11)** list_tools, scene_create (blank or fork via `source`),
  scene_status, scene_stats, scene_validate, scene_save, scene_history,
  scene_checkpoint, scene_rollback, scene_undo, scene_redo
- **query (7)** scene_overview, object_list, object_get, object_find,
  object_links, object_bbox, mesh_inspect
- **geometry (12)** create_box/sphere/cylinder/cone/plane/torus (editable
  parametric), create_group, create_custom_mesh, create_extrusion (2D profile),
  create_revolution ([radius,y] profile), create_tube (swept path),
  resize_primitive (edit generator dims in place)
- **manipulate (17)** transform_set, translate, rotate, scale_set, rename,
  set_visible, duplicate, instance, delete_object, reparent, group_objects,
  align (world-bbox min/center/max), array_linear, array_radial,
  mirror_object, boolean_box, mesh_edit (extrude/inset/bevel/subdivide/
  triangulate/repair/bake/loop-cut/move-vertices)
- **material (10)** material_create (incl. emissive), material_update,
  material_assign, material_recolor_object, material_list, material_inspect,
  material_craft (procedural textured, candidate preview→apply), uv_inspect,
  uv_project, uv_transform
- **camera-light (5)** camera_create, camera_update, light_create,
  light_update, frame_object (auto-frame bbox, creates camera if missing)
- **render (4)** render_preview (CPU PNG), render_final (project06_image,
  budget-checked), inspect_views (multi-view packet), render_stats
- **animation (5)** animation_create_clip, animation_set_key, animation_list,
  animation_preview (frame at time), animation_clear
- **io (6)** export_glb (living: hierarchy/materials/animation),
  export_exchange (glb/gltf/obj, target profiles), import_obj, import_glb
  (static), validate_glb (structural), validate_export

## Demonstrated (demo.ts + tests)

- **Lantern Isle**: original built via `examples/lantern-isle.ts`, rendered;
  roof recoloured slate blue `#4a6fa5` and west tree moved `[-0.55,0,0.35]`
  through tools only; summaries show exactly one changed object each; all
  other objects byte-identical in the catalog; original roof material
  preserved; saved, GLB-exported (validate_glb clean), reopened in a fresh
  engine and re-verified (colour + tree position + counts).
- **Hard-surface**: wall bracket assembly — extruded base plate, upright,
  triangular gusset, M12 bolt set (hex head/shaft/washer/nut as named parts),
  lamp arm tube + revolved brass shade + emissive bulb — then dimension edits
  (`resize_primitive` shaft M12→M16, nut raised) and re-render + GLB export.

## Honest PARTIAL list

- **Boolean is box-CSG only** (native limit): cutter is an axis-aligned box in
  the target's local space. No arbitrary mesh↔mesh CSG.
- **GLB import is static only** (native limit): animated/rigged GLB is
  rejected by `project04_import_static_glb` (verified — fails loudly).
  Embedded base-colour textures are supported by `import_glb`; other texture
  slots such as normal maps are intentionally not imported. The static
  importer allows up to 192 nodes, 192 meshes and 230,000 decoded accessor
  scalar values (positions, indices, UVs and normals count toward this limit).
  Split larger assets into smaller static GLBs before importing. Native scene
  loading and GLB export use different limits, so a successful export does
  not guarantee that the exported file fits the static importer.
- **Animation readback**: the registry is rehydrated from the native record
  (`scene.metadata.animation` via `query_scene`) before every animation
  read/write, so clips/rigs from a reopened project are listed and preserved:
  `animation_create_clip` merges via `set_animation_clip` whenever a record
  already exists and only installs a fresh record when none does.
- **Extrusion caps** are fan-triangulated: profile must be star-shaped w.r.t.
  its first point (concave L-profiles work if ordered accordingly; arbitrary
  concave caps may overfill). Sides are always exact.
- **Align** assumes unrotated/unscaled ancestors and errors otherwise
  (use object_bbox + transform_set manually there).
- **Array radial** leaves the original where it is; the caller places it at
  the start slot for a full ring.
- **validate_glb is structural** (header/JSON chunk/counts/names), not a full
  glTF validator; pair with export warnings + reopen for real assurance.
- ~~**No MCP wire server yet**~~: integrated — `server.ts` serves this
  registry over stdio JSON-RPC via `scene-adapter.ts` (74 of 80 tools;
  duplicates of core tools are not advertised).
- Craft/model candidate compilers beyond material (mechanism, physics,
  character, loft/sweep `model_compile`) are not tool-wrapped; reachable via
  `tools.raw()` escape hatch.
- `render_final` inherits the native budget gate: over-budget requests fail
  closed rather than rendering.

## Integration notes

- One `SceneTools` = one Engine = one session; edits require `scene_create`
  first (native working-copy rule). Fork existing projects with
  `scene_create {source}` — originals are never edited in place.
- Revision pinning is automatic; a stale-revision native error surfaces as a
  thrown `Error` with the native code — re-read `scene_stats` and retry.
- `tools.raw(op, args)` is the documented escape hatch to all 135 native ops.
- Tests need the native core built (`core/target/release/veltris-core`) and
  `bun install` deps; they create throwaway sessions under `.veltris/`
  (gitignored). Run: `bun test mcp/scene-tools.test.ts`.
