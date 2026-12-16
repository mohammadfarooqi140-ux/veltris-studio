# Cinematic production: one shot should not invalidate the film

These are **separate local tools**, not operations in the JSONL registry. First prove the timeline; only then plan pixels. A timeline, approval record, cached frame and final movie answer four different questions.

## A reproducible editorial check without rendering

From the repository root, choose a **new** local directory for the study. Run once. Check each exit status and inspect the proposal before the final command.

~~~sh
bun --no-env-file cinema07/editorial/cli.ts study edit-practice 30
bun --no-env-file cinema07/editorial/cli.ts inspect edit-practice
bun --no-env-file cinema07/editorial/cli.ts sample edit-practice 90
bun --no-env-file cinema07/editorial/cli.ts propose edit-practice "zoom out 10% in grip"
~~~

Expected: an eight-second, five-shot silent timing study, 240 frames, revision 0. Frame 90 starts the grip shot at 3 seconds. With the study's 48 kHz clock its sample interval is [144000, 145600). The proposal sets zoom to 0.9. Its change range should be **[90, 165), visual only**. Do not proceed if the observed scope differs.

~~~sh
bun --no-env-file cinema07/editorial/cli.ts revise edit-practice 0 "zoom out 10% in grip"
~~~

Expect revision 1 with the same range. The final number before the request is the **expected editorial revision**, not a shot ID. The phrase is supported by a narrow parser, not open-ended language understanding. For precise changes review the typed operations in [revision.ts](../../cinema07/editorial/revision.ts). Outstanding pins are normal here. No creative approval, frame cache, finished animation or voice track was produced.

## Lock a real timeline

1. Inventory authorized source files. `cinema07/editorial/cli.ts help` gives argument order for `lock`, `verify` and `captions`. Use exact UTF-8 script/brief bytes and an intact PCM WAV (16 or 24 bits, mono or stereo, 8–192 kHz). Keep originals outside the published repository.
2. Supply reviewed `{start,end,from,to}` markers. Start/end are ordered sample intervals. From/to are JavaScript UTF-16 offsets into the actual script, not byte offsets. Do not split surrogate pairs or skip spoken text. These tools **do not transcribe the audio**.
3. Bind each direction to a marker index or exact frame, beginning at zero. Give every shot its own ID, scene, camera, framing, action, continuity rule, review criterion, assets, version bindings and seed. Check [the types and sample functions](../../cinema07/editorial/index.ts). Shots tile the timeline without gaps or overlaps. Use 30 FPS unless instructed otherwise. Native 60 FPS requires new evaluation at twice the sampling rate, not duplicated frames.
4. Frames cover `ceil(samples * fps / sampleRate)`. Ranges include the start and exclude the end. Preserve global animation phase across cuts. Re-verify the source hashes before encoding; changes to approved dependencies require fresh review. Locked masters require real content hashes and all applicable creative pins, in addition to budget approval.

## Plan and deliver

- Read [RenderJob and Budget](../../cinema07/render/contract.ts). `bun --no-env-file cinema07/render/cli.ts example` prints a study job, **not** your movie. A native job needs a trusted local root and a `scenes` map from each required scene ID to an absolute local JSON file holding an evaluated `query_scene` result, not a request, paging envelope or project journal. Use a real camera ID present in each scene. Review paths before opening anything. Do not publish job files containing machine paths.
- Create an operator-reviewed job JSON. For an existing complete job file, plan with `bun --no-env-file cinema07/render/cli.ts estimate job.json`. This is a prior; use representative costs. Follow [admission](performance.md). A preview/range run must use the reviewed shot scope and a separately held budget when required. `range` replaces an example range with the whole shot. Never use an example budget ID as permission.
- On completion, use the render CLI's `verify` on the actual manifest. Validate frame count, order and hashes. Associate image receipts with sample windows. Assembly is a separate local step: see [assembly.ts](../../cinema07/qa/assembly.ts) and the budget wrapper in [render/index.ts](../../cinema07/render/index.ts). Check FFmpeg/ffprobe availability and reserve assembly time. A ledger entry alone is not a movie.
- Compare revision keys and actual cache receipts. If only audio changed, keep eligible frames but rebuild audio timing and verify synchronization. If a shared material changed, other shots may need revision too. Interframe encoding can change decoded pixels beyond the original edited range. Use source-frame hashes for reuse checks.
- Review the decoded film and compare first/last frames, cuts, fastest motion and corresponding audio. Report the paths, actual rates, lengths, unresolved issues and checks not performed. The [effect modules](../../cinema08/execution/index.ts) are bounded studies, not evidence of delivery-scale performance or general physical accuracy.
