# Animate a mechanism and verify the result

An asset clip moves parts over **seconds**. An editorial sequence chooses which shot and camera apply at a global **frame**. An exported GLB can carry supported tracks, not your whole editorial history. Test these separately.

## A pivot, not a slide

[hinge.mjs](hinge.mjs) attaches lid, panel, inset and catch to a hinge. The lower case is their fixed reference. Its one-second clip changes only the hinge's local Z rotation. That single channel should carry all four children, not the case.

1. Inspect `query_object` and `object_links`. Confirm the moving assembly, stationary reference, pivot and rotation axis. Save the starting pose.
2. For a new clip, `set_animation` takes an animation record with `version:1`, `active`, `rigs` and `clips`. This is a replacement: **merge existing data deliberately**. Keep a copy before replacing any tracks. Use `set_animation_clip` to replace or select a specific clip when appropriate.
3. Use `set_animation_key` to insert or replace a value on an existing track. Time is seconds, rotation is a three-vector in radians. Do not pass Euler degrees or a quaternion here. Read the live descriptor for the target channel.

For example, after the [finish revision](editing.md) has actually returned **revision 5**, change the midpoint of the opening to 36 degrees. This changes the pace, not the final angle.

~~~json
{"id":7,"op":"set_animation_key","expected_revision":5,"args":{"clip_id":"open","target":"hinge","channel":"rotation","time":0.5,"value":[0,0,0.6283185307179586]}}
~~~

Expect the hinge group and its four children to be affected, not the axle or foot. Check `validate_scene` again. Confirm there are no changed meshes or materials. Read the clip record from the new native save. A two-key linear clip should now have a third key at 0.5 seconds.

## What would falsify success?

- **Wrong pivot:** the hinge position drifts, or the lid turns around its center. Compare a point on the axle and the far edge at 0, 0.5 and 1 seconds. An endpoint sample is a test pose, not an extra movie frame.
- **Wrong binding:** a visible part stays behind, or the entire case rotates. Verify object IDs and ancestors; never reparent as a blind fix.
- **Broken interpolation:** the midpoint pops, or the first and last frames disagree with the requested loop. Inspect both sides of every contact, direction reversal and cut. A valid key alone does not prove a smooth gesture.
- **Broken export:** inspect GLB animation samplers, target node, channel, key times and readback poses. Compare world-space landmarks at the same seconds with the source. The example checks structure and binding, **not** an independent host playback.

For spatial review, budget a small set of `render_view` PNGs with `clip_id:"open"` and `time` in seconds, using the same view and scale. Do not mistake one static `project06_image` for playback. For an actual movie use [cinematics](cinematics.md).

## People, fabric and physics

`craft_mechanism`, `craft_physics`, `craft_character` and the named actor helpers are bounded compilers. Inspect commands before applying a candidate. Test reach, finger contact, planted feet, prop visibility, cloth intersections, balance and silhouette. Report real contact gaps and approximation limits. A procedural pose, a skeletal export or an impact study is not proof of photorealism, cloth accuracy or general rigid-body simulation.
