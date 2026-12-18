# meshrepair — geometry diagnostics & mesh repair (Alpha.4, Agent 3)

Diagnostics and repair for **broken** meshes: imported, damaged or
hand-authored geometry that the authoring-side tools reject outright.
`modeling/diagnose.ts`, `geometry04/shade.ts` (`seamAudit`,
`orientTriangles`) and the Rust kernel (`geometry/src/topology.rs` inspect,
`edit.rs` repair/weld) all throw on malformed input because they guard
authoring. This module has the opposite contract:

- `diagnoseMesh` **never throws on broken mesh content** (only on invalid
  options). NaN/Inf, out-of-range indices, wrong-length arrays and empty
  meshes are reported, not raised.
- `repairMesh` works on a copy. **The original is never mutated**, and
  id/name/material/transform/metadata are preserved. It returns a change
  summary, vertex/face source maps (`-1` = created), skipped operations
  with reasons, warnings, and before/after reports. Partial repair is
  labelled partial.
- No decimation, remeshing, self-intersection removal, UV unwrapping or
  rescaling is performed or claimed. Those are reported with a
  recommendation instead.

Units: metres, Y up, CCW front faces (repo convention).

## Interface

```ts
import { diagnoseMesh, repairMesh, diagnoseScene, repairScene, formatReport }
  from './meshrepair/index';

diagnoseMesh(mesh: MeshInput, options?: DiagnoseOptions): MeshReport
repairMesh(mesh: MeshInput, options?: RepairOptions): RepairResult
diagnoseScene(scene: Scene, options?): SceneReport      // app/contracts Scene
repairScene(scene: Scene, options?): { scene, results, before, after }
formatReport(report: MeshReport): string
```

`MeshInput` is deliberately tolerant: `positions`, `indices`, optional
`normals`, `uvs`, `materialId`/`material_id`, per-face `faceMaterialIds`,
`hardEdges`, `transform`, `metadata`. Any array may be missing,
wrong-length, or contain NaN/Inf/out-of-range values.

### Report shape

Each `Issue` carries: `meshId`, `severity` (`error|warning|info`),
`category`, `count`, bounded `samples` (default 16, `maxSamples`),
`recommendedRepair`, `safeAutoRepair` (fixed by the default conservative
pass without a judgement call), `exportImpact`, `renderImpact`.

Categories: `empty-mesh`, `malformed-arrays`, `non-finite-values`,
`invalid-indices`, `duplicate-vertices`, `duplicate-faces`,
`degenerate-faces`, `isolated-vertices`, `non-manifold-edges`,
`non-manifold-vertices`, `open-boundaries`, `small-holes`,
`inconsistent-winding`, `missing-normals`, `invalid-normals` (zero /
non-unit / non-finite / reversed-vs-faces), `missing-uvs`, `invalid-uvs`
(degenerate UV triangles), `invalid-materials`,
`disconnected-components`, `excessive-triangles` (budget default 250k, the
interop06 godot preset), `suspicious-scale` (extent window, extreme
aspect, zero/negative/extreme transform scale).

`stats` includes bounds/extent, surface area, signed volume (meaningful
only when `closedOrientedManifold`), per-component stats, boundary-hole
loops (edges, perimeter, fan-area estimate, small flag), geometric Euler
characteristic, and `topology: { indexed, geometric }`.

### Indexed vs geometric topology (important)

Topology is measured on two bases because each alone lies:

- **Indexed** = as authored/exported. A 24-vertex hard-edge cube has 24
  indexed boundary edges but is a perfectly good render mesh.
- **Geometric** = position-welded within `weldTolerance`. That cube is
  closed; but coincident separate solids in one mesh (Lantern Isle's
  overlapping authored boxes) look non-manifold/T-junctioned geometrically
  while being closed indexed solids.

Severity rules follow from this: seam-split-only boundaries and pure
UV/normal seam duplicate clusters are `info`; geometric-only non-manifold
edges (coincident solids) are `info` with basis
`geometric-coincident-solids`; indexed non-manifold edges are `error`;
winding conflicts are `error` on either basis (geometric catches flipped
seam faces indexed cannot see). Top-level `boundaryEdges` /
`nonManifoldEdges` / `windingConflicts` stats are geometric; both bases
are in `stats.topology`.

Known diagnostic limitation: a geometric boundary edge that lies along
another solid's face (T-junction from overlapping boxes) cannot be
distinguished from a real opening without a covered-edge test, so
exported Lantern Isle GLB reports `open-boundaries`/`small-holes`
warnings that are coincident-geometry artefacts, not visible holes.
Authored-form Lantern Isle reports zero errors.

