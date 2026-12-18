# Rebuild the portable fixture

These steps are for the maintainer, not the visitor. Two targets exist: Windows x64 (published, `v0.1.0-alpha.1-p1rc1`) and Ubuntu 24.04 x64 (candidate `0.1.0-alpha.2`, **under verification and not published** — no Linux URLs, sizes or hashes exist yet, and nothing in the Linux section below may be quoted as a downloadable release until the coordinator QA passes and the record is finalized with real hashes).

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

`portable-release.pending.json` is private packaging evidence, not a visitor input. The final record adds the standalone installer's digest, rechecks the sealed ZIP, and refuses to replace any existing artifact. The verified assets from this recipe are published as the [v0.1.0-alpha.1-p1rc1 prerelease](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/tag/v0.1.0-alpha.1-p1rc1) (installer SHA-256 `48ac78e660555440ea478430868c2ee02e0ef33320d427117fa41f059b575919`; ZIP SHA-256 `cb748d2f2d51625e6c6576eec569ccb66d195b575c97590249f86a8c6245fc25`); public docs must link those exact assets, never a guessed URL or mirror. The installer is unsigned. An independent install test of the published download passed on 18 December 2026 in an isolated Windows profile (redirected profile directories on the maintainer's machine, no development toolchain used); that is not a pristine clean-machine test, which remains unrun. Known issue from that test: `veltris-p1-*` temporary directories (native-worker copies) were left in the profile temp folder after install; cleanup is an engine fix for a later build, and the leftovers can be deleted manually once no Veltris process is running.

## Ubuntu 24.04 x64 (candidate 0.1.0-alpha.2 — unpublished)

This is the maintainer build contract for the Linux portable candidate. It
mirrors the Windows fixture rules; the visitor-facing route is the
[portable quick start](portable-quick-start.md), whose `linux-x64` target in
[`portable-quick-start.json`](portable-quick-start.json) stays
`candidate-unpublished` with `null` URLs, sizes and SHA-256 hashes until
this build is verified and published. Do not fill those fields from a local
build alone, and do not link a guessed release URL.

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

The candidate release fixture is exactly four assets:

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
the sealed archive, and refuses to replace any existing artifact. Only
after coordinator QA passes and the assets are actually published do the
public docs flip: fill the real URLs, sizes and SHA-256 hashes into the
`linux-x64` target, change its status from `candidate-unpublished` to
published, and update the quick start, README and `AGENTS.md` wording in
the same change. Until then the honest public statement is: Linux portable
candidate under verification, not verified, not downloadable. Compare
deployed artifacts by recorded SHA-256; reproducibility across different
linker versions and archive libraries is not asserted.
