# Build a scene someone can revise

Start with a measurable brief. For a case that opens, specify outer dimensions, relative motion, fixed geometry, what should be visible and the export. A convenient first constraint is: *the base does not move when the lid opens*. Choose independent IDs and a real pivot before making geometry.

## A working copy, not a global scene

Use [hinge.mjs](hinge.mjs) for a runnable example. Here is the first record of a minimal alternative. Choose a fresh lowercase slug on each new project. Issue following records in the same client.

~~~json
{"id":1,"op":"session_create","args":{"name":"box-study-01","brief":{"request":"Make a small box with a separately movable cover.","acceptance":["The foot stays fixed."]}}}
~~~

Read `stats`. Bind its revision to each preview and subsequent commit. Example below assumes the freshly verified revision is 1. Never use this number for an existing session without checking.

~~~json
{"id":2,"op":"preview_transaction","expected_revision":1,"args":{"commands":[{"op":"create_object","args":{"id":"root"}},{"op":"create_primitive","args":{"id":"foot","primitive":"box","parent_id":"root","position":[0,0.01,0],"size":[0.2,0.02,0.13]}}]}}
~~~

Expect `preview_only:true` and two proposed objects. The preview is a summary, not a rendered image. While the revision is unchanged, submit the **same** command array to `transaction` with a new request ID. Do not include reads, files or nested transactions. Keep a reviewable group at or below the 256-edit dry-run limit. On rejection, confirm the actual head before retrying. Validate with `validate_scene`; save with `save_project` and an unused basename.

## Select geometry by the next likely revision

- **Change the silhouette later?** Use `model_compile` for a loft or sweep. Inspect diagnostics and the command count. Use `candidate_preview` and then `candidate_apply` with the same live token and revision. A successful compile alone has not authored the object. Save the entire recipe. See [first-scene.ts](../../examples/first-scene.ts).
- **Need a specific topology?** Use `create_mesh` with vertices and polygon faces or positions and triangle indices. Check normals, seams, degeneracy and connectivity after reshaping. A surface meant to be open is not a failed solid. A box cutter is not arbitrary mesh CSG.
- **Repeat a component?** Share a mesh through `create_instance` only if all copies should follow future geometry edits. Use an independent duplicate when variation matters. Check shared materials separately.
- **Change finishes?** Give the part a stable material ID. Create a distinct surface and assign it when the change is local. Metallic and roughness affect appearance under light; a base color alone is not a material test.
- **Want to keep editing?** Prefer the modifier stack to destructive baking. Keep the editable source before topology changes, export simplification or baking. Preserve skin, UVs, normals and generator data explicitly.

## Place, inspect, deliver

Use metres and Y up. Local rotation vectors are XYZ radians. Place the pivot object at the joint and express its moving children in that frame. For a hinge, the axle and base should be siblings of the pivot, not children of the rotating lid. Inspect [before and after](editing.md) from at least two useful angles for work beyond the smoke test. Use [rendering and delivery](rendering.md) to keep both native and interchange files.
