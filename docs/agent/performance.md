# Spend computation on evidence

First ask what the next image should establish. A pose check needs silhouette and contact; a transparent product edge needs lossless coverage. Neither justifies a full sequence by default.

## Choose the least expensive useful route

| Question | Start here |
| --- | --- |
| Is the edit isolated? | Inspect IDs, counts, parent links, bounds and source hashes. No pixels yet. |
| Does the shape read? | One CPU raster view. Use a high-quality opaque JPEG where appropriate. |
| Does it hold up in motion? | Budget representative adjacent frames at actual timing and aspect ratio, including the worst pose and cut. |
| Does a material need optics? | Compare one matched raster view with a bounded CPU ray sample only if the optional backend is installed and admitted. |
| Is delivery feasible? | Measure the exact output route, resolution, samples, effects, disk format and worker count before extrapolating. |

A test included in a larger planned job counts toward that job. Do not bypass an expensive-job threshold by launching separate inexpensive commands.

## Distinguish policy from execution

Use `compute_status` to read current conditions and `compute_plan` to compare modes. Profiles set ceilings, **not** throughput or frame-rate guarantees. Eco is the conservative starting point. Balanced can adapt. Maximum raises allowances but cannot create capacity. Distributed does not demonstrate remote execution. Custom accepts checked settings, not arbitrary device access. A profile label is not evidence that a GPU rendered the scene.

The single-image path is local CPU. The cinematic scheduler admits one or two local lanes, subject to memory and resource pressure. Start with one. Try two only in an authorized calibration; keep them only if overall wall time improves and output remains correct. Never assume halving the estimate. Keep room on disk for the native save, staged image, caches and export.

## Approval boundaries

These are guardrails in [the cost policy](../../compute04/policy.ts) and [cinematic admission](../../cinema07/render/policy.ts), not the only constraints on a job.

- A high estimate over 10 minutes for a still needs approval; above 30 minutes, optimize first. For multiple frames a high estimate over 60 seconds needs approval. Some routes will reject anything not automatic rather than accept an override.
- Cinema admission also checks the declared cap. A master, a package of **12 or more frames** or an exceptional job requires recorded approval even when the estimated compute time is short. Stop on a resource limit, missing receipt, changed scope or exhausted budget.
- Ordinary upper bounds and caps must stay within 30 minutes. A larger cap requires a separately authorized exceptional plan and a route supporting it. Never invent an approval ID. A budget object is a record of authorization, not proof that a person consented.
- Keep one ledger and account for all prior work, variants and assembly reserve. Do not reset elapsed time or mint a new job to evade a cap. A hard stop is not a guarantee against operating-system delays.

Report **before** expensive work:

~~~text
Scope and settings: [scenes, variants, dimensions, frames, FPS, format, sample count, workers]
Evidence: [measured or uncalibrated; representative cases and uncertainty]
Time: [expected total, conservative upper total, cap, prior use, assembly reserve]
Fallback: [smaller preview, raster, simpler lighting or retained existing frames]
Decision needed: [specific scope and ceiling; no work authorized by this text]
~~~

## Calibrate honestly

Measure end-to-end wall time separately from render, encode and write. Report cold startup and warm samples independently. Do not add setup and pixel time again when already included in render time. Include representation changes, denoising or temporal samples in the measured settings. Do not assume all frames will hit cache.

For example, a hypothetical 240-frame preview measured at one second per frame plus 30 seconds setup and assembly would take about 270 seconds. At two seconds per frame, its conservative total is 510 seconds. **Both require approval.** This arithmetic is not a product benchmark.

Use layout-only proxies for distant detail; never silently substitute them in masters. Reuse verified matching cache entries, not arbitrary files with similar names. Test thin edges at actual delivery scale; raising FPS does not repair undersampled geometry inside a paused frame.
