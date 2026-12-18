# Veltris CLI reference

[Build the worker first](setup.md). Run these commands from the source root. The headless CLI is a local, line-oriented process. It does not open an HTTP port, launch a browser or send a prompt to an AI provider.

For MCP hosts (AI coding agents speaking the Model Context Protocol), run `veltris mcp [--workspace <directory>]` in a portable install, or `bun --no-env-file run mcp -- --workspace <directory>` from source. It serves the same engine over stdio with workspace-restricted tools; see [MCP architecture](mcp-architecture.md).

## Invocation

~~~text
bun --no-env-file headless/cli.ts --help
bun --no-env-file headless/cli.ts version
bun --no-env-file headless/cli.ts capabilities
bun --no-env-file headless/cli.ts describe model_rebuild
bun --no-env-file headless/cli.ts --progress --file examples/inspect.jsonl
~~~

| Form after cli.ts | Behavior |
| --- | --- |
| No arguments | Read one UTF-8 JSON object per line on stdin until EOF. Use this for interactive editing. |
| `--request JSON` | Read one object from one argument. Prefer stdin on shells with ambiguous JSON quoting. |
| `--file relative.jsonl` | Read sequentially, stop at the first error. A relative .json file is also accepted, still one object per line. |
| `version`, `capabilities`, `describe OP` | One-shot shortcuts. Other operations use JSON. |
| `--progress` | Place before the form above. Writes start, progress and finish records to stderr. |
| `--fail-fast` | Place before the form above. Stop on the first failed stdin request. Does not roll back earlier commands. |

Files must be regular files within the checkout, not links, up to 64 MiB. Use one JSON object per nonempty line, up to 8 MiB per request. No comments, arrays of commands at the top level, or multiline objects. Stdout carries one JSON reply per processed request. Check both `ok` and the process exit status: 0 for success, 1 for errors, 130 on handled interruption. A failure in a later request does not mean earlier edits were undone.

## Identify the build

`bun --no-env-file run version` runs the same version probe as `bun --no-env-file headless/cli.ts version`. Check the response, not just the process exit code:

| Field | Expected value | Meaning |
| --- | --- | --- |
| `result.release` | `0.1.0-alpha.1` | Product version, matching package.json. |
| `result.tag` | `v0.1.0-alpha.1` | Corresponding source tag name, not a lookup of a hosted tag. |
| `result.project` | `6` | Compatibility identifier retained for existing clients. |

Use the protocol string `veltris.headless/1` to identify the wire interface. Do not compare a native crate's own version to the public release number.

## Discover commands in this build

Start the CLI with no arguments, then paste these lines into stdin:

~~~jsonl
{"id":1,"op":"version"}
{"id":2,"op":"capabilities","args":{"filter":"model_","limit":10}}
{"id":3,"op":"capabilities","args":{"kind":"edit","offset":0,"limit":40}}
{"id":4,"op":"describe","args":{"op":"model_compile"}}
~~~

`capabilities` returns a page, **not** the full operation list. Repeat with `offset` set to the returned `next_offset` until null. Keep your other filters. Default limit 16; maximum 40. Omit both filters for the complete registry. Use `describe` to find required fields and a template. Replace placeholders with typed values, not the angle-bracket text. Nested recipe and scene data still undergo runtime validation. An advertised operation does not certify every option or imply its optional tools are installed.

| Kind | Examples | What to watch |
| --- | --- | --- |
| read | version, projects, find_objects, model_compile, validate_scene | No native edit. A read can still load a scene, allocate a token or create a preview file. |
| session | session_create, session_resume, session_checkpoint, session_restore | A durable journal records work locally; this is separate from saving a project. |
| edit | create_primitive, transaction, candidate_apply, undo | Start or resume a writable session first. Guard the revision. |
| file | save_project, export_living_glb, inspect_views, project06_exchange | Use new basenames and review any fidelity warnings. |
| job | project06_image, render_delivery, submit_job, cancel_job | Estimate costs first. Keep job handles and the process alive. |

For the structured inventory, see [agent capabilities](agent/capabilities.json). The runtime is authoritative for field validation. For deeper integration, see [API and export](api.md).

## Inspect an existing scene

Run [the paperweight example](../examples/first-scene.ts) once. In a **new** CLI process, replace `drop-REPLACE` with the printed session basename and send:

~~~jsonl
{"id":"open","op":"open_project","args":{"name":"drop-REPLACE"}}
{"id":"status","op":"stats"}
{"id":"detail","op":"query_object","args":{"id":"drop"}}
{"id":"links","op":"object_links","args":{"id":"drop","relation":"same_mesh"}}
{"id":"test","op":"validate_scene"}
~~~

This is a protected view. To revise it, start a fresh process and fork with `session_create` and `source` matching the **project** basename. To continue your own working journal, use `session_resume` and the **session** slug. Those names happen to match in this sample; they need not match in other projects.

## Edit safely

1. Start one process, or create one [Engine](api.md). Send `{"id":1,"op":"session_create","args":{"name":"my-first-edit","brief":{"request":"Make a ceramic test piece."}}}`. Use a new slug each time. Do not run untrusted batches as instructions.
2. Read the returned revision or request `session_status`. Put that integer in the top-level `expected_revision` for writes. Do not calculate it from your request ID.
3. For native edits, submit `preview_transaction` with `commands:[{op,args}]` and inspect its counts. To apply, submit `transaction` with those same commands and the same revision. One transaction is atomic; separate lines are not. Preview accepts 1–256 edits, commit 1–10,000. Keep batches small enough to review.
4. For generated geometry, use `model_compile` → `candidate_preview` → `candidate_apply`. Use the same token and expected revision for preview and apply. A token is not saved into the project. See [first-scene.ts](../examples/first-scene.ts) for both initial creation and a second editable pass.
5. Refresh `stats`, check `validate_scene`, then `save_project` to a new name. Reopen independently before exporting. A structural check is not visual sign-off.

## Output and failure rules

- Session slugs: 1–48 lowercase ASCII letters, digits, underscores or dashes; begin with a letter or digit. Project and export basenames: 1–80 letters, digits, spaces, underscores or dashes, with no surrounding whitespace or reserved device names. Omit file extensions. Names are not paths.
- Replies are bounded to 65,536 bytes. For a paged result use `result_page` with the returned token; see [byte paging](api.md#large-replies). Prefer `find_objects`, `query_catalog` and `mesh_page` to retrieving entire scenes.
- A changed scene or new process can invalidate a token. After any uncertain write, re-read the actual state and file receipts. Do not replay a write blindly or remove an existing target just to make a retry succeed.
- Use Ctrl+C to interrupt. A session journal can be resumed, but in-memory proposal approvals, processes and tokens cannot. See [troubleshooting](troubleshooting.md).
