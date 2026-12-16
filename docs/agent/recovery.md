# Recovery without losing the good revision

**First stop writes.** Record operation, request ID, sanitized error, last known session name, revision and SHA-256. A missing reply is not proof that the write failed. Inspect the current head and any existing output before resending anything. Do not include private paths, credentials, raw scene text or user audio in public reports.

| Symptom | Inspect first | Next safe action |
| --- | --- | --- |
| Tool missing, native spawn denied, dependency unavailable | [Setup](../setup.md), tool versions, native build and local folder permissions | Rebuild under a permitted checkout. Do not disable security controls or substitute a hosted service. |
| `invalid_json`, missing ID or too large | One UTF-8 JSON object per line, `id`, `op` and an object `args` | Fix the envelope. Page large reads; reduce the requested scope without fragmenting a required atomic edit. |
| `unknown_operation` | Live `capabilities` and `describe` | Correct the name. A TypeScript module or a tutorial concept is not necessarily a CLI operation. |
| `working_copy_required` or `session_active` | Is this a read-only open or a live session? | Fork a protected source or resume the journal. Use a new process to inspect a separate saved project. |
| `revision_required` or `revision_conflict` | Current `session_status`, `stats`, changed IDs and journal | Reconcile the new head, redo the dry run, obtain fresh review if its effect changed. Do not increment a stale number blindly. |
| `candidate_stale` or `token_missing` | Process, current revision and whether the token was evicted | Reissue the read or compiler. Inspect a new proposal; never replay an expired approval. |
| `result_limit` or unexpected process exit | Session history plus output paths and hashes | Check whether the operation committed. Request smaller component reads or page the retained reply. |
| `exists` or protected filename | Existing receipt, name collisions and source digest | Keep both files. Use a new unused basename only if a new output is intended. |
| `session_integrity` or `session_conflict` | Concurrent writer, journal head and known-good checkpoints | Stop concurrent work; preserve all copies. Do not hand-edit checksums, bypass the guard or assume a backup is current. |
| Renderer checkpoint or stale lock | Process ownership, disk, memory, ledger, hash and remaining scope | Resume only once the operator has reconciled ownership and spend. Never automatically delete a lock or renew a budget. |

## Choose the recovery unit

- **Working copy intact:** inspect `session_history` and `session_status`. Use `undo` or `redo` for the working history at the actual head. A newly reopened native file is not a restored undo stack.
- **Single leaf:** `session_undo` uses a snapshot **version** and `object_id`. It restores placement, visibility, name and material link only. It cannot repair arbitrary mesh edits or roll back a complete rig.
- **Entire checkpoint:** inspect the desired version, then `session_restore` at the current **revision**. This creates a new revision. Check downstream dependencies and save a separate named output.
- **Damaged head:** if a trusted retained version is recoverable, explicit `session_resume` with `recover_version` starts a fresh undo root. Preserve the original journal first. If no trusted recovery exists, stop and ask for a known-good copy.
- **Protected native file:** in a separate process, inspect the source or use `recover_project` when a backup exists. Validate it and save under a fresh name. Do not overwrite the original.

After recovery, compare the invariant, affected IDs, materials and animation; validate, save and reopen. Say what was recovered and what remains uncertain. More setup cases: [troubleshooting](../troubleshooting.md).
