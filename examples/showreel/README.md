# Brass & Tides

A small film built from [three editable examples](../showcase091/hero.mjs). The request on screen summarizes a real creation brief. It is a title, not simulated terminal input. A coding agent wrote the recipes; the local engine does not infer geometry from prose.

**Public cut:** 15 seconds, 608 × 342, 30 fps, silent H.264. No frame-rate interpolation or enlargement. A held pose is intentional during the brief, comparison and closing titles.

| Time | Visible action | 3D source |
|---|---|---|
| 0–2 s | Brief and product introduction | Pan across the first camera plate |
| 2–5 s | Drift 35: study the front controls and focus ring | 90 camera poses |
| 5–6.5 s | Tidekeeper: original pose and edit request | First lamp plate |
| 6.5–8 s | Rotate only the elbow by 35° | 45 sampled hinge transforms |
| 8–9.5 s | Check the stationary base | Last lamp plate |
| 9.5–12.5 s | Cala: glide past the coastal observatory | 90 camera poses |
| 12.5–15 s | Product and export result | Last coastal plate and titles |

The 450 editorial frames include **225 genuine 3D samples** and **225 frames using held endpoints**. The clean cut keeps the same timing without lettering or pan graphics. The workflow writes both cuts locally. Only the titled cut belongs in the public gallery.

## Reproduce locally

Use a trusted checkout. Follow [setup](../../docs/setup.md) first. Use Bun and the native core, with FFmpeg and FFprobe on PATH for delivery. FFmpeg needs an H.264 encoder named `libx264`; no codec executable or system font is included. Work from the project root.

```sh
bun --no-env-file examples/showcase091/generate.mjs lamp
bun --no-env-file examples/showreel/reel.mjs plan
```

Keep the revised lamp GLB path reported by the generator; it changes on each run. The generator checks the edit and preserves editable native saves. The final cut requires a matching revised lamp export. The reel itself rebuilds the three scenes from the same authoring functions and evaluates them through the CPU stage, not by rendering the GLB.

**Estimate before spending.** Follow the [whole-job admission rules](../../docs/agent/performance.md). A planned film is not an automatically approved task. If a tiny pilot is allowed, create the parent scratch directory and run the following once. Count this cost in the same job. A cold five-sample inspection can stop early at its 24.5-second guard; use the partial data rather than issuing repeated jobs.

```sh
bun --no-env-file examples/showreel/calibrate.mjs .build/reel-pilot 608
```

The pilot records authoring, rendering, PNG encoding, writing and memory, plus a JPEG comparison. Do not infer a speedup from smaller files. The delivered film uses 4-sample coverage and lossless PNG plates, one local CPU lane. The output tree includes plates and both edited sequences. Allow disk headroom of at least 2 GiB above the expected output. Output directories must not already exist. Use a fresh name, never overwrite a previous delivery.

Only after the owner approves the **entire** cost, make a private JSON budget file outside source control. See [the contract](../../cinema07/render/contract.ts) and [admission checks](../../cinema07/render/policy.ts). In addition to a simple job `id` and the real `approvalId`, set these numeric fields in milliseconds:

* `expectedMs`, `upperMs`, `capMs` for the entire package, including all variants, earlier work, validation and delivery. This example supports ordinary caps up to 1,800,000 ms only.
* `priorMs` for cumulative previous use, including calibrations. `reelCapMs` for this film's remaining allocation, leaving other deliverables their own shares within the same cap.
* `assemblyReserveMs` for both cuts and full decode verification. This must fit inside the reel allocation. Do not reset time when moving from plates to assembly.

Set `frames` to the whole package count, including the two 450-frame outputs. Set `compact: true`, `width: 608` and `workers: 1` for the public edit. A separately budgeted 480 × 270 alternative is available. The longer noncompact plan is a different scope. A budget records approval; it does not establish consent on its own.

Substitute the actual local budget and revised GLB paths below. Never commit the budget or private receipts.

```sh
bun --no-env-file examples/showreel/reel.mjs plates .build/reel .build/approved-budget.json
bun --no-env-file examples/showreel/assemble.mjs .build/reel .build/approved-budget.json exports/tidekeeper-after-REPLACE.glb
```

Look in `.build/reel/` for `Brass and Tides.mp4`, `Brass and Tides - Clean.mp4`, `plates.json`, `plates/render.jsonl`, `edit.json`, `assembly.json` and the two decoded frame ledgers. A hash validates the local run; encoders and math libraries can differ on another machine. A partial run is not a delivery. On failure, account for all elapsed time before deciding whether to restart.

## How it works

* [FilmStage](film.mjs) uses native Veltris geometry, transforms, camera, visibility and stable shading. An orthographic depth map follows the directional light. A local contact approximation, matte table, distance haze and display transform finish the shot. No generated-image plates, optical path tracing or hardware-specific claims.
* [Editor](edit.mjs) samples motion on integer frame boundaries and paints [original stroke lettering](letters.mjs) over actual plates. Water is stylized; the sea and boats are static, with motion from the camera. Small highlights and fine trim can still sparkle at this size.
* [Edit proof](proof.mjs) checks that all unrelated scene nodes and mesh arrays match at the two lamp endpoints, and that the actual GLB contains the revised hinge and base. It is a targeted check, not a substitute for full external GLB validation.
* [Assembly](assemble.mjs) verifies the PNG and pixel receipts, encodes both cuts, decodes every frame and verifies timestamps. The cut is deliberately silent; there is no audio track to replace.
