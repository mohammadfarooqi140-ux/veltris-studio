# meshboolean — general mesh booleans (Alpha.5, Specialist 1)

Union / intersection / difference for arbitrary **closed, oriented,
watertight** triangle meshes: concave solids, faceted spheres/cylinders,
coplanar contact, containment and disjoint cases. This is the general
route beyond the native axis-aligned box CSG (`apply_boolean` /
`boolean_box`, still the fast editable route for box cutters) and the
sampled field CSG in `geometry04/field.ts` (approximate surface).

```ts
import { booleanUnion, booleanDifference, booleanIntersection, meshBoolean }
  from './meshboolean/index';

const r = booleanDifference(ball, drill);   // { mesh, stats, validation, warnings }
r.mesh;              // { name, positions, indices } — welded, watertight
r.stats;             // method, volumes, candidate/intersecting pairs, counts
r.validation;        // watertight, components, euler characteristic, volume
```

MCP: `geometry.boolean` (two operands, one source each with `a_`/`b_`
prefixes: inline mesh, saved project, or workspace GLB; writes a GLB +
JSON report under `exports/geometry/`).

## Method

Implemented from first principles in `index.ts` (no third-party code):

1. **Validate** each operand: finite coordinates, in-range indices, no
   degenerate/duplicate faces, every undirected edge shared by exactly
   two oppositely-wound triangles after geometric vertex welding
   (seam-split vertices are fine), positive signed volume.
2. **Broadphase** AABB tree over operand B; every candidate pair gets an
   exact triangle/triangle intersection test producing splitting
   segments (shared segment for transversal crossings, clipped edges for
   coplanar overlap).
3. **No intersections** → containment classification (ray parity per edge-connected surface shell) and the
   exact operand geometry is returned; disjoint/contained volumes are
   bit-exact.
4. **Otherwise** split every triangle by its intersection segments
   (recursive half-plane splitting) and classify each piece by
   result-solid membership on both sides of the piece. Keep / flip
   (difference cavity walls) / drop; coincident shared faces are kept
   only from operand A so they appear exactly once.
5. **Assemble**: triangulate convex pieces, weld vertices, cancel
   coincident opposite-wound faces, stitch T-junctions, compact.
6. **Validate the result** as a closed oriented manifold. Failure is a
   structured `BooleanError` (`NON_WATERTIGHT_RESULT`), never a silently
   broken mesh — e.g. solids touching only along an edge have a genuinely
   non-manifold union and are rejected (pass `requireWatertight: false`
   to inspect such a result anyway).

Epsilon is scale-relative (default `1e-9` × combined bbox diagonal), so
millimetre and 100 m operands both work; raise `epsilonScale` for
near-coplanar operands.

Compound operands can contain disconnected solid components or inward-wound cavity walls. With no intersecting boundary triangles, the implementation retains each qualifying shell separately; an unreferenced vertex cannot serve as a containment witness. Operand ordering does not change the material represented. On a cut, only the selected boundary from B is reversed. Genuine boundary contact still takes the arrangement route.

## Limits

- Operands must already be watertight solids; open/non-manifold/inverted
  input is rejected with a structured error (run `geometry.repair` first).
- Self-intersecting operands are not detected; results are undefined.
- UVs/normals/materials are not carried through (positions + indices).
- Configurations closer than ~1e-9 of the bbox diagonal may classify as
  coplanar/touching.
- Empty results (disjoint intersection, A−A) are valid empty meshes.
- Per-operand cap: 250,000 triangles (`maxTriangles` option).

## Tests & benchmark

```sh
bun test meshboolean/index.test.ts   # boxes/spheres/cylinders/concave/
                                     # coplanar/malformed/volume/regression
bun meshboolean/bench.ts             # median wall times by size
```
