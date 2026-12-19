# CAD / 3D printing (Alpha.9)

Triangle-mesh CAD interchange and print analysis. **All units in this module
are millimetres.** Veltris scene meshes are metres — scale by 1000 at the
boundary (`scaleMesh(mesh, 1000)`, or `unit:"meter"` on the MCP tools).

## What is implemented

| Area | State |
| --- | --- |
| STL binary + ASCII import/export | Complete. Binary detected by size equation (headers starting with `solid` handled), vertices welded on import, malformed files rejected with specific errors (truncation, non-finite coordinates, bad facet structure, triangle cap). |
| 3MF subset | Write: OPC package, mm unit, metadata, `basematerials`, per-triangle material (`pid`/`p1`), one object per mesh. Read: model part via `_rels/.rels`, unit conversion to mm, mesh + component objects, build-item transforms, material names back onto faces. ZIP reader supports stored + deflate, verifies CRC/size, rejects zip64/encryption/traversal names. Not supported: textures, slice/beam-lattice/production extensions. |
| STEP | **Feasibility + faceted AP214 writer subset.** Part 21 file, `AUTOMOTIVE_DESIGN` schema, `MANIFOLD_SOLID_BREP`/`CLOSED_SHELL` of planar `ADVANCED_FACE`s (one per triangle), shared `EDGE_CURVE`s with oriented-edge sense, SI millimetre units, product structure. Watertight + outward winding required, refused otherwise. |
| Printability | Verdict + grade (`ready` / `printable-with-warnings` / `not-printable`), watertightness, winding, build-volume fit, support area, thin walls, labelled filament-mass/layer **estimate** (not a slicer toolpath). |
| Overhang | Downward faces past a threshold angle (material default), build-plate faces excluded from support area. |
| Orientation | All 24 axis-aligned rotations ranked by support area, height, base contact; `sitOnPlate` centres and drops to z=0. |
| Wall thickness | Inward-normal ray casting from sampled face centroids, BVH-accelerated; min/p5/median/mean, thin-face list. Faces whose ray escapes are reported unmeasured, never guessed. |
| Dimensioned SVG drawing | Front/top/side orthographic views, overall dimension lines with arrowheads and mm labels, title block. |
| Material preview metadata | PLA/PETG/ABS/TPU/resin presets: density, temperatures, shrinkage + compensation scale, min wall, max overhang, preview colour/roughness/finish. |
| MCP tools | `cad.analyze`, `cad.export` (stl-binary/stl-ascii/3mf/step/svg), `cad.import`, `cad.orient`, `cad.drawing` — inline mesh or workspace STL/3MF source, new files under `exports/cad/` only. Server total 96 → 101 tools (integrated alpha.5–9; 84 → 89 on the alpha.3 base). |
| Printable example | `examples/printable-bracket.ts` → STL/3MF/STEP/SVG + JSON report in `examples/output/`. |

## Experimental / partial

- **STEP output is faceted.** Curved surfaces arrive as planar triangle
  faces because the source is a mesh. It is a real AP214 solid structure,
  not an analytic B-rep. Verified structurally (entity references resolve,
  shell/edge counts); not yet opened in a third-party CAD kernel.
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
- `cad.test.ts` — roundtrip / malformed / analysis tests
- `benchmark.ts` — icosphere pipeline timings (`bun cad09/benchmark.ts [subdivisions]`)
- `examples/printable-bracket.ts` — end-to-end printable part
