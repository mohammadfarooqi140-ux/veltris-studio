# Optimisation, LOD & collision (Alpha.4)

Pure-TypeScript, dependency-free module. Everything is a pure function:
inputs are never mutated, outputs are fresh arrays, every run returns a
report with measured numbers. No third-party code — QEM simplification
(Garland & Heckbert's published method) and the incremental convex hull are
implemented here, so the only licence is this repo's Apache-2.0.

## Interface

Mesh shape is the one the rest of Veltris already uses
(`positions` / `indices` / `normals?` / `uvs?`, cf. `modeling/basis.ts`
`Mesh` and Scene meshes) plus optional `faceMaterials` — one material id
(or null) per triangle. That is how material boundaries travel through
simplification, merging, LODs and GLB primitive splitting.

```ts
import { simplifyMesh, generateLods, generateCollision, optimiseVertices,
         findRepeatedGeometry, mergeMeshes, writeGlb, PRESETS } from './optimise';

// Simplification — three stop modes, combinable (first reached wins):
simplifyMesh(mesh, { targetTriangles: 800 });
simplifyMesh(mesh, { targetRatio: 0.35 });        // or targetPercent: 35
simplifyMesh(mesh, { targetRatio: 0.1, maxError: 0.01 }); // error = est. world-unit deviation
simplifyMesh(mesh, { targetRatio: 0.5, ...PRESETS['game-ready'].simplify });

// LOD0 (vertex-optimised original) + LOD1..3, each simplified from LOD0
// (not chained), each with sampled deviation + suggested switch distance:
const chain = generateLods(mesh, { preset: 'balanced' });   // or ratios/simplify for custom

// Collision — kind auto-picked from usage, reasoning returned in guidance[]:
const col = generateCollision(mesh, { usage: 'static' });   // decomposition
generateCollision(mesh, { usage: 'dynamic' });              // single convex
generateCollision(mesh, { usage: 'character' });            // capsule
generateCollision(mesh, { kind: 'obb' });                   // aabb|obb|sphere|capsule|convex|decomposition
```

## What each piece does

- **`optimiseVertices`** — lossless: welds vertices identical in
  position+uv+normal (seams survive), drops degenerate/duplicate triangles
  and unused vertices, greedy cache-locality triangle reorder, first-use
  renumbering. Report includes measured vertex-reuse distance before/after.
- **`simplifyMesh`** — QEM edge collapse on position-welded nodes. Render
  vertices sharing a position (uv/normal seams) move together; pairing on
  collapse comes from the shared faces, so seams stay seams. Boundary,
  material-boundary and sharp-dihedral edges add penalty quadrics
  (`featureWeight`, `sharpAngleDeg`) and can be locked
  (`lockBoundary`, `lockMaterialBoundaries`). Collapses that flip a face,
  degenerate a face, or violate the link condition on a manifold edge are
  rejected and counted in the report. Normals are recomputed angle-weighted
  per render vertex (hard edges stay hard); `keepNormals` keeps input
  normals instead. A triangle's material never changes — triangles only die.
- **Presets** (`max-fidelity`, `balanced`, `game-ready`, `mobile`, `web`) —
  plain data in `simplify.ts`: feature weight, sharp angle, locks, LOD
  ratios, distance multiples. Nothing hidden; override any field, or pass
  raw `SimplifyOptions` for custom.
- **`generateLods`** — LOD0–3 with triangle/vertex counts, ratio to LOD0,
  sampled symmetric deviation (vertices + centroids, exact point-to-triangle
  distance), and a suggested switch distance (deviation ≈ 1px at 1080p/60°).
  Warns when a target ratio is unreachable or the chain is non-monotonic.
- **Collision** — AABB; OBB (PCA frame via Jacobi eigendecomposition, kept
  only if it beats the AABB); Ritter sphere; capsule (principal axis,
  segment-shrink search, contains every vertex); convex hull (incremental,
  face-capped at 512 by QEM, re-hulling and conservative expansion); approximate convex decomposition (recursive
  plane-split against a concavity-depth measure, `maxParts`/`concavity`
  targets, split rejected if it does not improve the worst child).
  Every shape reports volume, volume ratio vs the mesh (closed meshes only),
  and worst vertex outside the proxy.
- **Naming** — Godot: `<name>-convcolonly` for convex/decomposition
  (verified on Godot 4.8 headless: imports as `StaticBody3D` +
  `ConvexPolygonShape3D`; plain `-colonly` imports as a trimesh
  `ConcavePolygonShape3D`), `_LOD0..3` for levels. Unreal: `UCX_`/`UBX_`/
  `USP_`/`UCP_`. Unity: no name convention — assign in importer.
- **`findRepeatedGeometry`** — exact-duplicate and same-shape
  (translation + uniform scale) groups with instancing savings.
  Rotation and vertex-order permutations are *not* normalised — zero false
  positives, some misses.
- **`mergeMeshes`** — optional per-part translate/uniform-scale, material
  boundaries preserved.
- **`writeGlb`** — minimal GLB: one node per mesh, primitives split by
  material. For LOD+collision delivery; scene export stays with
  `world/glb.ts`.
- **`renderItems` / `renderLodSheet`** — dependency-free software rasteriser
  (own PNG encoder) for LOD comparison sheets and collision overlays.

## Static vs dynamic (the guidance the code returns)

Static world geometry can afford many exact-ish proxies — decomposition for
concave props. Dynamic rigid bodies want one fat stable shape (convex /
capsule / sphere); compound colliders cost solver time and jitter, and
concave trimesh colliders on moving bodies are a trap. Characters want a
capsule (slides over steps). Triggers want the cheapest covering volume.
Collision is per-object: decomposing a whole merged scene produces a few
huge overlapping hulls (measured in the evidence run) — generate per prop.

## Honest limits

- Deviation is a **sampled estimate**, not a Hausdorff bound; it can
  understate the worst point between samples.
- Feature preservation is penalty/lock based, not a guarantee: at
  aggressive ratios features still go. Measured example: the 304-tri gear
  at balanced LOD3 (54 tris) has sampled deviation 8% of diagonal — small
  mechanical meshes need `max-fidelity` or custom ratios. There is no
  view-dependent silhouette preservation.
- Decomposition is a plane-split approximation, not V-HACD: no
  voxelisation, no optimality, parts may overlap, thin diagonal features
  split poorly. A bumpy-but-convex mesh correctly stays one part.
- Capped convex hulls enclose the source points. If the reduced fit cannot
  be trusted or would be larger than the source AABB, it falls back to
  the enclosing box where the face cap permits; smaller impossible caps
  fail with a clear error. `maxFaces: Infinity` restores the exact hull.
- UVs: survivor uv is kept; a disjoint uv island far from the survivor's
  keeps its own vertex rather than smearing. Texture-space distortion is
  not optimised (no attribute quadrics).
- Skinning/morphs are not carried — simplify before binding, or treat
  output as a new static mesh. (Compare `interop06/optimize.ts`, which
  handles grid patches + skins on the delivery path; this module is the
  general-mesh path and does not replace it.)
- Performance is single-threaded JS: ~5.5k→1.4k tris in ~0.3s, 22k→5.6k in
  ~1.3s on the evidence VM (1.5 shared vCPU). Fine for authoring-time;
  not a per-frame runtime simplifier.

## Evidence

`bun --no-env-file optimise/evidence.ts <outdir>` regenerates the full run:
Lantern Isle roof + merged isle, gear, L-bracket, displaced sphere, torus —
LOD sheets, collision overlays, GLBs, benchmarks, and a Godot project whose
`check.gd` loads every GLB headless and counts mesh/collision nodes.
Tests: `bun --no-env-file test optimise/optimise.test.ts`.
