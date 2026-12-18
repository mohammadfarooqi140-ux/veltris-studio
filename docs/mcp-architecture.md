# Veltris Studio MCP architecture

The MCP (Model Context Protocol) server exposes the headless engine to AI
coding agents over **stdio**: newline-delimited JSON-RPC 2.0, no network
listener, no shell, no eval. Stdout carries protocol messages exclusively;
every log line goes to stderr.

```sh
veltris mcp [--workspace <directory>]          # portable install
bun --no-env-file run mcp -- --workspace <dir> # source checkout
```

The workspace (default: current directory) is the only tree tools may
touch. It holds `projects/`, `exports/` and session journals. On the
portable route the workspace must sit outside the install directory, and
the bundled native worker is staged into `<workspace>/bin` once,
hash-verified, never overwriting a differing file.

Host configuration example (any MCP host that launches a stdio server):

```json
{
  "mcpServers": {
    "veltris-studio": {
      "command": "veltris",
      "args": ["mcp", "--workspace", "/path/to/project-workspace"]
    }
  }
}
```

## Protocol: dual-era, zero dependencies

The server speaks both MCP lifecycles on one connection (one era per
connection; mixing is an Invalid Request error):

| Era | Revisions | Opening |
| --- | --- | --- |
| Modern (stateless) | `2026-07-28` | No handshake. Every request carries `params._meta["io.modelcontextprotocol/protocolVersion"]` and `["io.modelcontextprotocol/clientCapabilities"]`. `server/discover` lists supported versions, capabilities and identity. Results carry `resultType: "complete"`, `_meta` server info, and `ttlMs`/`cacheScope` hints on cacheable lists. |
| Legacy (handshake) | `2025-11-25`, `2025-06-18`, `2025-03-26`, `2024-11-05` | `initialize` → `notifications/initialized` → operation. The requested version is echoed when supported, otherwise the latest legacy revision is counter-offered (including when `initialize` asks for `2026-07-28`). |

Version-gated fields follow the revision that introduced them:
`structuredContent`/`outputSchema`/titles from `2025-06-18`, tool
annotations from `2025-03-26`. A `2024-11-05` client still receives the
same results as JSON text content.

**Why no official SDK?** `@modelcontextprotocol/sdk` v1 (MIT) declares 17
direct and ~97 resolved dependencies (Express, Hono, OAuth, …) and the v2
packages (Apache-2.0 since 2.3.0) still pull transport machinery this
server must never expose; the portable package would grow and its attack
surface with it. The stdio protocol surface used here is small and is
implemented directly in `headless/mcp/` with **zero runtime dependencies**,
covered by genuine client-handshake protocol tests
(`headless/mcp/mcp.test.ts`, client harness in
`headless/mcp/client-harness.ts`). Revisit if HTTP transport or OAuth ever
becomes a requirement.

### Methods

`server/discover` (modern), `initialize` (legacy), `ping`, `tools/list`,
`tools/call`, `resources/list`, `resources/templates/list`,
`resources/read`. Notifications: `notifications/initialized`,
`notifications/cancelled`. Prompts, sampling, elicitation, logging and
subscriptions are **not advertised** and answer Method Not Found; nothing
is advertised that does not work. List methods paginate with opaque
cursors (page size 50).

### Errors

Protocol errors are JSON-RPC errors; tool-execution errors return inside a
normal result with `isError: true` and a JSON text block
`{"error": {"code", "message", "data?"}}` so the calling model can correct
itself.

| Situation | Answer |
| --- | --- |
| Malformed JSON / non-UTF8 line | `-32700` Parse error, `id: null`; connection survives |
| Batch array, bad id, request before `initialize`, mixed eras | `-32600` Invalid Request |
| Unknown method | `-32601` Method Not Found |
| Unknown tool, bad cursor, missing modern `_meta`, resource miss (modern) | `-32602` Invalid Params |
| Resource miss (legacy ≤ `2025-11-25`) | `-32002` Resource Not Found |
| Unsupported modern protocol version | `-32022` with `data.supported` / `data.requested` |
| Invalid tool argument values | `isError` result, code `invalid_arguments`, with `data.problems` |
| Engine failure | `isError` result carrying the engine's own code (e.g. `revision_conflict`, `exists`, `session_active`) |
| Tool timeout | `isError` result, code `timeout` |
| Internal fault | `-32603` (details logged to stderr only) |

### Progress, cancellation, timeouts, limits

- A client `progressToken` in `params._meta` enables
  `notifications/progress`; handlers emit through `ctx.progress(...)` and
  the server enforces strictly increasing progress.
- `notifications/cancelled` aborts the handler's `ctx.signal`; a cancelled
  request receives **no response**, per spec. Requests dispatch
  concurrently so cancellation and `ping` are never stuck behind a long
  tool call, but tool executions serialize through a FIFO queue (one
  engine scene, one revision counter), capped at 16 queued calls.
- Per-tool timeout: default 300 s, tool-declared `timeoutMs` clamped to a
  1 800 s ceiling. On timeout/cancel the queue is held until the handler
  settles (30 s grace) so a late engine completion cannot race the next
  tool's revision reads. A timed-out engine operation may still complete;
  check `project.inspect` before retrying a write.
- Message cap 8 MiB in, 16 MiB out; oversized lines are refused without
  consuming the following message. Shutdown: stdin EOF (or SIGINT/SIGTERM)
  aborts in-flight work, waits a bounded grace, exits 0 on EOF.

### Security model

- Workspace-restricted file access only (`headless/mcp/workspace.ts`):
  relative paths, `..`/absolute/drive-letter rejection, symlink rejection
  at every path component, regular single-link files, bounded reads.
  Project names are basenames validated by the engine's own `Store`.
