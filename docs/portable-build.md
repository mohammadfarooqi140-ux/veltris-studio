# Rebuild the portable fixture

These steps are for the maintainer, not the visitor. Two targets exist: Windows x64 and Ubuntu 24.04 x64, both published in `v0.1.0-alpha.2` with recorded sizes and SHA-256 hashes in the release `SHA256SUMS.txt`.

## Windows x64 (published)

Use the P1 patch against `c75aff279772418242f672f58bee2b8f25a208b1` in a detached, disposable checkout. Keep the clean rebuild beside a fresh release fixture; never reset, patch or overwrite an active working tree. The P1 checkout includes source and a local fixture contract, not a public signing or publication step.

### Build inputs

- Bun **1.4.5** and Rust **1.90.0 x86_64-pc-windows-gnu** with the matching linker and Cargo cache. Keep them build-only except the checksum-pinned Bun runtime. Do not install dependencies globally.
- Use Bun's official `bun-windows-x64.zip` and `SHASUMS256.txt` from [release 1.4.5](https://github.com/oven-sh/bun/releases/tag/bun-v1.4.5). Check the ZIP before using the executable and record the extracted executable's SHA-256.
- Supply a notices directory containing the upstream Bun `Bun-LICENSE.md`, `LGPL-2.0.txt`, `LGPL-2.1.txt`, Rust's matching `Rust-COPYRIGHT.txt`, `Rust-LICENSE-APACHE.txt`, `Rust-LICENSE-MIT.txt` and a local `Runtime-Provenance.md` describing this platform (Bun 1.4.5, Rust 1.90.0 `x86_64-pc-windows-gnu`); the builder rejects a provenance notice written for another platform or toolchain. Exact resource links and obligations are recorded in the packaged notice. Do not publish a binary without checking its corresponding-source/relink arrangements.
- Keep the Windows installer executable alongside the application ZIP, not inside it. Build it from `tools/install-portable.ts` following the separately prepared installer instructions. Validate that it is the standalone Windows x64 build before finalizing the record.

From the isolated checkout with the tools in this **process's** PATH:

~~~powershell
bun --no-env-file install --offline --frozen-lockfile --ignore-scripts
$env:CARGO_PROFILE_RELEASE_DEBUG='0'
$env:CARGO_PROFILE_RELEASE_STRIP='true'
$env:CARGO_ENCODED_RUSTFLAGS="--remap-path-prefix=$PWD=/veltris-src" + [char]31 + "--remap-path-prefix=$env:CARGO_HOME=/cargo-home"
cargo build --offline --release --locked --manifest-path core/Cargo.toml --target-dir core/target
bun --no-env-file --no-install build ./tools/install-portable.ts --compile --root . --sourcemap=none --minify-whitespace --no-compile-autoload-dotenv --no-compile-autoload-bunfig --no-compile-autoload-tsconfig --no-compile-autoload-package-json "--compile-executable-path=$VerifiedBunExe" "--outfile=$VerifiedBootstrapExe"
bun --no-env-file --no-install tools/build-portable.ts --bun $VerifiedBunExe --bun-sha256 $BunExeSha256 --notices $NoticesFolder --out $NewReleaseFixture
bun --no-env-file --no-install tools/finalize-portable.ts $NewReleaseFixture $VerifiedBootstrapExe
~~~

The build selects only reviewed tracked source directories, the launcher/example/agent entry files, a pinned Three.js 0.160.0 subset, official Bun, the fresh Windows core, and documented licenses. Native executables must be PE32+ x64 and have only Windows-inbox direct imports; edition-specific compatibility remains an independent test. It writes an ordered `package-allowlist.txt`, per-file `release-files.json`, diagnostic `distribution-receipt.json`, and a ZIP with sorted regular files and fixed timestamps. No optional ray/GPU binary, source build toolchain, Rust/Bun dependency cache, generated scene PNG, unrelated assets, credential or live service is needed. Package records distinguish the local candidate and exact engine release. Compare deployed artifacts by recorded SHA-256; reproducibility across different linker versions and ZIP libraries is not asserted.

`portable-release.pending.json` is private packaging evidence, not a visitor input. The final record adds the standalone installer's digest, rechecks the sealed ZIP, and refuses to replace any existing artifact. The verified assets from this recipe are published as the [v0.1.0-alpha.2 prerelease](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/tag/v0.1.0-alpha.2) (installer `veltris-install-0.1.0-alpha.2-windows-x64.exe`, 115,398,656 bytes, SHA-256 `e28ae5d23d7bcc02ea5251055a2b645aa24d136dd15eba9726f6a290ab17f828`; ZIP `veltris-studio-0.1.0-alpha.2-windows-x64.zip`, 60,754,312 bytes, SHA-256 `da6afd9af0376b66326020ed42ff8910d2b87e3ef858d09463ce603389ebef30`; combined `portable-release.json`, 1,399 bytes, SHA-256 `06247349f0a4e067b6e388f93d8e8ee4e892036725437c159497a4e8f6373b74`); public docs must link those exact assets, never a guessed URL or mirror. The installer is unsigned. Public-download acceptance of the alpha.2 assets passed on 18 December 2026 in an isolated Windows profile (first scene, edit and warm reuse; zero temporary leftovers); that is not a pristine clean-machine test, which remains unrun. Historical note: an independent install test of the earlier alpha.1-p1rc1 download also passed on 18 December 2026 in an isolated Windows profile, and that test left `veltris-p1-*` temporary directories behind; that leftover behaviour belongs to the alpha.1 build record, not to alpha.2.

