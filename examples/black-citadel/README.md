# The Black Citadel

[Full-resolution still](../../docs/media/black-citadel.png) · [Editable Veltris scene](black-citadel.veltris.json) · [Binary glTF](black-citadel.glb)

The native scene includes the fortress, approach, bridge and ravine. The GLB is a portable copy for a 3D viewer. Both use metres with Y pointing up. The front gate faces positive Z.

## Open a working copy

Finish [setup](../../docs/setup.md) first. Run these commands from the repository root. The first makes a local copy and refuses to replace an existing file. If the copy already exists, skip that line to inspect it.

~~~sh
bun --no-env-file -e "const fs=require('node:fs'); fs.mkdirSync('projects',{recursive:true}); fs.copyFileSync('examples/black-citadel/black-citadel.veltris.json','projects/black-citadel.veltris.json',fs.constants.COPYFILE_EXCL)"
bun --no-env-file headless/cli.ts --file examples/black-citadel/inspect.jsonl
~~~

The second command opens and validates the scene in one process. Look for `valid: true` in the final result. To make changes, open the copy in your own [editing session](../../docs/agent/editing.md). Inspect the object hierarchy, use the current revision for edits and save under a new name.

For a first exercise, ask your agent to change the colour of the gate banners while keeping the stone, bridge and camera untouched. Check for shared materials before making the edit.

## What the still shows

The CPU rasterizer shaded a 3840 × 2160 grid and resolved four samples into each output pixel. A separate atmosphere pass used scene depth to soften the mountains and bring out the lanterns. The sky, fog, bloom and colour grade belong to the finished still. Opening the scene or GLB does not replay that compositing pass.

The exterior consists of overlapping architectural parts. It has no certified collision mesh or watertight print surface.
