use super::*;
/// Single planar chamfer on every edge of a closed, strictly convex polyhedron.
/// A corner on a source face is the intersection of its two offset edge lines.
pub(crate) fn bevel(m: &Mesh, p: &Value) -> R<Mesh> {
    let width = positive(p, "width", 0.05)?;
    if p.get("edges").is_some() || count(p, "segments", 1, 1, 1)? != 1 {
        return Err("only a single all-edge chamfer is available".into());
    }
    if m.faces.len().saturating_mul(m.vertices.len()) > 5_000_000 {
        return Err("convex chamfer check exceeds work budget".into());
    }
    let edges = topology::edges(m);
    budget(
        2 * edges.len(),
        m.vertices.len() + m.faces.len() + edges.len(),
        8 * edges.len(),
    )?;
    let [lo, hi] = topology::bounds(m);
    let tol = len(sub(hi, lo)) * 1e-9;
    let mut out = Mesh::default();
    let mut corners = BTreeMap::new();
    for (i, f) in m.faces.iter().enumerate() {
        let origin = m.vertices[f[0]];
        let normal = norm(area_vector(m, f));
        if m.vertices
            .iter()
            .any(|&x| dot(normal, sub(x, origin)) > tol)
            || f.iter()
                .any(|&v| dot(normal, sub(m.vertices[v], origin)).abs() > tol)
        {
            return Err("chamfer requires an outward convex solid with planar faces".into());
        }
        let mut front = Vec::new();
        let mut prev = *f.last().unwrap();
        for (v, next) in pairs(f) {
            let pos = m.vertices[v];
            let a = norm(sub(m.vertices[prev], pos));
            let b = norm(sub(m.vertices[next], pos));
            if dot(cross(b, a), normal) <= 1e-9 {
                return Err("chamfer requires convex corners".into());
            }
            let q = add(pos, mul(add(a, b), width / (1. + dot(a, b))));
            let id = out.vertices.len();
            corners.insert((v, i), id);
            front.push(id);
            out.vertices.push(q);
            prev = v;
        }
        for (v, w) in pairs(f) {
            let axis = norm(sub(m.vertices[w], m.vertices[v]));
            let diff = sub(
                out.vertices[corners[&(w, i)]],
                out.vertices[corners[&(v, i)]],
            );
            if dot(diff, axis) <= tol {
                return Err("chamfer width consumes an edge".into());
            }
        }
        out.faces.push(front);
    }
    let mut caps = vec![BTreeMap::new(); m.vertices.len()];
    for adj in edges.values() {
        if adj.len() != 2 || adj[0].1 == adj[1].1 {
            return Err("chamfer requires closed manifold topology".into());
        }
        let (i, (a, b)) = adj[0];
        let j = adj[1].0;
        let (ai, bi, aj, bj) = (
            corners[&(a, i)],
            corners[&(b, i)],
            corners[&(a, j)],
            corners[&(b, j)],
        );
        out.faces.push(vec![bi, ai, aj, bj]);
        caps[a].insert(aj, ai);
        caps[b].insert(bi, bj);
    }
    for links in caps {
        if links.len() < 3 {
            return Err("invalid chamfer valence".into());
        }
        let mut i = *links.keys().next().unwrap();
        let mut f = Vec::with_capacity(links.len());
        for _ in 0..links.len() {
            f.push(i);
            i = *links.get(&i).ok_or("incomplete vertex fan")?;
        }
        out.faces.push(f);
    }
    Ok(out)
}
fn check_box(m: &Mesh) -> R<[Point; 2]> {
    let invalid = "boolean supports axis-aligned, closed six-quad boxes in the same local space";
    if m.vertices.len() != 8 || m.faces.len() != 6 || m.faces.iter().any(|f| f.len() != 4) {
        return Err(invalid.into());
    }
    let [lo, hi] = topology::bounds(m);
    let mut corners = BTreeSet::new();
    for v in &m.vertices {
        let mut id = 0usize;
        for k in 0..3 {
            if v[k] == hi[k] {
                id |= 1 << k
            } else if v[k] != lo[k] {
                return Err(invalid.into());
            }
        }
        if !corners.insert(id) {
            return Err(invalid.into());
        }
    }
    for f in &m.faces {
        if !(0..3).any(|k| f.iter().all(|&v| m.vertices[v][k] == m.vertices[f[0]][k])) {
            return Err(invalid.into());
        }
    }
    if inspect(m)?["closed_oriented_manifold"] != true {
        return Err(invalid.into());
    }
    Ok([lo, hi])
}
/// Exact box CSG by arrangement of operand boundary planes. Split faces are
/// retained at grid crossings, including on exterior walls, to avoid T joints.
pub(crate) fn boolean(m: &Mesh, cutter: &Mesh, p: &Value) -> R<Mesh> {
    let a = check_box(m)?;
    let b = check_box(cutter)?;
    let op = string(p, "operation", "difference")?;
    let axes = [0, 1, 2].map(|k| {
        let mut v = vec![a[0][k], a[1][k], b[0][k], b[1][k]];
        v.sort_by(f64::total_cmp);
        v.dedup();
        v
    });
    let mut cells = BTreeSet::new();
    for i in 0..axes[0].len() - 1 {
        for j in 0..axes[1].len() - 1 {
            for k in 0..axes[2].len() - 1 {
                let id = [i, j, k];
                let inside = |bb: [Point; 2]| {
                    (0..3).all(|d| axes[d][id[d]] >= bb[0][d] && axes[d][id[d] + 1] <= bb[1][d])
                };
                let (x, y) = (inside(a), inside(b));
                let keep = match op {
                    "difference" => x && !y,
                    "intersection" => x && y,
                    "union" => x || y,
                    _ => return Err("expected difference, intersection or union".into()),
                };
                if keep {
                    cells.insert(id);
                }
            }
        }
    }
    if cells.is_empty() {
        return Err("boolean result is empty".into());
    }
    let mut out = Mesh::default();
    let mut ids = BTreeMap::new();
    for &cell in &cells {
        for d in 0..3 {
            for high in [false, true] {
                let mut neighbor = cell;
                neighbor[d] = if high {
                    cell[d] + 1
                } else {
                    cell[d].wrapping_sub(1)
                };
                if cells.contains(&neighbor) {
                    continue;
                }
                let mut f = Vec::new();
                for (u, v) in [(0, 0), (1, 0), (1, 1), (0, 1)] {
                    let mut c = cell;
                    c[d] += usize::from(high);
                    c[(d + 1) % 3] += u;
                    c[(d + 2) % 3] += v;
                    let index = ids.entry(c).or_insert_with(|| {
                        out.vertices.push([0, 1, 2].map(|s| axes[s][c[s]]));
                        out.vertices.len() - 1
                    });
                    f.push(*index);
                }
                if !high {
                    f.reverse()
                }
                out.faces.push(f);
            }
        }
    }
    if inspect(&out)?["closed_oriented_manifold"] != true {
        return Err("boolean contact is non-manifold".into());
    }
    Ok(out)
}
