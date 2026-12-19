use super::*;
/// One Catmull-Clark (or linear) step. Sharp `creases` get midpoint edge
/// points and boundary-style vertex rules, and propagate to the two half
/// edges so a crease survives every level. Returns the refined mesh and
/// the propagated crease set.
fn step(m: &Mesh, smooth: bool, creases: &BTreeSet<Edge>) -> R<(Mesh, BTreeSet<Edge>)> {
    let corners = m.faces.iter().map(Vec::len).sum::<usize>();
    budget(m.vertices.len() + m.faces.len(), corners, corners * 4)?;
    let edges = topology::edges(m);
    budget(
        m.vertices.len() + m.faces.len() + edges.len(),
        corners,
        corners * 4,
    )?;
    let mut vertices = m.vertices.clone();
    let first_center = vertices.len();
    let mut sum_f = vec![[0.; 3]; first_center];
    let mut sum_e = vec![[0.; 3]; first_center];
    let mut rim = vec![Vec::new(); first_center];
    let mut crease_neighbours = vec![Vec::new(); first_center];
    for &(a, b) in creases {
        crease_neighbours[a].push(b);
        crease_neighbours[b].push(a);
    }
    let mut degree = vec![0; first_center];
    for f in &m.faces {
        let middle = center(m, f);
        vertices.push(middle);
        for &v in f {
            sum_f[v] = add(sum_f[v], middle)
        }
    }
    let mut edge_points = BTreeMap::new();
    for (e, adjacent) in edges {
        let (a, b) = e;
        let pair = add(m.vertices[a], m.vertices[b]);
        let mid = mul(pair, 0.5);
        let point = match adjacent.len() {
            1 => {
                rim[a].push(b);
                rim[b].push(a);
                mid
            }
            2 if adjacent[0].1 != adjacent[1].1 => {
                let c = vertices[first_center + adjacent[0].0];
                let d = vertices[first_center + adjacent[1].0];
                if creases.contains(&e) {
                    mid
                } else if smooth {
                    mul(add(pair, add(c, d)), 0.25)
                } else {
                    mid
                }
            }
            _ => return Err("subdivision expects consistently wound manifold edges".into()),
        };
        for v in [a, b] {
            sum_e[v] = add(sum_e[v], mid);
            degree[v] += 1;
        }
        edge_points.insert(e, vertices.len());
        vertices.push(point);
    }
    if smooth {
        for i in 0..first_center {
            let p = m.vertices[i];
            let n = degree[i] as f64;
            vertices[i] = match (rim[i].as_slice(), crease_neighbours[i].as_slice()) {
                (&[a, b], _) => add(mul(p, 0.75), mul(add(m.vertices[a], m.vertices[b]), 0.125)),
                (&[], &[a, b]) => add(mul(p, 0.75), mul(add(m.vertices[a], m.vertices[b]), 0.125)),
                (&[], c) if c.len() >= 3 => p,
                (&[], _) if degree[i] == 0 => p,
                (&[], _) if degree[i] >= 3 => add(
                    mul(p, (n - 3.) / n),
                    mul(add(sum_f[i], mul(sum_e[i], 2.)), 1. / (n * n)),
                ),
                _ => return Err("non-manifold boundary or invalid valence".into()),
            }
        }
    }
    let mut faces = Vec::with_capacity(corners);
    for (i, f) in m.faces.iter().enumerate() {
        let mut prev = *f.last().unwrap();
        for (a, b) in pairs(f) {
            faces.push(vec![
                a,
                edge_points[&key((a, b))],
                first_center + i,
                edge_points[&key((prev, a))],
            ]);
            prev = a;
        }
    }
    let out = Mesh { vertices, faces };
    validate(&out)?;
    let mut next_creases = BTreeSet::new();
    for &e in creases {
        let mid = edge_points[&e];
        next_creases.insert(key((e.0, mid)));
        next_creases.insert(key((mid, e.1)));
    }
    Ok((out, next_creases))
}
pub(crate) fn subdivide(m: &Mesh, p: &Value) -> R<Mesh> {
    let levels = count(p, "levels", 1, 1, 6)?;
    let smooth = match string(p, "method", "catmull_clark")? {
        "linear" | "simple" => false,
        "catmull_clark" => true,
        _ => return Err("unknown subdivision method".into()),
    };
    let mut creases = BTreeSet::new();
    if let Some(v) = p.get("crease_edges") {
        let arr = v
            .as_array()
            .filter(|a| !a.is_empty() && a.len() <= 100_000)
            .ok_or("crease_edges: expected non-empty [[a,b],...] array")?;
        let existing = topology::edges(m);
        for e in arr {
            let pair = e
                .as_array()
                .filter(|a| a.len() == 2)
                .ok_or("crease_edges: each edge must be [a,b]")?;
            let mut idx = [0usize; 2];
            for (i, x) in pair.iter().enumerate() {
                idx[i] = x
                    .as_u64()
                    .filter(|&v| (v as usize) < m.vertices.len())
                    .ok_or("crease_edges: vertex index out of range")?
                    as usize;
            }
            let k = key((idx[0], idx[1]));
            if idx[0] == idx[1] || !existing.contains_key(&k) || !creases.insert(k) {
                return Err("crease_edges: degenerate, unknown or duplicate edge".into());
            }
        }
    }
    let (mut curr, mut creases) = step(m, smooth, &creases)?;
    for _ in 1..levels {
        let (next, next_creases) = step(&curr, smooth, &creases)?;
        curr = next;
        creases = next_creases;
    }
    Ok(curr)
}
fn triangle_count(m: &Mesh) -> usize {
    m.faces.iter().map(|f| f.len() - 2).sum()
}
/// Contract disjoint vertex stars, with the two-neighbour link test and a
/// face orientation guard. Bound work on higher valences and dense inputs.
fn contract(m: &Mesh, target: usize) -> Option<Mesh> {
    let mut tris = triangles(m).ok()?;
    let mut points = m.vertices.clone();
    for _ in 0..36 {
        if tris.len() <= target {
            break;
        }
        let mut links = vec![Vec::new(); points.len()];
        let mut stars = vec![Vec::new(); points.len()];
        let mut choices = Vec::with_capacity(tris.len() * 2);
        for (id, t) in tris.iter().enumerate() {
            for (a, b) in pairs(t) {
                stars[a].push(id);
                links[a].push(b);
                if a < b {
                    let delta = sub(points[a], points[b]);
                    choices.push((dot(delta, delta), a, b));
                }
            }
        }
        choices
            .sort_unstable_by(|x, y| x.0.total_cmp(&y.0).then(x.1.cmp(&y.1)).then(x.2.cmp(&y.2)));
        let mut blocked = vec![false; points.len()];
        let mut remap: Vec<usize> = (0..points.len()).collect();
        let mut collapsed = 0;
        for (_, a, b) in choices {
            if blocked[a] || blocked[b] || links[a].len() > 64 || links[b].len() > 64 {
                continue;
            }
            if links[a].len() <= 3 && links[b].len() <= 3 {
                continue;
            }
            if links[a].iter().filter(|v| links[b].contains(v)).count() != 2 {
                continue;
            }
            let mid = mul(add(points[a], points[b]), 0.5);
            let valid = stars[a].iter().chain(&stars[b]).all(|&id| {
                let t = tris[id];
                if t.contains(&a) && t.contains(&b) {
                    return true;
                }
                let normal = |[x, y, z]: [Point; 3]| cross(sub(y, x), sub(z, x));
                let before = normal(t.map(|i| points[i]));
                let after = normal(t.map(|i| if i == a || i == b { mid } else { points[i] }));
                dot(before, after) > dot(before, before) * 1e-5
            });
            if !valid {
                continue;
            }
            for &i in links[a].iter().chain(&links[b]) {
                blocked[i] = true
            }
            remap[b] = a;
            points[a] = mid;
            collapsed += 2;
            if tris.len() <= target + collapsed {
                break;
            }
        }
        if collapsed == 0 {
            return None;
        }
        tris.retain_mut(|t| {
            *t = t.map(|v| remap[v]);
            t[0] != t[1] && t[1] != t[2] && t[2] != t[0]
        });
    }
    if tris.len() > target {
        return None;
    }
    let out = edit::compact(Mesh {
        vertices: points,
        faces: tris.into_iter().map(|t| t.to_vec()).collect(),
    });
    (inspect(&out).ok()?["closed_oriented_manifold"] == true).then_some(out)
}
/// A preview never replaces the source. Do not accept broken adjacency as a
/// proxy for a closed solid. Fall back to an explicit bounding volume.
pub(crate) fn preview(m: &Mesh, p: &Value) -> R<Value> {
    let target = count(p, "max_triangles", 4096, 12, CORNERS)?;
    let source = triangle_count(m);
    let result = |x: &Mesh, method: &str| json!({"mesh":x,"method":method,"triangles":triangle_count(x),"source_triangles":source,"max_triangles":target});
    if source <= target {
        return Ok(result(m, "master_copy"));
    }
    let [mut lo, mut hi] = topology::bounds(m);
    let diameter = len(sub(hi, lo));
    if source <= 32768 && m.vertices.len() <= 32768 {
        let stats = inspect(m)?;
        if stats["closed_oriented_manifold"] == true {
            if let Some(reduced) = contract(m, target) {
                return Ok(result(&reduced, "edge_collapse"));
            }
        } else {
            let mut cell = diameter / (target as f64).sqrt() * 0.5;
            for _ in 0..5 {
                if let Ok(candidate) = edit::weld(m, cell) {
                    if triangle_count(&candidate) <= target {
                        let s = inspect(&candidate)?;
                        if s["non_manifold_edges"] == 0
                            && s["winding_conflicts"] == 0
                            && s["disconnected_vertex_fans"] == 0
                        {
                            return Ok(result(&candidate, "vertex_cluster"));
                        }
                    }
                }
                cell *= 1.8;
            }
        }
    }
    for d in 0..3 {
        if hi[d] - lo[d] < diameter * 1e-6 {
            lo[d] -= diameter * 1e-5;
            hi[d] += diameter * 1e-5;
        }
    }
    let proxy = primitives::cuboid(lo, hi);
    validate(&proxy)?;
    Ok(result(&proxy, "bounds_proxy"))
}
