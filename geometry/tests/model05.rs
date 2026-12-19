use serde_json::{json, Value};
use veltris_geometry::{execute, inspect, Mesh};

fn build(op: &str, p: Value, m: Option<&Mesh>) -> Mesh {
    execute(op, &p, m).unwrap().0.unwrap()
}
fn cube(size: f64) -> Mesh {
    build("create_primitive", json!({"primitive":"cube","size":size}), None)
}
fn closed(m: &Mesh) -> f64 {
    let stats = inspect(m).unwrap();
    assert_eq!(stats["closed_oriented_manifold"], true, "{stats}");
    assert_eq!(stats["boundary_edges"], 0, "{stats}");
    assert_eq!(stats["loose_vertices"], 0, "{stats}");
    let v = stats["signed_volume"].as_f64().unwrap();
    assert!(v > 0., "{stats}");
    v
}
fn bounds(m: &Mesh) -> ([f64; 3], [f64; 3]) {
    let s = inspect(m).unwrap();
    let get = |k: &str| {
        let a = s["bounds"][k].as_array().unwrap();
        [a[0].as_f64().unwrap(), a[1].as_f64().unwrap(), a[2].as_f64().unwrap()]
    };
    (get("min"), get("max"))
}

#[test]
fn chamfer_and_bevel_all_selected_and_angle() {
    let base = cube(2.);
    // Regression: all-edge single segment matches the old chamfer shape.
    let chamfer = build("chamfer_edges", json!({"width":0.2}), Some(&base));
    assert_eq!(chamfer.faces.len(), 26);
    let v_chamfer = closed(&chamfer);
    assert!(v_chamfer < 8. && v_chamfer > 7.);
    // Round multi-segment bevel keeps more material than the flat cut.
    let bevel = build(
        "bevel_edges",
        json!({"width":0.2,"segments":4,"profile":"round"}),
        Some(&base),
    );
    let v_bevel = closed(&bevel);
    assert!(v_bevel > v_chamfer && v_bevel < 8., "{v_bevel} vs {v_chamfer}");
    assert!(bevel.faces.len() > chamfer.faces.len());
    // Flat profile with segments is a subdivided chamfer: same volume.
    let flat = build(
        "bevel_edges",
        json!({"width":0.2,"segments":3,"profile":"flat"}),
        Some(&base),
    );
    assert!((closed(&flat) - v_chamfer).abs() < 1e-9);
    // One selected edge terminates cleanly and stays indexed-closed.
    let one = build(
        "bevel_edges",
        json!({"width":0.15,"segments":3,"edges":[[4,5]]}),
        Some(&base),
    );
    let v_one = closed(&one);
    assert!(v_one < 8. && v_one > v_bevel, "{v_one}");
    // Angle selection on a cylinder picks the rim edges, not the sides.
    let cyl = build(
        "create_primitive",
        json!({"primitive":"cylinder","radius":1,"height":2,"segments":24}),
        None,
    );
    let rim = build(
        "chamfer_edges",
        json!({"width":0.1,"angle_deg":60}),
        Some(&cyl),
    );
    closed(&rim);
    let (_, hi) = bounds(&rim);
    assert!((hi[1] - 1.).abs() < 1e-9, "rim chamfer keeps height");
    // Non-convex solid: an L extrusion bevels on all edges.
    let l = build(
        "create_extrusion",
        json!({"profile":[[0,0],[2,0],[2,1],[1,1],[1,2],[0,2]],"height":1}),
        None,
    );
    closed(&l);
    let l_bevel = build("bevel_edges", json!({"width":0.08,"segments":2}), Some(&l));
    closed(&l_bevel);
}

