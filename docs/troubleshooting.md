# Troubleshooting

Start in the **actual checkout root**, not its parent directory. Before installing dependencies, run `bun --no-env-file run setup --check` and follow [setup](setup.md). If installation started but failed, keep the first failed stage and rerun only the check relevant to it:

~~~text
bun --no-env-file tools/doctor.ts
bun --no-env-file headless/cli.ts version
bun --no-env-file headless/cli.ts --file examples/inspect.jsonl
~~~

The first command only checks presence. The second starts the native worker. The last exercises the command registry without opening an existing project. If one fails, address that stage before attempting rendering or re-running a write.

## Installation and build

| Symptom | Action |
| --- | --- |
| Bun, cargo or rustc not found | Reopen the shell after installing the tools, check PATH and compare `rustc -vV` with [the setup guide](setup.md). The preflight cannot run without Bun. Do not copy another user's toolchain. |
| Offline cache miss | Install the pinned dependencies with network access only when permitted; otherwise prepare a complete local cache on an authorized machine. Do not drop the lockfile, ignore integrity failures or fetch at runtime. |
| Linker or SDK missing | Match the installed linker to the selected Rust host ABI. GNU and MSVC toolchains are not interchangeable. On Unix check the C compiler and development headers. |
| `core_not_built` or the wrong binary runs | Build the release in core/target/release. A custom Cargo target directory may hide it. A legacy .build/p3-native/release binary takes precedence: test in a new extraction rather than overwriting another build. |
| `project: 6` instead of the alpha number | This is a compatibility field. Read `result.release` and `result.tag` from `bun --no-env-file run version`. If either is absent, verify the checkout and working directory. |
| Ray job unavailable | Build render04 separately. A working native worker does not imply a working ray backend. Choose raster for inspection if its representation is sufficient. |
| TypeScript cannot find a module | Make sure Bun installed the locked development dependencies too. Use the local TypeScript binary shown in setup, not a globally installed compiler. |
| Permission denied, EPERM, file publication failed | Use a writable local folder with normal file and hard-link support, not a redirected folder, junction, shared sync directory or an old read-only checkout. Request the minimum access necessary; do not disable protections. |

## Requests, edits and recovery

- **Invalid request or invalid JSON:** send exactly one UTF-8 object per line including a request ID. Leave out comments, extra keys and trailing commas. For shell quoting issues use the supplied JSONL file or stdin. Run `describe OP`, not `cli.ts OP`, to learn a non-shortcut operation.
- **Working copy required / session active:** create a fresh session for editing. To fork a saved project use `session_create` with `source`. Open a protected project for reading in a new process, not inside an active session.
- **Revision required or stale:** read `stats` or `session_status` again. Check that the last change really happened before resubmitting anything. Use the returned integer in the outer envelope, not inside args. A revision is not a request ID or journal index.
- **Token missing or candidate stale:** token handles belong to one live process. Recompile after a scene change, restart or eviction. Do not transfer an approval to a new proposal.
- **Expected unlocked procedural mesh:** `model_rebuild` is not a general mesh replacement. [Check the recipe and dependencies](api.md#rebuild-a-procedural-mesh). For a plain primitive use a normal object edit, or build a new procedural object under a different ID.
- **File exists, invalid path or session exists:** inspect projects and session_list. Resume a journal by its slug only if it is yours. Use a fresh name, not an absolute path, extension, device name, symlink or hard link. Do not delete a previous result to make room for a retry.
- **Result too large:** use find_objects, mesh_page or result_page. On a reply-limit error after an edit, inspect the actual session before retrying.
- **Interrupted worker:** start a fresh process. Resume a known journal, optionally pinning its last verified checksum. Check session_history and session_status before editing. If the head is damaged, preserve the directory and inspect known complete versions before using the explicit recover_version option. Never modify the journal manually or lower a project's schema marker.
- **Job exceeds a limit:** inspect compute_plan and estimate the whole task. Reduce dimensions or sample count for an affordable inspection. If still outside the operator's budget, stop. Do not divide the same job to evade a limit.

## Browser, validators and exports

- **Viewer will not open:** the CLI does not require it. Run the optional server with --headless and use its loopback URL with the current private token in the fragment. A restart invalidates the old token. Do not log the server startup line. An API-only server has no browser bundle.
- **Validator unavailable:** install the separate trusted module and set VELTRIS_VALIDATOR to its absolute index.js path for that shell. Use [the local GLB checker](setup.md#independent-glb-validation). A relative override is intentionally refused. A successful export without a validator is not a conformance pass.
- **GLB looks different:** inspect warnings, compare world transforms and material parameters, and confirm which animation channels the consumer supports. A valid GLB does not guarantee matching shaders, simulation or visual quality. Keep the native scene.
- **Missing video encoding:** confirm FFmpeg, ffprobe and the selected encoder locally. A successful image render does not prove video encoding support.

For an actionable bug report include the failing stage, a small original reproducer, operating system and architecture, tool versions and a redacted error. Remove private paths, session tokens, credentials, project content and personal information before sharing.
