# Render what you need, deliver what can be edited

## Inspection still

Use a known pose, record a stable view and keep the same settings for comparisons. In the same engine, after validating the current revision, call `project06_estimate`. Example for the [case exercise](quickstart.md), only if the current revision is 4:

~~~json
{"id":21,"op":"project06_estimate","expected_revision":4,"args":{"backend":"raster","purpose":"inspection","format":"jpg","jpegQuality":93,"width":160,"height":120,"view":"isometric","lighting":"studio"}}
~~~

Read `result.plan.decision`, `expectedMs`, `highMs`, memory and pressure. Only if permitted by the [whole-job budget](performance.md), call `project06_image` with the **same settings**, a fresh `args.folder` and the same revision. The runnable [example](hinge.mjs) checks this and verifies the output hash. If the decision is not automatic, do not fabricate an override. Reduce cost and re-estimate or stop for authorization on a supported route.

| Need | Route | Boundary |
| --- | --- | --- |
| Opaque inspection | CPU raster JPEG, quality 93 | Lossy, no alpha; not a master. |
| Coverage or alpha | PNG, `transparent:true` when needed | View on light and dark backgrounds. |
| Lossless display master | `purpose:"master"` with PNG | Not a linear radiance buffer. |
| Scene-linear radiance | Supported ray path, `purpose:"radiance"`, `format:"hdr"` | Radiance RGBE, shared exponent, not EXR or alpha. Confirm the extra build and estimate. |
| Clip pose in seconds | `render_view` with `time` and `clip_id` | Separate PNG route. Do not pass its snake-case camera field to the still route. |
| Multi-angle contact check | `inspect_views` | Budget the product of requested views and modes, not just the first image. |

Look at the actual image, not just the receipt. Record framing, contact, silhouette, surface response and background separation. For motion test adjacent frames around the fastest change, thin geometry and a cut. Watch for missing spokes, shimmering highlights, sliding feet, floating parts and exposure jumps. Report inspection flags independently of file-validation errors. See [animation](animation.md) and [cinematics](cinematics.md).

## Delivery decision

1. **Always preserve the editable master.** Save a fresh `projects/<name>.veltris.json`. Reopen it outside the active session. A save is not an export, and a GLB does not preserve the native revision journal.
2. **For supported animation and hierarchy**, use `export_living_glb` with `profile:"archive"`, a new name and the verified revision. Read `warnings` and `stats`. `export_asset` is a legacy static path.
3. **For exchange variants**, inspect `describe project06_exchange`. Request a distinct delivery folder and `glb`, embedded `gltf` or static `obj`. Treat collision proxies, material conversion, mesh reduction and compression as deliberate choices. An OBJ is not a rig or animation format. Keep unsupported procedural deformation, environmental samplers and camera cues in clearly identified companion data when required.
4. Verify byte count, SHA-256, scene identity and readback. For a GLB check nodes, transforms, materials, animation channels, bounds and sampled poses; use an independent validator and the actual target app where available. If unavailable, name exactly what was checked. A host profile, a parse or a matching digest does not prove an editor import or an equivalent rendered look.

Return the receipt's paths, not hardcoded names: `projects/` for saved masters, `exports/` for direct GLBs, `deliveries/` for image/exchange packages. Keep one-off local preview files separate from release artifacts. Audit metadata and redistribution rights before any handoff.

Alpha 7 additions (HDRI roughness sampling, height fog, AO routes, bilateral/SSAO/DOF post, benchmarks, GPU feasibility): see [rendering-alpha7.md](../rendering-alpha7.md).
