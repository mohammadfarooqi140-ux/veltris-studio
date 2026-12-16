use super::*;
pub(crate) fn translate(m: &Mesh, p: &Value) -> R<Mesh> {
    let offset = triple(&p["offset"])?;
    let mut out = m.clone();
    for i in indices(p, "vertices", m.vertices.len())? {
        out.vertices[i] = add(out.vertices[i], offset)
    }
    Ok(out)
}
fn replicated(m: &Mesh, count: usize) -> R<()> {
    budget(
        m.vertices.len() * count,
        m.faces.len() * count,
        m.faces.iter().map(Vec::len).sum::<usize>() * count,
    )
}
pub(crate) fn array(m: &Mesh, p: &Value) -> R<Mesh> {
    let offset = triple(&p["offset"])?;
    if len(offset) < EPS {
        return Err("array offset cannot be zero".into());
    }
    let count = count(p, "count", 2, 2, 4096)?;
    replicated(m, count)?;
    let mut out = m.clone();
    for i in 1..count {
        let base = out.vertices.len();
        let d = mul(offset, i as f64);
        out.vertices.extend(m.vertices.iter().map(|&v| add(v, d)));
        out.faces.extend(
            m.faces
                .iter()
                .map(|f| f.iter().map(|v| base + v).collect::<Face>()),
        );
    }
    Ok(out)
}
pub(crate) fn mirror(m: &Mesh, p: &Value) -> R<Mesh> {
    let axis = match string(p, "axis", "x")? {
        "x" => 0,
        "y" => 1,
        "z" => 2,
        _ => return Err("axis must be x, y or z".into()),
    };
    let offset = number(p, "offset", 0.)?;
    let both = p
        .get("duplicate")
        .map_or(Ok(true), |x| x.as_bool().ok_or("duplicate must be boolean"))?;
    if both {
        replicated(m, 2)?
    }
    let mut out = if both { m.clone() } else { Mesh::default() };
    let base = out.vertices.len();
    for &v in &m.vertices {
        let mut q = v;
        q[axis] = 2. * offset - q[axis];
        out.vertices.push(q);
    }
    out.faces.extend(
        m.faces
            .iter()
            .map(|f| f.iter().rev().map(|v| base + v).collect::<Face>()),
    );
    Ok(out)
}
/// Extrude a region as a single patch, sharing its top vertices. Interior
/// edges never receive duplicate walls. Old face ids continue to name the cap.
pub(crate) fn extrude(m: &Mesh, p: &Value) -> R<Mesh> {
    let selected = indices(p, "faces", m.faces.len())?;
    let displacement = if let Some(offset) = p.get("offset") {
        triple(offset)?
    } else {
        let v = selected
            .iter()
            .fold([0.; 3], |n, &i| add(n, area_vector(m, &m.faces[i])));
        mul(norm(v), number(p, "distance", 0.25)?)
    };
    if len(displacement) < EPS {
        return Err("zero extrusion direction; set explicit offset".into());
    }
    let mut boundary = BTreeMap::<Edge, Edge>::new();
    let mut used = BTreeSet::new();
    for &i in &selected {
        let f = &m.faces[i];
        for (a, b) in pairs(f) {
            let k = key((a, b));
            if let Some(old) = boundary.remove(&k) {
                if old != (b, a) {
                    return Err("inconsistent selected winding".into());
                }
            } else {
                boundary.insert(k, (a, b));
            }
            used.insert(a);
        }
    }
    if boundary.is_empty() {
        return Err("closed selection has no boundary".into());
    }
    let mut border = BTreeSet::new();
    for &(a, _) in boundary.values() {
        if !border.insert(a) {
            return Err("branched extrusion boundary".into());
        }
    }
    budget(
        m.vertices.len() + border.len(),
        m.faces.len() + boundary.len(),
        m.faces.iter().map(Vec::len).sum::<usize>() + 4 * boundary.len(),
    )?;
    let mut out = m.clone();
    let mut map = vec![0; m.vertices.len()];
    for i in used {
        let q = add(m.vertices[i], displacement);
        if border.contains(&i) {
            map[i] = out.vertices.len();
            out.vertices.push(q)
        } else {
            map[i] = i;
            out.vertices[i] = q
        }
    }
    for i in selected {
        out.faces[i] = m.faces[i].iter().map(|&v| map[v]).collect();
    }
    for (_, (a, b)) in boundary {
        out.faces.push(vec![a, b, map[b], map[a]])
    }
    Ok(out)
}
/// Independent convex face insets use a dimensionless shrink fraction.
pub(crate) fn inset(m: &Mesh, p: &Value) -> R<Mesh> {
    let ids = indices(p, "faces", m.faces.len())?;
    let factor = positive(p, "factor", 0.2)?;
    if factor >= 1. {
        return Err("inset factor must be between zero and one".into());
    }
    let n = ids.iter().map(|&i| m.faces[i].len()).sum::<usize>();
    budget(
        m.vertices.len() + n,
        m.faces.len() + n,
        m.faces.iter().map(Vec::len).sum::<usize>() + 4 * n,
    )?;
    let mut out = m.clone();
    for id in ids {
        let f = &m.faces[id];
        let middle = center(m, f);
        let normal = area_vector(m, f);
        let base = out.vertices.len();
        for (a, b) in pairs(f) {
            let x = m.vertices[a];
            let y = m.vertices[b];
            if dot(normal, cross(sub(y, x), sub(middle, x))) <= 0. {
                return Err("face centroid must lie within every inset edge".into());
            }
            out.vertices.push(add(x, mul(sub(middle, x), factor)));
        }
        out.faces[id] = (base..base + f.len()).collect();
        for (i, (a, b)) in pairs(f).enumerate() {
            out.faces
                .push(vec![a, b, base + (i + 1) % f.len(), base + i])
        }
    }
    Ok(out)
}
/// Split one complete quad strip, propagating across both sides of a seed
/// edge until an open boundary or a cycle is reached. No T-junctions.
pub(crate) fn loop_cut(m: &Mesh, p: &Value) -> R<Mesh> {
    let ids = indices(p, "edge", m.vertices.len())?;
    if ids.len() != 2 {
        return Err("edge: expected 2 indices".into());
    }
    let start = (*ids.first().unwrap(), *ids.last().unwrap());
    let edges = topology::edges(m);
    let mut out = m.clone();
    let mut queue = vec![start];
    let mut mid = BTreeMap::new();
    let mut strip = BTreeMap::new();
    while let Some(e) = queue.pop() {
        if mid.contains_key(&e) {
            continue;
        }
        let links = edges.get(&e).ok_or("unknown edge")?;
        if links.len() > 2 {
            return Err("non-manifold edge".into());
        }
        mid.insert(e, out.vertices.len());
        out.vertices
            .push(mul(add(m.vertices[e.0], m.vertices[e.1]), 0.5));
        for &(id, _) in links {
            let f = &m.faces[id];
            if f.len() != 4 {
                return Err("loop cut requires a complete quad strip".into());
            }
            let i = pairs(f).position(|ab| key(ab) == e).unwrap();
            if let Some(prev) = strip.insert(id, i) {
                if prev % 2 != i % 2 {
                    return Err("self-crossing quad strip".into());
                }
            }
            queue.push(key((f[(i + 2) % 4], f[(i + 3) % 4])));
        }
    }
    budget(
        out.vertices.len(),
        m.faces.len() + strip.len(),
        m.faces.iter().map(Vec::len).sum::<usize>() + 4 * strip.len(),
    )?;
    for (id, i) in strip {
        let [a, b, c, d] = [0, 1, 2, 3].map(|j| m.faces[id][(i + j) % 4]);
        let x = mid[&key((a, b))];
        let y = mid[&key((c, d))];
        out.faces[id] = vec![a, x, y, d];
        out.faces.push(vec![x, b, c, y]);
    }
    Ok(out)
}
pub(crate) fn compact(m: Mesh) -> Mesh {
    let mut map = vec![usize::MAX; m.vertices.len()];
    let mut vs = Vec::new();
    let mut faces = m.faces;
    for i in faces.iter_mut().flatten() {
        if map[*i] == usize::MAX {
            map[*i] = vs.len();
            vs.push(m.vertices[*i]);
        }
        *i = map[*i];
    }
    Mesh {
        vertices: vs,
        faces,
    }
}
/// Grid weld: preserve the first point in each voxel. Geometry that would
/// become degenerate or duplicated is removed; the master is untouched.
pub(crate) fn weld(m: &Mesh, cell: f64) -> R<Mesh> {
    let mut map = BTreeMap::new();
    let mut remap = Vec::with_capacity(m.vertices.len());
    let mut vertices = Vec::new();
    for &v in &m.vertices {
        let k = v.map(|x| (x / cell).round() as i64);
        let idx = map.entry(k).or_insert_with(|| {
            vertices.push(v);
            vertices.len() - 1
        });
        remap.push(*idx)
    }
    let mut out = Mesh {
        vertices,
        faces: vec![],
    };
    let mut seen = BTreeSet::new();
    for face in &m.faces {
        let mut f: Face = face.iter().map(|&v| remap[v]).collect();
        f.dedup();
        if f.first() == f.last() {
            f.pop();
        }
        let mut id = f.clone();
        id.sort_unstable();
        id.dedup();
        if id.len() != f.len()
            || f.len() < 3
            || len(area_vector(&out, &f)) == 0.
            || !seen.insert(id)
        {
            continue;
        }
        out.faces.push(f);
    }
    let out = compact(out);
    validate(&out)?;
    Ok(out)
}
pub(crate) fn repair(m: &Mesh, p: &Value) -> R<Mesh> {
    weld(m, positive(p, "epsilon", 1e-6)?)
}
