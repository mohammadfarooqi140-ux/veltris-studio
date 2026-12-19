# Modelling operations (alpha.5, unreleased)

Native polygon modelling in the Rust geometry kernel (`geometry/src/model05.rs`,
`geometry/src/generate05.rs`). Every operation is a pure function of its JSON
parameters, and the core stores those parameters in the scene: generators
(`create_extrusion`, `create_gear`, `create_bolt`, `create_nut`) keep their
parameter record on the mesh and edit through `set_generator`; mesh operators
(`bevel_edges`, `chamfer_edges`, `shell_mesh`, `inset_faces`,
`subdivide_surface`, `array_mesh`, …) live in the editable modifier stack and
edit through `set_modifier`. Nothing is baked until `bake_modifiers`.

Units are metres, Y is up. Results that claim to be solids are checked
closed-oriented-manifold with positive signed volume before they are returned.

## Generators

| Op | Parameters | Notes |
| --- | --- | --- |
| `create_extrusion` | `profile` [[x,z]…], `holes`, `height` (sign = direction), `base_y`, `top_scale`, `twist_deg`, `steps` | Ear-clipped caps: concave profiles and holes cap correctly. Profile and holes must be simple, holes strictly inside and disjoint. |
| `create_gear` | `module`, `teeth` 6–64, `thickness`, `bore_diameter`, `pressure_angle_deg` (20), `backlash`, `helix_angle_deg` | Involute flanks; below the base circle flanks are radial to the root circle (drafting approximation, not a hobbed-tooth simulation). Axis Y, centred. |
| `create_bolt` | `diameter`, `pitch`, `length`, `thread_length`, `head_height`, `across_flats`, `segments` (multiple of 6), `handedness` | Hex head, washer face, chamfered tip and crown, helical trapezoidal thread with runout to a plain shank. Axis Y, tip at origin. |
| `create_nut` | `diameter`, `pitch`, `height`, `across_flats`, `clearance`, `segments`, `handedness` | Hex nut, internal thread phase-shifted half a pitch against the mating bolt. Axis Y, base at origin. |

Thread model: one helical height field r(θ, y) with an ISO-metric-style
trapezoidal profile (crest flat P/8, root flat P/4, depth 0.541P), sampled on
a θ/y grid (16 rows per pitch) and wrapped seamlessly, so bolt and nut are
single watertight components. It is a mechanical approximation for modelling
and fit checks, not a tolerance-class certified fastener.

## Operators

- `bevel_edges {width, segments 1–16, profile round|flat, edges | angle_deg}` —
  bevel on a closed oriented manifold. `width` is the cut distance measured
  along each face from the corner (the previous all-edge chamfer semantics).
  Default selection is every non-flat edge (near-coplanar cap diagonals are
  skipped; coplanar faces merge first, so a triangulated flat cap bevels as
  one n-gon). `edges` selects explicit vertex pairs, `angle_deg` selects by
  face-normal angle (rim edges of a cylinder, tooth edges of a gear).
  Partial selections terminate with corner patches / merged corner cuts and
  T-junction splits, staying indexed-closed. Round profile is a quadratic
  Bézier through the original vertex.
- `chamfer_edges {width, edges | angle_deg}` — the single flat cut.
- `inset_faces {faces, distance | factor, depth}` — true in-plane offset by
  absolute `distance` (concave faces included) or the legacy centroid
  `factor` shrink. `depth` recesses (positive) or raises the inset face.
- `shell_mesh {thickness, direction inward|outward, open_faces}` — hollow a
  solid to a wall. Vertices offset to the intersection of offset face planes
  (exact for planar faces, least-squares otherwise). `open_faces` removes
  faces from both surfaces and rims the opening (open container); a sheet
  input becomes a slab. Refuses thickness that flips a face or consumes the
  solid.
- `subdivide_surface {levels, method catmull_clark|linear, crease_edges}` —
  Catmull-Clark with sharp creases: creased edges get midpoint edge points,
  two-crease vertices use the boundary rule, three or more stay fixed, and
  creases propagate to half-edges at every level.
- `array_mesh {mode linear|radial, count, offset, count2, offset2, axis,
  center, angle, radius}` — merged copies including the original. Linear
  supports a second direction (grid). Radial rotates about an axis line; a
  full turn divides evenly, a partial arc spans end to end; `radius` first
  moves the source centroid to that distance from the axis.

## MCP surface

`create_gear`, `create_bolt`, `create_nut` join `create_extrusion` (now the
native generator, with holes/taper/twist) as scene tools; `mesh_edit` accepts
the new operators (`chamfer_edges`, `shell_mesh`, `array_mesh`, plus the
extended `bevel_edges`/`inset_faces`/`subdivide_surface` arguments).
`resize_primitive` edits any generator's parameters. 101 tools advertised.

## Benchmarks

`cargo run --release -p veltris_geometry --example model05_bench` prints
median build times and watertightness evidence for the M8 bolt+nut, the
120 mm rounded enclosure (bevel + open shell), module-2 gears, and supporting
ops. All benchmark outputs are closed oriented manifolds.

## Known limits

- Bevel/chamfer need a closed oriented manifold; width must not consume a
  face edge. Corner patches around triangulated caps with holes may fan from
  their centroid (still indexed-closed, slightly tented).
- Shell self-intersection on strongly concave solids is caught through face
  flips and volume collapse, not a full arrangement test; very thick shells
  on concave parts can still self-intersect without flipping a face.
- Inset is per-face (individual faces, like Blender's inset without
  "individual" off); region inset across coplanar faces is not merged.
- Subdivision creases are sharp only (no semi-sharp weighting).
- Gear teeth below the base circle and thread profiles are approximations
  as described above; neither is manufacturing-certified.
