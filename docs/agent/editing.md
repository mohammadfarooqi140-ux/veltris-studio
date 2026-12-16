# Revise one thing, prove the rest stayed put

**Example:** replace the brass catch with a dark finish. Leave the axle, foot, panel, animation and both original files alone. Start with [the hinged case](quickstart.md). Substitute the actual basename of the edited project for `case-example-open`. Use an unused session slug.

## Inspect, then fork

For a read-only survey, use `projects`, `open_project` and `validate_scene` outside a working session. For an edit, create a fork directly. Keep the following requests in a **single** live process. These are input records, not separate shell invocations:

~~~jsonl
{"id":1,"op":"session_create","args":{"name":"finish-revision-01","source":"case-example-open","brief":{"request":"Adjust the catch only. Preserve the lid animation."}}}
{"id":2,"op":"session_status","args":{}}
{"id":3,"op":"query_object","args":{"id":"catch"}}
{"id":4,"op":"object_links","args":{"id":"catch","relation":"same_material"}}
~~~

Compare `source.sha256` to the previous receipt. The sample catch shares brass with the foot, axle and panel. **Do not call `modify_material` on brass.** Choose a new material ID, verify it is unused and assign it only to the catch.

## Preview and commit

The revision number below applies only if the fork reported **4**. A new fork can retain the source revision while its own journal begins at **version 0**. Revision, version, journal step and request ID are different values.

~~~json
{"id":5,"op":"preview_transaction","expected_revision":4,"args":{"commands":[{"op":"create_material","args":{"id":"catch-ink","name":"Ink enamel","base_color":[0.03,0.04,0.05,1],"roughness":0.46,"metallic":0.18}},{"op":"assign_material","args":{"id":"catch","material_id":"catch-ink"}}]}}
~~~

Confirm `preview_only`, 14 objects, 12 meshes and four materials. Read the head again. With those checks and the original brief satisfied, send `transaction` with a new ID, the same `expected_revision` and the identical reviewed commands. Require a successful reply, no changed mesh records and a new revision. Do not use the old revision for the next change.

1. Compare the old/new `query_object` results for `catch`, `axle`, `foot` and `panel`. The last three should still reference `brass`. Verify the hinge track and compare a like-for-like view. Counts alone cannot detect a moved part.
2. Read `validate_scene`, then `save_project` with the **new** revision and an unused basename. Reopen it in a fresh engine. Compare the source file digest to its pre-edit hash. See [delivery](rendering.md).
3. To resume the journal, pass its slug to `session_resume` and, when available, the last known checkpoint SHA-256 as `if_sha256`. To edit from a saved project without that history, fork its basename instead.

## More complex changes

- A `transform_object` vector **sets** local values, not increments. Inspect parent transforms before deriving a local from a world target.
- For `model_rebuild`, require an unlocked, unshared loft or sweep with `metadata.construction`. A skinned, independently edited or native-modified mesh is not the same source. Supply a full revised recipe, not a patch. Compare the resulting bounds and identity. Do not silently replace unsupported geometry.
- For assisted proposals use `ai_propose`, `ai_review` and inspect the actual before/after evidence. Only use `ai_apply` for that exact approved proposal and digest at the correct revision. Cancellation, edits or restart can invalidate consent. Revalidation produces a **new** preview needing review. These commands are not a hosted model.

If anything disagrees, see [recovery](recovery.md) before sending another edit.
