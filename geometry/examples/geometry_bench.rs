//! CPU-only microbenchmark. Run in release mode, with no other builds active.
use serde_json::json;
use std::hint::black_box;
use std::time::Instant;
use veltris_geometry::{execute, glb, inspect, Mesh};
fn sample(label: &str, mut f: impl FnMut()) -> serde_json::Value {
    f(); // warm-up outside the timer
    let mut elapsed = Vec::new();
    for _ in 0..5 {
        let start = Instant::now();
        f();
        elapsed.push(start.elapsed().as_micros() as u64);
    }
    elapsed.sort_unstable();
    json!({"operation":label,"median_us":elapsed[2],"min_us":elapsed[0],"max_us":elapsed[4]})
}
fn main() {
    for n in [16, 48, 128] {
        let params = json!({"primitive":"sphere","rings":n/2,"segments":n});
        let make = || {
            execute("create_primitive", &params, None)
                .unwrap()
                .0
                .unwrap()
        };
        let s = make();
        let objects = vec![(format!("sphere-{n}"), s.clone(), [1.; 4])];
        let mut results = Vec::new();
        results.push(sample("create", || {
            black_box(make());
        }));
        results.push(sample("inspect", || {
            black_box(inspect(&s).unwrap());
        }));
        results.push(sample("catmull_clark", || {
            black_box(execute("subdivide_surface", &json!({"levels":1}), Some(&s)).unwrap());
        }));
        results.push(sample("glb", || {
            black_box(glb(&objects).unwrap());
        }));
        let preview = || {
            execute("generate_preview", &json!({"max_triangles":256}), Some(&s))
                .unwrap()
                .1
        };
        results.push(sample("preview", || {
            black_box(preview());
        }));
        let p = preview();
        let derived: Mesh = serde_json::from_value(p["mesh"].clone()).unwrap();
        println!(
            "{}",
            json!({"release":!cfg!(debug_assertions),"samples":5,"warmups":1,"input":inspect(&s).unwrap(),
            "preview":inspect(&derived).unwrap(),"method":p["method"],"glb_bytes":glb(&objects).unwrap().len(),"results":results})
        );
    }
}