#[test]
fn bevel_rejects_malformed_and_oversize() {
    let base = cube(2.);
    for p in [
        json!({"width":0}),
        json!({"width":-1}),
        json!({"width":2}),
        json!({"width":0.1,"segments":0}),
        json!({"width":0.1,"segments":99}),
        json!({"width":0.1,"profile":"spiky"}),
        json!({"width":0.1,"edges":[[0,99]]}),
        json!({"width":0.1,"edges":[[0,6]]}),
        json!({"width":0.1,"edges":[[0,1],[1,0]]}),
        json!({"width":0.1,"edges":[[0,1]],"angle_deg":30}),
        json!({"width":0.1,"angle_deg":270}),
        json!({"width":0.1,"angle_deg":179}),
    ] {
        assert!(execute("bevel_edges", &p, Some(&base)).is_err(), "{p}");
    }
    assert!(execute("chamfer_edges", &json!({"width":0.1,"segments":3}), Some(&base)).is_err());
    // Open sheet cannot bevel.
    let plane = build("create_primitive", json!({"primitive":"plane"}), None);
    assert!(execute("bevel_edges", &json!({"width":0.1}), Some(&plane)).is_err());
}

#[test]
fn inset_distance_depth_and_concave() {
    let base = cube(2.);
    // Distance inset of the top face with a recess: a square pocket.
    let pocket = build(
        "inset_faces",
        json!({"faces":[1],"distance":0.4,"depth":0.3}),
        Some(&base),
    );
    let v = closed(&pocket);
    // Pocket floor is 1.2 x 1.2, walls slope from the 2x2 rim: volume is
    // 8 minus the frustum (h/3)(A1+A2+sqrt(A1 A2)) = 0.1*(4+1.44+2.4).
    assert!((v - (8. - 0.784)).abs() < 1e-9, "{v}");
    // Raised inset (negative depth) adds material.
    let raised = build(
        "inset_faces",
        json!({"faces":[1],"distance":0.4,"depth":-0.3}),
        Some(&base),
    );
    assert!((closed(&raised) - (8. + 0.784)).abs() < 1e-9);
    // Legacy factor mode still works and is volume-neutral without depth.
    let legacy = build("inset_faces", json!({"faces":[1],"factor":0.5}), Some(&base));
    assert!((closed(&legacy) - 8.).abs() < 1e-9);
    // Concave face: inset the L top by distance.
    let l = build(
        "create_extrusion",
        json!({"profile":[[0,0],[2,0],[2,1],[1,1],[1,2],[0,2]],"height":1}),
        None,
    );
    // Top cap triangles are the first faces; inset a side quad instead:
    // face order is cap tris, then walls. Find a quad wall face.
    let wall = l.faces.iter().position(|f| f.len() == 4).unwrap();
    let inset = build(
        "inset_faces",
        json!({"faces":[wall],"distance":0.1,"depth":0.05}),
        Some(&l),
    );
    closed(&inset);
    for p in [
        json!({"faces":[1],"distance":0}),
        json!({"faces":[1],"distance":1.5}),
        json!({"faces":[1],"distance":0.2,"factor":0.5}),
        json!({"faces":[99],"distance":0.2}),
        json!({"faces":[],"distance":0.2}),
        // QA: depth bound — recess through the 2 m solid, and a raise
        // beyond the bounding-box diagonal, are both rejected.
        json!({"faces":[1],"distance":0.4,"depth":2.0}),
        json!({"faces":[1],"distance":0.4,"depth":5.0}),
        json!({"faces":[1],"distance":0.4,"depth":-5.0}),
        json!({"faces":[1],"factor":0.5,"depth":3.0}),
        // QA: opposing pockets whose combined frustums exceed the solid
        // volume flip the signed volume — rejected, not returned.
        json!({"faces":[0,1],"distance":0.1,"depth":1.2}),
    ] {
        assert!(execute("inset_faces", &p, Some(&base)).is_err(), "{p}");
    }
    // A deep-but-inside recess still works and keeps positive volume.
    let deep = build(
        "inset_faces",
        json!({"faces":[1],"distance":0.4,"depth":1.9}),
        Some(&base),
    );
    assert!(closed(&deep) > 0.);
}

