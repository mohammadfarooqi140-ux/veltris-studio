//! Bounded, replayable local-space modeling operations. Original vertices and
//! adjacency are read-only throughout a stroke, including the smoothing pass.
use super::*;

fn optional_vec(p: &Value, k: &str, d: Point) -> R<Point> {
    p.get(k).map(triple).unwrap_or(Ok(d))
}
fn box_axis(name: &str) -> R<usize> {
    match name {
        "x" => Ok(0),
        "y" => Ok(1),
        "z" => Ok(2),
        _ => Err("symmetry must be x, y, z or none".into()),
    }
}
fn unique_edges(m: &Mesh) -> BTreeSet<Edge> {
    m.faces.iter().flat_map(|f| pairs(f)).map(key).collect()
}
fn selected(m: &Mesh, p: &Value) -> R<BTreeSet<usize>> {
    let mut ids = BTreeSet::new();
    if p.get("vertices").is_some() {
        ids = indices(p, "vertices", m.vertices.len())?;
    }
    if p.get("faces").is_some() {
        for fi in indices(p, "faces", m.faces.len())? {
            ids.extend(m.faces[fi].iter().copied());
        }
    }
    let rings = count(p, "grow", 0, 0, 8)?;
    if p.get("edges").is_some() || rings > 0 {
        let all = unique_edges(m);
        if let Some(edges) = p.get("edges") {
            let mut seen = BTreeSet::new();
            let seq = edges
                .as_array()
                .filter(|a| !a.is_empty() && a.len() <= all.len())
                .ok_or("invalid selected edges")?;
            for edge in seq {
                let pair: [usize; 2] = serde_json::from_value(edge.clone())
                    .map_err(|_| "expected edge endpoint pair")?;
                let e = key((pair[0], pair[1]));
                if !all.contains(&e) || !seen.insert(e) {
                    return Err("missing or duplicate selected edge".into());
                }
                ids.extend(pair);
            }
        }
        if all.len().saturating_mul(rings) > 2_000_000 {
            return Err("selection growth exceeds local budget".into());
        }
        for _ in 0..rings {
            let layer = ids.clone();
            for &(a, b) in &all {
                if layer.contains(&a) || layer.contains(&b) {
                    ids.insert(a);
                    ids.insert(b);
                }
            }
        }
    }
    if ids.is_empty() {
        return Err("select vertices, edges or faces".into());
    }
    Ok(ids)
}
fn rotate(mut v: Point, angles: Point) -> Point {
    for i in [2, 1, 0] {
        let (a, b) = ((i + 1) % 3, (i + 2) % 3);
        let (sin, cos) = angles[i].sin_cos();
        (v[a], v[b]) = (v[a] * cos - v[b] * sin, v[a] * sin + v[b] * cos);
    }
    v
}
pub(crate) fn transform(m: &Mesh, p: &Value) -> R<Mesh> {
    let ids = selected(m, p)?;
    let pivot = optional_vec(p, "pivot", mean(ids.iter().map(|&i| m.vertices[i])))?;
    let offset = optional_vec(p, "offset", [0.; 3])?;
    let scale = optional_vec(p, "scale", [1.; 3])?;
    let angle = optional_vec(p, "rotation", [0.; 3])?;
    if scale.iter().any(|&x| x <= EPS) {
        return Err("selection scaling must be positive".into());
    }
    let mut out = m.clone();
    for i in ids {
        let mut x = sub(m.vertices[i], pivot);
        for k in 0..3 {
            x[k] *= scale[k];
        }
        out.vertices[i] = add(add(rotate(x, angle), pivot), offset);
    }
    Ok(out)
}
// Reject sign reversals/near-collapse in all triangles touched by a local dab.
// This is not a global self-intersection test.
fn orientation_guard(m: &Mesh, out: &Mesh) -> R<()> {
    for [i, j, k] in triangles(m)? {
        let measure = |w: &Mesh| {
            cross(
                sub(w.vertices[j], w.vertices[i]),
                sub(w.vertices[k], w.vertices[i]),
            )
        };
        let n = measure(m);
        if dot(n, measure(out)) <= dot(n, n) * 0.000001 {
            return Err(
                "stroke would flip or collapse triangles; reduce strength or increase radius"
                    .into(),
            );
        }
    }
    Ok(())
}
pub(crate) fn stroke(m: &Mesh, p: &Value) -> R<Mesh> {
    let brush = string(p, "brush", "")?;
    if !matches!(brush, "grab" | "smooth" | "inflate" | "crease" | "flatten") {
        return Err("unknown sculpt brush".into());
    }
    let center = triple(&p["center"])?;
    let radius = positive(p, "radius", 0.25)?;
    let strength = number(p, "strength", 0.5)?;
    if !(0.0..=1.0).contains(&strength) {
        return Err("brush strength must be 0..1".into());
    }
    let delta = if brush == "grab" {
        triple(&p["delta"])?
    } else {
        [0.; 3]
    };
    if len(delta) > radius * 2. {
        return Err("grab limited to twice the radius".into());
    }
    let axis = match string(p, "symmetry", "none")? {
        "none" => None,
        n => Some(box_axis(n)?),
    };
    let mut protected = vec![false; m.vertices.len()];
    if p.get("mask").is_some() && p["mask"].as_array().map(Vec::len) != Some(0) {
        for i in indices(p, "mask", m.vertices.len())? {
            protected[i] = true;
        }
    }
    let weights = if let Some(a) = p.get("weights") {
        let a = a
            .as_array()
            .filter(|v| v.len() == m.vertices.len())
            .ok_or("expected one brush weight per vertex")?;
        a.iter()
            .map(|x| {
                x.as_f64()
                    .filter(|v| (0.0..=1.0).contains(v))
                    .ok_or("invalid brush weight")
            })
            .collect::<Result<Vec<_>, _>>()?
    } else {
        Vec::new()
    };
    let unit = if matches!(brush, "inflate" | "crease" | "flatten") {
        normals(m)?.1
    } else {
        Vec::new()
    };
    let plane = if brush == "flatten" {
        let v = if let Some(n) = p.get("normal") {
            triple(n)?
        } else {
            let nearest = m
                .vertices
                .iter()
                .enumerate()
                .min_by(|(_, a), (_, b)| len(sub(**a, center)).total_cmp(&len(sub(**b, center))))
                .ok_or("empty surface")?
                .0;
            unit[nearest]
        };
        if len(v) < EPS {
            return Err("flatten plane normal cannot be zero".into());
        }
        norm(v)
    } else {
        [0.; 3]
    };
    let mut laplacian = Vec::new();
    if brush == "smooth" {
        laplacian = vec![([0.; 3], 0usize); m.vertices.len()];
        for (a, b) in unique_edges(m) {
            for (i, j) in [(a, b), (b, a)] {
                let (v, deg) = &mut laplacian[i];
                *v = add(*v, m.vertices[j]);
                *deg += 1;
            }
        }
    }
    let mut out = m.clone();
    let flip = |mut v: Point| {
        if let Some(k) = axis {
            v[k] *= -1.;
        }
        v
    };
    let mirror = flip(center);
    let mut changed = 0;
    for (i, &x) in m.vertices.iter().enumerate() {
        if protected[i] {
            continue;
        }
        let reflected = axis.is_some_and(|k| if center[k] < 0. { x[k] > 0. } else { x[k] < 0. });
        let side = |v| if reflected { flip(v) } else { v };
        let hit = if reflected { mirror } else { center };
        let dr = sub(hit, x);
        let t = len(dr) / radius;
        if t >= 1. {
            continue;
        }
        let alpha =
            strength * (1. - t).powi(2) * (1. + 2. * t) * weights.get(i).copied().unwrap_or(1.);
        let mut d = match brush {
            "grab" => side(delta),
            "inflate" => mul(unit[i], radius * 0.16),
            "smooth" => {
                let (sum, n) = laplacian[i];
                if n == 0 {
                    continue;
                }
                sub(mul(sum, 1. / n as f64), x)
            }
            "crease" => {
                let n = unit[i];
                let tangent = sub(dr, mul(n, dot(dr, n)));
                add(mul(tangent, 0.58), mul(n, -radius * 0.11))
            }
            "flatten" => {
                let n = side(plane);
                mul(n, dot(dr, n))
            }
            _ => unreachable!(),
        };
        if let Some(k) = axis {
            if x[k].abs() <= EPS {
                d[k] = 0.;
            }
            // A mirrored drag cannot drag a positive vertex through its twin.
            if x[k] * (x[k] + alpha * d[k]) < 0. {
                return Err("stroke crosses symmetry plane".into());
            }
        }
        if alpha > 0. && len(d) > EPS {
            out.vertices[i] = add(x, mul(d, alpha));
            changed += 1;
        }
    }
    if changed == 0 {
        return Err("brush has no effect; check masks, center, radius or strength".into());
    }
    orientation_guard(m, &out)?;
    Ok(out)
}
