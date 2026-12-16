//! Editable per-vertex UVs. A seam requires split vertices; island selection
//! traverses linked indices without welding coincident split vertices.
use super::*;
fn pair(p: &Value, k: &str, default: [f64; 2]) -> R<[f64; 2]> {
    let Some(v) = p.get(k) else {
        return Ok(default);
    };
    let pair: [f64; 2] =
        serde_json::from_value(v.clone()).map_err(|_| format!("invalid {k} pair"))?;
    if pair.iter().any(|x| !x.is_finite() || x.abs() > 1e8) {
        return Err(format!("{k} out of range"));
    }
    Ok(pair)
}
fn component(m: &Mesh, start: usize) -> Vec<usize> {
    let mut links = vec![vec![]; m.vertices.len()];
    for face in &m.faces {
        for (a, b) in pairs(face) {
            links[a].push(b);
            links[b].push(a);
        }
    }
    let mut todo = vec![start];
    let mut seen = vec![false; m.vertices.len()];
    seen[start] = true;
    let mut i = 0;
    while i < todo.len() {
        for &a in &links[todo[i]] {
            if !seen[a] {
                todo.push(a);
                seen[a] = true;
            }
        }
        i += 1;
    }
    todo
}
pub fn uv_edit(op: &str, m: &Mesh, uv: &[f64], p: &Value) -> R<Vec<f64>> {
    validate(m)?;
    let n = m.vertices.len();
    let pivot = pair(p, "pivot", [0.5, 0.5])?;
    let scale = pair(p, "scale", [1., 1.])?;
    if scale.iter().any(|v| v.abs() <= EPS) {
        return Err("UV scale cannot be zero".into());
    }
    let offset = pair(p, "offset", [0.; 2])?;
    let (sin, cos) = number(p, "rotation", 0.)?.sin_cos();
    let (mut dst, list) = match op {
        "project_uv" => {
            let [lo, hi] = topology::bounds(m);
            let extent = sub(hi, lo);
            let center = mul(add(lo, hi), 0.5);
            let projection = string(p, "projection", "xy")?;
            let mut coords = Vec::with_capacity(2 * n);
            for &q in &m.vertices {
                let d = sub(q, center);
                let frac = |i: usize| {
                    if extent[i] > EPS {
                        (q[i] - lo[i]) / extent[i]
                    } else {
                        0.5
                    }
                };
                let u = 0.5 + d[2].atan2(d[0]) / std::f64::consts::TAU;
                let point = match projection {
                    "xy" => [frac(0), frac(1)],
                    "xz" => [frac(0), 1. - frac(2)],
                    "yz" => [frac(1), frac(2)],
                    "cylindrical" => [u, frac(1)],
                    "spherical" => [u, 0.5 + d[1].atan2(d[0].hypot(d[2])) / std::f64::consts::PI],
                    _ => return Err("unknown UV projection".into()),
                };
                coords.extend(point);
            }
            (coords, (0..n).collect::<Vec<_>>())
        }
        "transform_uv" => {
            if uv.len() != n * 2 {
                return Err("project UVs onto evaluated geometry first".into());
            }
            let selection = match (p.get("vertices"), p.get("island")) {
                (Some(_), Some(_)) => return Err("choose a vertex list OR one island seed".into()),
                (Some(_), None) => indices(p, "vertices", n)?.into_iter().collect(),
                (None, Some(_)) => component(m, count(p, "island", 0, 0, n - 1)?),
                _ => (0..n).collect(),
            };
            (uv.to_vec(), selection)
        }
        _ => return Err("unknown UV command".into()),
    };
    for i in list {
        let x = (dst[2 * i] - pivot[0]) * scale[0];
        let y = (dst[2 * i + 1] - pivot[1]) * scale[1];
        dst[2 * i] = pivot[0] + offset[0] + cos * x - sin * y;
        dst[2 * i + 1] = pivot[1] + offset[1] + sin * x + cos * y;
    }
    if !dst.iter().all(|v| v.is_finite() && v.abs() <= 1e8) {
        return Err("UV transform out of range".into());
    }
    Ok(dst)
}