#[test]
fn shell_closed_open_outward_and_sheet() {
    let base = cube(2.);
    let hollow = build("shell_mesh", json!({"thickness":0.25}), Some(&base));
    // Outer 2^3 minus inner 1.5^3.
    assert!((closed(&hollow) - (8. - 3.375)).abs() < 1e-9);
    // Open container: remove the top face, rim closes the wall.
    let open = build(
        "shell_mesh",
        json!({"thickness":0.25,"open_faces":[1]}),
        Some(&base),
    );
    let v_open = closed(&open);
    // Material = hollow minus the top wall slab (2x2x0.25 minus rim slope
    // effects): strictly between hollow and hollow-1.
    assert!(v_open < 8. - 3.375 && v_open > 8. - 3.375 - 1., "{v_open}");
    let (lo, hi) = bounds(&open);
    assert!((hi[1] - 1.).abs() < 1e-9 && (lo[1] + 1.).abs() < 1e-9);
    // Outward shell grows the solid: 2.5^3 - 2^3.
    let grown = build(
        "shell_mesh",
        json!({"thickness":0.25,"direction":"outward"}),
        Some(&base),
    );
    assert!((closed(&grown) - (15.625 - 8.)).abs() < 1e-9);
    // Sheet becomes a slab.
    let plane = build(
        "create_primitive",
        json!({"primitive":"plane","size":[2,1,3]}),
        None,
    );
    let slab = build("shell_mesh", json!({"thickness":0.2}), Some(&plane));
    assert!((closed(&slab) - 2. * 3. * 0.2).abs() < 1e-9);
    for p in [
        json!({"thickness":0}),
        json!({"thickness":1.5}),
        json!({"thickness":0.1,"direction":"sideways"}),
        json!({"thickness":0.1,"open_faces":[0,1,2,3,4,5]}),
        json!({"thickness":0.1,"open_faces":[99]}),
    ] {
        assert!(execute("shell_mesh", &p, Some(&base)).is_err(), "{p}");
    }
}

#[test]
fn extrusion_concave_holes_taper_twist() {
    // L profile area 3, height 2 => volume 6. Fan caps got this wrong
    // whenever the fan origin could not see the whole profile.
    let l = build(
        "create_extrusion",
        json!({"profile":[[0,0],[2,0],[2,1],[1,1],[1,2],[0,2]],"height":2}),
        None,
    );
    assert!((closed(&l) - 6.).abs() < 1e-9);
    // Plate with a square hole: (4 - 1) * 0.5.
    let plate = build(
        "create_extrusion",
        json!({"profile":[[0,0],[2,0],[2,2],[0,2]],
                "holes":[[[0.5,0.5],[1.5,0.5],[1.5,1.5],[0.5,1.5]]],
                "height":0.5}),
        None,
    );
    assert!((closed(&plate) - 1.5).abs() < 1e-9);
    // Two holes, reversed windings supplied by the caller.
    let plate2 = build(
        "create_extrusion",
        json!({"profile":[[0,0],[0,2],[4,2],[4,0]],
                "holes":[[[0.5,0.5],[0.5,1.5],[1.5,1.5],[1.5,0.5]],
                         [[2.5,0.5],[3.5,0.5],[3.5,1.5],[2.5,1.5]]],
                "height":1}),
        None,
    );
    assert!((closed(&plate2) - 6.).abs() < 1e-9);
    // Negative height flips cleanly.
    let down = build(
        "create_extrusion",
        json!({"profile":[[0,0],[1,0],[1,1],[0,1]],"height":-2}),
        None,
    );
    assert!((closed(&down) - 2.).abs() < 1e-9);
    let (lo, _) = bounds(&down);
    assert!((lo[1] + 2.).abs() < 1e-9);
    // Taper to a point-ish top and twist keep the solid closed.
    let tapered = build(
        "create_extrusion",
        json!({"profile":[[0,0],[2,0],[2,2],[0,2]],"height":2,"top_scale":0.5,"steps":4}),
        None,
    );
    let v = closed(&tapered);
    // Frustum: h/3 (4 + 1 + 2) = 14/3.
    assert!((v - 14. / 3.).abs() < 1e-9, "{v}");
    let twisted = build(
        "create_extrusion",
        json!({"profile":[[-1,-1],[1,-1],[1,1],[-1,1]],"height":2,"twist_deg":90,"steps":16}),
        None,
    );
    closed(&twisted);
    for p in [
        json!({"profile":[[0,0],[2,2],[2,0],[0,2]],"height":1}), // bowtie
        json!({"profile":[[0,0],[1,0],[2,0]],"height":1}),        // zero area
        json!({"profile":[[0,0],[1,0]],"height":1}),
        json!({"profile":[[0,0],[2,0],[2,2],[0,2]],"height":0}),
        json!({"profile":[[0,0],[2,0],[2,2],[0,2]],
               "holes":[[[3,3],[4,3],[4,4],[3,4]]],"height":1}), // hole outside
        json!({"profile":[[0,0],[2,0],[2,2],[0,2]],
               "holes":[[[0.5,0.5],[2.5,0.5],[2.5,1.5],[0.5,1.5]]],"height":1}),
        json!({"profile":[[0,0],[2,0],[2,2],[0,2]],"height":1,"top_scale":0}),
        json!({"profile":[[0,0],[2,0],[2,2],[0,2]],"height":1,"steps":0}),
    ] {
        assert!(execute("create_extrusion", &p, None).is_err(), "{p}");
    }
}

