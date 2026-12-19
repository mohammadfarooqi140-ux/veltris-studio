//! Alpha.5 modelling benchmarks: threaded bolt+nut, rounded enclosure,
//! parametric gear. Run in release mode:
//!   cargo run --release -p veltris_geometry --example model05_bench
//! Prints one JSON object per benchmark with median build time and the
//! watertightness evidence (closed oriented manifold, signed volume).
use serde_json::json;
use std::hint::black_box;
use std::time::Instant;
use veltris_geometry::{execute, inspect, Mesh};

fn build(op: &str, p: serde_json::Value, m: Option<&Mesh>) -> Mesh {
    execute(op, &p, m).unwrap().0.unwrap()
}

fn bench(label: &str, mut make: impl FnMut() -> Mesh) {
    let mesh = make(); // warm-up + evidence
    let stats = inspect(&mesh).unwrap();
    let mut times = Vec::new();
    for _ in 0..7 {
        let start = Instant::now();
        black_box(make());
        times.push(start.elapsed().as_micros() as u64);
    }
    times.sort_unstable();
    println!(
        "{}",
        json!({
            "benchmark": label,
            "median_us": times[3],
            "min_us": times[0],
            "vertices": stats["vertices"],
            "faces": stats["faces"],
            "triangles": stats["triangles"],
            "closed_oriented_manifold": stats["closed_oriented_manifold"],
            "signed_volume_m3": stats["signed_volume"],
            "surface_area_m2": stats["surface_area"],
        })
    );
}

fn main() {
    // M8 x 1.25 bolt, 24 mm shaft + matching nut (metres).
    bench("bolt_m8x1.25_l24", || {
        build(
            "create_bolt",
            json!({"diameter":0.008,"pitch":0.00125,"length":0.024}),
            None,
        )
    });
    bench("nut_m8x1.25", || {
        build("create_nut", json!({"diameter":0.008,"pitch":0.00125}), None)
    });
    // Rounded enclosure: 120 mm cube, 12 mm round bevel, 3 mm shell open top.
    bench("rounded_enclosure_120mm", || {
        let body = build(
            "create_primitive",
            json!({"primitive":"box","size":0.12}),
            None,
        );
        let rounded = build(
            "bevel_edges",
            json!({"width":0.012,"segments":4,"profile":"round"}),
            Some(&body),
        );
        build(
            "shell_mesh",
            json!({"thickness":0.003,"open_faces":[1]}),
            Some(&rounded),
        )
    });
    // Parametric gear: module 2 mm, 18 teeth, 10 mm bore; and a larger
    // helical variant to show parameter scaling.
    bench("gear_m2_z18", || {
        build(
            "create_gear",
            json!({"module":0.002,"teeth":18,"thickness":0.01,"bore_diameter":0.01}),
            None,
        )
    });
    bench("gear_m2_z36_helical20", || {
        build(
            "create_gear",
            json!({"module":0.002,"teeth":36,"thickness":0.012,"bore_diameter":0.012,
                   "helix_angle_deg":20}),
            None,
        )
    });
    // Supporting ops at modest scale.
    bench("bevel_cube_seg4", || {
        let body = build("create_primitive", json!({"primitive":"cube","size":2}), None);
        build(
            "bevel_edges",
            json!({"width":0.2,"segments":4,"profile":"round"}),
            Some(&body),
        )
    });
    bench("subdivide_cube_crease_l3", || {
        let body = build("create_primitive", json!({"primitive":"cube","size":2}), None);
        build(
            "subdivide_surface",
            json!({"levels":3,"crease_edges":[[0,4],[1,5],[2,6],[3,7]]}),
            Some(&body),
        )
    });
    bench("radial_array_12_bolt", || {
        let bolt = build(
            "create_bolt",
            json!({"diameter":0.008,"pitch":0.00125,"length":0.024,"segments":36}),
            None,
        );
        build(
            "array_mesh",
            json!({"mode":"radial","count":12,"axis":"y","radius":0.05}),
            Some(&bolt),
        )
    });
}
