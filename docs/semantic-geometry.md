# Semantic geometry (alpha.5)

Semantic geometry lets an agent work with named parts and meaning —
"the glass faces", "keep 3 mm clear of the frame", "how thin is this
wall" — instead of raw triangle indices. It is a pure-TypeScript library
(`semantic/`, zero dependencies) exposed over MCP as eight `semantic.*`
tools. Units are metres, Y-up. Inputs are inline named objects
(`{id, name, position?, mesh:{positions, indices, faceMaterialIds?}}`)
because names and per-face materials are the point; a merged GLB would
lose them. Malformed meshes are rejected with a stable error code — run
`geometry.diagnose` / `geometry.repair` first for broken input.

## Tools

| Tool | What |
| --- | --- |
| `semantic.select` | Faces by name glob, material, region (box/sphere/halfspace/cylinder on centroids), normal direction + angle, face-area window, connected component; criteria AND together, with a per-criterion funnel |
| `semantic.align` | Exact alignment translations (min/center/max/centroid, reference or target) or even distribution; returns moves, mutates nothing |
| `semantic.snap` | Snap a point to grid / vertex / edge / face candidates (exact closest points), ranked, with `maxDistance` and axis restriction |
| `semantic.constraints` | Check min/max clearance (true triangle distance), non-intersecting, aligned/coplanar, inside-region, centroid distance, parallel/perpendicular; `solve:true` projects translations until satisfied, reporting unsolved residuals |
| `semantic.thickness` | Wall thickness by inward-normal rays: distribution, area-weighted median, thin faces, per-material breakdown, no-hit count for open shells |
| `semantic.clearance` | Exact minimum distance between two meshes with witness points/faces, intersecting-pair count, threshold band |
| `semantic.fill_holes` | Hole reconstruction by minimum-area triangulation (ear clipping for large planar loops); per-hole filled/skipped reasons, measured `watertightAfter` |
| `semantic.uv` | Planar/box/cylindrical/spherical projection UVs with seam report (seam edges/length, split vertices, degenerate/mirrored faces, area distortion) |

`semantic.fill_holes` and `semantic.uv` return the mesh inline when small
(or `include_mesh:true`); `output_name` also writes a new
`exports/semantic/<output_name>-filled.json` / `-uv.json`, never
overwriting. All other tools are read-only.

## Worked examples

`examples/semantic/window-and-flange.ts` builds both fixtures from
`semantic/examples.ts` and runs the queries below; the same fixtures are
regression tests in `semantic/semantic.test.ts`.

- **Architectural window** — 3.0 × 2.4 m wall panel, 0.2 m thick, centred
  1.2 × 1.2 m opening, timber frame + mullion, stone sill, 6 mm glass pane
  with a 5 mm gap to the frame. Selection finds the 12 glass faces by
  material and the 8 wall front faces by name + normal; thickness reports
  0.2 m wall / 6 mm glass minima; clearance glass↔frame measures 5 mm.
- **Mechanical flange** — 200 mm OD, 24 mm plate, 80 mm bore, raised hub,
  8 × 18 mm bolt holes on a 160 mm PCD (caps triangulated with true holes,
  not faked), one 16 mm bolt shaft in a hole. Area-weighted median
  thickness is the 24 mm plate; bolt↔flange clearance measures ≈0.92 mm
  (1 mm radial nominal, polygonised circles); deleting 30 cap faces and
  running `semantic.fill_holes` reconstructs to measured watertight.

## Method notes and limits

- **Thickness** is local ray thickness from face centroids, not medial-axis
  thickness. Hole/bore wall faces measure across the hole diameter and edge
  slivers across the part, so the headline number is the area-weighted
  median; `thinFaces` lists local minima. Open shells report `noHit`
  samples instead of inventing a thickness. Winding must be outward.
- **Clearance** is exact triangle–triangle distance (BVH pair traversal
  with AABB pruning). Touching/coplanar contact counts as intersecting.
- **Hole fill** improves on the centroid fan in `geometry.repair`:
  minimum-area DP triangulation follows concave and gently curved loops
  (no fan centre outside the material), ear clipping handles large planar
  loops, and optional refinement adds Steiner centroids + fairing.
  Pinched loops, open chains, oversize loops and mixed-material loops
  (without a caller-chosen `fillMaterial`) are skipped with reasons.
- **UV** is projection, not chart unwrapping — right for panels, pipes,
  flanges and domes where an axis is meaningful. The seam report states
  where seams fall and how much area distortion results; spherical poles
  pinch and back-facing planar faces mirror (both counted).
- **Constraint solving** is translation-only projection. Angular and
  non-intersecting constraints are check-only; intersecting pairs need a
  caller-chosen separating direction (separate first, then
  `minClearance`). Conflicting constraints return measured residuals.
- Caps: 1,000,000 triangles per mesh, 256 objects. Benchmarks with
  correctness anchors: `bun --no-env-file semantic/bench.ts`.