#[test]
fn subdivision_creases_stay_sharp() {
    let base = cube(2.);
    let smooth = build("subdivide_surface", json!({"levels":2}), Some(&base));
    closed(&smooth);
    // Crease the four vertical edges: corners stay on the original cube
    // silhouette in x/z while the rest rounds.
    let vertical: Vec<Value> = [(0, 4), (1, 5), (2, 6), (3, 7)]
        .iter()
        .map(|(a, b)| json!([a, b]))
        .collect();
    let creased = build(
        "subdivide_surface",
        json!({"levels":2,"crease_edges":vertical}),
        Some(&base),
    );
    closed(&creased);
    let (_, hi_s) = bounds(&smooth);
    let (_, hi_c) = bounds(&creased);
    assert!(hi_c[0] > hi_s[0] + 0.03, "crease keeps width: {hi_c:?} vs {hi_s:?}");
    assert!((hi_c[0] - 1.).abs() < 0.1);
    // Creasing every edge reproduces the cube (linear limit).
    let mut all = Vec::new();
    for f in &base.faces {
        for i in 0..f.len() {
            let (a, b) = (f[i], f[(i + 1) % f.len()]);
            if a < b {
                all.push(json!([a, b]));
            }
        }
    }
    all.sort_by(|a, b| a.to_string().cmp(&b.to_string()));
    all.dedup();
    let sharp = build(
        "subdivide_surface",
        json!({"levels":2,"crease_edges":all}),
        Some(&base),
    );
    assert!((closed(&sharp) - 8.).abs() < 1e-9);
    for p in [
        json!({"levels":1,"crease_edges":[[0,6]]}),
        json!({"levels":1,"crease_edges":[[0,99]]}),
        json!({"levels":1,"crease_edges":[[0,1],[1,0]]}),
        json!({"levels":1,"crease_edges":[]}),
    ] {
        assert!(execute("subdivide_surface", &p, Some(&base)).is_err(), "{p}");
    }
}

