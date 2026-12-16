# Licensing and third-party notices

Veltris Studio's rights-cleared project code, documentation, original examples and original demonstration assets in this source distribution are licensed under the [Apache License, Version 2.0](LICENSE). The sample notice in the license appendix is a template, not an attribution. No separate trademark rights in the Veltris name or logo are granted. Section 6 of the license applies.

Third-party components keep their own terms. This inventory describes the source distribution. Lockfiles refer to dependencies installed separately. Recheck actual contents and include applicable notices before distributing linked binaries, vendored packages, browser bundles or other combined artifacts.

## JavaScript and TypeScript

The renderer uses Three.js r160, including selected modules from its distribution. Copyright © 2010–2023 three.js authors. Preserve the [complete MIT notice](licenses/Three-MIT.txt) with copies or substantial portions, including applicable browser bundles. The other packages below are in the development dependency graph. Exact package integrity values are in [bun.lock](bun.lock).

| Package | Version | Declared license | Use |
| --- | --- | --- | --- |
| [@types/bun](https://registry.npmjs.org/@types/bun/-/bun-1.3.3.tgz) | 1.3.3 | MIT | direct development |
| [@types/node](https://registry.npmjs.org/@types/node/-/node-26.6.12.tgz) | 26.6.12 | MIT | development graph |
| [@types/stats.js](https://registry.npmjs.org/@types/stats.js/-/stats.js-0.17.4.tgz) | 0.17.4 | MIT | development graph |
| [@types/three](https://registry.npmjs.org/@types/three/-/three-0.160.0.tgz) | 0.160.0 | MIT | direct development |
| [@types/webxr](https://registry.npmjs.org/@types/webxr/-/webxr-0.5.24.tgz) | 0.5.24 | MIT | development graph |
| [bun-types](https://registry.npmjs.org/bun-types/-/bun-types-1.3.3.tgz) | 1.3.3 | MIT | development graph |
| [fflate](https://registry.npmjs.org/fflate/-/fflate-0.6.11.tgz) | 0.6.11 | MIT | development graph |
| [meshoptimizer](https://registry.npmjs.org/meshoptimizer/-/meshoptimizer-0.18.1.tgz) | 0.18.1 | MIT | development graph |
| [three](https://registry.npmjs.org/three/-/three-0.160.0.tgz) | 0.160.0 | MIT | direct runtime |
| [typescript](https://registry.npmjs.org/typescript/-/typescript-5.9.3.tgz) | 5.9.3 | Apache-2.0 | direct development |
| [undici-types](https://registry.npmjs.org/undici-types/-/undici-types-8.9.0.tgz) | 8.9.0 | MIT | development graph |

If vendoring development packages, include the applicable upstream notices, including TypeScript third-party notices. The [bun-types package manifest](https://github.com/oven-sh/bun/blob/bun-v1.3.3/packages/bun-types/package.json) declares MIT; no standalone root license text was found in that package archive. Do not bundle it without resolving the applicable copyright notice.

## Native Rust dependency graph

The [core](core/Cargo.lock) and [geometry](geometry/Cargo.lock) locks resolve the same external versions. [The separate renderer lock](render04/Cargo.lock) contains only a local package. Build-time dependencies are included here for transparency; this is not a claim that every crate is linked into each binary.

| Registry crate | Version | Declared license | Included terms |
| --- | --- | --- | --- |
| [itoa](https://static.crates.io/crates/itoa/itoa-1.0.19.crate) | 1.0.19 | MIT OR Apache-2.0 | [LICENSE-APACHE](core/licenses/itoa-1.0.19/LICENSE-APACHE), [LICENSE-MIT](core/licenses/itoa-1.0.19/LICENSE-MIT) |
| [memchr](https://static.crates.io/crates/memchr/memchr-2.8.4.crate) | 2.8.4 | Unlicense OR MIT | [COPYING](core/licenses/memchr-2.8.4/COPYING), [LICENSE-MIT](core/licenses/memchr-2.8.4/LICENSE-MIT), [UNLICENSE](core/licenses/memchr-2.8.4/UNLICENSE) |
| [proc-macro2](https://static.crates.io/crates/proc-macro2/proc-macro2-1.0.107.crate) | 1.0.107 | MIT OR Apache-2.0 | [LICENSE-APACHE](core/licenses/proc-macro2-1.0.107/LICENSE-APACHE), [LICENSE-MIT](core/licenses/proc-macro2-1.0.107/LICENSE-MIT) |
| [quote](https://static.crates.io/crates/quote/quote-1.0.47.crate) | 1.0.47 | MIT OR Apache-2.0 | [LICENSE-APACHE](core/licenses/quote-1.0.47/LICENSE-APACHE), [LICENSE-MIT](core/licenses/quote-1.0.47/LICENSE-MIT) |
| [serde](https://static.crates.io/crates/serde/serde-1.0.230.crate) | 1.0.230 | MIT OR Apache-2.0 | [LICENSE-APACHE](core/licenses/serde-1.0.230/LICENSE-APACHE), [LICENSE-MIT](core/licenses/serde-1.0.230/LICENSE-MIT) |
| [serde_core](https://static.crates.io/crates/serde_core/serde_core-1.0.230.crate) | 1.0.230 | MIT OR Apache-2.0 | [LICENSE-APACHE](core/licenses/serde_core-1.0.230/LICENSE-APACHE), [LICENSE-MIT](core/licenses/serde_core-1.0.230/LICENSE-MIT) |
| [serde_derive](https://static.crates.io/crates/serde_derive/serde_derive-1.0.230.crate) | 1.0.230 | MIT OR Apache-2.0 | [LICENSE-APACHE](core/licenses/serde_derive-1.0.230/LICENSE-APACHE), [LICENSE-MIT](core/licenses/serde_derive-1.0.230/LICENSE-MIT) |
| [serde_json](https://static.crates.io/crates/serde_json/serde_json-1.0.157.crate) | 1.0.157 | MIT OR Apache-2.0 | [LICENSE-APACHE](core/licenses/serde_json-1.0.157/LICENSE-APACHE), [LICENSE-MIT](core/licenses/serde_json-1.0.157/LICENSE-MIT) |
| [syn](https://static.crates.io/crates/syn/syn-3.0.10.crate) | 3.0.10 | MIT OR Apache-2.0 | [LICENSE-APACHE](core/licenses/syn-3.0.10/LICENSE-APACHE), [LICENSE-MIT](core/licenses/syn-3.0.10/LICENSE-MIT) |
| [unicode-ident](https://static.crates.io/crates/unicode-ident/unicode-ident-1.0.27.crate) | 1.0.27 | (MIT OR Apache-2.0) AND Unicode-3.0 | [LICENSE-APACHE](core/licenses/unicode-ident-1.0.27/LICENSE-APACHE), [LICENSE-MIT](core/licenses/unicode-ident-1.0.27/LICENSE-MIT), [LICENSE-UNICODE](core/licenses/unicode-ident-1.0.27/LICENSE-UNICODE) |
| [zmij](https://static.crates.io/crates/zmij/zmij-1.0.23.crate) | 1.0.23 | MIT | [LICENSE-MIT](core/licenses/zmij-1.0.23/LICENSE-MIT) |

An OR means a choice under the package terms. For unicode-ident, **Unicode-3.0 is additionally required** whichever branch is chosen. Preserve the [Unicode notice](core/licenses/unicode-ident-1.0.27/LICENSE-UNICODE) for the covered software or data. For memchr, the included COPYING file records the choice; keep the MIT notice when relying on MIT.

## External tools and materials

Bun, Rust/Cargo, browser binaries and system fonts are not supplied. FFmpeg/ffprobe, glTF validation and other optional host tools are separate from the engine source. Review the exact [Bun runtime components](https://github.com/oven-sh/bun/blob/main/LICENSE.md), [Rust toolchain components](https://rust-lang.org/policies/licenses/) and [FFmpeg build terms](https://ffmpeg.org/legal.html) before distributing an executable, container or installer. This inventory grants no rights over user-provided models, textures, music, footage, fonts or brands.
