# First useful result: a hinged case

From a new checkout, follow [setup](../setup.md). Build the core, not just the TypeScript client. The commands below run at the repository root. Dependency installation may require access to approved package registries or populated caches. Operation after setup is local.

**Copyable request for a coding agent**

> Start from the case example. Save the closed case, open the lid without moving the base and save again. Reopen the second project in a fresh engine. Show me the GLB rotation target, paths for both native saves and any export warnings. Estimate the preview cost but do not render.

Use this brief with an external agent or follow the same steps yourself. The engine takes structured requests, not this paragraph.

## 1. Check the transport

```sh
bun --no-env-file headless/cli.ts version
bun --no-env-file headless/cli.ts describe preview_transaction
bun --no-env-file docs/agent/check-manifest.mjs
```

Look for an OK version reply with a native probe and `result.release` of `0.1.0-alpha.5` (unreleased candidate source on this branch; published alpha.2 packages report `0.1.0-alpha.1`). The checker walks every page and compares the reviewed index to the installed registry. It does **not** exercise every edit. If it reports drift, inspect the installed descriptors before working. See [discovery](discovery.md).

## 2. Make, edit, reopen and export

Read [hinge.mjs](hinge.mjs). Run **one** of the following. The first command plans the still and writes no pixels. The second also attempts one small inspection image. Each run uses a fresh random name and leaves its journal and outputs in the checkout.

```sh
bun --no-env-file docs/agent/hinge.mjs
```

Or, if one cheap preview is allowed:

```sh
bun --no-env-file docs/agent/hinge.mjs --preview
```

The exercise previews 14 objects before committing, saves a closed version, moves the lid group without moving its base, adds one rotation clip and saves a second version. A new engine reopens that file. The script verifies the recorded hashes and a rotation channel targeting the hinge inside the exported GLB. This is a structural smoke check, not independent file validation or a movie.

Use the receipt, not guessed names:

| Field | What to inspect |
| --- | --- |
| `name` | Session slug. Use this with `session_resume`, not with `open_project`. |
| `rest`, `edited` | Separate `projects/*.veltris.json` files. A fresh run should end at revision 4 with 14 objects. |
| `export`, `clips`, `warnings` | An `exports/*.glb` file with one clip. Look for omitted data. |
| `still` | If requested and admitted, a 160 by 120 JPEG in `deliveries/`. Otherwise the reason no image was made. |
| `imageIssues`, `timing` | Diagnostics and measured timing for the image only. Investigate nonzero flags; they are not a validator verdict. |

The preview gate requires an automatic decision and a positive high estimate no greater than 10 seconds. This is an **estimate filter**, not a wall-clock guarantee. The plain inspection still shows the authored pose, not the whole clip. At this size, look for a supported open teal lid, dark liner, fixed base and small brass catch. Do not judge thin-edge quality at thumbnail resolution.

## 3. Try your own edit

Use [editing](editing.md) to fork the **edited** basename and change only the catch. For a shape built from a profile rather than boxes, see [the modeling example](../../examples/first-scene.ts). [Recovery](recovery.md) explains what to keep if you stop halfway. Do not delete other sessions or overwrite the example's first save.
