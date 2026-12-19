# Semantic geometry (`semantic/`, alpha.5)

Pure TypeScript, zero dependencies, Apache-2.0 (no GPL or third-party code).
Units are metres, Y-up, CCW front faces. Inputs are never mutated;
malformed input throws `SemanticError` with a stable `code`
(`invalid_mesh`, `invalid_arguments`, `not_found`, `result_limit`) instead
of being guessed at — run `geometry.diagnose`/`geometry.repair` first for
broken meshes.

| File | What |
| --- | --- |
| `mesh.ts` | Types, strict validation, face geometry, median-partition triangle BVH (raycast / closest point), exact triangle distance/intersection |
| `select.ts` | Semantic selection by name glob, material, region (box/sphere/halfspace/cylinder), normal direction, face area, connected component; per-criterion funnel |
| `constraints.ts` | Alignment/distribution, grid/vertex/edge/face snapping, spatial constraint checking (exact clearance) + translation projection solver |
| `analysis.ts` | Wall thickness (inward-normal rays, area-weighted median, thin-face list) and clearance (BVH pair traversal, witness points, intersecting pairs, threshold band) |
| `holes.ts` | Boundary-loop extraction on welded topology; hole fill by minimum-area DP triangulation (ear clipping for large planar loops), optional Steiner refinement + fairing; 2D triangulation with holes |
| `uv.ts` | Planar/box/cylindrical/spherical UV projection with seam + distortion report |
| `examples.ts` | Architectural window and mechanical flange builders (named objects, per-face materials, true bolt holes) |
| `bench.ts` | Scale benchmarks with correctness anchors (`bun --no-env-file semantic/bench.ts`) |
| `semantic.test.ts` | Unit + example-regression + malformed-input tests |

MCP surface: `mcp/semantic-tools.ts` (`semantic.*`, 8 tools).
User-facing doc: `docs/semantic-geometry.md`.
Runnable example: `examples/semantic/window-and-flange.ts`.

Known limits are stated in `docs/semantic-geometry.md` — projections are
not chart unwraps, thickness is local ray thickness (not medial axis), the
constraint solver is translation-only, and pinched/non-manifold boundary
loops are reported, not filled.
