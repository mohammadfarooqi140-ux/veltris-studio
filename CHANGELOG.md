# Release notes

## Veltris Studio v0.1.0-alpha.1

**Source alpha** for developers and coding agents. Build an editable scene locally, change a part, animate it and export a GLB. The normal headless workflow uses a local CPU process and does not require a hosted AI account or a desktop editor.

### Try it

- Read [installation](docs/setup.md), then run `bun --no-env-file run setup --check` and `bun --no-env-file run setup` from the source root. Setup builds the core, runs a version check and creates a [paperweight](examples/first-scene.ts). Keep the native save for editing.
- Run the [hinged case](docs/agent/quickstart.md) to check a targeted edit and the exported rotation channel.
- Watch [Brass & Tides](docs/media/brass-and-tides.mp4), then build the [examples](examples/showcase091/README.md). Rotate the Tidekeeper lamp's elbow and compare the saved scene data before and after the edit.
- Explore the [CLI](docs/cli.md) and [TypeScript API](docs/api.md). The version probe separates the product release `0.1.0-alpha.1` from the compatible `project: 6` and native module versions.

### What is included

- Revision-checked edits, procedural geometry and materials, animation, CPU inspection, optional ray rendering and asset exchange.
- Local setup and offline options, an [agent guide](AGENTS.md), operation discovery and public examples.
- A separate [experimental character study](cinema07/desk/README.md) checks a concierge's fingertip contact, gaze and balance over a two-second bell press.
- Invalid UTF-8 in a CLI JSON Lines record is isolated from neighboring records. The separate native response limit counts UTF-8 bytes per payload, excluding its terminating line feed.
- Interior sampling for curved surfaces with straight edges. Previously saved geometry needs an explicit rebuild to adopt the change.
- Wrapped and compound rotation interpolation, endpoint sampling and editorial invalidation for partial audio intervals. Sparse arrays are rejected as cache inputs.

### Known limits

The reference host is Windows x64 GNU. Linux, macOS and Windows MSVC are not verified here. No high-end GPU or cluster performance claim is made. Fine edges, low-sample lighting, character motion and exported material fidelity still need visual review. The optional movie path needs external tools. [Roadmap](ROADMAP.md) · [Security](SECURITY.md) · [Apache-2.0](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
