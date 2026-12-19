# Portable: one prompt to your first scene

**Detect the platform first.** The one-prompt portable route depends on the
machine the coding agent is running on:

| Detected platform | Route | Status |
| --- | --- | --- |
| Windows x64 | Installer `.exe` + portable ZIP | **Published** — public alpha prerelease `v0.1.0-alpha.2`, verified below |
| Ubuntu 24.04 x64 | Installer binary `veltris-install-0.1.0-alpha.2-linux-x64` + portable `.tar.gz` | **Published** — public alpha prerelease `v0.1.0-alpha.2`, verified below |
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

**Public alpha prerelease.** The portable Windows x64 build is published: [**Veltris Studio v0.1.0-alpha.2**](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/tag/v0.1.0-alpha.2). Download only from that release:

- [Installer — `veltris-install-0.1.0-alpha.2-windows-x64.exe`](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/download/v0.1.0-alpha.2/veltris-install-0.1.0-alpha.2-windows-x64.exe) (115,398,656 bytes, SHA-256 `e28ae5d23d7bcc02ea5251055a2b645aa24d136dd15eba9726f6a290ab17f828`)
- [Portable ZIP — `veltris-studio-0.1.0-alpha.2-windows-x64.zip`](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/download/v0.1.0-alpha.2/veltris-studio-0.1.0-alpha.2-windows-x64.zip) (60,754,312 bytes, SHA-256 `da6afd9af0376b66326020ed42ff8910d2b87e3ef858d09463ce603389ebef30`)
- [`portable-release.json`](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/download/v0.1.0-alpha.2/portable-release.json) (1,399 bytes, SHA-256 `06247349f0a4e067b6e388f93d8e8ee4e892036725437c159497a4e8f6373b74`)
- [`SHA256SUMS.txt`](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/download/v0.1.0-alpha.2/SHA256SUMS.txt)

The installer is **not code-signed**, so Windows SmartScreen may warn on first run. That warning is expected for an unsigned alpha build: do not disable SmartScreen or any other security protection, and only run the installer if its SHA-256 matches exactly. This is an early alpha with local CPU rendering. Public-download acceptance of these alpha.2 assets passed on 18 December 2026 in an isolated Windows profile (first scene, edit and warm reuse, zero temporary leftovers); that is not a pristine clean-machine test, which remains unrun. (An earlier isolated-profile test covered the alpha.1-p1rc1 download; it is not alpha.2 evidence.) Do not use invented assets or unrelated mirrors.


### Windows: for the coding agent

