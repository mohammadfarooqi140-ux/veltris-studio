# Portable Windows x64: one prompt to your first scene

**Local candidate only.** This is the proposed portable route, not an announcement that a public binary is available. The current public alpha is source-only. Use the staged release fixture for review; do not try invented assets or unrelated mirrors.

~~~text
Install Veltris Studio locally from the official repository https://github.com/mohammadfarooqi140-ux/veltris-studio using its verified portable quick start. Make my first editable 3D scene: a floating island with a cottage, trees and a stone path. Show me the render and hand back the native project and GLB. Verify the files reopen and leave my existing work intact.
~~~

## For the coding agent

1. Confirm Windows x64 on a standard account and a writable local workspace. Use the official [repository](https://github.com/mohammadfarooqi140-ux/veltris-studio) and [releases](https://github.com/mohammadfarooqi140-ux/veltris-studio/releases) only. Consult the [machine entry](portable-quick-start.json). Use a compatible, explicitly approved release: acquire its pinned release record, independently vetted installer executable and matching ZIP. For candidate review use only the staged copies. Do not infer a download URL from the filenames below.
2. Before invoking the executable, obtain its expected SHA-256 and byte count from trusted release instructions (candidate QA: `Fixture trust.json` in the fixture root), and verify the local file. Review the [installer source](../tools/install-portable.ts) and [build recipe](portable-build.md), then install with normal host consent. The installer independently verifies the matching ZIP against the trusted record: product, Windows x64 target, version, filename, size, SHA-256 and internal manifest. These checks establish agreement with trusted release metadata, not publisher identity; metadata served from the same origin shares that origin's trust boundary. No signature is claimed.
3. In the directory containing verified candidate files, run the native bootstrap. Replace both directory placeholders with user-writable paths, or omit those overrides to use the defaults:

~~~powershell
& ".\veltris-install-0.1.0-alpha.1-p1rc1-windows-x64.exe" --record ".\portable-release.json" --archive ".\veltris-studio-0.1.0-alpha.1-p1rc1-windows-x64.zip" --install-root "<writable-per-user-app-folder>" --output "<new-scene-folder>"
~~~

This executable path uses no preinstalled Git, Bun, Node, Rust, compiler, SDK, Blender, PowerShell 7 or Veltris. The package includes its local runtime and native worker. After local acquisition the example needs no server or account. Pass `--profile cpu` for an explicit CPU preference. No global PATH changes or elevation are needed. Source build is the separate [developer route](setup.md).

4. Require a successful exit and parse the JSON output rather than scraping console text. Open the actual PNG and inspect the editable native project and GLB from the reported result. Display the PNG directly when private attachment is supported and approved; otherwise give direct paths under the return directory. Report the verified profile or warning, and offer the named edit. Do not claim that viewing a structural GLB proves matching appearance in other viewers.
5. Reuse the verified installation and choose another new output directory on repeat. Do not overwrite the first project. For a follow-up on a copy, run the installed launcher with:

~~~powershell
& "<installed-version-folder>\veltris.cmd" edit --project "<saved-scene.veltris.json>" --output "<new-edit-folder>" --profile cpu
~~~

The test edit sets `lantern-isle-roof` to slate blue and moves `lantern-isle-tree-west` left. `veltris.cmd first --output "<new-scene-folder>" [--seed <integer>] [--profile auto|cpu]` creates a fresh deterministic scene; `veltris.cmd version` probes the package. Stable outputs are `Lantern Isle.veltris.json`, `Lantern Isle.png`, `Lantern Isle.glb` and `receipt.json`. The PNG combines the saved scene's native render with a procedural dusk backdrop. The agent selects a supported recipe; the engine does not interpret arbitrary natural language or call a model service.

### Restricted machines

If the platform is unsupported, the release record, bootstrap or ZIP cannot be verified, or permissions block a safe install, stop and state the specific prerequisite. Do not route around consent, use an unverified mirror or silently build from source. A separately reviewed PowerShell source alternative is only for hosts whose existing execution policy already permits it; never change policy, pipe downloads into a shell or use the source alternative to elide an explicit host refusal. This release does not claim Windows ARM, macOS or Linux portable support.
