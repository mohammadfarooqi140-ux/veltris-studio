# Efficiency (Alpha.6)

Measured startup optimisation, dependency audit, modular distribution,
geometry caching, instancing, and WASM/browser prototypes. Everything here
is local and offline; nothing publishes, and `package.json` stays
`"private": true`.

## Startup: light discovery path

Before: `headless/cli.ts` statically imported `Engine`, whose graph is
150 files / ~901 KiB of source with 22 `three` imports, and whose
constructor spawns the native worker. Consequences, measured on this VM
(bare `bun -e` median 6.3 ms):

| route | before | after |
| --- | --- | --- |
| `--help` | 85.5 ms median, and **crashed** without `node_modules` (`Cannot find package 'three'`) | ~30 ms median, works with no `node_modules` and no native core |
| `capabilities` | 92.2 ms, failed `core_not_built` in a bare checkout | answers all 129 operations from the light registry |
| `describe OP` | 104.5 ms, failed `core_not_built` | answers from the light registry |
| `version` / real commands | unchanged | unchanged: dynamically imports `Engine` once, still requires the native core |

How: session operation specs moved to `refinement/operations.ts` (pure
data), `headless/registry.ts` composes the full registry from light modules
only, `capabilitiesResult`/`describeResult`/`encodeReply` are pure helpers
in `headless/queries.ts` shared by `Queries.execute` and the CLI, and
`failure()` moved to `app/guard.ts` (re-exported from `app/broker.ts`).
Discovery and execution use the identical registry object, so they cannot
drift. Note the behaviour change: `capabilities`/`describe` now succeed
without a built core instead of failing `core_not_built`; `version` still
reports the native ping and still fails honestly without one. JSONL/stdin
commands still go through `Engine` exactly as before.

Timings on this shared VM are noisy (bare-bun median swung 6–29 ms during
the run); the structural facts — no `three`, no native spawn, 9-file light
graph vs 150 — are the durable win.

## Dependency audit

- One runtime dependency: `three@0.160.0` (MIT). 62 non-test files import
  it, 7 import `GLTFLoader`. Installed size ~33 MB, `three.module.js`
  1.3 MB (655 KB minified); importing it alone measured ~54 ms median,
  which is why keeping it out of the discovery path matters.
- Dev only: `typescript`, `@types/bun`, `@types/three` (which drags in
  `fflate`/`meshoptimizer` type packages). None ship in the pack.
- No GPL or copyleft anywhere in the graph; licences are MIT/Apache-2.0
  (see `THIRD_PARTY_NOTICES.md`). No dependency was added by Alpha.6.
- Recommendation, not done: `three` is only needed by render/viewport
  routes. A future step could lazy-import it there too; that touches many
  call sites and needs its own regression pass.

## Modular distribution (safe, dry-run only)

`package.json` gained a `files` allowlist (runtime source dirs + docs/agent
+ launchers, tests excluded) and subpath `exports`
(`.`, `./headless`, `./cli`, `./optimise`, `./efficiency`,
`./efficiency/wasm`). `"private": true` is unchanged, so publishing stays
blocked; this only makes `npm pack` produce a sane artefact.

| `npm pack --dry-run` | before | after |
| --- | --- | --- |
| tarball | 14,718,139 B | 696,947 B (−95.3%) |
| unpacked | 28,661,816 B | 2,022,574 B |
| files | 567 | 287 |

Before, the pack carried example media (10.6 MB project JSON, 5.1 MB GLB,
2.7 MB MP4). After: no media, no tests, no `.env`/projects/exports/state.
The packed tree was extracted and its CLI `capabilities` + efficiency
import verified working with no `node_modules` present. The supported
distribution remains the portable release; the npm shape is a modular
source artefact for bun consumers (exports point at TypeScript).

## Geometry cache + instancing (`geometry.ts`)

- `GeometryCache`: bounded LRU keyed by canonical geometry bytes. A hash
  picks the bucket; hits are confirmed by exact byte comparison, so
  collisions cannot return wrong geometry. Clone-in/clone-out prevents
  mutation poisoning. `getOrCompute` caches derived work (normals, stats,
  LODs) per unique geometry. Malformed meshes are rejected, never cached.
- `planInstancing`: groups placements by exact geometry identity
  (byte-confirmed), per-instance matrix + material, with a byte/triangle
  savings report. Same-shape-under-transform detection stays in
  `optimise` `findRepeatedGeometry` (advisory); this planner is exact,
  which is the precondition for safe GPU/GLB instancing.

Benchmarks (`bun --no-env-file efficiency/bench.ts`, this VM, noisy):

- Derived normals, 12,096-tri sphere: uncached 4.4 ms median, cache hit
  2.2 ms (canonicalisation is the floor; pricier derived work wins more).
