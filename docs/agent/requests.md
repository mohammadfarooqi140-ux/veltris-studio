# Human request to operation plan

These are examples of **briefs for the coding agent**, not strings to paste into the engine. Stop at the requested deliverable. Confirm an ambiguity only when it would change the result.

## Three copyable tasks

Choose one after [setup](../setup.md). These commands run from the repository root. They create local files, not uploaded assets.

**1. Rebuild a profile.**

> Run the paperweight example. Check that it compiles the 60 mm profile and rebuilds it to 75 mm. Reopen the saved asset. Report the native and binary glTF paths, what the checks cover and what they leave untested. Do not render.

~~~sh
bun --no-env-file examples/first-scene.ts
~~~

The [source](../../examples/first-scene.ts) stores the second profile in the native project. It verifies the binary container header, not the appearance of the exported glaze.

**2. Check an animation pivot.**

> Build the hinged case. Open its lid 55 degrees over one second. Keep the base fixed, save both poses and show that the exported rotation channel targets the hinge. Estimate a preview without making an image.

~~~sh
bun --no-env-file docs/agent/hinge.mjs
~~~

Check the [expected receipt](quickstart.md). A valid channel is not proof of smooth motion in a particular viewer.

**3. Propose one camera change.**

> Create the eight second timing study in a new folder. Propose a 10 percent zoom out in the grip shot only. Report the first and last affected frames and whether the audio changes. Stop before applying the edit.

Follow [the timing exercise](cinematics.md) through `propose`. The expected visual interval is frames 90 through 164 inclusive at 30 FPS. This is an edit decision, not a movie.

## Planning other requests

### “Make a little case with a moving lid. Let me edit it later.”

Use [the case](quickstart.md). Keep the axle stationary, parent the lid to its hinge and save both rest and raised states. Export an archive GLB as a secondary deliverable. Check the pivot, fixed base, clip target, scale and external readback if available. Return the native path as well as the GLB; never call the GLB the project.

### “Make the latch darker, nothing else.”

[Inspect material sharing](editing.md). A global brass edit also changes the axle, panel and foot. Preview an independent finish and assign only the catch. Compare unchanged records and the clip, then inspect a matched view. Keep the pre-edit save and return the new digest.

### “Make this vessel 15 percent taller without changing its footprint.”

Check model provenance, not its name. If an unlocked, unshared loft retains compatible metadata, scale section heights about the base in the **full recipe**, recompile via `model_rebuild` and compare footprint and attachments. Otherwise report why rebuilding would discard edits. Propose an independent variant instead of silently baking the original.

### “The actor's hand covers the handle. Widen just that shot.”

Identify the shot and global contact frames. Inspect enough neighboring motion to distinguish a camera problem from a faulty grip. [Propose an editorial change](cinematics.md), compare exact changed ranges, confirm audio is unchanged and review the affected contact at delivery framing. If the grip is wrong, fix the animation rather than hiding it with a wider lens.

### “Keep the picture exactly the same. Replace just the narration.”

Check the replacement audio's length, markers and timing contract. Do not silently stretch or cut. If the clock still fits, rebind the approved audio, confirm unchanged visual keys and verify matched image hashes. Reassemble and check the decoded duration and sync. If timing cannot fit, name the specific affected shots before revising.

### “Give me a transparent product image and a 60 FPS turntable.”

Treat the two outputs as one [costed package](performance.md). Plan a PNG with coverage and a native 60 FPS motion sample, not doubled 30 FPS playback. Ask for a duration if none is already defined. State total frames and upper time with a cheaper review alternative. Never turn a preview authorization into approval for a full master.

### “It exported. Can I ship it to my game engine?”

Report what the file tests actually establish. Check transforms, units, node and material bindings, budget, animation channels and unsupported effects. Ask which target and version matter if unclear. Without a verified import in that host, state **file checked; host import untested**. Do not upload anything as a test.
