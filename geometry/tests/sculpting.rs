use serde_json::json;
use veltris_geometry::{execute, inspect, uv_edit, Mesh};
fn patch() -> Mesh {
    let vertices = (0..25)
        .map(|i| [(i % 5) as f64 - 2., (i / 5) as f64 - 2., 0.])
        .collect();
    let faces = (0..25)
        .filter(|i| i % 5 < 4 && i / 5 < 4)
        .map(|i| vec![i, i + 1, i + 6, i + 5])
        .collect();
    Mesh { vertices, faces }
}
#[test]
fn mirrored_grab_and_exclusion() {
    let m = patch();
    let args = json!({"brush":"grab","center":[1.,0.,0.],"radius":1.2,"delta":[0.1,0.,0.25],"symmetry":"x","strength":1.,"mask":[18]});
    let (Some(out), _) = execute("sculpt_brush", &args, Some(&m)).unwrap() else {
        panic!()
    };
    assert_eq!(out.vertices[18], m.vertices[18]);
    assert_eq!(out.vertices[13], [1.1, 0., 0.25]);
    assert_eq!(out.vertices[11], [-1.1, 0., 0.25]);
    assert_eq!(out.vertices[12][0], 0.);
    assert_eq!(out.faces, m.faces);
    assert_eq!(out.vertices[0], m.vertices[0]);
    assert_eq!(m, patch());
}
#[test]
fn displace_smooth_crease_flatten() {
    let m = patch();
    let brush = |mesh: &Mesh, name: &str| {
        execute(
            "sculpt_brush",
            &json!({"brush":name,"center":[0,0,0],"radius":1.2,"strength":1.,"normal":[0,0,1]}),
            Some(mesh),
        )
        .unwrap()
        .0
        .unwrap()
    };
    let bump = brush(&m, "inflate");
    assert!(bump.vertices[12][2] > 0.15);
    let smooth = brush(&bump, "smooth");
    assert!(smooth.vertices[12][2] < bump.vertices[12][2]);
    let flatten = brush(&bump, "flatten");
    assert!(flatten.vertices[12][2] < 0.03);
    let crease = brush(&m, "crease");
    assert!(crease.vertices[12][2] < 0.);
    assert!(crease.vertices[13][0] < 1.);
    assert_eq!(
        inspect(&crease).unwrap()["non_manifold_edges"],
        inspect(&m).unwrap()["non_manifold_edges"]
    );
}
#[test]
fn soft_weights_and_bounded_invalid_strokes() {
    let m = patch();
    let mut weights = vec![0.; 25];
    weights[12] = 0.25;
    let mut a = json!({"brush":"grab","radius":2.,"center":[0,0,0],"delta":[0,0,1],"strength":1,"weights":weights});
    let out = execute("sculpt_brush", &a, Some(&m)).unwrap().0.unwrap();
    assert_eq!(out.vertices[12][2], 0.25);
    assert_eq!(out.vertices[11], m.vertices[11]);
    for (key, bad) in [
        ("strength", json!(1.001)),
        ("radius", json!(-1)),
        ("mask", json!([25])),
        ("weights", json!([1])),
        ("brush", json!("not_a_brush")),
        ("symmetry", json!("foo")),
        ("delta", json!([9, 0, 0])),
    ] {
        let mut p = a.clone();
        p[key] = bad;
        assert!(execute("sculpt_brush", &p, Some(&m)).is_err());
    }
    a.as_object_mut().unwrap().remove("weights");
    a["radius"] = json!(0.85);
    a["delta"] = json!([1.5, 0, 0]);
    assert!(execute("sculpt_brush", &a, Some(&m)).is_err());
    assert_eq!(m, patch());
}
#[test]
fn exact_local_edge_and_face_selection() {
    let m = patch();
    let p = json!({"edges":[[12,13]],"faces":[0],"offset":[0,0,0.1]});
    let out = execute("edit_selection", &p, Some(&m)).unwrap().0.unwrap();
    let changed = out.vertices.iter().filter(|v| v[2] > 0.).count();
    assert_eq!(changed, 6);
    let p = json!({"vertices":[12],"grow":1,"offset":[0,0,0.25]});
    let out = execute("edit_selection", &p, Some(&m)).unwrap().0.unwrap();
    assert_eq!(out.vertices.iter().filter(|v| v[2] > 0.).count(), 5);
    assert!(execute("edit_selection", &json!({"edges":[[0,24]]}), Some(&m)).is_err());
    assert!(execute(
        "edit_selection",
        &json!({"vertices":[1],"grow":20}),
        Some(&m)
    )
    .is_err());
}
#[test]
fn uv_plane_separated_island_and_validation() {
    let m = Mesh {
        vertices: vec![
            [0., 0., 0.],
            [1., 0., 0.],
            [0., 1., 0.],
            [0., 0., 0.],
            [-1., 0., 0.],
            [0., -1., 0.],
        ],
        faces: vec![vec![0, 1, 2], vec![3, 4, 5]],
    };
    let uv = uv_edit("project_uv", &m, &[], &json!({"projection":"xy"})).unwrap();
    assert_eq!(uv.len(), 12);
    assert_eq!(&uv[0..4], &[0.5, 0.5, 1., 0.5]);
    let transformed = uv_edit(
        "transform_uv",
        &m,
        &uv,
        &json!({"island":0,"offset":[0.25,0.]}),
    )
    .unwrap();
    assert_eq!(transformed[0], 0.75);
    assert_eq!(transformed[2], 1.25);
    assert_eq!(&transformed[6..], &uv[6..]);
    for projection in ["xy", "xz", "yz", "cylindrical", "spherical"] {
        assert!(
            uv_edit("project_uv", &m, &[], &json!({"projection":projection}))
                .unwrap()
                .iter()
                .all(|x| x.is_finite())
        );
    }
    assert!(uv_edit("transform_uv", &m, &[], &json!({})).is_err());
    assert!(uv_edit("transform_uv", &m, &uv, &json!({"island":6})).is_err());
    assert!(uv_edit("transform_uv", &m, &uv, &json!({"scale":[0.,0.]})).is_err());
}