- 500 placements of one 304-tri gear: stored 26,240 B vs 13,120,000 B
  duplicated — 99.8% saved, 152,000 triangles placed from 304 stored.
  Planning measured comparable to `mergeMeshes` while producing the
  instanced form instead of a baked copy.

## WASM prototype (`wasm/`, EXPERIMENTAL)

`mesh-stats.c` → `mesh-stats.wasm` (1.3 KB, zero imports): bounds, area,
signed volume (bounds-corner relative, matching `meshStats`), degenerate
count. Rebuild:

```sh
clang --target=wasm32 -O3 -nostdlib -Wl,--no-entry -Wl,--export-memory \
  -Wl,--initial-memory=1048576 -o efficiency/wasm/mesh-stats.wasm \
  efficiency/wasm/mesh-stats.c
```

`wasm/mesh-stats.ts` is a host-agnostic loader (bytes in, no fs/DOM).
Measured on an 89,600-tri sphere: TS `meshStats` 284–556 ms median across
runs, WASM 4.9–12.7 ms (~44–99x), area agreeing to ~1e-9 relative
(positions cross as f32). Malformed input is rejected in the loader
(`validateMesh`) and again in the kernel (counts, index range, NaN).
Not wired into Engine/Broker; production stats remain `optimise/mesh`.

## Browser prototype (`browser/`, EXPERIMENTAL)

Zero-dependency wireframe viewer + WASM stats, strict CSP
(`default-src 'none'`, no inline script), bounded OBJ drop-in parsing.
Pure logic lives in `viewer-core.mjs` and is unit-tested under bun as
shipped. Serve over http (wasm fetch fails on `file://` in most browsers):

```sh
python3 -m http.server --directory efficiency  # then open /browser/ (wasm lives in ../wasm)
```

Not browser-verified in this run (no live browser in the specialist
environment); logic, CSP shape and ABI are test-covered, rendering is not.

## Tests

`bun test efficiency/efficiency.test.ts` — cache hit/eviction/mutation
isolation, instancing grouping/savings, WASM-vs-TS agreement, browser-core
parsing/projection, CLI fast path, and malformed-input rejection across
all of them. Regression: `headless/jsonl`, `app/guard`, `optimise` suites
and full `tsc --noEmit` pass. Engine/native routes were not exercised
beyond `core_not_built` honesty: this checkout has no built native core.

## QA1/QA2 continuation (alpha59-cont, on 94eda7d)

Defects found by probing the first pass, all fixed with tests:
- Browser serve instructions pointed at `efficiency/browser`, so the
  `../wasm/mesh-stats.wasm` fetch 404'd. Serve `efficiency/`, open
  `/browser/` (verified 200/200 over local http; still not live-browser
  rendered).
- Derived-value cache was unbounded (500 kinds stored under a 2 KiB
  budget): capped at 16 kinds/entry, oldest evicts, `derivedEvictions`
  in stats.
- LRU touch scanned with byte comparisons: now Map-order O(1)
  (5000 hits on oldest of 5000 entries: 812 ms -> 596 ms; remainder is
  canonicalisation, the content-addressing floor).
- `getOrCompute` canonicalised twice per miss (find + put): single pass now.
- `planInstancing` re-encoded the same object reference per placement:
  memoised within the call (synchronous, no mutation window).
- Identity strictness: non-string `faceMaterials` were coerced by
  TextEncoder (123 merged with '123'); now rejected, 1024-char cap.
  Singular/non-affine instance matrices rejected (all-zero slipped past
  the scale:0 check); mirror matrices still allowed. Non-string/huge
  placement names rejected.
- WASM loader rejects |position| beyond f32 range with a clear error
  instead of kernel rc -3. Browser core validates OBJ budgets (NaN
  disabled them), sphere radius, projection positions/scale. Drop handler
  size-gates before reading the file; WASM stats cached per mesh instead
  of recomputing on every orbit pointermove.

Re-measured this run (shared VM, other specialists running, noisy):
`--help` 30.4 ms median, `capabilities` 30.0 ms, `describe` 35.5 ms,
all with no node_modules. Bench: cache cold 7.52/warm 2.35 ms median
(3.2x), instancing 500 gears 99.8% bytes saved, WASM stats 12.3x TS on
89,600 tris under load (prior quieter run 44-99x). `npm pack --dry-run`:
701.0 kB tarball, 288 files, still `private: true`, not published.
Tests: efficiency 8/8. Regression: jsonl 4/4; app/guard cannot load in
this clone (no node_modules -> no `three`, pre-existing); optimise suite
had one far-origin hull test timeout under load at 60 s — untouched by
this change, flagged not hidden. Full `tsc` needs @types/bun from
node_modules, absent here.
