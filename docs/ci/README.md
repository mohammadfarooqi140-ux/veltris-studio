# Checks before a release

Nothing in this directory runs on GitHub. These are two **unexecuted workflow proposals**, not badges or evidence of hosted platform support. The working local path is [setup](../setup.md).

| Template | Purpose | What it does not prove |
| --- | --- | --- |
| [verify.yml.example](verify.yml.example) | Build both native binaries and test the three Rust crates, typecheck, exercise the Bun suite and try the documented examples on a Windows runner. | No promise about a hosted runner, GPU or desktop. Check the doctor results and test skips: the optional movie test requires both FFmpeg and ffprobe. |
| [inventory.yml.example](inventory.yml.example) | Inspect tracked filenames, modes, case collisions, entry points and likely local state. Does not execute product code. | Not a content scan, licensing decision or comparison against an approved inventory. |

Before enabling either, review the exact branch, source, dependencies and [workflow permissions](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#permissions). Confirm costs, limits and owner approval. Recheck the pinned [checkout](https://github.com/actions/checkout/commit/de0fac2e4500dabe0009e67214ff5f5447ce83dd) and [setup-bun](https://github.com/oven-sh/setup-bun/commit/0c5077e51419868618aeaa5fe8019c62421857d6) revisions and toolchain availability. The verification proposal downloads tools and dependencies, not project secrets.

If approved later, place only the reviewed YAML under `.github/workflows/` without the `.example` suffix on the default branch. Use manual dispatch against a trusted commit on an ephemeral hosted runner. Do not run unknown revisions on a workstation with private data. No custom secrets, write scopes, artifact uploads, registry publication or reusable cache are required. Checkout uses read-only repository access without persistent Git credentials.

For a release, independently inspect every proposed file and compare its path, size and SHA-256 with a reviewed list kept outside the snapshot. Extract the archive in a fresh directory, repeat the documented setup and tests, and report skipped checks and any platform differences before signing off.

