# Portable: one prompt to your first scene

**Detect the platform first.** The one-prompt portable route depends on the
machine the coding agent is running on:

| Detected platform | Route | Status |
| --- | --- | --- |
| Windows x64 | Installer `.exe` + portable ZIP | **Published** — public alpha prerelease `v0.1.0-alpha.3`, verified below |
| Ubuntu 24.04 x64 | Installer binary `veltris-install-0.1.0-alpha.3-linux-x64` + portable `.tar.gz` | **Published** — public alpha prerelease `v0.1.0-alpha.3`, verified below |
| macOS (any architecture), Windows ARM, Linux ARM, or any other platform | None | **Stop.** See [Unsupported platforms](#unsupported-platforms) |

Do not guess the platform from the prompt. Detect the operating system and
architecture on the machine itself, then follow only the matching section.
The machine-readable version of this page, including per-target status, is
[`portable-quick-start.json`](portable-quick-start.json) (schema 2, `targets`
map).

The visitor prompt is the same on every platform:

~~~text
Install Veltris Studio locally from the official repository https://github.com/mohammadfarooqi140-ux/veltris-studio using its verified portable quick start. Make my first editable 3D scene: a floating island with a cottage, trees and a stone path. Show me the render and hand back the native project and GLB. Verify the files reopen and leave my existing work intact.
~~~

On either supported platform the portable route needs **no `sudo` or
elevation and no preinstalled toolchain** — no Git, Bun, Node, Rust,
compiler, SDK or Blender. The package bundles its local runtime and native
worker, installs under a user-writable folder, makes no global PATH changes,
and after local acquisition the example needs no server or account. On both
platforms, **verify the SHA-256 and size of every downloaded file against the
trusted release record before executing anything**, and stop if any value
differs or is missing.

## Windows x64 (published)

**Public alpha prerelease.** The portable Windows x64 build is published: [**Veltris Studio v0.1.0-alpha.3**](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/tag/v0.1.0-alpha.3). Download only from that release:

- [Installer — `veltris-install-0.1.0-alpha.3-windows-x64.exe`](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/download/v0.1.0-alpha.3/veltris-install-0.1.0-alpha.3-windows-x64.exe) (115,398,656 bytes, SHA-256 `57cfe9c1cea0d8d1b459f0e2bcf18d1d2cbf2fe551bbb9b3e80c02accfba12b1`)
- [Portable ZIP — `veltris-studio-0.1.0-alpha.3-windows-x64.zip`](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/download/v0.1.0-alpha.3/veltris-studio-0.1.0-alpha.3-windows-x64.zip) (60,952,898 bytes, SHA-256 `3130da581ecdaab0d67e2f9616f06fcb0fa0ef34abcfc9acec4ab13059d24ac5`)
- [`portable-release.json`](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/download/v0.1.0-alpha.3/portable-release.json) (1,399 bytes, SHA-256 `f2b71ca12aaf977904e2453ea04a99310b534c5b321be2d32adc14e018a5ab87`)
- [`SHA256SUMS.txt`](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/download/v0.1.0-alpha.3/SHA256SUMS.txt)

The installer is **not code-signed**, so Windows SmartScreen may warn on first run. That warning is expected for an unsigned alpha build: do not disable SmartScreen or any other security protection, and only run the installer if its SHA-256 matches exactly. This is an early alpha with local CPU rendering. Offline acceptance of the alpha.3 Windows package passed in an isolated Windows profile (install, first scene, edit, MCP 84 tools, genuine Codex MCP workflow); that is not a pristine clean-machine test, which remains unrun. (Earlier isolated-profile tests covered the alpha.2 and alpha.1-p1rc1 downloads; they are not alpha.3 evidence.) Do not use invented assets or unrelated mirrors.


### Windows: for the coding agent

1. Confirm Windows x64 on a standard account and a writable local workspace. Use the official [repository](https://github.com/mohammadfarooqi140-ux/veltris-studio) and the [v0.1.0-alpha.3 prerelease](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/tag/v0.1.0-alpha.3) only. Consult the `windows-x64` target in the [machine entry](portable-quick-start.json). Download the exact installer, ZIP, `portable-release.json` and `SHA256SUMS.txt` linked above; do not infer a download URL from a filename or use a mirror.
2. Before invoking the executable, verify the local files against the sizes and SHA-256 hashes above and in `SHA256SUMS.txt` (installer 115,398,656 bytes, `57cfe9c1cea0d8d1b459f0e2bcf18d1d2cbf2fe551bbb9b3e80c02accfba12b1`; ZIP 60,952,898 bytes, `3130da581ecdaab0d67e2f9616f06fcb0fa0ef34abcfc9acec4ab13059d24ac5`; `portable-release.json` 1,399 bytes, `f2b71ca12aaf977904e2453ea04a99310b534c5b321be2d32adc14e018a5ab87`). Stop if any hash differs. Review the [installer source](../tools/install-portable.ts) and [build recipe](portable-build.md), then install with normal host consent. The installer independently verifies the matching ZIP against the trusted record: product, Windows x64 target, version, filename, size, SHA-256 and internal manifest. These checks establish agreement with trusted release metadata, not publisher identity; metadata served from the same origin shares that origin's trust boundary. No signature is claimed.
3. In the directory containing the verified downloaded files, run the native bootstrap. Replace both directory placeholders with user-writable paths, or omit those overrides to use the defaults:

~~~powershell
& ".\veltris-install-0.1.0-alpha.3-windows-x64.exe" --record ".\portable-release.json" --archive ".\veltris-studio-0.1.0-alpha.3-windows-x64.zip" --install-root "<writable-per-user-app-folder>" --output "<new-scene-folder>"
~~~

Pass `--profile cpu` for an explicit CPU preference. Source build is the separate [developer route](setup.md), not a fallback for a failed portable install.

4. Require a successful exit and parse the JSON output rather than scraping console text. Open the actual PNG and inspect the editable native project and GLB from the reported result. Display the PNG directly when private attachment is supported and approved; otherwise give direct paths under the return directory. Report the verified profile or warning, and offer the named edit. Do not claim that viewing a structural GLB proves matching appearance in other viewers.
5. Reuse the verified installation and choose another new output directory on repeat. Do not overwrite the first project. For a follow-up on a copy, run the installed launcher with:

~~~powershell
& "<installed-version-folder>\veltris.cmd" edit --project "<saved-scene.veltris.json>" --output "<new-edit-folder>" --profile cpu
~~~

The test edit sets `lantern-isle-roof` to slate blue and moves `lantern-isle-tree-west` left. `veltris.cmd first --output "<new-scene-folder>" [--seed <integer>] [--profile auto|cpu]` creates a fresh deterministic scene; `veltris.cmd version` probes the package. Stable outputs are `Lantern Isle.veltris.json`, `Lantern Isle.png`, `Lantern Isle.glb` and `receipt.json`. The PNG combines the saved scene's native render with a procedural dusk backdrop. The agent selects a supported recipe; the engine does not interpret arbitrary natural language or call a model service.

## Ubuntu 24.04 x64 (published)

**Public alpha prerelease.** The portable Ubuntu 24.04 x64 build is published: [**Veltris Studio v0.1.0-alpha.3**](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/tag/v0.1.0-alpha.3). Download only from that release:

- [Installer — `veltris-install-0.1.0-alpha.3-linux-x64`](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/download/v0.1.0-alpha.3/veltris-install-0.1.0-alpha.3-linux-x64) (109,238,448 bytes, SHA-256 `89d9f61683f9c1a4a0a2fc916f6eb02ff69d9a6a01e078ba7fef7c8e9651b7e6`)
- [Portable tar.gz — `veltris-studio-0.1.0-alpha.3-linux-x64.tar.gz`](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/download/v0.1.0-alpha.3/veltris-studio-0.1.0-alpha.3-linux-x64.tar.gz) (53,104,096 bytes, SHA-256 `a5c7d747dd912c8690a26a7dc3f2e8ee436b66614a31e195c74845cda30c0720`)
- [`portable-release.json`](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/download/v0.1.0-alpha.3/portable-release.json) (1,399 bytes, SHA-256 `f2b71ca12aaf977904e2453ea04a99310b534c5b321be2d32adc14e018a5ab87`)
- [`SHA256SUMS.txt`](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/download/v0.1.0-alpha.3/SHA256SUMS.txt)

The installer is unsigned. No `sudo` and no toolchain are needed. Ubuntu 22.04, other distributions, ARM and macOS are not claimed.

### Ubuntu: for the coding agent

1. Confirm Ubuntu 24.04 x64, a standard (non-root) account and a writable
   local workspace. Consult the `linux-x64` target in the
   [machine entry](portable-quick-start.json).
   Download the exact installer binary, `.tar.gz`, `portable-release.json`
   and `SHA256SUMS.txt` from the official release; do not infer a download
   URL from a filename or use a mirror.
2. **Before executing anything** — including before marking the installer
   executable — verify the size and SHA-256 of the installer binary, the
   archive and `portable-release.json` against the trusted release record
   and `SHA256SUMS.txt`. Stop if any value differs or is missing. The
   installer independently verifies the matching archive against the
   trusted record: product, Linux x64 target, version, filename, size,
   SHA-256 and internal manifest. These checks establish agreement with
   trusted release metadata, not publisher identity; metadata served from
   the same origin shares that origin's trust boundary. No signature is
   claimed.
3. In the directory containing the verified downloaded files, run the
   native bootstrap as your normal user — **no `sudo`, no toolchain**:

~~~sh
chmod +x ./veltris-install-0.1.0-alpha.3-linux-x64
./veltris-install-0.1.0-alpha.3-linux-x64 --record ./portable-release.json --archive ./veltris-studio-0.1.0-alpha.3-linux-x64.tar.gz --install-root "<writable-per-user-app-folder>" --output "<new-scene-folder>"
~~~

Replace both directory placeholders with user-writable paths, or omit those
overrides to use the defaults. Pass `--profile cpu` for an explicit CPU
preference.

4. Require a successful exit and parse the JSON output rather than scraping
   console text. Open the actual PNG and inspect the editable native
   project and GLB from the reported result, exactly as in the Windows
   steps 4–5: display the PNG directly when private attachment is
   supported and approved, otherwise give direct paths; report the
   verified profile or warning; offer the named edit. Stable outputs are
   `Lantern Isle.veltris.json`, `Lantern Isle.png`, `Lantern Isle.glb` and
   `receipt.json`.
5. Reuse the verified installation and choose another new output directory
   on repeat; do not overwrite the first project. For a follow-up on a
   copy, run the installed launcher (`<installed-version-folder>/veltris`)
   with `edit --project "<saved-scene.veltris.json>" --output
   "<new-edit-folder>" --profile cpu`; `first --output
   "<new-scene-folder>" [--seed <integer>] [--profile auto|cpu]` creates a
   fresh deterministic scene and `version` probes the package. The test
   edit sets `lantern-isle-roof` to slate blue and moves
   `lantern-isle-tree-west` left.

## After installing: the MCP server (alpha.3)

Alpha.3 includes the MCP server and geometry tools. The installer's JSON
receipt prints the exact `installPath`; the launcher is
`<installPath>\veltris.cmd` (Windows) or `<installPath>/veltris`
(Ubuntu), and `<launcher> mcp --workspace <folder>` starts the stdio MCP
server (84 tools; `tools/list` paginates at 50). The path changes on
upgrade, so update MCP client configs after installing a new version.
Client snippets: [mcp-clients.md](mcp-clients.md). Verified with a
genuine Codex session; Claude Code / Cursor snippets are format-checked
only.

## Unsupported platforms

macOS (Intel or Apple silicon), Windows ARM, Linux ARM, other Linux
distributions or releases, and 32-bit systems have **no portable route**.
If platform detection lands here, stop and report, in plain words:

1. the detected operating system and architecture;
2. that the published portable routes are Windows x64 and Ubuntu 24.04 x64
   (v0.1.0-alpha.3); and
3. the actionable options: run the same prompt on a Windows x64 or
   Ubuntu 24.04 x64 machine, or —
   only if the visitor explicitly asks for it as a separate request — use
   the [source-build developer route](setup.md).

Do **not** silently fall back to building from source, do not download a
build for a different platform hoping it runs, and do not use an unverified
mirror. An unsupported platform is a stop, not a detour.

### Restricted machines

If the platform is unsupported, the release record, bootstrap or archive cannot be verified, or permissions block a safe install, stop and state the specific prerequisite. Do not route around consent, use an unverified mirror or silently build from source. On Windows, a separately reviewed PowerShell source alternative is only for hosts whose existing execution policy already permits it; never change policy, pipe downloads into a shell or use the source alternative to elide an explicit host refusal. This page claims no portable support beyond Windows x64 and Ubuntu 24.04 x64 (both published in v0.1.0-alpha.3).