#[test]
fn arrays_linear_grid_radial() {
    let base = cube(1.);
    let linear = build(
        "array_mesh",
        json!({"count":3,"offset":[2,0,0]}),
        Some(&base),
    );
    assert!((closed(&linear) - 3.).abs() < 1e-9);
    let grid = build(
        "array_mesh",
        json!({"count":3,"offset":[2,0,0],"count2":2,"offset2":[0,0,3]}),
        Some(&base),
    );
    assert!((closed(&grid) - 6.).abs() < 1e-9);
    let one = build("array_mesh", json!({"count":1}), Some(&base));
    assert!((closed(&one) - 1.).abs() < 1e-9);
    // Radial: source moved to radius 3, four copies around Y.
    let radial = build(
        "array_mesh",
        json!({"mode":"radial","count":4,"axis":"y","radius":3}),
        Some(&base),
    );
    assert!((closed(&radial) - 4.).abs() < 1e-9);
    let (lo, hi) = bounds(&radial);
    assert!((hi[0] - 3.5).abs() < 1e-9 && (lo[0] + 3.5).abs() < 1e-9, "{lo:?} {hi:?}");
    assert!((hi[2] - 3.5).abs() < 1e-9 && (lo[2] + 3.5).abs() < 1e-9);
    // Partial arc spans end to end.
    let arc = build(
        "array_mesh",
        json!({"mode":"radial","count":3,"axis":"y","radius":2,"angle":std::f64::consts::PI}),
        Some(&base),
    );
    closed(&arc);
    let (lo, hi) = bounds(&arc);
    assert!(hi[2] > 2. && lo[2] < -2., "{lo:?} {hi:?}");
    for p in [
        json!({"count":3}),
        json!({"count":3,"offset":[0,0,0]}),
        json!({"count":0,"offset":[1,0,0]}),
        json!({"mode":"spiral","count":3}),
        json!({"mode":"radial","count":3,"axis":"w"}),
        json!({"mode":"radial","count":3,"angle":0}),
        json!({"mode":"radial","count":3,"angle":99}),
        json!({"count":100,"offset":[2,0,0],"count2":100,"offset2":[0,0,2]}),
    ] {
        assert!(execute("array_mesh", &p, Some(&base)).is_err(), "{p}");
    }
}

#[test]
fn bolt_and_nut_threaded_watertight() {
    // M8 x 1.25, 24 mm shaft, dimensions in metres.
    let bolt = build(
        "create_bolt",
        json!({"diameter":0.008,"pitch":0.00125,"length":0.024}),
        None,
    );
    let v = closed(&bolt);
    let (lo, hi) = bounds(&bolt);
    assert!((lo[1]).abs() < 1e-12);
    // Head top = length + 0.7d; across flats 1.6d across x (flat facing x
    // means x extent is the across-flats, z extent corner to corner).
    assert!((hi[1] - (0.024 + 0.0056)).abs() < 1e-9, "{hi:?}");
    assert!((hi[0] - 0.0064).abs() < 1e-9, "{hi:?}");
    assert!(hi[2] > hi[0]);
    // Shaft volume sanity: between minor and major cylinder volumes.
    let shaft_min = std::f64::consts::PI * (0.00332f64).powi(2) * 0.024;
    let shaft_max = std::f64::consts::PI * (0.004f64).powi(2) * 0.024;
    assert!(v > shaft_min && v < shaft_max + 0.0000006, "{v}");
    // Thread actually undulates: shaft vertices span root..major radius.
    let radii: Vec<f64> = bolt
        .vertices
        .iter()
        .filter(|p| p[1] > 0.004 && p[1] < 0.020)
        .map(|p| (p[0] * p[0] + p[2] * p[2]).sqrt())
        .collect();
    let rmin = radii.iter().fold(f64::MAX, |a, &b| a.min(b));
    let rmax = radii.iter().fold(0f64, |a, &b| a.max(b));
    assert!(rmin < 0.0035 && rmax > 0.00395, "{rmin} {rmax}");
    // Partial thread with plain shank, left-hand variant.
    let partial = build(
        "create_bolt",
        json!({"diameter":0.01,"pitch":0.0015,"length":0.04,"thread_length":0.02,
               "handedness":"left","segments":60}),
        None,
    );
    closed(&partial);
    let nut = build(
        "create_nut",
        json!({"diameter":0.008,"pitch":0.00125}),
        None,
    );
    let vn = closed(&nut);
    let (_, hi) = bounds(&nut);
    assert!((hi[1] - 0.0068).abs() < 1e-9);
    // Nut material is less than the hex prism, more than half of it.
    let hex_area = (3.0f64.sqrt() / 2.) * 0.0128f64.powi(2);
    assert!(vn < hex_area * 0.0068 && vn > hex_area * 0.0068 * 0.45, "{vn}");
    for (op, p) in [
        ("create_bolt", json!({"diameter":0.008,"pitch":0.01,"length":0.02})),
        ("create_bolt", json!({"diameter":0.008,"pitch":0.00125,"length":0.001})),
        ("create_bolt", json!({"diameter":0.008,"length":0.02,"thread_length":0.03})),
        ("create_bolt", json!({"diameter":0.008,"length":0.02,"segments":70})),
        ("create_bolt", json!({"diameter":0.008,"length":0.02,"handedness":"both"})),
        ("create_bolt", json!({"diameter":-1,"length":0.02})),
        ("create_nut", json!({"diameter":0.008,"pitch":0.00125,"height":0.0005})),
        ("create_nut", json!({"diameter":0.008,"pitch":0.00125,"across_flats":0.008})),
        ("create_nut", json!({"diameter":0.008,"pitch":0.00125,"clearance":0.01})),
    ] {
        assert!(execute(op, &p, None).is_err(), "{op} {p}");
    }
}

