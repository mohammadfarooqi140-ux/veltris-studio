# CAD / 3D printing (Alpha.9)

Triangle-mesh CAD interchange and print analysis. **All units in this module
are millimetres.** Veltris scene meshes are metres — scale by 1000 at the
boundary (`scaleMesh(mesh, 1000)`, or `unit:"meter"` on the MCP tools).

## What is implemented

| Area | State |
| --- | --- |
| STL binary + ASCII import/export | Complete. Binary detected by size equation (headers starting with `solid` handled), vertices welded on import, multi-solid ASCII merged with a warning, degenerate triangles warned about, malformed files rejected with specific errors (truncation vs trailing bytes, non-finite coordinates, bad facet structure, triangle cap). |
| 3MF subset | Write: OPC package (deflated), mm unit, metadata, `basematerials`, per-triangle material (`pid`/`p1`; unassigned faces stay unassigned), one object per mesh. Read: model part via `_rels/.rels` (external targets refused), unit conversion to mm, mesh + component objects, build-item/component transforms (singular transforms rejected), object-level `pid`/`pindex` defaults, `printable="0"` items skipped, namespace-prefixed elements, CDATA/numeric entities. Colour/texture/composite property groups import with a warning and no material name. ZIP reader supports stored + deflate, verifies CRC/size and local/central name agreement, rejects zip64/encryption/multi-disk/traversal names. Not supported: textures, slice/beam-lattice/production extensions. |
| STEP | **Faceted AP214 writer, independently verified in OpenCascade** (see below). Part 21 file, `AUTOMOTIVE_DESIGN` schema, one `MANIFOLD_SOLID_BREP`/`CLOSED_SHELL` per body of planar `ADVANCED_FACE`s (one per triangle), shared `EDGE_CURVE`s with oriented-edge sense, SI millimetre units, full AP214 product-definition chain. Watertight + consistently oriented + outward winding required, refused otherwise (including cavity shells — no `BREP_WITH_VOIDS`). |
| Manifold analysis | `analyzeManifold`: undirected watertightness, directed-edge orientation consistency (catches single flipped faces the undirected check misses), boundary/non-manifold/degenerate counts, edge-connected shell count, Euler characteristic. `splitShells` separates bodies. |
| Printability | Verdict + grade (`ready` / `printable-with-warnings` / `not-printable`), watertightness, winding consistency, multi-body/floating-body warnings, build-volume fit (fits-after-reorientation is a warning, fits-nowhere is an error), support area, thin walls, labelled filament-mass/layer **estimate** (not a slicer toolpath). |
| Overhang | Downward faces past a threshold angle (material default); only faces resting wholly on the build plate are excluded from support area. |
| Orientation | All 24 axis-aligned rotations ranked by support area, height, base contact, and build-volume fit when a volume is given; `sitOnPlate` centres and drops to z=0. |
| Wall thickness | Inward-normal ray casting from sampled face centroids, BVH-accelerated; min/p5/median/mean, thin-face list, area-weighted thin fraction. Faces whose ray escapes are reported unmeasured, never guessed. |
| Dimensioned SVG drawing | Front/top/side orthographic views, overall dimension lines with arrowheads and mm labels, title block. |
| Material preview metadata | PLA/PETG/ABS/TPU/resin presets: density, temperatures, shrinkage + compensation scale, min wall, max overhang, preview colour/roughness/finish. |
| MCP tools | `cad.analyze`, `cad.export` (stl-binary/stl-ascii/3mf/step/svg), `cad.import`, `cad.orient`, `cad.drawing` — inline mesh or workspace STL/3MF source, new files under `exports/cad/` only. Server total 96 → 101 tools (integrated alpha.5–9; 84 → 89 on the alpha.3 base). |
| Printable example | `examples/printable-bracket.ts` → STL/3MF/STEP/SVG + JSON report in `examples/output/`. |

## Experimental / partial

- **STEP output is faceted.** Curved surfaces arrive as planar triangle
  faces because the source is a mesh. It is a real AP214 solid structure,
  not an analytic B-rep. **Verified in a third-party CAD kernel**
  (OpenCascade via cadquery-ocp, P4 lane): cube, L-bracket, 1280-triangle
  icosphere and a two-body part all transfer as valid solids
  (`BRepCheck` valid) with volume/area/bounding box matching the source
  mesh. That verification caught a real defect first: the original
  product-structure shortcut parsed as Part 21 but transferred **zero
  roots** in OpenCascade — the solid never reached the reader. The writer
  now emits the standard AP214 product-definition chain. STL/3MF were
  likewise cross-checked with trimesh in both directions (88 independent
  checks, 0 failures; harness in the P4 lane's `verify/`).
- **SVG drawing** projects mesh edges with no hidden-line removal and
  overall dimensions only (stated on the drawing). No section views, hole
  callouts, or GD&T.
- **Mass/layer numbers are estimates** from solid volume × shell/infill
  blend. Real values come from a slicer.
- **Orientation** is axis-aligned only; the score weights are a heuristic.

## Deferred (not claimed)

- STEP **import**; analytic surfaces/curves; a B-rep kernel; AP242 PMI,
  tolerances, assemblies with mates.
- Slicing / G-code generation; support-structure generation (only support
  *area* is measured).
- Arbitrary-angle orientation search; part splitting for build volume.
- 3MF textures, slice extension, beam lattice.

## Files

- `index.ts` — STL, overhang, orientation, wall thickness, printability, materials
- `formats.ts` — 3MF, STEP AP214 writer, SVG drawing, `STEP_FEASIBILITY`
- `zip.ts` — dependency-free ZIP/OPC writer+reader for 3MF
- `cad-tools.ts` — MCP tools
- `cad.test.ts` + `p4.test.ts` — roundtrip volume/manifold, malformed-input and analysis tests
- `benchmark.ts` — icosphere pipeline timings (`bun cad09/benchmark.ts [subdivisions]`)
- `examples/printable-bracket.ts` — end-to-end printable part
