# Scenes and rendering notes

[Veltris Studio](../README.md) · [Setup](setup.md) · [Agent walkthrough](agent/quickstart.md)

## Brass & Tides

[Watch the 15-second showreel](media/brass-and-tides.mp4) · [Read the shot and reproduction notes](../examples/showreel/README.md) · [Open the scene instructions](../examples/showcase091/README.md)

The MP4 is silent, 608 × 342, 30 frames per second. Its 450 frames include 225 sampled camera or hinge poses and 225 frames that reuse end poses for titles and holds. This is the playback clock, not the render speed. The opening brief is an editorial title, not footage of a live terminal.

| Time | Inspect | Full stills |
| --- | --- | --- |
| 0 to 5 seconds | Brief, then a three-second orbit around the Drift 35. Watch the rim, focus ring and dials. | [Camera](media/drift-35.png) |
| 5 to 9.5 seconds | The elbow rotates for 1.5 seconds between two views of the same lamp. Watch the base relative to the book. | [Before](media/tidekeeper-before.png) · [After](media/tidekeeper-after.png) |
| 9.5 to 15 seconds | A three-second move past Cala, then the export and closing titles. Watch the near cypresses against the far hills. | [Observatory](media/cala.png) |

The four 1280 × 720 stills were rendered separately from the movie, from the same source scenes. Edits in an exported GLB do not change the generator. The [CPU rendering code](../examples/showreel/film.mjs) uses the engine's scene and visibility tools, sample shading and a sun shadow map. Reflective highlights are a visual treatment, not an optical test of a functional lens.

### Build the editable assets

Start with [setup](setup.md) and a fresh working folder. Each command below uses the same [generator](../examples/showcase091/generate.mjs) with a different scene. It checks the native scene, saves a project, reopens it with a new engine and writes a GLB. No image or movie is rendered by these commands.

| Study | Look for | Source |
| --- | --- | --- |
| Drift 35 | Knurled control dials, walnut grip, brass body and layered lens | [Camera](../examples/showcase091/drift.mjs) |
| Tidekeeper | Raised upper linkage, stationary lower links and base | [Lamp](../examples/showcase091/tidekeeper.mjs) |
| Cala | Glazed openings, cypress silhouettes, a domed observatory and distant sails | [Coast](../examples/showcase091/cala.mjs) |

~~~sh
bun --no-env-file examples/showcase091/generate.mjs camera
bun --no-env-file examples/showcase091/generate.mjs lamp
bun --no-env-file examples/showcase091/generate.mjs coast
~~~

Use the actual `native` and `glb` paths in each receipt. Look in `projects/` and `exports/` for the same basename with different extensions. The lamp produces both `tidekeeper-before-<id>` and `tidekeeper-after-<id>`. The [scene definitions](../examples/showcase091/hero.mjs) supply the camera views and elbow angles.

### How to check an edit

> Rotate the lamp elbow 35 degrees. Keep the lower linkage and desk fixed.

The generator starts at −12° and saves a second project at +23°. It compares every object record except the elbow angle, plus all meshes and materials, then checks the elbow again after reopening each project. World positions of the upper links **should** change: the edit moves their parent. The script checks the GLB container, not every application's material or transform handling. See [independent validation](setup.md#independent-glb-validation).

The [stills program](../examples/showcase091/stills.mjs) shows a plan by default. Review the [whole job budget](agent/performance.md) before enabling any rendering.

## Experimental motion

The [desk study](../cinema07/desk/README.md) exercises a stylized character's reach and contact with a bell, independently of the main gallery. After setup, run `bun --no-env-file test ./cinema07/desk` to inspect the programmatic checks. The test samples selected contacts, not every possible collision. The hair, digits and sleeves are stylized; this does not demonstrate general grasping or cloth physics.

## Diagnostic views

The following laboratory images and frame tests come from earlier engine checks. They are not a showreel. The wordmark in the README is separate vector artwork.

### Pavilion: why inspect a silhouette?

| Before rebuilding the canopy | After rebuilding the canopy |
| :---: | :---: |
| ![A flat patch over four cedar posts](media/pavilion-before.png) | ![A bowed patch over the same four posts](media/pavilion-after.png) |