#[test]
fn parametric_gear_involute_bore_helix() {
    // Module 2 mm, 18 teeth: pitch diameter 36 mm, tip 40 mm, root 31 mm.
    let gear = build(
        "create_gear",
        json!({"module":0.002,"teeth":18,"thickness":0.01,"bore_diameter":0.01}),
        None,
    );
    let v = closed(&gear);
    let (lo, hi) = bounds(&gear);
    assert!((hi[0] - 0.02).abs() < 1e-9, "{hi:?}");
    assert!((lo[0] + 0.02).abs() < 1e-9);
    assert!((hi[1] - 0.005).abs() < 1e-12 && (lo[1] + 0.005).abs() < 1e-12);
    // Volume between root-disc-minus-bore and tip-disc-minus-bore.
    let disc = |r: f64| std::f64::consts::PI * (r * r - 0.005f64.powi(2)) * 0.01;
    assert!(v > disc(0.0155) && v < disc(0.02), "{v}");
    // More teeth at the same module => larger gear; bore is optional.
    let big = build(
        "create_gear",
        json!({"module":0.002,"teeth":36,"thickness":0.008}),
        None,
    );
    closed(&big);
    let (_, hi) = bounds(&big);
    assert!((hi[0] - 0.038).abs() < 1e-9);
    // Rim chamfer by angle selection on the toothed profile.
    let chamfered = build(
        "chamfer_edges",
        json!({"width":0.0002,"angle_deg":60}),
        Some(&gear),
    );
    closed(&chamfered);
    // Helical variant stays closed.
    let helical = build(
        "create_gear",
        json!({"module":0.002,"teeth":18,"thickness":0.012,"bore_diameter":0.01,
               "helix_angle_deg":20}),
        None,
    );
    closed(&helical);
    for p in [
        json!({"module":0.002,"teeth":5,"thickness":0.01}),
        json!({"module":0.002,"teeth":18,"thickness":0.01,"bore_diameter":0.03}),
        json!({"module":0.002,"teeth":18,"thickness":0.01,"pressure_angle_deg":60}),
        json!({"module":0,"teeth":18,"thickness":0.01}),
        json!({"module":0.002,"teeth":18,"thickness":-1}),
        json!({"module":0.01,"teeth":6,"thickness":0.01,"bore_diameter":0.05}),
    ] {
        assert!(execute("create_gear", &p, None).is_err(), "{p}");
    }
}

#[test]
fn rounded_enclosure_benchmark_shape() {
    // Rounded enclosure: bevelled box, shelled open at the top, inset
    // floor detail. Face 1 of the cube is the top; after bevel the shrunk
    // original faces keep their ids, so open_faces [1] still opens the top.
    let body = cube(0.12);
    let rounded = build(
        "bevel_edges",
        json!({"width":0.012,"segments":4,"profile":"round"}),
        Some(&body),
    );
    closed(&rounded);
    let enclosure = build(
        "shell_mesh",
        json!({"thickness":0.003,"open_faces":[1]}),
        Some(&rounded),
    );
    let v = closed(&enclosure);
    // Wall material is a small fraction of the solid.
    assert!(v > 0. && v < 0.12f64.powi(3) * 0.35, "{v}");
    let (_, hi) = bounds(&enclosure);
    assert!((hi[1] - 0.06).abs() < 1e-9);
}
