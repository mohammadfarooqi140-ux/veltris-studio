# Contributing to Veltris Studio

Use this checklist for a local change or a contribution to a repository that accepts submissions. Confirm the destination and review the [project license](LICENSE) and [third-party notices](THIRD_PARTY_NOTICES.md) before sharing code or assets.

## Start with a small case

Describe the result a user wants and the first step that fails. Prefer a generated shape or a few lines of JSON over a production scene. If a report involves security or private data, follow [security](SECURITY.md) rather than opening a public issue. See the [code of conduct](CODE_OF_CONDUCT.md).

1. Work from a clean, writable copy. Follow [setup](docs/setup.md). Keep the original scene and a separate output name.
2. Verify the behavior before making a change. Add the smallest regression test that distinguishes the old and new results.
3. Keep changes focused. If you change the JSON interface, update [CLI](docs/cli.md), [API](docs/api.md), [agent guidance](AGENTS.md) and the [capability manifest](docs/agent/capabilities.json) as needed.
4. Exercise the affected path. Save and reopen edits using a fresh engine. Verify unrelated objects and previously saved scenes remain valid.
5. State what you verified and what you could not verify. Include operating system, architecture, tool versions, commands, expected result and observations.

## Useful checks

From the repository root after setup, choose the checks relevant to your change. Run tests in a disposable checkout. Some suites write temporary files or perform bounded renders; review requirements and available resources first.

~~~sh
bun --no-env-file node_modules/typescript/bin/tsc --noEmit
bun --no-env-file test ./geometry04/adaptive09.test.ts
cargo test --locked --release --manifest-path core/Cargo.toml
cargo test --locked --release --manifest-path geometry/Cargo.toml
~~~

These are targeted checks, not a full release signoff. The [CI rehearsal](docs/ci/README.md) describes additional checks. Respect existing limits. Do not split a refused job into smaller requests to bypass a budget.

## Evidence to include

- **Geometry:** distinguish the geometry recipe from the final mesh. Check winding, scale, normals and seams where relevant. Compare the edit to an unchanged control.
- **Animation:** give the timebase, frame numbers and the expected poses. Include a second camera if contact is hard to see.
- **Images:** use a fixed seed, lens, lighting, aspect ratio and sample count for a matched comparison. Distinguish original frames from composites or encoded output.
- **Performance:** report hardware, dimensions, workload, quality, worker count and whether caches were warm. Separate startup, preparation, rendering, encoding and writes. Don't extrapolate a thumbnail to a full sequence.
- **Interchange:** identify the native source, export profile and independent reader. State what cannot round-trip.

Only submit code and examples you can account for. Describe new dependencies, provenance, licenses and required attribution. Keep personal paths, secrets, raw journals, generated outputs, private production data and unrelated changes out of the diff.