## Repair

`mode: 'conservative'` (default) vs `'advanced'`; explicit options always
win over mode defaults.

| Operation | Conservative | Advanced | Notes |
|---|---|---|---|
| Drop invalid-index / non-finite faces | ✓ | ✓ | No safe guess for intended vertex |
| Merge duplicate vertices (`weldTolerance`, default 1e-6 m) | compatible only | compatible only | UV/normal/material seam clusters preserved + counted; `forceMergeSeams` (advanced only) destroys seams with a warning |
| Remove duplicate / degenerate faces | ✓ | ✓ | Duplicate key is geometric + per-face material |
| Remove unused vertices | ✓ | ✓ | Indices compacted, hard edges remapped |
| Fix winding | ✓ | ✓ | Parity BFS per component; orientation anchored by signed volume about centroid (exact for closed, warned heuristic for open; interior shells should disable `fixWinding`). Non-manifold/non-orientable parts left + reported |
| Fill small holes | opt-in | ✓ (≤24 edges) | Closed loop, planar within tolerance, single-material, centroid fan validated non-folding; every skip has a reason. No ear clipping |
| Recalculate normals | if missing/invalid | if missing/invalid | Angle-weighted; split at crease angle (default 60°), hard edges and material boundaries; `normalMode:'flat'` splits per face; indexed edges only, never smooths across a UV seam |
| Remove small fragments | request only | request only | `removeSmallFragments:{minFaces,minAreaRatio}`; largest component always kept |
| Split components | request only | request only | `splitComponents` returns per-component meshes with `#component-N` ids; refused in `repairScene` (would invent objects) |
| Generate missing UVs | request only | request only | Planar projection, labelled not-an-unwrap in warnings |
| Fallback material | request only | request only | `fallbackMaterialId`; unknown materials otherwise preserved + reported |

Preservation guarantees, all test-covered: original object untouched;
id/name/material/transform/metadata carried over; per-face materials
follow faces through removal/flip/fill; UVs follow vertices; seam
vertices are not merged by default; hard edges remapped (baked into split
normals when splitting, with a warning); `vertexSource`/`faceSource` map
every output element back to the original (`-1` = hole-fill created).

`repairScene` clones the scene, repairs each mesh buffer, and leaves
objects/materials/transforms/hierarchy exactly as authored (except an
explicit `fallbackMaterialId` reassignment). Shared-mesh/multiple-material
and missing mesh/material references are reported in `diagnoseScene`.

## Showcase

```sh
bun meshrepair/showcase.ts <output-dir> [asset.glb]
```

Damages a welded icosphere (hole, flipped faces, duplicates, degenerates,
invalid/NaN faces, near-duplicate + isolated vertices, debris fragment,
corrupt normals), diagnoses, repairs (advanced + fragment removal),
renders before/after PNGs with a built-in software rasteriser, times an
80k-triangle grid diagnosis, and optionally diagnoses + conservatively
repairs a real GLB (showcase-only reader for the static subset
`world/import.ts` accepts). Writes `before.png`, `after.png`,
`report.json`. The hole-fill fan is visible as a star patch in the after
render — fan fill is a closure, not a surface reconstruction.

## Performance (measured, this VM)

- Damaged sphere (1,285 tris): diagnose ~56 ms, advanced repair ~203 ms.
- Lantern Isle authored (55 meshes, 4,594 tris): scene diagnose
  ~0.3–0.6 s, repair + re-diagnose ~1.6–2.1 s (includes before/after
  scene reports).
- Lantern Isle GLB (55 primitives, 4,594 tris): diagnose ~81 ms,
  conservative repair ~305 ms, zero error issues after repair.
- 80k-triangle grid: diagnose ~1.7–3.0 s. **Large-mesh performance is
  PARTIAL**: no streaming/worker path; a 250k-triangle mesh will take
  several seconds to diagnose and longer to repair. Do not put this on a
  hot import path for large assets without a budget check first
  (`excessive-triangles` is reported, but diagnosis itself is O(n) with
  string-keyed maps).

## Integration notes

- Zero new dependencies; imports only the `Scene` type from
  `app/contracts`. Safe to call from headless/import paths.
- Suggested wiring (not done here, needs a product decision): run
  `diagnoseScene` after `world/import.ts` GLB import and surface issues
  as import warnings; offer `repairMesh` conservative as an explicit
  "repair" command beside the existing `repair_mesh` weld, not as a
  silent import step. Nothing here mutates a scene in place, so it fits
  the revision-guarded transaction model: repair, show the change
  summary, commit on approval.
- `tsconfig.json` include list gained `meshrepair/**/*.ts`.
