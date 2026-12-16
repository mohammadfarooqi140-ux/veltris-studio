use super::*;
use std::f64::consts::{PI, TAU};
pub(crate) fn cuboid(lo: Point, hi: Point) -> Mesh {
    let [x, y, z] = lo;
    let [a, b, c] = hi;
    Mesh {
        vertices: vec![
            [x, y, z],
            [a, y, z],
            [a, y, c],
            [x, y, c],
            [x, b, z],
            [a, b, z],
            [a, b, c],
            [x, b, c],
        ],
        faces: vec![
            vec![0, 1, 2, 3],
            vec![7, 6, 5, 4],
            vec![0, 4, 5, 1],
            vec![1, 5, 6, 2],
            vec![2, 6, 7, 3],
            vec![3, 7, 4, 0],
        ],
    }
}
fn bridge(m: &mut Mesh, a: usize, b: usize, n: usize) {
    for i in 0..n {
        let j = (i + 1) % n;
        m.faces.push(vec![a + i, b + i, b + j, a + j]);
    }
}
fn cap(m: &mut Mesh, a: usize, n: usize, reverse: bool) {
    let mut f: Vec<_> = (a..a + n).collect();
    if reverse {
        f.reverse()
    }
    m.faces.push(f);
}
fn ring(m: &mut Mesh, center: Point, u: Point, v: Point, r: f64, n: usize) -> usize {
    let start = m.vertices.len();
    for i in 0..n {
        let (s, c) = (TAU * i as f64 / n as f64).sin_cos();
        m.vertices
            .push(add(center, add(mul(u, r * c), mul(v, r * s))));
    }
    start
}
fn circular(m: &mut Mesh, r: f64, y: f64, n: usize) -> usize {
    ring(m, [0., y, 0.], [1., 0., 0.], [0., 0., 1.], r, n)
}
fn round_shape(p: &Value, kind: &str) -> R<Mesh> {
    let n = count(p, "segments", 32, 3, 512)?;
    let r = positive(p, "radius", 0.5)?;
    let mut m = Mesh::default();
    match kind {
        "cylinder" | "cone" => {
            let h = positive(p, "height", 1.)? / 2.;
            circular(&mut m, r, -h, n);
            cap(&mut m, 0, n, false);
            if kind == "cone" {
                m.vertices.push([0., h, 0.]);
                for i in 0..n {
                    m.faces.push(vec![i, n, (i + 1) % n]);
                }
            } else {
                circular(&mut m, r, h, n);
                cap(&mut m, n, n, true);
                bridge(&mut m, 0, n, n);
            }
        }
        "sphere" | "uv_sphere" => {
            let bands = count(p, "rings", 16, 3, 512)?;
            for j in 1..bands {
                let (s, c) = (PI * j as f64 / bands as f64).sin_cos();
                let i = circular(&mut m, r * s, -r * c, n);
                if i > 0 {
                    bridge(&mut m, i - n, i, n)
                }
            }
            let last = m.vertices.len() - n;
            let pole = last + n;
            m.vertices.extend([[0., -r, 0.], [0., r, 0.]]);
            for i in 0..n {
                let j = (i + 1) % n;
                m.faces.push(vec![pole, i, j]);
                m.faces.push(vec![last + i, pole + 1, last + j]);
            }
        }
        "torus" => {
            let bands = count(p, "rings", 12, 3, 512)?;
            let minor = positive(p, "minor_radius", r / 4.)?;
            if minor >= r {
                return Err("minor_radius must be less than radius".into());
            }
            for j in 0..bands {
                let (s, c) = (TAU * j as f64 / bands as f64).sin_cos();
                circular(&mut m, r + minor * c, minor * s, n);
                bridge(&mut m, j * n, ((j + 1) % bands) * n, n);
            }
        }
        _ => return Err(format!("unknown primitive {kind}")),
    }
    Ok(m)
}
pub(crate) fn create(p: &Value) -> R<Mesh> {
    let kind = string(p, "primitive", string(p, "shape", "box")?)?;
    if !matches!(kind, "box" | "cube" | "plane") {
        return round_shape(p, kind);
    }
    let size = if p["size"].is_array() {
        triple(&p["size"])?
    } else {
        [positive(p, "size", 1.)?; 3]
    };
    if size.iter().any(|v| *v <= EPS) {
        return Err("expected positive dimensions".into());
    }
    let mut m = cuboid(mul(size, -0.5), mul(size, 0.5));
    if kind == "plane" {
        m.vertices.truncate(4);
        for p in &mut m.vertices {
            p[1] = 0.
        }
        m.faces = vec![vec![3, 2, 1, 0]];
    }
    Ok(m)
}
/// Uniform Catmull-Rom basis with reflected end controls. Transport a local
/// frame by the minimal rotation between successive sampled tangent vectors.
pub(crate) fn tube(p: &Value) -> R<Mesh> {
    let controls = p["points"]
        .as_array()
        .filter(|a| (2..=4096).contains(&a.len()))
        .ok_or("points: expected 2..4096 controls")?;
    let points = controls.iter().map(triple).collect::<R<Vec<_>>>()?;
    let steps = count(p, "samples", 4, 1, 128)?;
    let n = count(p, "segments", 8, 3, 128)?;
    let count = (points.len() - 1) * steps + 1;
    budget(n * count, n * (count - 1) + 2, n * count * 4)?;
    let radius = positive(p, "radius", 0.03)?;
    let mut path = Vec::with_capacity(count);
    for i in 0..points.len() - 1 {
        let a = points[i];
        let b = points[i + 1];
        if len(sub(a, b)) < EPS {
            return Err("repeated curve point".into());
        }
        let prev = if i > 0 {
            points[i - 1]
        } else {
            sub(mul(a, 2.), b)
        };
        let next = if i + 2 < points.len() {
            points[i + 2]
        } else {
            sub(mul(b, 2.), a)
        };
        for j in 0..steps {
            let t = j as f64 / steps as f64;
            let w = t * t * (3. - 2. * t);
            path.push(add(
                add(mul(a, 1. - w), mul(b, w)),
                add(
                    mul(sub(b, prev), 0.5 * t * (1. - t).powi(2)),
                    mul(sub(next, a), 0.5 * t * t * (t - 1.)),
                ),
            ));
        }
    }
    path.push(*points.last().unwrap());
    let mut mesh = Mesh::default();
    let mut old = [0.; 3];
    let mut u = [0.; 3];
    for (i, &point) in path.iter().enumerate() {
        let delta = sub(path[(i + 1).min(count - 1)], path[i.saturating_sub(1)]);
        if len(delta) < EPS {
            return Err("undefined curve tangent".into());
        }
        let t = norm(delta);
        if i == 0 {
            let reference = if t[0].abs() < 0.8 {
                [1., 0., 0.]
            } else {
                [0., 1., 0.]
            };
            u = norm(sub(reference, mul(t, dot(reference, t))));
        } else {
            let axis = cross(old, t);
            let k = 1. + dot(old, t);
            if k < 1e-8 {
                return Err("curve reverses direction".into());
            }
            u = norm(add(
                add(u, cross(axis, u)),
                mul(cross(axis, cross(axis, u)), 1. / k),
            ));
        }
        old = t;
        let base = ring(&mut mesh, point, u, cross(u, t), radius, n);
        if i > 0 {
            bridge(&mut mesh, base - n, base, n)
        }
    }
    cap(&mut mesh, 0, n, false);
    cap(&mut mesh, n * (count - 1), n, true);
    Ok(mesh)
}
