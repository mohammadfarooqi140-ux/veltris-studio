use serde_json::{json, Value};
use veltris_geometry::{execute, glb, inspect, normals, triangles, validate, Mesh};
fn build(op: &str, p: Value, m: Option<&Mesh>) -> Mesh {
    execute(op, &p, m).unwrap().0.unwrap()
}
fn primitive(p: Value) -> Mesh {
    build("create_primitive", p, None)
}
fn cube() -> Mesh {
    primitive(json!({"primitive":"cube","size":2}))
}
fn closed(m: &Mesh) -> f64 {
    let stats = inspect(m).unwrap();
    assert_eq!(stats["closed_oriented_manifold"], true, "{stats}");
    let v = stats["signed_volume"].as_f64().unwrap();
    assert!(v > 0.);
    v
}
fn nearly(a: f64, b: f64) {
    assert!((a - b).abs() < 1e-8, "{a} != {b}")
}
#[test]
fn primitive_topology_orientation_and_dimensions() {
    let m = cube();
    assert_eq!(inspect(&m).unwrap()["edges"], 12);
    nearly(closed(&m), 8.);
    nearly(inspect(&m).unwrap()["surface_area"].as_f64().unwrap(), 24.);
    assert_eq!(normals(&m).unwrap().0[1], [0., 1., 0.]);
    for primitive_name in ["cylinder", "cone", "sphere", "torus"] {
        let a = primitive(json!({"primitive":primitive_name,"segments":23,"rings":12}));
        closed(&a);
        assert_eq!(inspect(&a).unwrap()["loose_vertices"], 0);
        for n in normals(&a).unwrap().0 {
            nearly(n.iter().map(|v| v * v).sum::<f64>(), 1.)
        }
    }
    let plane = primitive(json!({"primitive":"plane"}));
    assert_eq!(inspect(&plane).unwrap()["boundary_edges"], 4);
    assert_eq!(normals(&plane).unwrap().0[0], [0., 1., 0.]);
}
#[test]
fn concavity_index_errors_and_degeneracy() {
    let mut m = Mesh {
        vertices: vec![
            [0., 0., 0.],
            [3., 0., 0.],
            [3., 3., 0.],
            [2., 1., 0.],
            [0., 3., 0.],
        ],
        faces: vec![vec![0, 1, 2, 3, 4]],
    };
    assert_eq!(triangles(&m).unwrap().len(), 3);
    nearly(inspect(&m).unwrap()["surface_area"].as_f64().unwrap(), 6.);
    for invalid in [
        vec![0, 2, 1, 4],
        vec![0, 1, 2, 1],
        vec![0, 1, 9],
        vec![0, 1],
    ] {
        m.faces[0] = invalid;
        assert!(validate(&m).is_err())
    }
    m.faces = vec![vec![0, 1, 2]];
    m.vertices[2] = [2., 0., 0.];
    assert!(validate(&m).is_err());
    m.vertices[2] = [1., f64::NAN, 0.];
    assert!(validate(&m).is_err());
}
#[test]
fn inspect_distinguishes_edge_winding_and_bowties() {
    let mut m = cube();
    m.faces[1].reverse();
    assert_eq!(inspect(&m).unwrap()["winding_conflicts"], 4);
    m.faces.push(m.faces[0].clone());
    assert_eq!(inspect(&m).unwrap()["non_manifold_edges"], 4);
    let n = Mesh {
        vertices: vec![
            [0., 0., 0.],
            [1., 0., 0.],
            [0., 1., 0.],
            [-1., 0., 0.],
            [0., -1., 0.],
        ],
        faces: vec![vec![0, 1, 2], vec![0, 3, 4]],
    };
    assert_eq!(inspect(&n).unwrap()["disconnected_vertex_fans"], 1);
}
#[test]
fn edits_are_pure_and_region_extrusion_keeps_shared_vertices() {
    let base = cube();
    let original = base.clone();
    let x = build(
        "extrude_faces",
        json!({"faces":[1],"distance":1}),
        Some(&base),
    );
    nearly(closed(&x), 12.);
    assert_eq!(x.faces.len(), 10);
    let inset = build(
        "inset_faces",
        json!({"faces":[1],"factor":0.5}),
        Some(&base),
    );
    nearly(closed(&inset), 8.);
    let raised = build(
        "extrude_faces",
        json!({"faces":[1],"distance":1}),
        Some(&inset),
    );
    nearly(closed(&raised), 9.);
    let split = build("triangulate", json!({}), Some(&base));
    let top = build(
        "extrude_faces",
        json!({"faces":[2,3],"offset":[0,1,0]}),
        Some(&split),
    );
    nearly(closed(&top), 12.);
    assert_eq!(top.faces.len(), 16);
    assert_eq!(base, original);
}
#[test]
fn topology_modifiers() {
    let base = cube();
    let sharp = build(
        "subdivide_surface",
        json!({"method":"linear","levels":2}),
        Some(&base),
    );
    assert_eq!(sharp.faces.len(), 96);
    nearly(closed(&sharp), 8.);
    let smooth = build("subdivide_surface", json!({}), Some(&base));
    assert!(closed(&smooth) < 8.);
    assert_eq!(smooth.vertices.len(), 26);
    nearly(smooth.vertices[0][0], -5. / 9.);
    let cut = build("loop_cut", json!({"edge":[0,1]}), Some(&base));
    nearly(closed(&cut), 8.);
    assert_eq!(cut.faces.len(), 10);
    let bevel = build("bevel_edges", json!({"width":0.2}), Some(&base));
    assert!(closed(&bevel) < 8.);
    assert_eq!(bevel.faces.len(), 26);
    let mirrored = build("mirror_mesh", json!({"axis":"z","offset":3}), Some(&base));
    nearly(closed(&mirrored), 16.);
    let array = build(
        "array_mesh",
        json!({"count":4,"offset":[0,4,0]}),
        Some(&base),
    );
    nearly(closed(&array), 32.);
    let moved = build(
        "move_vertices",
        json!({"vertices":[4,5,6,7],"offset":[0,1,0]}),
        Some(&base),
    );
    nearly(closed(&moved), 12.);
}
#[test]
fn csg_is_an_actual_solid_and_rejects_unsupported_operands() {
    let a = cube();
    let mut b = cube();
    for v in &mut b.vertices {
        v[0] += 1.;
    }
    for (op, volume) in [("union", 12.), ("intersection", 4.), ("difference", 4.)] {
        let c = build(
            "apply_boolean",
            json!({"operation":op,"cutter":b}),
            Some(&a),
        );
        nearly(closed(&c), volume);
    }
    let cutter = primitive(json!({"size":[1,4,1]}));
    let through = build(
        "apply_boolean",
        json!({"operation":"difference","cutter":cutter}),
        Some(&a),
    );
    nearly(closed(&through), 6.);
    let sphere = primitive(json!({"primitive":"sphere"}));
    assert!(execute(
        "apply_boolean",
        &json!({"operation":"difference","cutter":sphere}),
        Some(&a)
    )
    .is_err());
}
#[test]
fn ropes_are_swept_capped_and_serializable() {
    let p =
        json!({"points":[[0,0,0],[1,1,0],[2,1,1],[3,0,1]],"radius":0.02,"samples":5,"segments":8});
    let m = build("create_curve", p.clone(), None);
    assert_eq!(m.vertices.len(), 128);
    closed(&m);
    let json = serde_json::to_value(&m).unwrap();
    assert_eq!(m, build("create_mesh", json, None));
    assert_eq!(m, build("create_curve", p, None));
}
#[test]
fn grid_weld_removes_seams_and_duplicate_faces() {
    let mut m = cube();
    m.vertices.push(m.vertices[0]);
    m.faces[0][0] = 8;
    m.faces.push(m.faces[2].clone());
    let fixed = build("repair_mesh", json!({}), Some(&m));
    nearly(closed(&fixed), 8.);
    assert_eq!(fixed.vertices.len(), 8);
}
#[test]
fn invalid_commands_and_resource_overflow_leave_master_unchanged() {
    let original = cube();
    let m = original.clone();
    for (op, p) in [
        ("extrude_faces", json!({"faces":[1,1]})),
        ("move_vertices", json!({"vertices":[99],"offset":[0,0,0]})),
        ("bevel_edges", json!({"width":2})),
        ("subdivide_surface", json!({"levels":100})),
        ("array_mesh", json!({"count":999999,"offset":[1,0,0]})),
        ("create_curve", json!({"points":[[1,1,1],[1,1,1]]})),
        (
            "create_primitive",
            json!({"primitive":"sphere","segments":9999999}),
        ),
        (
            "create_mesh",
            json!({"vertices":[[1,2,3]],"faces":[[0,0,0]]}),
        ),
        ("run_code", json!({})),
    ] {
        assert!(execute(op, &p, Some(&m)).is_err(), "{op}");
    }
    assert_eq!(original, m);
}
#[test]
fn preview_is_budgeted_and_read_only() {
    let m = primitive(json!({"primitive":"sphere","segments":64,"rings":32}));
    let original = m.clone();
    let (edit, r) = execute("generate_preview", &json!({"max_triangles":240}), Some(&m)).unwrap();
    assert!(edit.is_none());
    assert!(r["triangles"].as_u64().unwrap() <= 240);
    validate(&serde_json::from_value(r["mesh"].clone()).unwrap()).unwrap();
    assert_eq!(m, original)
}
fn u32le(bytes: &[u8], offset: usize) -> usize {
    u32::from_le_bytes(bytes[offset..offset + 4].try_into().unwrap()) as usize
}
#[test]
fn glb_headers_accessors_alignment_and_precision() {
    let b = glb(&[
        ("Façade".into(), cube(), [1.; 4]),
        (
            "Water".into(),
            primitive(json!({"primitive":"plane"})),
            [0., 0., 1., 0.5],
        ),
    ])
    .unwrap();
    assert_eq!(&b[..4], b"glTF");
    assert_eq!(u32le(&b, 4), 2);
    assert_eq!(u32le(&b, 8), b.len());
    let json_len = u32le(&b, 12);
    assert_eq!(&b[16..20], b"JSON");
    let bin = 20 + json_len;
    let v: Value = serde_json::from_slice(&b[20..bin]).unwrap();
    assert_eq!(&b[bin + 4..bin + 8], b"BIN\0");
    assert_eq!(u32le(&b, bin) + bin + 8, b.len());
    assert_eq!(v["accessors"][2]["count"], 36);
    assert_eq!(v["nodes"][0]["name"], "Façade");
    for view in v["bufferViews"].as_array().unwrap() {
        let offset = view["byteOffset"].as_u64().unwrap();
        assert_eq!(offset % 4, 0);
        assert!(offset + view["byteLength"].as_u64().unwrap() <= u32le(&b, bin) as u64)
    }
    let mut m = cube();
    for v in &mut m.vertices {
        v[0] += 90_000_000.
    }
    assert!(glb(&[("Tiny".into(), m, [1.; 4])]).is_err());
}

#[test]
fn closed_lod_preserves_topology_and_master() {
    for n in [32, 48, 128] {
        let m = primitive(json!({"primitive":"sphere","segments":n,"rings":n/2}));
        let (_, preview) =
            execute("generate_preview", &json!({"max_triangles":256}), Some(&m)).unwrap();
        let coarse: Mesh = serde_json::from_value(preview["mesh"].clone()).unwrap();
        assert_eq!(preview["method"], "edge_collapse");
        assert!(closed(&coarse) > 0.4);
        assert!(triangles(&coarse).unwrap().len() <= 256);
        assert!(closed(&m) > 0.50);
    }
    let big = primitive(json!({"primitive":"torus","segments":192,"rings":96}));
    let (_, p) = execute(
        "generate_preview",
        &json!({"max_triangles":128}),
        Some(&big),
    )
    .unwrap();
    assert_eq!(p["method"], "bounds_proxy");
    assert_eq!(p["triangles"], 12);
}
