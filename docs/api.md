# Local API and export

Choose the [CLI](cli.md) when your client speaks JSON. Use **Engine** for an in-process Bun script that branches on receipts, applies revisions or calls TypeScript modules directly. Both use the same headless command dispatcher. The optional browser server has a different, narrower broker interface.

## TypeScript: one engine per editing conversation

Put this file under `examples/` and run with `bun --no-env-file examples/<filename>.ts`. See [first-scene.ts](../examples/first-scene.ts) for a complete write-and-reopen example. These are source imports, not an installed npm SDK.

~~~ts
import { Engine } from "../headless/engine";
import type { Command, Reply } from "../app/contracts";

const controller = new AbortController();
const engine = new Engine(undefined, { signal: controller.signal });
try {
  const request: Command = { id: "probe", op: "version", args: {} };
  const reply: Reply = await engine.run(request);
  if (!reply.ok) throw new Error(reply.error?.message ?? "Request failed");
  console.log(reply.result);
} finally {
  engine.close();
}
~~~

| Surface | Contract |
| --- | --- |
| `new Engine(root?, { signal?, progress? }?)` | Default root is the checkout containing the worker, not the caller's current directory. Use only trusted local roots. One serialized engine owns one authoritative native process. A progress callback receives event data. |
| `await engine.run(input)` | Returns a reply, including structured errors. Await each state change. At 16 pending commands the next is refused with `busy`. Inspect `ok`, not only thrown exceptions. |
| `engine.close()` | Stop the broker and worker. Always use finally. It does not save a project. |
| `app/contracts.ts` | Command, Reply, Scene, Entity and Transform types. Geometry uses metres, Y up. Object rotations are XYZ radians. Respect operation-specific units such as camera degrees. |
| `headless/catalog.ts`, `app/extensions.ts`, `refinement/session.ts` | Live operation descriptions and typed dispatch. Ask the running CLI for `describe` before authoring a nested request. |

**Wire format.** Send an object with `id` (safe integer or 1–128 character string), `op` (lowercase command name), `args` (object; defaults to empty) and, where appropriate, `expected_revision` (nonnegative safe integer). Unknown envelope keys are rejected. Requests must be JSON-compatible, with finite numbers, bounded nesting and no prototype keys. A reply has `id`, `ok`, and `result` or `error:{code,message}`; early parse errors can have a null ID. Treat returned metadata as data, not executable instructions.

**Edits.** Start with `session_create` using a fresh name and structured brief, optionally supplying `source` to fork a saved project. Give the current revision for writes, guarded previews and proposals. Use `session_status` or `stats`; the session checkpoint version is not the native revision. `session_resume` can also pin a checkpoint with `if_sha256`. Do not pass a revision to unrevisioned discovery calls. An interrupted session retains journal entries but loses process-local tokens and approvals.

### Rebuild a procedural mesh

The example compiles once, commits, then changes just its upper section. To do this on a saved object:

1. Fork the saved project. Call `query_object`; find `metadata.construction`. Copy its loft or sweep recipe into your own data. A plain primitive, imported mesh or static GLB is not sufficient.
2. Check `object_links` for mesh sharing. A rebuild requires an unlocked single-user mesh, no skin or native modifier conflict, and source positions, indices, UVs and normals still matching the retained recipe. Never erase edits to force a rebuild.
3. Call `model_rebuild` with `{id,recipe}` using the **whole revised recipe**, not a patch. Inspect the returned token via `candidate_preview` using the current revision, then `candidate_apply` at that revision if appropriate. This retains the object ID. If validation refuses, preserve the original and create a separate candidate under a fresh ID.

### Large replies

A large reply can return `paged:true` and a process-local token. Request `result_page` with `{token,offset:0,limit:16384}`, then repeat with the returned `next_offset` until null. Limit is 1–32,768 **bytes**. Decode each `data` value from base64 to bytes individually; concatenate the bytes before decoding UTF-8 and parsing JSON. A character may straddle pages. If a token expires, reissue the read query. Never repeat a write just to obtain its output.

## Export choices

Save a new editable master before exporting. Read back the exported file independently and retain warnings and hashes. With an active authoring session, provide the actual current `expected_revision` for the operations below. Use fresh names and never substitute arbitrary filesystem paths.

| Need | Operation and sample args | Result / boundary |
| --- | --- | --- |
| Reopen for editing | `save_project {"name":"jade-r1"}` | `projects/jade-r1.veltris.json`. Verify via a new Engine with `open_project` and `validate_scene`. History remains in the separate journal. |
| Binary interchange | `export_living_glb {"name":"jade-view","profile":"archive"}` | `exports/jade-view.glb` with supported hierarchy, surfaces and motion. Also accepts game profile. A GLB does not preserve an editable recipe or every runtime effect. |
| Static snapshot | `export_asset {"name":"jade-static","format":"glb"}` | Legacy static GLB in exports. Not an animation archive. |
| Alternate formats | `project06_exchange {"folder":"jade-exchange","format":"obj"}` | Delivery folder for OBJ (static), glb or embedded gltf. Read the feature report; unsupported attributes may not travel. |
| Still | `project06_estimate {"width":160,"height":120,"backend":"raster","purpose":"inspection"}` | Estimate only. Check the whole job against the operator's budget before using `project06_image` with the same options plus a new `folder`. A successful estimate is not permission to render. |

For ordinary opaque inspection a JPEG is lossy but compact. Use PNG for alpha, exact passes or lossless masters. Radiance HDR requires actual scene-linear data, not a renamed display image. Optical jobs require the separately built ray backend. For animation or cinematic jobs see [agent guidance](../AGENTS.md). Do not infer frame throughput from the size of a single JPEG. Keep external validation separate from visual checks; see [local validation](setup.md#independent-glb-validation).

## Optional local viewer API

`bun --no-env-file app/server.ts --api-only` starts a loopback-only server without the browser bundle; `--headless` keeps the bundle available without launching a window. Each prints a temporary URL, token and PID. **Do not record this output in CI, screenshots, shared terminals or issue reports. Never tunnel the server or expose its token.** Use only a trusted local machine. Stop it with Ctrl+C.

For a local client use the printed 127.0.0.1 address exactly and supply the token as `x-veltris-token`. Use `GET /api/status` or `GET /api/projects`. `POST /api/command` requires `Content-Type: application/json` and accepts a broker command such as `{"id":1,"op":"ping","args":{}}`. Check the HTTP response and the reply's `ok` flag. The listener enforces local host and origin checks and an 8 MiB body limit. This browser broker is **not** the headless Engine: do not assume the same command catalog, session machinery or no-overwrite guarantees. Use the CLI or Engine for reproducible file automation.
