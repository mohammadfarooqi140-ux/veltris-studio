use super::*;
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
