# Use Veltris Studio from your coding agent (MCP)

Veltris Studio ships a local MCP (Model Context Protocol) server over stdio.
Your agent starts it as a subprocess; nothing listens on a port and no account
or network access is involved. The command is your installed launcher:

- Windows x64: `C:\path\to\veltris-studio\veltris.cmd mcp --workspace C:\path\to\project`
- Ubuntu 24.04 x64: `/path/to/veltris-studio/veltris mcp --workspace /path/to/project`

`--workspace` is the folder Veltris may read/write projects in. Keep it
outside the install folder. Replace the paths below with your real ones.

## From the portable installer to a launcher path

The portable installer is a separate binary from the launcher. Its flags
(`--help` prints the same list as JSON):

```sh
veltris-install-<version>-linux-x64 \
  --record "$PWD/portable-release.json" \
  [--archive "$PWD/veltris-studio-<version>-linux-x64.tar.gz"] \
  [--install-root <absolute-per-user-app-folder>] \
  [--output <absolute-new-first-scene-folder> | --skip-first] \
  [--profile auto|cpu]
```

Paths must be absolute (relative paths are rejected); `"$PWD/…"` above is
the shell expanding to an absolute path.

- `--record` (required): the trusted release record JSON; the archive's
  size and SHA-256 are verified against it before anything runs.
- `--archive`: a local archive file to install from instead of downloading
  the record's URL (offline / pre-downloaded route).
- `--install-root`: where versions live. Default on Linux:
  `${XDG_DATA_HOME:-~/.local/share}/veltris-studio`; on Windows:
  `%LOCALAPPDATA%\Veltris Studio`. Per-user, no sudo/elevation.
- `--output`: folder for the first-scene project created after install
  (must be new; existing projects are never overwritten).
- `--skip-first`: install and health-check only, no first scene. Use this
  when you only want the MCP server.
- `--profile`: compute profile for the first scene (`auto` default).

The install lands in a versioned, hash-suffixed folder —
`<install-root>/versions/<version>-<first-24-hex-of-archive-sha256>/` —
and there is **no stable symlink or `current` pointer**. The installer's
JSON receipt prints the exact `installPath`; the launcher for the MCP
snippets below is `<installPath>/veltris` (Linux) or
`<installPath>\veltris.cmd` (Windows). Copy that path from the receipt —
do not guess the hash suffix. Because the path changes on every upgrade,
update your MCP client config after installing a new version (a stale
path is the most common "server won't start" cause), or keep your own
symlink/shortcut pointing at the current `installPath` and reference that
stable path in the client config.
Veltris never edits these config files for you; paste the snippet yourself.
(A future `veltris mcp-config` printer is designed but not in this build.)
The server advertises **84 tools** (core project lifecycle, scene editing,
and geometry diagnose/repair/optimise/LOD/collision — see
[mcp.md](mcp.md)); `tools/list` paginates at 50, so clients must follow
`nextCursor`. Builds without the `mcp/` module (alpha.2 and earlier)
answer `veltris mcp` with a structured `mcp_not_in_build` error instead of
starting a server. Verified with a genuine Codex MCP session against
the installed Windows alpha.3 build (all 84 tools discovered;
create/resize/inspect/save/render workflow). The Claude Code and Cursor
snippets below are format-checked only; no live session with those
clients has been run yet.

## Codex

Personal: `~/.codex/config.toml`. Project: `.codex/config.toml` (loaded only
in trusted projects).

```toml
[mcp_servers.veltris]
command = "/path/to/veltris-studio/veltris"
args = ["mcp", "--workspace", "/path/to/project"]
```

Windows: `command = "C:\\path\\to\\veltris-studio\\veltris.cmd"`.
Or: `codex mcp add veltris -- /path/to/veltris-studio/veltris mcp --workspace /path/to/project`

## Claude Code

Project: `.mcp.json` in the repo root. Personal scope lives in
`~/.claude.json` (use the CLI rather than editing it by hand).

```json
{
  "mcpServers": {
    "veltris": {
      "type": "stdio",
      "command": "/path/to/veltris-studio/veltris",
      "args": ["mcp", "--workspace", "/path/to/project"]
    }
  }
}
```

Or: `claude mcp add --transport stdio veltris -- /path/to/veltris-studio/veltris mcp --workspace /path/to/project`
(add `--scope project` to write `.mcp.json` for the team).

## Cursor

Project: `.cursor/mcp.json`. Personal: `~/.cursor/mcp.json`. Same JSON shape
as Claude Code above (`mcpServers` → `veltris` → `command`/`args`); Cursor
resolves `${workspaceFolder}` and `${env:NAME}` if you prefer relative paths.

## Check it loaded

Ask the agent to list Veltris tools, or run the handshake yourself:
pipe an `initialize` + `tools/list` JSON-RPC pair into the command above —
stdout must contain only JSON-RPC lines. Troubleshooting: wrong launcher
path (most common), workspace inside the install folder (refused), or a
stale entry from an older install — update the path, restart the client.