## Alpha.5 candidate: stamped script installer (maintainer contract)

Alpha.5 (`0.1.0-alpha.5`, identity in `tools/release-identity.ts`) keeps
both installers. `tools/finalize-portable.ts` now also stamps the
platform script template (`tools/install-portable.ps1` /
`tools/install-portable.sh`) with the fixture's exact version, archive
name/size/SHA-256, manifest SHA-256 and pinned HTTPS URL, writes it as
`veltris-install-0.1.0-alpha.5-windows-x64.ps1` /
`veltris-install-0.1.0-alpha.5-linux-x64.sh` beside the archive and
standalone installer, refuses to overwrite an existing script artifact,
and records `scriptInstaller {name,size,sha256}` in
`portable-release.json` so publish-time `SHA256SUMS.txt` covers it.
Stamping fails closed on a malformed record or a template missing a pin
token (`tools/script-installer.ts`, tested in
`tools/release-identity.test.ts`); the Linux script's install, reuse,
tamper, extra-file and symlink behaviour is fixture-tested in
`tools/install-portable-sh.test.ts`, and CI installs through the stamped
script on both platforms. Publish-time docs must state the full download
total per route (script + archive versus standalone installer + archive
+ record) with the real byte counts; until then no alpha.5 size, URL or
hash may be quoted.

## Ubuntu 24.04 x64 (0.1.0-alpha.2 — published)

This is the maintainer build contract for the Linux portable build. It
mirrors the Windows fixture rules; the visitor-facing route is the [portable quick start](portable-quick-start.md), whose `linux-x64` target carries the published URLs, sizes and SHA-256 hashes.

### Build inputs

- Build on (or for) **Ubuntu 24.04 x64**; that release is the support
  baseline. Do not claim other distributions, other Ubuntu releases or ARM.
- Bun **1.4.5** (official Linux x64 build, checksum-pinned the same way as
  the Windows fixture: check the downloaded archive against upstream
  `SHASUMS256.txt` before using the executable, and record the extracted
  executable's SHA-256) and Rust **1.90.0 `x86_64-unknown-linux-gnu`** with
  the matching linker and Cargo cache. Toolchain is build-only except the
  checksum-pinned Bun runtime. Do not install dependencies globally.
- The same notices directory obligations as Windows: upstream Bun
  `Bun-LICENSE.md`, `LGPL-2.0.txt`, `LGPL-2.1.txt`, Rust's matching
  `Rust-COPYRIGHT.txt`, `Rust-LICENSE-APACHE.txt`, `Rust-LICENSE-MIT.txt`
  and a local `Runtime-Provenance.md` describing this platform (Bun 1.4.5, Rust 1.90.0 `x86_64-unknown-linux-gnu`); the builder rejects a provenance notice written for another platform or toolchain, and accepts only Bun 1.4.5 as the packaged runtime. Do not publish a binary without
  checking its corresponding-source/relink arrangements.
- Keep the Linux installer binary alongside the application archive, not
  inside it. Build it from `tools/install-portable.ts` as the standalone
  Linux x64 executable `veltris-install-0.1.0-alpha.2-linux-x64` (no `.exe`
  suffix), and validate that it is an ELF x86-64 binary before finalizing
  the record.

### Artifacts and checks

The Linux release assets are:

- `veltris-install-0.1.0-alpha.2-linux-x64` — standalone installer binary.
- `veltris-studio-0.1.0-alpha.2-linux-x64.tar.gz` — portable archive with
  sorted regular files and fixed timestamps, mirroring the ZIP rules:
  only reviewed tracked source directories, the launcher/example/agent
  entry files, the pinned Three.js 0.160.0 subset, official Bun, the fresh
  Linux core, and documented licenses. No optional ray/GPU binary, source
  build toolchain, Rust/Bun dependency cache, generated scene PNG,
  unrelated assets, credential or live service.
- `portable-release.json` — the trusted release record.
- `SHA256SUMS.txt` — sizes and SHA-256 for the other assets.

Native executables must be ELF x86-64; record their dynamic-library
requirements in the fixture evidence and keep them to what a stock
Ubuntu 24.04 x64 install provides — the visitor route must need **no
`sudo`, no package installation and no toolchain**. The installer verifies
the matching archive against the trusted record (product, Linux x64
target, version, filename, size, SHA-256 and internal manifest) before
installing under a user-writable root, and the visitor verifies the
installer's own size and SHA-256 from the trusted record before executing
it. No signature is claimed.

`portable-release.pending.json` remains private packaging evidence, not a
visitor input. Finalizing adds the standalone installer's digest, rechecks
the sealed archive, and refuses to replace any existing artifact. The published assets are in v0.1.0-alpha.2; compare deployed artifacts by recorded SHA-256; reproducibility across different
linker versions and archive libraries is not asserted.
