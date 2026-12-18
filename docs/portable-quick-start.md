# Portable: one prompt to your first scene

**Detect the platform first.** The one-prompt portable route depends on the
machine the coding agent is running on:

| Detected platform | Route | Status |
| --- | --- | --- |
| Windows x64 | Installer `.exe` + portable ZIP | **Published** — public alpha prerelease `v0.1.0-alpha.1-p1rc1`, verified below |
| Ubuntu 24.04 x64 | Installer binary `veltris-install-0.1.0-alpha.2-linux-x64` + portable `.tar.gz` | **Candidate under verification — not published yet.** There is nothing to download or run for Linux today |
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

**Public alpha prerelease.** The portable Windows x64 build is published: [**Veltris Studio v0.1.0-alpha.1-p1rc1**](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/tag/v0.1.0-alpha.1-p1rc1). Download only from that release:

- [Installer — `veltris-install-0.1.0-alpha.1-p1rc1-windows-x64.exe`](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/download/v0.1.0-alpha.1-p1rc1/veltris-install-0.1.0-alpha.1-p1rc1-windows-x64.exe) (115,386,368 bytes, SHA-256 `48ac78e660555440ea478430868c2ee02e0ef33320d427117fa41f059b575919`)
- [Portable ZIP — `veltris-studio-0.1.0-alpha.1-p1rc1-windows-x64.zip`](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/download/v0.1.0-alpha.1-p1rc1/veltris-studio-0.1.0-alpha.1-p1rc1-windows-x64.zip) (60,751,718 bytes, SHA-256 `cb748d2f2d51625e6c6576eec569ccb66d195b575c97590249f86a8c6245fc25`)
- [`portable-release.json`](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/download/v0.1.0-alpha.1-p1rc1/portable-release.json) (719 bytes, SHA-256 `d155982e6a754a18ce40f3f89e3bc93a4c32fe5372dc7164abc5916637731f3c`)
- [`SHA256SUMS.txt`](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/download/v0.1.0-alpha.1-p1rc1/SHA256SUMS.txt)

