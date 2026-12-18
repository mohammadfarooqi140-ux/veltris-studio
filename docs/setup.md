# Install Veltris Studio from source

For the published portable prerelease ([v0.1.0-alpha.3](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/tag/v0.1.0-alpha.3) for Windows x64 and Ubuntu 24.04 x64, no toolchain needed), see the [one-prompt quick start](portable-quick-start.md). The previous prereleases v0.1.0-alpha.2 and v0.1.0-alpha.1-p1rc1 remain available. These source instructions still use the existing toolchain and paperweight smoke test.

Build from source, then use the **JSONL CLI**. It connects directly to a local CPU worker. You do not need a browser, GPU, account, model key, global Veltris install or running service. Allow network access only to acquire tools and locked dependencies if you do not already have them.

## 1. Choose a toolchain

| Target | Preparation | Verification scope |
| --- | --- | --- |
| Windows x64, GNU | Install [Bun](https://bun.sh/docs/installation) and [Rust with rustup](https://rust-lang.org/tools/install/). Select the [64-bit GNU toolchain](https://rust-lang.github.io/rustup/installation/windows.html); a GNU-compatible linker is required. | Reference host: Bun 1.4.5, Rust and Cargo 1.90.0, x86_64-pc-windows-gnu. Fresh project folder with existing tools and package caches, not a newly installed OS. |
| Windows x64, MSVC | Use the Windows rustup default with the Visual Studio C++ Build Tools and Windows SDK. | Intended; not verified here. |
| Linux x86_64 | Install Bun, rustup (Rust/Cargo 1.90.0), a C linker and development headers (`build-essential` on Debian/Ubuntu); Bun's shell installer needs `unzip`. See the reproducible Ubuntu steps below. | **Verified 18 December 2026** on Ubuntu 24.04.5 LTS x86_64 (4 cores, 7.8 GiB RAM, Bun 1.4.4, Rust/Cargo 1.90.0, GCC 13.3) at commit `a737e33`: setup 58 s including native compilation, CPU rendering, editable project generation and GLB export. Ubuntu 24.04 x64 portable package: published in v0.1.0-alpha.3 (see the [portable quick start](portable-quick-start.md)); other distributions/releases and ARM are not claimed. |
| macOS | Install the Xcode Command Line Tools for the native linker, then Bun and rustup. | Unverified. |

These are reference versions, not proven minimums. From a fresh terminal, verify the tools are on PATH:

~~~text
bun --version
rustc -vV
cargo --version
~~~

### Linux (Ubuntu/Debian) — reproducible prerequisites

Verified on Ubuntu 24.04.5 LTS x86_64 with Bun 1.4.4, Rust/Cargo 1.90.0 and GCC 13.3 (commit `a737e33`). Install the system packages, Rust and Bun, then open a fresh terminal:

~~~sh
sudo apt-get update && sudo apt-get install -y build-essential unzip curl
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --default-toolchain 1.90.0
curl -fsSL https://bun.sh/install | bash
bun --version && rustc -vV && cargo --version
~~~

Then continue with [Set up from the repository root](#2-set-up-from-the-repository-root). In the verified run, `setup --check` passed, `setup` completed in 58 s (dependencies plus native Rust compilation, then the first-scene save/reopen/export), `version` reported `platform: linux`, and Lantern Isle CPU-rendered in 1.2 s total with its editable native project and GLB saved. The one-prompt portable package is published for Windows x64 and Ubuntu 24.04 x64 in v0.1.0-alpha.3; Linux users on other distributions or releases build from source (unverified there).

For an isolated GNU selection on Windows, an operator with permission to install tools may run the following in PowerShell. The environment variable lasts for the current shell; it does not change the global Rust default. Skip this if the matching toolchain is already active.

~~~powershell
rustup toolchain install 1.90.0-x86_64-pc-windows-gnu --profile minimal
$env:RUSTUP_TOOLCHAIN = "1.90.0-x86_64-pc-windows-gnu"
rustc -vV
~~~

## 2. Set up from the repository root

Extract the trusted source into a **new, writable, local directory**. Change into the folder containing package.json, bun.lock and core/Cargo.toml. Do not merge with old builds or place a live workspace on a sync drive. Use the default Cargo target directories. All commands below run from this folder, in PowerShell or a POSIX shell. Stop if a step fails.

### Recommended path

Review [the package scripts](../package.json) and [setup implementation](../tools/setup.ts) before running them. Preflight checks prerequisites but cannot prove that the linker works. Choose **one** setup mode after the check. The default can fetch missing dependencies from package registries.

~~~sh
bun --no-env-file run setup --check
bun --no-env-file run setup
bun --no-env-file run version
~~~

Setup installs locked JavaScript dependencies, builds the native core and geometry, checks the local worker and runs [first-scene.ts](../examples/first-scene.ts). A cold native build may take minutes even with cached dependencies. The last command prints the version without making another asset. Stop if setup failed. Use [troubleshooting](troubleshooting.md) before retrying.

| Instead of the middle line | Choose this when |
| --- | --- |
| `bun --no-env-file run setup --offline` | Bun and Cargo have the locked packages cached. The Bun version must support offline installation. A cache miss is a failure, not permission to fetch. |
| `bun --no-env-file run setup --with-ray` | You also need the optional CPU ray backend for optical rendering or a broader test run. |
| `bun --no-env-file run setup --offline --with-ray` | You want the additional backend using the same cached workflow. |

To check an existing trusted build without installing packages or recompiling, use `bun --no-env-file run setup --verify-only`. Add `--with-ray` to require the optional ray executable as well. This still writes a **new** paperweight example. Use `--check` for a prerequisite-only check, not a runtime test.

Offline flags constrain package managers. They are not a system sandbox or network audit.

### Manual path

Use this instead if you want to inspect each step or skip the sample. With cached dependencies only, add `--offline` to **both** the install and build commands as shown below.

~~~text
bun --no-env-file install --frozen-lockfile --ignore-scripts
cargo build --locked --release --manifest-path core/Cargo.toml
bun --no-env-file tools/doctor.ts
bun --no-env-file headless/cli.ts version
~~~

The first line installs the locked JavaScript dependencies including the development tools. The native build includes the local geometry crate. The doctor only checks whether expected files and tools exist; it never downloads or executes them. It exits 1 for an incomplete standard installation or a shadowing build. Missing optional tools are fine. **The actual execution check is version**: expect an OK JSON reply, protocol `veltris.headless/1`, and nested native worker information. Read `result.release` for the product version and `result.tag` for the corresponding tag name. `project: 6` identifies the compatible headless interface, not the complete feature set. The newer cinematic modules are called from TypeScript, not hidden CLI switches.

**Cached manual install:** replace the first two commands above with these. This assumes Bun, the active Rust toolchain, package cache and crate cache are already present. A cache miss is a setup error, not permission to fetch.

~~~text
bun --no-env-file install --offline --frozen-lockfile --ignore-scripts
cargo build --offline --locked --release --manifest-path core/Cargo.toml
~~~

## 3. Check your first editable object

The recommended setup runs the example once. Use the paths it prints. For a manual build or another independent sample, run:

~~~text
bun --no-env-file headless/cli.ts --file examples/inspect.jsonl
bun --no-env-file examples/first-scene.ts
~~~

The first command issues three read-only requests. The second builds an eight-fluted ceramic paperweight, changes the loft height from 60 to 75 mm, saves it, opens it in a new engine and exports a binary glTF. It prints the fresh session name, relative filenames and checksums. No images or motion renders are launched. Run again to create a separate copy.

| Output | Purpose |
| --- | --- |
| `projects/drop-<id>.veltris.json` | Editable master with recipe. Keep this for future edits. |
| `exports/drop-<id>.glb` | Exchange asset. The sample checks magic, version and byte length, not application compatibility. |
| `.veltris/sessions/drop-<id>/` | Local revision journal. Keep private. |

To edit the profile, change the two heights or the section radii in [first-scene.ts](../examples/first-scene.ts). Keep the heights above the preceding section. See the [CLI guide](cli.md) to inspect another scene and the [API guide](api.md) to build your own caller.

## 4. Optional capabilities and tests

- **CPU ray backend:** build separately for optical jobs and the broader test suite. The CLI and first example do not use it.
- **Motion encoding:** where required, provide locally installed FFmpeg and ffprobe on PATH. Verify both with `ffmpeg -version` and `ffprobe -version`. A particular encoder may not be enabled in every build. No video software is needed for the sample.
- **GLB validation:** optional, separate from native validation. See below.
- **Local viewer:** optional. With the standard core built, run `bun --no-env-file app/server.ts --headless`. Open the printed loopback URL in a trusted browser, appending `/#` and the token. Keep both private. The flag suppresses automatic browser launch; this is still a local HTTP server. Stop with Ctrl+C. See [API security](api.md#optional-local-viewer-api).

~~~text
cargo build --locked --release --manifest-path render04/Cargo.toml
bun --no-env-file node_modules/typescript/bin/tsc --noEmit
cargo test --locked --release --manifest-path core/Cargo.toml
cargo test --locked --release --manifest-path geometry/Cargo.toml
bun --no-env-file test headless
~~~

To exercise the ray crate too, run `cargo test --locked --release --manifest-path render04/Cargo.toml`. For the full Bun suite, use `bun --no-env-file test` after building both native components. Check skipped tests and the optional tools each test expects.

Use the additional Cargo flag `--offline` for cached builds/tests. Test commands are separate from installation. Run in a disposable, writable copy; they can write temporary scenes and exercise bounded rendering. The headless subset is not the complete test suite.

### Independent GLB validation

The [Khronos validator](https://github.com/KhronosGroup/glTF-Validator) is a separate JavaScript module, not part of the production dependency set. Use a trusted local installation of `gltf-validator@2.0.0-dev.3.10`. If needed, an operator with package access can install it **in a separate empty tools folder** using `bun --no-env-file add --ignore-scripts --exact gltf-validator@2.0.0-dev.3.10`. Do not run that in this repository. Point the checker at the absolute path of the installed `node_modules/gltf-validator/index.js`. Only use modules from trusted sources: the loader executes this code. Replace both placeholders.

~~~powershell
$env:VELTRIS_VALIDATOR = (Resolve-Path -LiteralPath "<tools>/node_modules/gltf-validator/index.js").Path
bun --no-env-file geometry/check-glb.ts "exports/drop-<id>.glb"
~~~

~~~sh
VELTRIS_VALIDATOR="/absolute/tools/node_modules/gltf-validator/index.js" bun --no-env-file geometry/check-glb.ts "exports/drop-<id>.glb"
~~~

The local checker refuses external resources and exits nonzero for errors or warnings. Review information messages as well. It cannot prove fidelity in an external editor.

## Configuration

| Setting | Use |
| --- | --- |
| `--no-env-file` | Stops Bun from automatically loading project dotenv files. The process still inherits its launching environment. |
| `CARGO_BUILD_JOBS=1` | Optional, limits concurrent compilation on a small machine. Does not limit rendering. |
| `CARGO_NET_OFFLINE=true` | Require cached Cargo dependencies in this shell; Bun needs its own offline flag. |
| `VELTRIS_VALIDATOR` | Absolute trusted module entry point; absent override uses `.toolchain/geometry-validator/package/index.js` if locally installed. |
| `VELTRIS_CHROME` | Optional operator-trusted executable for automatic viewer launch. Without it, the launcher searches standard Windows browser locations. Prefer manual launch via --headless elsewhere. |
| `--api-only`, `--headless`, `--project NAME`, `--cpu`, `--port N` | Viewer server flags, not JSONL CLI flags. Port 0 picks a free port; explicit ports 1024–65535. |
| `compute_plan`, `set_computation_mode` | Inspect resources before changing process-local computation limits. Use `describe` for supported fields. Do not raise budgets without authority. |

## Remove or upgrade safely

1. Stop the CLI, local viewer and jobs. Close the viewer's isolated browser if it is still running.
2. Copy out wanted native projects, exports, deliveries and any custom examples. Preserve private journals under `.veltris/sessions/` if you need edit history. Verify copied files before removing anything.
3. For a rebuild, remove only the generated `node_modules/`, `core/target/`, `geometry/target/` and `render04/target/` inside the verified extraction. For a full uninstall, remove the dedicated extraction after checking for personal files. Do not delete shared caches or unrelated Rust, Bun or FFmpeg installations.
4. Close the shell to discard process-level settings. Remove the separate validator tools directory only if dedicated to this installation.
5. For an upgrade, build in a fresh folder. Copy an editable project under a new basename and validate it there before retiring the old installation. Never force a schema version or substitute a GLB for the native master.

[Resolve build and runtime errors](troubleshooting.md) · [Command reference](cli.md) · [API and export](api.md)