The canopy has a quadratic control net with a raised middle and a flat boundary. Its edges looked perfectly straight, so an older sampler left a two-triangle plane. Interior probes exposed the missing curve. The corrected canopy uses 512 triangles. The complete scene went from 4,938 to 5,448 triangles.

Both native scenes were reopened. Hashing the objects and meshes outside the canopy, plus all materials, gave the same result. Both images use the same orthographic camera, 23° azimuth, 17° elevation, studio lighting and four samples per pixel at 320 × 240. The inspector shows the mesh and surface finishes, not optical glass or moving cloth.

A 65 × 65 grid compared the triangulated roof height against the analytic surface. The largest sampled vertical error fell from 0.500 m to about 0.00733 m. This is not a general tolerance guarantee.

**Try the geometry check.** After [setup](setup.md), run:

~~~sh
bun --no-env-file test ./geometry04/adaptive09.test.ts
~~~

The [test](../geometry04/adaptive09.test.ts) uses the same control points. It checks the 0.5 m crest, seams, repeatability and guarded rebuilds. It does not render the pavilion or reproduce the full numerical survey.

### Earlier lamp study

[Original diagnostic frame](media/lamp.jpg)

The saved edit changed one joint's local rotation by 31°. Its five children followed. All 32 mesh records and five materials stayed identical. The reopened lamp contained 36 objects and 4,504 triangles. A separate GLB reader recovered the hierarchy. The image is a 178 × 178 CPU preview; the stepped highlights around the rim are visible in the source.

This earlier fixture is preserved for inspection only. For a fully reproducible exercise in the same workflow, run the [hinged case example](agent/quickstart.md). The example creates a different object, then checks a targeted edit, a fresh reopen and an exported rotation.

### Dial: six camera poses

[![Gold and blue rings in a CPU inspection frame](media/dial.jpg)](media/dial.mp4)

[Download the six-frame MP4](media/dial.mp4). Step through it locally: the camera advances from 22° to 42° in 4° increments, at a fixed 31° elevation. The file is 160 × 120, 30 frames per second and 0.20 seconds long. Its playback rate is not its render speed.

The benchmark used a 768-triangle object, two materials, one sample per pixel, JPEG quality 93 and one fresh run for each process count. The source and encoded image hashes matched across configurations. The sessions shared a four-core AMD A8-6410 Windows host with other work. No inference about scaling to a long queue or HD is justified.

| One process, six views | Time |
| --- | ---: |
| Open native scene | 264 ms |
| Geometry preparation | 209 ms |
| Other scene preparation | 18 ms |
| Pixel processing | 430 ms |
| JPEG encoding | 260 ms |
| Durable image writes | 28 ms |
| Wall time including process startup, imports and orchestration | 3,259 ms |
| Additional H.264 assembly | 640 ms |

The measured stages do not include every part of startup and control overhead. The wall time is measured directly, not the sum of the rows.

In a separate test of the same opaque frame, five warm trials alternated JPEG and PNG. JPEG 93 used 5,331 bytes, PNG used 12,309. Median paired encode and write time was **24.09 ms for JPEG** and **7.62 ms for PNG**. Choose JPEG here for space savings, not faster encoding. Use PNG when transparency or exact display pixels matter.

### Planet: revise the second shot

![Consecutive landscape frames, portrait frames, then original and tighter second-shot pairs](media/planet.png)

[First take](media/planet.mp4) · [Retake](media/planet-retake.mp4)

Read each row left to right. The top two rows show four 60 Hz samples in landscape and portrait. The last row shows the original pair, then the revised pair at 30 Hz. The second shot moves 15% closer. The globe in the last image spans 78 pixels instead of 68. Its glow is an authored cue, not an impact simulation.

Both MP4s contain two 90 × 160 frames at 30 fps, about 67 milliseconds in total. The first **raw** source frame came from cache unchanged; the second was recomputed. Lossy encoding affected the decoded first frame too. Use the lossless sheet above to compare the source or inspect the two clips one frame at a time. The silent copies retain the original compressed video packets; the test audio is omitted.