The installer is **not code-signed**, so Windows SmartScreen may warn on first run. That warning is expected for an unsigned alpha build: do not disable SmartScreen or any other security protection, and only run the installer if its SHA-256 matches exactly. This is an early alpha with local CPU rendering. An independent install test of the published download passed on 18 December 2026 in an isolated Windows profile (redirected profile directories on the maintainer's machine, no development toolchain used); that is not a pristine clean-machine test, which remains unrun. Do not use invented assets or unrelated mirrors.

**Known issue:** the installer may leave `veltris-p1-*` temporary directories in `%TEMP%` after a successful install. Once no Veltris process is running, they can be deleted manually.

### Windows: for the coding agent

1. Confirm Windows x64 on a standard account and a writable local workspace. Use the official [repository](https://github.com/mohammadfarooqi140-ux/veltris-studio) and the [v0.1.0-alpha.1-p1rc1 prerelease](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/tag/v0.1.0-alpha.1-p1rc1) only. Consult the `windows-x64` target in the [machine entry](portable-quick-start.json). Download the exact installer, ZIP, `portable-release.json` and `SHA256SUMS.txt` linked above; do not infer a download URL from a filename or use a mirror.
2. Before invoking the executable, verify the local files against the sizes and SHA-256 hashes above and in `SHA256SUMS.txt` (installer 115,386,368 bytes, `48ac78e660555440ea478430868c2ee02e0ef33320d427117fa41f059b575919`; ZIP 60,751,718 bytes, `cb748d2f2d51625e6c6576eec569ccb66d195b575c97590249f86a8c6245fc25`; `portable-release.json` 719 bytes, `d155982e6a754a18ce40f3f89e3bc93a4c32fe5372dc7164abc5916637731f3c`). Stop if any hash differs. Review the [installer source](../tools/install-portable.ts) and [build recipe](portable-build.md), then install with normal host consent. The installer independently verifies the matching ZIP against the trusted record: product, Windows x64 target, version, filename, size, SHA-256 and internal manifest. These checks establish agreement with trusted release metadata, not publisher identity; metadata served from the same origin shares that origin's trust boundary. No signature is claimed.
3. In the directory containing the verified downloaded files, run the native bootstrap. Replace both directory placeholders with user-writable paths, or omit those overrides to use the defaults:

~~~powershell
& ".\veltris-install-0.1.0-alpha.1-p1rc1-windows-x64.exe" --record ".\portable-release.json" --archive ".\veltris-studio-0.1.0-alpha.1-p1rc1-windows-x64.zip" --install-root "<writable-per-user-app-folder>" --output "<new-scene-folder>"
~~~

Pass `--profile cpu` for an explicit CPU preference. Source build is the separate [developer route](setup.md), not a fallback for a failed portable install.

4. Require a successful exit and parse the JSON output rather than scraping console text. Open the actual PNG and inspect the editable native project and GLB from the reported result. Display the PNG directly when private attachment is supported and approved; otherwise give direct paths under the return directory. Report the verified profile or warning, and offer the named edit. Do not claim that viewing a structural GLB proves matching appearance in other viewers.
5. Reuse the verified installation and choose another new output directory on repeat. Do not overwrite the first project. For a follow-up on a copy, run the installed launcher with:

~~~powershell
& "<installed-version-folder>\veltris.cmd" edit --project "<saved-scene.veltris.json>" --output "<new-edit-folder>" --profile cpu
~~~

The test edit sets `lantern-isle-roof` to slate blue and moves `lantern-isle-tree-west` left. `veltris.cmd first --output "<new-scene-folder>" [--seed <integer>] [--profile auto|cpu]` creates a fresh deterministic scene; `veltris.cmd version` probes the package. Stable outputs are `Lantern Isle.veltris.json`, `Lantern Isle.png`, `Lantern Isle.glb` and `receipt.json`. The PNG combines the saved scene's native render with a procedural dusk backdrop. The agent selects a supported recipe; the engine does not interpret arbitrary natural language or call a model service.

## Ubuntu 24.04 x64 (candidate — not published)

**Candidate `0.1.0-alpha.2` is under verification and is not published.**
There are no Linux download URLs, sizes or SHA-256 hashes yet — the
`linux-x64` target in [`portable-quick-start.json`](portable-quick-start.json)
carries `null` placeholders with an unpublished/pending status for exactly
that reason. Until that status flips to published with real hashes filled
in:

- **Stop.** Tell the visitor the Ubuntu 24.04 x64 portable build is a
  candidate under verification, not yet downloadable, and that the
  published one-prompt route today is Windows x64.
- Do not download, build or run any Linux installer or archive that claims
  to be this candidate, do not guess a release URL from the filenames
  below, and do not fall back to building from source unless the visitor
  separately and explicitly asks for the source route.

When `0.1.0-alpha.2` is published, this section becomes the Linux route
without restructuring: the release will carry exactly these assets, linked
from the official release only, with sizes and SHA-256 hashes recorded in
the trusted release record and `SHA256SUMS.txt`:

- Installer binary — `veltris-install-0.1.0-alpha.2-linux-x64`
- Portable archive — `veltris-studio-0.1.0-alpha.2-linux-x64.tar.gz`
- `portable-release.json` (trusted release record)
- `SHA256SUMS.txt`

### Ubuntu: for the coding agent (once published)

1. Confirm Ubuntu 24.04 x64, a standard (non-root) account and a writable
   local workspace. Consult the `linux-x64` target in the
   [machine entry](portable-quick-start.json) and proceed **only** if its
   status is published and every asset URL, size and SHA-256 is non-null.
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
chmod +x ./veltris-install-0.1.0-alpha.2-linux-x64
./veltris-install-0.1.0-alpha.2-linux-x64 --record ./portable-release.json --archive ./veltris-studio-0.1.0-alpha.2-linux-x64.tar.gz --install-root "<writable-per-user-app-folder>" --output "<new-scene-folder>"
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

## Unsupported platforms

macOS (Intel or Apple silicon), Windows ARM, Linux ARM, other Linux
distributions or releases, and 32-bit systems have **no portable route**.
If platform detection lands here, stop and report, in plain words:

1. the detected operating system and architecture;
2. that the published portable route is Windows x64, with an Ubuntu 24.04
   x64 candidate under verification and not yet published; and
3. the actionable options: run the same prompt on a Windows x64 machine
   today, wait for the Ubuntu 24.04 x64 candidate to be published, or —
   only if the visitor explicitly asks for it as a separate request — use
   the [source-build developer route](setup.md).

Do **not** silently fall back to building from source, do not download a
build for a different platform hoping it runs, and do not use an unverified
mirror. An unsupported platform is a stop, not a detour.

### Restricted machines

If the platform is unsupported, the release record, bootstrap or archive cannot be verified, or permissions block a safe install, stop and state the specific prerequisite. Do not route around consent, use an unverified mirror or silently build from source. On Windows, a separately reviewed PowerShell source alternative is only for hosts whose existing execution policy already permits it; never change policy, pipe downloads into a shell or use the source alternative to elide an explicit host refusal. This page claims no portable support beyond Windows x64 (published) and Ubuntu 24.04 x64 (candidate, unpublished).