1. Confirm Windows x64 on a standard account and a writable local workspace. Use the official [repository](https://github.com/mohammadfarooqi140-ux/veltris-studio) and the [v0.1.0-alpha.2 prerelease](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/tag/v0.1.0-alpha.2) only. Consult the `windows-x64` target in the [machine entry](portable-quick-start.json). Download the exact installer, ZIP, `portable-release.json` and `SHA256SUMS.txt` linked above; do not infer a download URL from a filename or use a mirror.
2. Before invoking the executable, verify the local files against the sizes and SHA-256 hashes above and in `SHA256SUMS.txt` (installer 115,398,656 bytes, `e28ae5d23d7bcc02ea5251055a2b645aa24d136dd15eba9726f6a290ab17f828`; ZIP 60,754,312 bytes, `da6afd9af0376b66326020ed42ff8910d2b87e3ef858d09463ce603389ebef30`; `portable-release.json` 1,399 bytes, `06247349f0a4e067b6e388f93d8e8ee4e892036725437c159497a4e8f6373b74`). Stop if any hash differs. Review the [installer source](../tools/install-portable.ts) and [build recipe](portable-build.md), then install with normal host consent. The installer independently verifies the matching ZIP against the trusted record: product, Windows x64 target, version, filename, size, SHA-256 and internal manifest. These checks establish agreement with trusted release metadata, not publisher identity; metadata served from the same origin shares that origin's trust boundary. No signature is claimed.
3. In the directory containing the verified downloaded files, run the native bootstrap. Replace both directory placeholders with user-writable paths, or omit those overrides to use the defaults:

~~~powershell
& ".\veltris-install-0.1.0-alpha.2-windows-x64.exe" --record ".\portable-release.json" --archive ".\veltris-studio-0.1.0-alpha.2-windows-x64.zip" --install-root "<writable-per-user-app-folder>" --output "<new-scene-folder>"
~~~

Pass `--profile cpu` for an explicit CPU preference. Source build is the separate [developer route](setup.md), not a fallback for a failed portable install.

4. Require a successful exit and parse the JSON output rather than scraping console text. Open the actual PNG and inspect the editable native project and GLB from the reported result. Display the PNG directly when private attachment is supported and approved; otherwise give direct paths under the return directory. Report the verified profile or warning, and offer the named edit. Do not claim that viewing a structural GLB proves matching appearance in other viewers.
5. Reuse the verified installation and choose another new output directory on repeat. Do not overwrite the first project. For a follow-up on a copy, run the installed launcher with:

~~~powershell
& "<installed-version-folder>\veltris.cmd" edit --project "<saved-scene.veltris.json>" --output "<new-edit-folder>" --profile cpu
~~~

The test edit sets `lantern-isle-roof` to slate blue and moves `lantern-isle-tree-west` left. `veltris.cmd first --output "<new-scene-folder>" [--seed <integer>] [--profile auto|cpu]` creates a fresh deterministic scene; `veltris.cmd version` probes the package. Stable outputs are `Lantern Isle.veltris.json`, `Lantern Isle.png`, `Lantern Isle.glb` and `receipt.json`. The PNG combines the saved scene's native render with a procedural dusk backdrop. The agent selects a supported recipe; the engine does not interpret arbitrary natural language or call a model service.

## Ubuntu 24.04 x64 (published)

**Public alpha prerelease.** The portable Ubuntu 24.04 x64 build is published: [**Veltris Studio v0.1.0-alpha.2**](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/tag/v0.1.0-alpha.2). Download only from that release:

- [Installer — `veltris-install-0.1.0-alpha.2-linux-x64`](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/download/v0.1.0-alpha.2/veltris-install-0.1.0-alpha.2-linux-x64) (109,238,448 bytes, SHA-256 `e6332f2df4d5541589d3ecd07d5e3fe9b68b4168a73ed70c24556e3b6e9be311`)
- [Portable tar.gz — `veltris-studio-0.1.0-alpha.2-linux-x64.tar.gz`](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/download/v0.1.0-alpha.2/veltris-studio-0.1.0-alpha.2-linux-x64.tar.gz) (52,953,932 bytes, SHA-256 `3c4008465d2d3b8e0e235f3fc94122a6a2bf2b20409e300a5232dc0f38b30b52`)
- [`portable-release.json`](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/download/v0.1.0-alpha.2/portable-release.json) (1,399 bytes, SHA-256 `06247349f0a4e067b6e388f93d8e8ee4e892036725437c159497a4e8f6373b74`)
- [`SHA256SUMS.txt`](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/download/v0.1.0-alpha.2/SHA256SUMS.txt)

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

## Alpha.5 candidate: script installer first (not yet published)

`v0.1.0-alpha.5` is an **unreleased candidate**. There is no alpha.5
download, URL or hash to use yet, and nothing in this section changes the
published route above. When alpha.5 is published, the preferred agent
route changes shape (ruling, 19 December 2026) while the standalone
installer is retained:

| Route | Downloads, stated in full before anything runs | Use when |
| --- | --- | --- |
| **Script installer (preferred)** | Stamped script `veltris-install-0.1.0-alpha.5-windows-x64.ps1` / `veltris-install-0.1.0-alpha.5-linux-x64.sh` (kilobytes) + `SHA256SUMS.txt` + the portable archive only. Total = script bytes + archive bytes, both printed in the release record. | Normal agent installs with network access. |
| Standalone installer (retained) | Installer `.exe` / Linux binary (~110 MB class) + archive + `portable-release.json` + `SHA256SUMS.txt`. Total = installer bytes + archive bytes + record bytes. | Offline installs, or when host policy blocks scripts. |
| Script + local archive (offline) | Nothing: pass the already-verified archive with `-Archive` / `--archive`; the script reports `downloadBytes: 0`. | Air-gapped or metered machines with the archive already present. |

How the script route stays fail-closed:

1. Verify the script's own size and SHA-256 against `SHA256SUMS.txt`
   before running it. The script is stamped at release time with the
   exact version, archive name, size, SHA-256, manifest SHA-256 and the
   pinned official HTTPS URL; an unstamped checkout copy refuses to run
   without a maintainer record, and a supplied record may only agree
   with the pins, never override them.
2. The script downloads only the archive, from that pinned URL, with a
   hard size cap. Size and SHA-256 are verified **before** extraction;
   every extracted file is verified against the hash-pinned
   `release-files.json` manifest; links, special files, extra files and
   path escapes are rejected; the payload must pass its launcher
   version/native health check before an atomic rename activates it.
3. Failure recovery is boring on purpose: a failed download, hash
   mismatch or health check discards only the script's staging
   directory, leaves every existing install and project untouched, and
   is safe to rerun. Interrupting a run cleans its staging up; a run
   killed outright cannot, so each staging directory records its owner
   process and the next run of either installer removes staging whose
   owner is gone (or that is over an hour old) before starting, while
   sparing a concurrent install's live staging -- a recovery rerun
   leaves zero staging behind. Existing projects are never
   overwritten, and a verified existing install is reused with zero
   downloads.
4. No OS security setting is changed or bypassed. Never pipe a download
   into a shell, never change PowerShell execution policy or unblock
   files, never disable SmartScreen, and never use `sudo`/root (the
   Linux script refuses it). If policy blocks the script, stop and use
   the standalone installer. Hashes prove the files match the published
   record; installers remain unsigned and no publisher identity beyond
   the official release over HTTPS is claimed.

### Windows: detect execution policy before choosing the script route

Stock Windows PowerShell 5.1 on a client machine defaults to the
**Restricted** execution policy, which runs no scripts at all -- the
script installer cannot start there, and that is expected, not a defect
to work around. Detect this **before** downloading or attempting the
script route (read-only; changes nothing):

~~~powershell
Get-ExecutionPolicy -List
Get-ExecutionPolicy
~~~

The second command prints the effective policy for the current shell.
Route by what it already says:

| Effective policy | Script route | Use instead |
| --- | --- | --- |
| `Restricted` (the stock 5.1 client default, incl. all scopes `Undefined`) | Blocked: no scripts run | Standalone installer `.exe` + archive + `portable-release.json` |
| `AllSigned` | Blocked: the script is unsigned | Standalone installer `.exe` route |
| `RemoteSigned` | Downloaded (internet-marked) unsigned scripts are blocked; only scripts the host already treats as local run | Standalone installer `.exe` route unless the verified script is already local and runs as-is |
| `Unrestricted` / `Bypass` already set by the host owner | Script route may run | Script route, after hash verification |

Never change the execution policy at any scope, never pass a policy
override on the command line, never unblock the file, and never pipe
the script into a shell to get around a block -- each of those defeats
a host security control this project does not ask anyone to weaken.
The standalone installer is the supported alternative on every
Restricted/AllSigned machine: it needs no script execution, verifies
the same archive against the same record, and installs identically.
If neither route can run under the host's existing policy, stop and
report the effective policy as the specific prerequisite.

## Unsupported platforms

macOS (Intel or Apple silicon), Windows ARM, Linux ARM, other Linux
distributions or releases, and 32-bit systems have **no portable route**.
If platform detection lands here, stop and report, in plain words:

1. the detected operating system and architecture;
2. that the published portable routes are Windows x64 and Ubuntu 24.04 x64
   (v0.1.0-alpha.2); and
3. the actionable options: run the same prompt on a Windows x64 or
   Ubuntu 24.04 x64 machine, or —
   only if the visitor explicitly asks for it as a separate request — use
   the [source-build developer route](setup.md).

Do **not** silently fall back to building from source, do not download a
build for a different platform hoping it runs, and do not use an unverified
mirror. An unsupported platform is a stop, not a detour.

### Restricted machines

If the platform is unsupported, the release record, bootstrap or archive cannot be verified, or permissions block a safe install, stop and state the specific prerequisite. Do not route around consent, use an unverified mirror or silently build from source. On Windows, detect the effective PowerShell execution policy first (`Get-ExecutionPolicy`): stock Windows PowerShell 5.1 defaults to Restricted, where no script runs -- use the standalone installer `.exe` route there (and under AllSigned, or RemoteSigned for a downloaded unsigned script). A PowerShell script alternative is only for hosts whose existing policy already permits it; never change policy at any scope, pass a policy override, unblock files, pipe downloads into a shell, or use the script route to elide an explicit host refusal. This page claims no portable support beyond Windows x64 and Ubuntu 24.04 x64 (both published in v0.1.0-alpha.2).
