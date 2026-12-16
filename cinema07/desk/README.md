# Desk call

A two-second **experimental** contact study, not a finished character system. Ivo, a uniformed concierge, glances at the bell, transfers his weight, presses its button with his right index finger, then looks back at a guest. Both feet and the table base stay visible in the full camera.

From the source root after dependency setup:

```sh
bun --no-env-file test ./cinema07/desk
bun --no-env-file ./cinema07/desk/audit.ts
```

The tests use the procedural rig in memory. The audit resamples the baked channels at 120 Hz, including both endpoints. For an editable project, first build the native release as described in the main setup guide, then run:

```sh
bun --no-env-file ./cinema07/desk/study.ts
```

The command uses fresh workspace directories, saves a native project, checks its hash, reopens it in a second process and exports a GLB. The printed `folder` under `.build/desk-*/projects/` contains `Desk call.veltris.json`, `Desk call.glb`, `Receipt.json` and `Contact.json`. No image render by default. Add `--views` only when your render budget allows two 320 × 400 raster previews; a local estimate gate and 25-second render deadline apply.

## Change the action

- `press.ts`: pass the same `Press` to `take(actor, settings)`, `reception(settings)` in `set.ts`, and `measurePress(actor, clip, settings, 120)`. Coordinates are metres, +Y up, +Z forward. The top is the centre of the raised button. Travel is 4 to 20 mm. A nearby target with a 12 mm travel and lighter brace is tested in `desk.test.ts`. Recheck reach and clearance for every new actor or target.
- `tailor.ts` adapts the existing procedural adult and wardrobe, adding a collar, bow and watch chain. The action uses an articulated hand, a skinned fingertip projected onto the cap, a prescribed wrist arc, a leg solve, a delayed sash and gaze targets. It does not require captured motion.
- Inspect the `full` camera at 0 and 1.15 s, `close` at 1.15 s for contact, and `look` near 1.87 s for the return. The right index should meet the button at 1.00 s, depress it by 18 mm at 1.10 s and release at 1.30 s. The plunger is animated, not a simulated spring.

## Limits

The audit measures selected skinned vertices against simple prop envelopes, not continuous triangle collisions or self-contact. Balance is a weighted joint projection onto the stance polygon, not a force calculation. The mesh, hair, digits, sleeves and expressions are stylized; tight crops expose seams and angular contours. There is no cloth simulation, audio or general-purpose grasp solver. The editable native file is authoritative. GLB interchange does not preserve authoring controls or guarantee identical shading, interpolation, gaze or contact in other viewers.