- No shell, eval, subprocess, network or environment access is reachable
  from any tool argument. Tool arguments are schema-validated before the
  handler runs; unknown properties are rejected.
- Receipts use workspace-relative paths and SHA-256 hashes, never absolute
  host paths.

## Core tools

| Tool | Engine backing | Notes |
| --- | --- | --- |
| `engine.capabilities` | `version` + `capabilities` | Release, native core, MCP versions, paged operation registry |
| `project.create` | `session_create` | Durable authoring session; `source` forks a saved project. One session per server process |
| `project.open` | `open_project` + `stats` | Read-only load; unavailable while a session is active |
| `project.save` | `save_project` | New file only, never overwrites; revision-pinned |
| `project.inspect` | `stats`/`session_status`, or file summary | `name` summarizes a saved file without loading it |
| `project.list-objects` | `find_objects` | Paged hierarchy/kind/transform listing |
| `project.validate` | `validate_scene` | Native validation report |
| `project.list` | `projects` | Saved projects, newest first |

Resources: `veltris://engine/capabilities` (JSON operation registry) and
`veltris://projects/{name}` for every saved project
(`application/json`), plus the matching resource template.

## Integrated tool layers

`mcp/server.ts` is the shipped entry point. It wires three layers onto
**one shared Engine** through the `extraTools` contract below: the 8 core
tools above, 71 scene tools (`mcp/scene-tools.ts` registry of 77 minus 6
exact duplicates of core tools/protocol — see `mcp/scene-adapter.ts`), and
5 geometry tools (`mcp/geometry-tools.ts` over `meshrepair/` +
`optimise/`). Total advertised: **84**. The full reference is
[mcp.md](mcp.md).

## Registering more tools

Tools plug into the registry; the server derives `tools/list`, argument
validation, timeouts, progress/cancellation and error shaping from the
registration. Registration is fail-fast at startup: duplicate names,
malformed schemas or missing handlers throw immediately, so `tools/list`
can never advertise a tool that cannot run.

```ts
import {createVeltrisMcpServer, serveStdio, McpToolError} from './headless/mcp/index';

const app = createVeltrisMcpServer({
  workspaceRoot,
  extraTools: [{
    name: 'scene.create-primitive',           // [A-Za-z0-9_.-]{1,128}, namespaced
    title: 'Create primitive',
    description: 'Add an editable primitive to the active session scene.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['id', 'primitive'],
      properties: {
        id: {type: 'string', minLength: 1, maxLength: 180},
        primitive: {type: 'string', enum: ['box', 'sphere', 'cylinder']},
        position: {type: 'array', items: {type: 'number'}, minItems: 3, maxItems: 3},
      },
    },
    outputSchema: {                            // optional; then structuredContent is required
      type: 'object', additionalProperties: true,
      properties: {revision: {type: 'integer'}}, required: ['revision'],
    },
    annotations: {readOnlyHint: false, destructiveHint: false, openWorldHint: false},
    timeoutMs: 60_000,                         // optional, clamped to the server ceiling
    async handler(args, ctx) {
      // ctx.engine: serialized engine gateway; failures throw McpToolError
      //   with the engine's error code. Pin edits to a fresh revision.
      // ctx.workspace: workspace-restricted file access (never hand-build paths).
      // ctx.signal: abort on cancel/timeout/shutdown — honour it in loops.
      // ctx.progress({progress, total, message}); ctx.log(level, message) -> stderr.
      const revision = await ctx.engine.revision();
      return ctx.engine.run('create_primitive', {...args}, revision) as Promise<Record<string, unknown>>;
    },
  }],
  extraResources: [/* McpResourceProvider: list(), templates?(), read(uri, ctx) -> contents | null */],
});
await serveStdio(app.server);
await app.close();
```

Contract rules for new tools:

1. **Return** a plain JSON object (becomes `structuredContent` + JSON text)
   or a full `ToolResult` with content blocks (e.g. `{type: 'image', data:
   base64Png, mimeType: 'image/png'}` for renders). If `outputSchema` is
   declared, `structuredContent` must conform; the server verifies and
   fails the call loudly on violation.
2. **Throw `McpToolError(code, message, data?)`** for failures the model
   can act on. Never throw protocol errors for bad input values; argument
   schema validation already ran before your handler.
3. **Names** are namespaced (`scene.*`, `render.*`, `export.*`, …) and
   unique across all agents; coordinate the namespace in the alpha plan.
4. **State**: `app.state` exposes the core project state
   (`none | session | open`, session/project names). Edit tools should
   require `state.mode === 'session'` and say so in their error.
5. **Files** only through `ctx.workspace` or engine operations. Outputs
   are new files with receipts (relative path, bytes, SHA-256); never
   overwrite, never accept caller-supplied paths.
6. **Long work** reports progress and checks `ctx.signal.aborted` between
   stages. Declare a realistic `timeoutMs`.
7. **Tests**: add protocol-level cases beside `headless/mcp/mcp.test.ts`
   using the in-process `app.server.handle(...)` or the subprocess
   `McpStdioClient` harness. Every advertised tool needs a passing
   end-to-end call in tests.

Packaging note: `headless/mcp/`, `mcp/`, `meshrepair/` and `optimise/`
(non-test, excluding demo/showcase/evidence runners) are portable payload
roots in `tools/build-portable.ts`, and the launcher entry
`tools/portable-first.ts` routes `veltris mcp` to `mcp/server.ts` — but
the payload is built from **tracked** files, so new MCP files must be
committed before a portable build will include them.
