# Discover capabilities without guessing

The source of truth is the installed engine, **not** a feature list in a prompt. Use [capabilities.json](capabilities.json) as a small machine-readable index of the reviewed build. If the request depends on a feature, request its live descriptor as well.

~~~sh
bun --no-env-file headless/cli.ts version
bun --no-env-file headless/cli.ts capabilities
bun --no-env-file headless/cli.ts describe transform_object
~~~

**Version.** Match the product via `result.release`, not `result.project`. The [version fields](../cli.md#identify-the-build) distinguish this release from compatibility level 6.

**Transport.** Start `bun --no-env-file headless/cli.ts --fail-fast` once and use its stdin. Send one UTF-8 object per line. Replies go to stdout; optional `--progress` events go to stderr. File mode (`--file`) accepts a regular repository-relative JSONL or JSON file of up to 64 MiB and stops on the first failure. It still expects one record per line, not a JSON array. An interactive client must keep the process alive, match IDs, check each `ok` and await replies in order. When using fail-fast, a rejected request ends that process.

Sample records, not shell commands:

~~~jsonl
{"id":1,"op":"version","args":{}}
{"id":2,"op":"capabilities","args":{"filter":"model_","kind":"read","offset":0,"limit":40}}
{"id":3,"op":"describe","args":{"op":"model_rebuild"}}
~~~

- `id` must be a safe integer or a nonempty string up to 128 characters. Supply `op` and an object `args`. Put `expected_revision` beside `args`, not inside. Omit it for `version`, `capabilities`, `projects`, `describe`, `session_create` and `result_page`.
- `capabilities` returns `items`, `total` and `next_offset` inside `result`. Preserve the filter and kind on every page. Stop only at `null`. Page size defaults to 16 and tops out at 40. To enumerate all names, omit filter and kind. An initial page is **not** the full registry.
- `describe` exposes `fields`, `expected_revision`, `args_schema` and a sample `envelope`. Its formats are descriptions, not complete validators. Replace every placeholder. A required recipe can still fail if applied to the wrong mesh.
- The transport limits one command to 8 MiB and an encoded reply to 64 KiB. Prefer `find_objects`, `object_links` and `mesh_page` over fetching all geometry. Pass `source:true` for UVs, normals or modifiers in `mesh_page`.
- A `paged` result is not the full object. Check its byte count against your own memory limit first. Read `result_page` using its token and byte offset, up to 32,768 bytes per chunk. Decode **each** chunk's `data` from base64 before concatenation. Follow `next_offset`, then verify the byte length and SHA-256 before UTF-8 decoding and parsing. The process-local result pool retains at most eight items and 96 MiB. A compiler token serves a different purpose: see [creation](creation.md).

## Interpreting the manifest

`operations` is keyed by command name. Each record includes the access category, summary, revision guidance, required/optional argument **names**, assessed status, evidence class and any operation-specific caution. `read` is not a promise of zero cost or side effects: a preview may write files, and opening a project changes the active scene. Never auto-execute discovered operations.

The reviewed baseline has 135 operation names, not 135 production-ready features:

| Evidence | Count | Meaning |
| --- | ---: | --- |
| `discovery` | 3 | Discovery behavior checked across the catalog. |
| `probe` | 117 | A successful direct operation case. Not all combinations or visual results. |
| `suite` | 13 | Accepted in instrumented suite coverage, not a separate positive probe. |
| `refusal` | 2 | Disabled worker or missing profile rejected. No positive path claimed. |

The last two named operations are `worker_discover` and `load_profile`. Modules listed separately in `modules` are **not** JSONL commands. Do not infer GPU, remote or external editor support from an export preset or profile name.

Run `bun --no-env-file docs/agent/check-manifest.mjs` after changing the registry. It compares the live index, fields and reviewed name set, not runtime quality. `--emit` prints a proposed index without modifying any files. Inspect the diff and reassess changed entries before updating the file. A new name fails closed until it has been explicitly classified.
