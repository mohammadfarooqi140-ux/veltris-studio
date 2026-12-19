//! Alpha.5 modelling operations on the native polygon mesh.
//!
//! Everything here is a pure function of (mesh, JSON parameters): the core
//! stores the parameters in the editable modifier stack, so a bevel width,
//! shell thickness or array count stays editable in the saved native scene
//! and replays deterministically. No operation mutates its input.
//!
//! Honest scope: bevel/chamfer need a closed oriented manifold; shell
//! offsets vertices by intersecting offset face planes (exact for planar
//! faces, least-squares otherwise) and refuses results whose faces flip;
//! inset offsets each selected face in its own plane. Self-intersection of
//! a large offset on a strongly concave solid is detected only through
//! face flips and volume collapse, not a full arrangement test.
use super::*;
use std::collections::{BTreeMap, BTreeSet};

fn face_normal(m: &Mesh, f: &[usize]) -> Point {
    norm(area_vector(m, f))
}

/// Every edge shared by exactly two oppositely wound faces (closed), or
/// one/two when `closed` is false. Also rejects disconnected vertex fans
/// only indirectly through the callers that need a fan order.
pub(crate) fn check_manifold(m: &Mesh, closed: bool) -> R<()> {
    for (e, adj) in topology::edges(m) {
        let ok = if closed {
            adj.len() == 2 && adj[0].1 != adj[1].1
        } else {
            adj.len() == 1 || (adj.len() == 2 && adj[0].1 != adj[1].1)
        };
        if !ok {
            return Err(format!(
                "edge {e:?} is not {} oriented manifold ({} incident faces)",
                if closed { "closed" } else { "an" },
                adj.len()
            ));
        }
    }
    Ok(())
}

fn parse_edges(p: &Value, field: &str, vertices: usize) -> R<Vec<Edge>> {
    let arr = p[field]
        .as_array()
        .filter(|a| !a.is_empty() && a.len() <= 100_000)
        .ok_or_else(|| format!("{field}: expected non-empty [[a,b],...] array"))?;
    let mut out = Vec::with_capacity(arr.len());
    let mut seen = BTreeSet::new();
    for e in arr {
        let pair = e
            .as_array()
            .filter(|a| a.len() == 2)
            .ok_or_else(|| format!("{field}: each edge must be [a,b]"))?;
        let mut idx = [0usize; 2];
        for (i, v) in pair.iter().enumerate() {
            idx[i] = v
                .as_u64()
                .filter(|&x| (x as usize) < vertices)
                .ok_or_else(|| format!("{field}: vertex index out of range"))?
                as usize;
        }
        if idx[0] == idx[1] || !seen.insert(key((idx[0], idx[1]))) {
            return Err(format!("{field}: degenerate or duplicate edge"));
        }
        out.push(key((idx[0], idx[1])));
    }
    Ok(out)
}

fn signed_volume(m: &Mesh) -> f64 {
    let o = m.vertices.first().copied().unwrap_or([0.; 3]);
    let mut vol = 0.;
    for f in &m.faces {
        for i in 1..f.len().saturating_sub(1) {
            let a = sub(m.vertices[f[0]], o);
            let b = sub(m.vertices[f[i]], o);
            let c = sub(m.vertices[f[i + 1]], o);
            vol += dot(a, cross(b, c)) / 6.;
        }
    }
    vol
}

/// Weld bit-identical vertices, drop consecutive duplicates in faces, drop
/// faces that collapse below three corners, and compact unused vertices.
fn weld_exact(m: Mesh) -> Mesh {
    let mut map: BTreeMap<[u64; 3], usize> = BTreeMap::new();
    let mut remap = Vec::with_capacity(m.vertices.len());
    let mut vertices = Vec::new();
    for v in &m.vertices {
        let k = v.map(|x| if x == 0. { 0f64 } else { x }.to_bits());
        let id = *map.entry(k).or_insert_with(|| {
            vertices.push(*v);
            vertices.len() - 1
        });
        remap.push(id);
    }
    let mut faces = Vec::new();
    for f in &m.faces {
        let mut g: Face = f.iter().map(|&v| remap[v]).collect();
        g.dedup();
        if g.len() > 1 && g.first() == g.last() {
            g.pop();
        }
        if g.len() >= 3 && g.iter().collect::<BTreeSet<_>>().len() == g.len() {
            faces.push(g);
        }
    }
    edit::compact(Mesh { vertices, faces })
}

/// Insert vertices that lie in the interior of a face edge into that face,
/// so partial bevel terminations become indexed-manifold instead of
/// geometric T-junctions. Bounded work; refuses oversize inputs.
fn split_t_junctions(m: Mesh, protected: &BTreeSet<usize>) -> R<Mesh> {
    let corners: usize = m.faces.iter().map(Vec::len).sum();
    if corners.saturating_mul(m.vertices.len()) > 40_000_000 {
        return Err("bevel work budget exceeded; split the mesh first".into());
    }
    let [lo, hi] = topology::bounds(&m);
    let tol = len(sub(hi, lo)) * 1e-9 + 1e-12;
    let mut faces = Vec::with_capacity(m.faces.len());
    for f in &m.faces {
        let mut g = Vec::with_capacity(f.len());
        for (a, b) in pairs(f) {
            g.push(a);
            if protected.contains(&a) || protected.contains(&b) {
                continue;
            }
            let pa = m.vertices[a];
            let ab = sub(m.vertices[b], pa);
            let len2 = dot(ab, ab);
            if len2 <= 0. {
                continue;
            }
            let mut hits: Vec<(f64, usize)> = Vec::new();
            for (i, &p) in m.vertices.iter().enumerate() {
                if i == a || i == b || f.contains(&i) || protected.contains(&i) {
                    continue;
                }
                let t = dot(sub(p, pa), ab) / len2;
                if t <= 1e-9 || t >= 1. - 1e-9 {
                    continue;
                }
                let q = add(pa, mul(ab, t));
                if len(sub(p, q)) <= tol {
                    hits.push((t, i));
                }
            }
            hits.sort_by(|x, y| x.0.total_cmp(&y.0));
            g.extend(hits.into_iter().map(|(_, i)| i));
        }
        g.dedup();
        if g.len() > 1 && g.first() == g.last() {
            g.pop();
        }
        faces.push(g);
    }
    Ok(Mesh {
        vertices: m.vertices,
        faces,
    })
}



/// Is this polygon simple in its dominant-axis projection?
fn patch_is_simple(vertices: &[Point], patch: &[usize]) -> bool {
    let probe = Mesh {
        vertices: vertices.to_vec(),
        faces: vec![patch.to_vec()],
    };
    let n = area_vector(&probe, patch);
    let k = (0..3)
        .max_by(|&i, &j| n[i].abs().total_cmp(&n[j].abs()))
        .unwrap();
    if n[k].abs() <= EPS {
        return false;
    }
    let pts: Vec<[f64; 2]> = patch
        .iter()
        .map(|&id| {
            let v = vertices[id];
            [v[(k + 1) % 3], v[(k + 2) % 3]]
        })
        .collect();
    let cross = |a: [f64; 2], b: [f64; 2], c: [f64; 2]| {
        (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    };
    let on = |a: [f64; 2], b: [f64; 2], p: [f64; 2]| {
        cross(a, b, p).abs() <= 1e-14
            && p[0] >= a[0].min(b[0]) - 1e-12
            && p[0] <= a[0].max(b[0]) + 1e-12
            && p[1] >= a[1].min(b[1]) - 1e-12
            && p[1] <= a[1].max(b[1]) + 1e-12
    };
    let touch = |a: [f64; 2], b: [f64; 2], c: [f64; 2], d: [f64; 2]| {
        let d1 = cross(c, d, a);
        let d2 = cross(c, d, b);
        let d3 = cross(a, b, c);
        let d4 = cross(a, b, d);
        (((d1 > 0.) != (d2 > 0.)) && ((d3 > 0.) != (d4 > 0.)) && d1 != 0. && d3 != 0.)
            || (d1.abs() <= 1e-14 && on(c, d, a))
            || (d2.abs() <= 1e-14 && on(c, d, b))
            || (d3.abs() <= 1e-14 && on(a, b, c))
            || (d4.abs() <= 1e-14 && on(a, b, d))
    };
    let n = pts.len();
    for i in 0..n {
        for j in i + 2..n {
            if i == 0 && j == n - 1 {
                continue;
            }
            if touch(pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n]) {
                return false;
            }
        }
    }
    true
}

/// Merge coplanar adjacent faces into single polygons (cap triangulations
/// become one n-gon). Bevel corner patches are only well-shaped when a
/// flat cap is one face; groups whose boundary is not a single loop
/// (caps with holes) keep their original faces.
fn merge_coplanar(m: &Mesh) -> Mesh {
    let edges = topology::edges(m);
    let [lo, hi] = topology::bounds(m);
    let tol = len(sub(hi, lo)) * 1e-9 + 1e-12;
    let cos_limit = (1f64.to_radians()).cos();
    let mut parent: Vec<usize> = (0..m.faces.len()).collect();
    fn root(parent: &mut [usize], mut x: usize) -> usize {
        while parent[x] != x {
            parent[x] = parent[parent[x]];
            x = parent[x];
        }
        x
    }
    for adj in edges.values() {
        if adj.len() != 2 {
            continue;
        }
        let (f0, f1) = (adj[0].0, adj[1].0);
        let n0 = face_normal(m, &m.faces[f0]);
        let n1 = face_normal(m, &m.faces[f1]);
        let offset = dot(n0, sub(m.vertices[m.faces[f1][0]], m.vertices[m.faces[f0][0]]));
        if dot(n0, n1) > cos_limit && offset.abs() <= tol {
            let (r0, r1) = (root(&mut parent, f0), root(&mut parent, f1));
            if r0 != r1 {
                parent[r0.max(r1)] = r0.min(r1);
            }
        }
    }
    let mut groups: BTreeMap<usize, Vec<usize>> = BTreeMap::new();
    for i in 0..m.faces.len() {
        let r = root(&mut parent, i);
        groups.entry(r).or_default().push(i);
    }
    let mut faces: Vec<Face> = Vec::new();
    for group in groups.values() {
        if group.len() == 1 {
            faces.push(m.faces[group[0]].clone());
            continue;
        }
        let in_group: BTreeSet<usize> = group.iter().copied().collect();
        let mut next: BTreeMap<usize, usize> = BTreeMap::new();
        let mut boundary = 0usize;
        let mut ok = true;
        for &fi in group {
            for e in pairs(&m.faces[fi]) {
                let adj = &edges[&key(e)];
                let internal = adj.len() == 2 && adj.iter().all(|(f, _)| in_group.contains(f));
                if !internal {
                    boundary += 1;
                    if next.insert(e.0, e.1).is_some() {
                        ok = false;
                    }
                }
            }
        }
        if !ok || boundary < 3 || next.len() != boundary {
            faces.extend(group.iter().map(|&fi| m.faces[fi].clone()));
            continue;
        }
        let start = *next.keys().next().unwrap();
        let mut loop_face = vec![start];
        let mut cur = start;
        loop {
            cur = next[&cur];
            if cur == start {
                break;
            }
            loop_face.push(cur);
            if loop_face.len() > boundary {
                break;
            }
        }
        if loop_face.len() != boundary {
            faces.extend(group.iter().map(|&fi| m.faces[fi].clone()));
            continue;
        }
        faces.push(loop_face);
    }
    Mesh {
        vertices: m.vertices.clone(),
        faces,
    }
}

/// Bevel (segments >= 1, round or flat profile) and chamfer (segments = 1).
///
/// `width` is the cut distance measured along each face from the corner:
/// the shrunk face corner projects `width` along both incident face edges,
/// matching the previous all-edge chamfer exactly when every edge is
/// selected with one segment. Selection is all edges by default, an
/// explicit `edges` list, or every edge whose face-normal angle is at
/// least `angle_deg`. Partial selections terminate with a corner patch
/// plus T-junction splits, so the result stays indexed-closed.
pub(crate) fn bevel(m: &Mesh, p: &Value, chamfer_only: bool) -> R<Mesh> {
    let width = positive(p, "width", 0.05)?;
    let segments = count(p, "segments", 1, 1, 16)?;
    if chamfer_only && segments != 1 {
        return Err("chamfer_edges is a single flat cut; use bevel_edges for segments".into());
    }
    let profile = string(p, "profile", if segments > 1 { "round" } else { "flat" })?;
    if !matches!(profile, "round" | "flat") {
        return Err("profile must be round or flat".into());
    }
    check_manifold(m, true)?;
    // Flat caps triangulated into pieces bevel as one polygon face,
    // unless the caller explicitly selected edges (ids refer to the
    // original faces' edges, diagonals included).
    let merged;
    let m = if p.get("edges").is_some() {
        m
    } else {
        merged = merge_coplanar(m);
        &merged
    };
    let edges = topology::edges(m);
    if p.get("edges").is_some() && p.get("angle_deg").is_some() {
        return Err("pass edges or angle_deg, not both".into());
    }
    let selected: BTreeSet<Edge> = if p.get("edges").is_some() {
        let list = parse_edges(p, "edges", m.vertices.len())?;
        for e in &list {
            if !edges.contains_key(e) {
                return Err(format!("edge {e:?} does not exist on this mesh"));
            }
        }
        list.into_iter().collect()
    } else if let Some(a) = p.get("angle_deg") {
        let deg = a
            .as_f64()
            .filter(|v| v.is_finite() && (0. ..=180.).contains(v))
            .ok_or("angle_deg must be in 0..=180")?;
        let cos_limit = (deg.to_radians()).cos();
        edges
            .iter()
            .filter(|(_, adj)| {
                let n0 = face_normal(m, &m.faces[adj[0].0]);
                let n1 = face_normal(m, &m.faces[adj[1].0]);
                dot(n0, n1) <= cos_limit + 1e-12
            })
            .map(|(e, _)| *e)
            .collect()
    } else {
        // Default: every non-flat edge. Near-coplanar edges (cap
        // triangulation diagonals, subdivided flats) are skipped; list
        // them explicitly in `edges` to bevel them anyway.
        let cos_limit = (1f64.to_radians()).cos();
        edges
            .iter()
            .filter(|(_, adj)| {
                let n0 = face_normal(m, &m.faces[adj[0].0]);
                let n1 = face_normal(m, &m.faces[adj[1].0]);
                dot(n0, n1) <= cos_limit
            })
            .map(|(e, _)| *e)
            .collect()
    };
    if selected.is_empty() {
        return Err("bevel selection is empty".into());
    }
    budget(
        m.faces.iter().map(Vec::len).sum::<usize>() * (segments + 2),
        m.faces.len() + selected.len() * segments + m.vertices.len(),
        m.faces.iter().map(Vec::len).sum::<usize>() * (segments + 2) * 2,
    )?;

    // Shrunk-face corner point for every (vertex, face) pair.
    let mut out = Mesh::default();
    let mut corner: BTreeMap<(usize, usize), usize> = BTreeMap::new();
    for (fi, f) in m.faces.iter().enumerate() {
        let n = f.len();
        let mut shrunk = Vec::with_capacity(n);
        for i in 0..n {
            let v = f[i];
            let prev = f[(i + n - 1) % n];
            let next = f[(i + 1) % n];
            let pos = m.vertices[v];
            let a = norm(sub(m.vertices[prev], pos));
            let b = norm(sub(m.vertices[next], pos));
            if len(a) == 0. || len(b) == 0. {
                return Err("bevel: zero-length face edge".into());
            }
            let sel_prev = selected.contains(&key((prev, v)));
            let sel_next = selected.contains(&key((v, next)));
            let q = match (sel_prev, sel_next) {
                (true, true) => {
                    let denom = 1. + dot(a, b);
                    if denom < 1e-9 {
                        return Err("bevel: face corner folds back on itself".into());
                    }
                    add(pos, mul(add(a, b), width / denom))
                }
                (true, false) => add(pos, mul(b, width)),
                (false, true) => add(pos, mul(a, width)),
                (false, false) => pos,
            };
            corner.insert((v, fi), out.vertices.len());
            out.vertices.push(q);
            shrunk.push(out.vertices.len() - 1);
        }
        // The width must not consume or flip any shrunk face edge.
        for i in 0..n {
            let j = (i + 1) % n;
            let orig = sub(m.vertices[f[j]], m.vertices[f[i]]);
            let new = sub(out.vertices[shrunk[j]], out.vertices[shrunk[i]]);
            if dot(orig, new) <= 1e-12 * len(orig) * len(orig).max(1e-30) {
                return Err("bevel width consumes a face edge; reduce width".into());
            }
        }
        out.faces.push(shrunk);
    }

    // Profile points per selected edge endpoint: level 0 on the first
    // incident face, level `segments` on the second. Round profile is a
    // quadratic Bezier through the original vertex, so the strip bulges
    // toward the cut edge instead of slicing flat across it.
    let mut prof: BTreeMap<(Edge, usize), Vec<usize>> = BTreeMap::new();
    for &e in &selected {
        let adj = &edges[&e];
        let (f0, directed) = adj[0];
        let f1 = adj[1].0;
        let (a, b) = directed;
        for v in [a, b] {
            let p0 = out.vertices[corner[&(v, f0)]];
            let p1 = out.vertices[corner[&(v, f1)]];
            let mut ids = vec![corner[&(v, f0)]];
            for k in 1..segments {
                let t = k as f64 / segments as f64;
                let q = if profile == "round" {
                    let ctrl = m.vertices[v];
                    add(
                        add(mul(p0, (1. - t) * (1. - t)), mul(ctrl, 2. * t * (1. - t))),
                        mul(p1, t * t),
                    )
                } else {
                    add(mul(p0, 1. - t), mul(p1, t))
                };
                ids.push(out.vertices.len());
                out.vertices.push(q);
            }
            ids.push(corner[&(v, f1)]);
            prof.insert((e, v), ids);
        }
        let pa = &prof[&(e, a)];
        let pb = &prof[&(e, b)];
        for k in 0..segments {
            out.faces.push(vec![pb[k], pa[k], pa[k + 1], pb[k + 1]]);
        }
    }

    let mut protected: BTreeSet<usize> = BTreeSet::new();
    // Corner patch at every vertex touched by a selected edge: walk the
    // incident faces in fan order, joining consecutive faces along the
    // profile of the edge between them.
    let mut vertex_faces: Vec<Vec<usize>> = vec![Vec::new(); m.vertices.len()];
    for (fi, f) in m.faces.iter().enumerate() {
        for &v in f {
            vertex_faces[v].push(fi);
        }
    }
    for v in 0..m.vertices.len() {
        if !selected.iter().any(|e| e.0 == v || e.1 == v) {
            continue;
        }
        let incident = &vertex_faces[v];
        // Fan order: from a face, cross its outgoing edge at v.
        let mut order = vec![incident[0]];
        loop {
            let f = &m.faces[*order.last().unwrap()];
            let i = f.iter().position(|&x| x == v).unwrap();
            let next = f[(i + 1) % f.len()];
            let adj = &edges[&key((v, next))];
            let other = if adj[0].0 == *order.last().unwrap() {
                adj[1].0
            } else {
                adj[0].0
            };
            if other == incident[0] {
                break;
            }
            if order.contains(&other) || order.len() > incident.len() {
                return Err("bevel: disconnected vertex fan".into());
            }
            order.push(other);
        }
        if order.len() != incident.len() {
            return Err("bevel: disconnected vertex fan".into());
        }
        // Termination merge: when exactly one incident face has no
        // selected edge at this vertex (beveling one cube edge, say), the
        // corner patch region is exactly the corner cut out of that face.
        // Merge it into the face instead of emitting an overlapping patch.
        let unselected_faces: Vec<usize> = order
            .iter()
            .copied()
            .filter(|&fi| {
                let f = &m.faces[fi];
                let i = f.iter().position(|&x| x == v).unwrap();
                let prev = f[(i + f.len() - 1) % f.len()];
                let next = f[(i + 1) % f.len()];
                !selected.contains(&key((prev, v))) && !selected.contains(&key((v, next)))
            })
            .collect();
        let all_selected = order.iter().all(|&fi| {
            let f = &m.faces[fi];
            let i = f.iter().position(|&x| x == v).unwrap();
            selected.contains(&key((v, f[(i + 1) % f.len()])))
        });
        if !all_selected && unselected_faces.len() == 1 {
            let fi = unselected_faces[0];
            let idx = order.iter().position(|&x| x == fi).unwrap();
            // Chain from the previous fan face, across every selected
            // edge, to the next fan face.
            let mut chain = vec![corner[&(v, order[(idx + order.len() - 1) % order.len()])]];
            // Walk the fan backwards from the previous face, across the
            // selected block, to the next face.
            let mut cur = (idx + order.len() - 1) % order.len();
            let mut chain_ok = true;
            loop {
                let f = &m.faces[order[cur]];
                let i = f.iter().position(|&x| x == v).unwrap();
                let prev = f[(i + f.len() - 1) % f.len()];
                let e = key((prev, v));
                if !selected.contains(&e) {
                    chain_ok = false;
                    break;
                }
                let ids = &prof[&(e, v)];
                let adj = &edges[&e];
                if adj[0].0 == order[cur] {
                    chain.extend_from_slice(&ids[1..]);
                } else {
                    chain.extend(ids[..ids.len() - 1].iter().rev());
                }
                cur = (cur + order.len() - 1) % order.len();
                if cur == (idx + 1) % order.len() {
                    break;
                }
                if chain.len() > order.len() * (segments + 1) {
                    chain_ok = false;
                    break;
                }
            }
            // Merge only when the chain lies in this face's plane (the
            // cube-edge case). At a reflex corner the chain leaves the
            // plane and a separate corner patch is the right surface.
            let nrm = face_normal(m, &m.faces[fi]);
            let plane_ok = chain.iter().all(|&id| {
                dot(nrm, sub(out.vertices[id], m.vertices[v])).abs() <= 1e-9
            });
            if plane_ok && chain_ok {
            // Splice the chain into the shrunk face at corner v. The
            // chain runs from the previous-edge side to the next-edge
            // side, matching the face boundary direction.
            let shrunk = &mut out.faces[fi];
            let pos = shrunk
                .iter()
                .position(|&x| x == corner[&(v, fi)])
                .unwrap();
            let mut replaced: Vec<usize> = shrunk[..pos].to_vec();
            replaced.extend_from_slice(&chain);
            replaced.extend_from_slice(&shrunk[pos + 1..]);
            *shrunk = replaced;
            continue;
            }
        }
        let mut patch: Vec<usize> = Vec::new();
        for (idx, &fi) in order.iter().enumerate() {
            patch.push(corner[&(v, fi)]);
            let fj = order[(idx + 1) % order.len()];
            // Edge shared by fi and fj at v, if it is selected, contributes
            // its interior profile points between the two corner points.
            let f = &m.faces[fi];
            let i = f.iter().position(|&x| x == v).unwrap();
            let next = f[(i + 1) % f.len()];
            let e = key((v, next));
            if selected.contains(&e) {
                let ids = &prof[&(e, v)];
                // ids run f0 -> f1; walk from fi's side to fj's side.
                let adj = &edges[&e];
                if adj[0].0 == fi {
                    patch.extend_from_slice(&ids[1..ids.len() - 1]);
                } else {
                    patch.extend(ids[1..ids.len() - 1].iter().rev());
                }
            }
            let _ = fj;
        }
        patch.dedup();
        if patch.len() > 1 && patch.first() == patch.last() {
            patch.pop();
        }
        // Distinct corner ids can share a position; keep one of each.
        let mut seen_pos: BTreeSet<[u64; 3]> = BTreeSet::new();
        patch.retain(|&id| {
            seen_pos.insert(out.vertices[id].map(|x| if x == 0. { 0f64 } else { x }.to_bits()))
        });
        if patch.len() < 3 {
            continue;
        }
        // Orient the patch away from the solid: its normal must agree
        // with the sum of incident face normals at this vertex.
        let outward = incident
            .iter()
            .fold([0.; 3], |s, &fi| add(s, face_normal(m, &m.faces[fi])));
        let patch_mesh = Mesh {
            vertices: out.vertices.clone(),
            faces: vec![patch.clone()],
        };
        if dot(area_vector(&patch_mesh, &patch), outward) < 0. {
            patch.reverse();
        }
        // A patch around a triangulated cap can bowtie in projection
        // (the original vertex sits inside the other points). Fan it
        // from its centroid then; boundary edges are unchanged, so the
        // mesh stays indexed-closed.
        if patch_is_simple(&out.vertices, &patch) {
            out.faces.push(patch);
        } else {
            let centroid = mean(patch.iter().map(|&id| out.vertices[id]));
            let c = out.vertices.len();
            out.vertices.push(centroid);
            protected.insert(c);
            for i in 0..patch.len() {
                out.faces.push(vec![c, patch[i], patch[(i + 1) % patch.len()]]);
            }
        }
    }

    let out = weld_exact(split_t_junctions(out, &protected)?);
    let out = edit::compact(out);
    check_manifold(&out, true)
        .map_err(|e| format!("bevel result is not a closed manifold: {e}"))?;
    if signed_volume(&out) <= 0. {
        return Err("bevel result has no positive volume".into());
    }
    Ok(out)
}

/// Inset selected faces by an absolute `distance` (true in-plane offset,
/// concave faces included) or the legacy dimensionless `factor` shrink
/// toward the centroid. Optional `depth` recesses the inset face into the
/// solid (positive) or raises it (negative) along the face normal.
pub(crate) fn inset(m: &Mesh, p: &Value) -> R<Mesh> {
    let ids = indices(p, "faces", m.faces.len())?;
    if p.get("distance").is_some() && p.get("factor").is_some() {
        return Err("pass distance or factor, not both".into());
    }
    let depth = number(p, "depth", 0.)?;
    // Depth bound: a recess may not reach through the solid (checked per
    // face against the solid's extent along -normal below), and a raise
    // may not exceed the bounding-box diagonal. Unbounded depth produced
    // self-intersecting results with flipped/collapsed volume.
    let [lo, hi] = topology::bounds(m);
    let diag = len(sub(hi, lo));
    if depth < -diag {
        return Err(format!(
            "inset depth {depth} raises the face beyond the solid diagonal {diag}; reduce |depth|"
        ));
    }
    let n: usize = ids.iter().map(|&i| m.faces[i].len()).sum();
    budget(
        m.vertices.len() + n,
        m.faces.len() + n,
        m.faces.iter().map(Vec::len).sum::<usize>() + 4 * n,
    )?;
    let mut out = m.clone();
    for id in ids {
        let f = m.faces[id].clone();
        let normal = face_normal(m, &f);
        if len(normal) == 0. {
            return Err("inset: degenerate face".into());
        }
        if depth > 0. {
            // Farthest the recess floor can go before it reaches the
            // solid's far extent along -normal (through-hole / exit).
            let origin = m.vertices[f[0]];
            let extent = m
                .vertices
                .iter()
                .map(|&v| dot(sub(origin, v), normal))
                .fold(0., f64::max);
            if depth >= extent {
                return Err(format!(
                    "inset depth {depth} recesses through the solid (extent {extent} along the face normal); reduce depth"
                ));
            }
        }
        let base = out.vertices.len();
        if let Some(dv) = p.get("distance") {
            let d = dv
                .as_f64()
                .filter(|v| v.is_finite() && *v > EPS)
                .ok_or("distance must be positive")?;
            // Project to the face plane and intersect offset edge lines.
            let axis = (0..3)
                .min_by(|&i, &j| normal[i].abs().total_cmp(&normal[j].abs()))
                .unwrap();
            let mut seed = [0.; 3];
            seed[axis] = 1.;
            let u = norm(cross(normal, seed));
            let w = cross(normal, u);
            let origin = center(m, &f);
            let pts: Vec<[f64; 2]> = f
                .iter()
                .map(|&v| {
                    let q = sub(m.vertices[v], origin);
                    [dot(q, u), dot(q, w)]
                })
                .collect();
            let nf = f.len();
            let mut lines = Vec::with_capacity(nf); // (nx, ny, c): n.x = c
            for i in 0..nf {
                let a = pts[i];
                let b = pts[(i + 1) % nf];
                let e = [b[0] - a[0], b[1] - a[1]];
                let l = (e[0] * e[0] + e[1] * e[1]).sqrt();
                if l <= EPS {
                    return Err("inset: zero-length face edge".into());
                }
                // CCW polygon in (u,w): interior is left of each edge.
                let nrm = [-e[1] / l, e[0] / l];
                lines.push((nrm[0], nrm[1], nrm[0] * a[0] + nrm[1] * a[1] + d));
            }
            let mut inset_pts: Vec<[f64; 2]> = Vec::with_capacity(nf);
            for i in 0..nf {
                let (ax, ay, ac) = lines[(i + nf - 1) % nf];
                let (bx, by, bc) = lines[i];
                let det = ax * by - ay * bx;
                let q = if det.abs() < 1e-12 {
                    [pts[i][0] + bx * d, pts[i][1] + by * d]
                } else {
                    [
                        (ac * by - ay * bc) / det,
                        (ax * bc - ac * bx) / det,
                    ]
                };
                inset_pts.push(q);
            }
            let area2 = |poly: &[[f64; 2]]| {
                (0..poly.len())
                    .map(|i| {
                        let a = poly[i];
                        let b = poly[(i + 1) % poly.len()];
                        a[0] * b[1] - b[0] * a[1]
                    })
                    .sum::<f64>()
            };
            if area2(&inset_pts) <= EPS || area2(&inset_pts) >= area2(&pts) {
                return Err("inset distance consumes the face; reduce distance".into());
            }
            for i in 0..nf {
                let j = (i + 1) % nf;
                let orig = [pts[j][0] - pts[i][0], pts[j][1] - pts[i][1]];
                let new = [
                    inset_pts[j][0] - inset_pts[i][0],
                    inset_pts[j][1] - inset_pts[i][1],
                ];
                if orig[0] * new[0] + orig[1] * new[1] <= EPS {
                    return Err("inset distance consumes a face edge; reduce distance".into());
                }
            }
            for q in &inset_pts {
                out.vertices.push(add(
                    add(origin, add(mul(u, q[0]), mul(w, q[1]))),
                    mul(normal, -depth),
                ));
            }
        } else {
            let factor = positive(p, "factor", 0.2)?;
            if factor >= 1. {
                return Err("inset factor must be between zero and one".into());
            }
            let middle = center(m, &f);
            let av = area_vector(m, &f);
            for (a, b) in pairs(&f) {
                let x = m.vertices[a];
                let y = m.vertices[b];
                if dot(av, cross(sub(y, x), sub(middle, x))) <= 0. {
                    return Err("face centroid must lie within every inset edge".into());
                }
                out.vertices.push(add(
                    add(x, mul(sub(middle, x), factor)),
                    mul(normal, -depth),
                ));
            }
        }
        out.faces[id] = (base..base + f.len()).collect();
        for (i, (a, b)) in pairs(&f).enumerate() {
            out.faces
                .push(vec![a, b, base + (i + 1) % f.len(), base + i]);
        }
    }
    // Volume-sign guard: an inset that flips or collapses the signed
    // volume of a solid input has self-intersected; reject, never return
    // an inside-out mesh. (Open sheets have ~zero volume and skip this.)
    let (before, after) = (signed_volume(m), signed_volume(&out));
    let tol = diag * diag * diag * 1e-12;
    if (before > tol && after <= 0.) || (before < -tol && after >= 0.) {
        return Err(format!(
            "inset depth {depth} flips or collapses the solid volume ({before} -> {after}); reduce depth"
        ));
    }
    Ok(out)
}

/// Hollow a solid to a wall of `thickness`. `direction: inward` (default)
/// keeps the outer surface and adds an inner one; `outward` grows the
/// solid. `open_faces` removes faces from both surfaces and rims the
/// opening, turning a closed solid into an open container. A sheet input
/// (boundary edges) is rimmed around its boundary, giving a slab.
pub(crate) fn shell(m: &Mesh, p: &Value) -> R<Mesh> {
    let thickness = positive(p, "thickness", 0.01)?;
    let outward = match string(p, "direction", "inward")? {
        "inward" => false,
        "outward" => true,
        _ => return Err("direction must be inward or outward".into()),
    };
    check_manifold(m, false)?;
    let open: BTreeSet<usize> = match p.get("open_faces") {
        None => BTreeSet::new(),
        Some(v) => {
            let arr = v.as_array().ok_or("open_faces must be an array")?;
            if arr.is_empty() {
                BTreeSet::new()
            } else {
                indices(p, "open_faces", m.faces.len())?
            }
        }
    };
    if open.len() >= m.faces.len() {
        return Err("open_faces removes every face".into());
    }
    budget(
        m.vertices.len() * 2,
        m.faces.len() * 2 + m.vertices.len(),
        m.faces.iter().map(Vec::len).sum::<usize>() * 2 + 4 * m.vertices.len(),
    )?;

    // Offset each vertex to the intersection of its incident offset face
    // planes (least squares). Sign: inward is against the face normals.
    let sign = if outward { 1. } else { -1. };
    let mut incident: Vec<Vec<Point>> = vec![Vec::new(); m.vertices.len()];
    for f in &m.faces {
        let n = face_normal(m, f);
        if len(n) == 0. {
            return Err("shell: degenerate face".into());
        }
        for &v in f {
            incident[v].push(n);
        }
    }
    let mut offset = Vec::with_capacity(m.vertices.len());
    for (v, normals) in incident.iter().enumerate() {
        if normals.is_empty() {
            return Err("shell: loose vertex".into());
        }
        // Normal equations A delta = sign*thickness * sum(n_i).
        let mut a = [[0.; 3]; 3];
        let mut b = [0.; 3];
        for n in normals {
            for i in 0..3 {
                b[i] += sign * thickness * n[i];
                for j in 0..3 {
                    a[i][j] += n[i] * n[j];
                }
            }
        }
        let delta = solve3(a, b).unwrap_or_else(|| {
            let avg = norm(normals.iter().fold([0.; 3], |s, n| add(s, *n)));
            mul(avg, sign * thickness)
        });
        offset.push(add(m.vertices[v], delta));
    }

    // Surface A keeps the original orientation (it is the outside of the
    // wall), surface B is reversed. Inward: A = original, B = offset.
    // Outward: A = offset, B = original.
    let (a_verts, b_verts) = if outward {
        (&offset, &m.vertices)
    } else {
        (&m.vertices, &offset)
    };
    // Refuse a wall so thick that offset faces flip or collapse.
    for (fi, f) in m.faces.iter().enumerate() {
        if open.contains(&fi) {
            continue;
        }
        let probe = Mesh {
            vertices: offset.clone(),
            faces: vec![f.clone()],
        };
        if dot(area_vector(&probe, f), area_vector(m, f)) <= EPS {
            return Err("shell thickness flips or collapses a face; reduce thickness".into());
        }
    }
    let mut out = Mesh {
        vertices: a_verts.clone(),
        faces: Vec::new(),
    };
    let b_base = out.vertices.len();
    out.vertices.extend(b_verts.iter().copied());
    let mut rim_edges: Vec<Edge> = Vec::new();
    {
        // Boundary of the remaining A surface, in A-face directed order.
        let mut count: BTreeMap<Edge, Vec<Edge>> = BTreeMap::new();
        for (fi, f) in m.faces.iter().enumerate() {
            if open.contains(&fi) {
                continue;
            }
            out.faces.push(f.clone());
            for e in pairs(f) {
                count.entry(key(e)).or_default().push(e);
            }
        }
        for (k, directed) in &count {
            if directed.len() == 1 {
                rim_edges.push(directed[0]);
            } else if directed.len() != 2 {
                return Err(format!("shell: non-manifold edge {k:?}"));
            }
        }
    }
    for (fi, f) in m.faces.iter().enumerate() {
        if open.contains(&fi) {
            continue;
        }
        out.faces
            .push(f.iter().rev().map(|&v| b_base + v).collect());
    }
    for (a, b) in rim_edges {
        out.faces.push(vec![b, a, b_base + a, b_base + b]);
    }
    let out = edit::compact(out);
    check_manifold(&out, true)
        .map_err(|e| format!("shell result is not a closed manifold: {e}"))?;
    let vol = signed_volume(&out);
    if vol <= EPS {
        return Err("shell result has no positive volume; reduce thickness".into());
    }
    // A closed inward shell must hold less material than the solid.
    if !outward && open.is_empty() {
        let solid = signed_volume(m);
        if solid > EPS && vol >= solid {
            return Err("shell thickness consumes the solid".into());
        }
    }
    Ok(out)
}

fn solve3(mut a: [[f64; 3]; 3], mut b: [f64; 3]) -> Option<Point> {
    for col in 0..3 {
        let pivot = (col..3).max_by(|&i, &j| a[i][col].abs().total_cmp(&a[j][col].abs()))?;
        if a[pivot][col].abs() < 1e-12 {
            return None;
        }
        a.swap(col, pivot);
        b.swap(col, pivot);
        for row in col + 1..3 {
            let f = a[row][col] / a[col][col];
            for k in col..3 {
                a[row][k] -= f * a[col][k];
            }
            b[row] -= f * b[col];
        }
    }
    let mut x = [0.; 3];
    for i in (0..3).rev() {
        let mut s = b[i];
        for k in i + 1..3 {
            s -= a[i][k] * x[k];
        }
        x[i] = s / a[i][i];
    }
    x.iter().all(|v| v.is_finite()).then_some(x)
}

/// Linear array (one or two directions) and radial array around an axis.
/// Copies are merged into one mesh; the original is copy zero. Radial
/// copies rotate about the axis line through `center`; `radius` first
/// moves the source so its centroid sits that far from the axis.
pub(crate) fn array(m: &Mesh, p: &Value) -> R<Mesh> {
    let mode = string(p, "mode", "linear")?;
    let copies = count(p, "count", 2, 1, 4096)?;
    let mut transforms: Vec<Box<dyn Fn(Point) -> Point>> = Vec::new();
    match mode {
        "linear" => {
            let offset = if p.get("offset").is_some() {
                triple(&p["offset"])?
            } else if copies == 1 {
                [0.; 3]
            } else {
                return Err("linear array needs an offset".into());
            };
            if copies > 1 && len(offset) < EPS {
                return Err("array offset cannot be zero".into());
            }
            let copies2 = count(p, "count2", 1, 1, 4096)?;
            let offset2 = if p.get("offset2").is_some() {
                triple(&p["offset2"])?
            } else if copies2 == 1 {
                [0.; 3]
            } else {
                return Err("count2 needs offset2".into());
            };
            if copies2 > 1 && len(offset2) < EPS {
                return Err("array offset2 cannot be zero".into());
            }
            if copies.saturating_mul(copies2) > 4096 {
                return Err("array copy budget exceeded (4096)".into());
            }
            for j in 0..copies2 {
                for i in 0..copies {
                    let d = add(mul(offset, i as f64), mul(offset2, j as f64));
                    transforms.push(Box::new(move |v| add(v, d)));
                }
            }
        }
        "radial" => {
            let axis = match string(p, "axis", "y")? {
                "x" => [1., 0., 0.],
                "y" => [0., 1., 0.],
                "z" => [0., 0., 1.],
                _ => return Err("axis must be x, y or z".into()),
            };
            let center = if p.get("center").is_some() {
                triple(&p["center"])?
            } else {
                [0.; 3]
            };
            let angle = number(p, "angle", std::f64::consts::TAU)?;
            if angle.abs() < EPS || angle.abs() > std::f64::consts::TAU + 1e-9 {
                return Err("angle must be a nonzero arc up to one full turn".into());
            }
            // A full turn divides evenly; a partial arc spans end to end.
            let step = if copies == 1 {
                0.
            } else if (angle.abs() - std::f64::consts::TAU).abs() < 1e-9 {
                angle / copies as f64
            } else {
                angle / (copies - 1) as f64
            };
            let shift = if let Some(r) = p.get("radius") {
                let radius = r
                    .as_f64()
                    .filter(|v| v.is_finite() && *v >= 0.)
                    .ok_or("radius must be nonnegative")?;
                let centroid = mean(m.vertices.iter().copied());
                let rel = sub(centroid, center);
                let radial = sub(rel, mul(axis, dot(rel, axis)));
                if len(radial) < EPS {
                    if radius == 0. {
                        [0.; 3]
                    } else {
                        // Centroid on the axis: place copy zero along a
                        // deterministic perpendicular to the axis.
                        let seed = if axis[0].abs() < 0.5 {
                            [1., 0., 0.]
                        } else {
                            [0., 1., 0.]
                        };
                        mul(norm(cross(axis, seed)), radius)
                    }
                } else {
                    mul(norm(radial), radius - len(radial))
                }
            } else {
                [0.; 3]
            };
            for i in 0..copies {
                let theta = step * i as f64;
                let (s, c) = theta.sin_cos();
                transforms.push(Box::new(move |v| {
                    let q = sub(add(v, shift), center);
                    // Rodrigues rotation about the unit axis.
                    add(
                        center,
                        add(
                            add(mul(q, c), mul(cross(axis, q), s)),
                            mul(axis, dot(axis, q) * (1. - c)),
                        ),
                    )
                }));
            }
        }
        _ => return Err("mode must be linear or radial".into()),
    }
    let total = transforms.len();
    budget(
        m.vertices.len() * total,
        m.faces.len() * total,
        m.faces.iter().map(Vec::len).sum::<usize>() * total,
    )?;
    let mut out = Mesh::default();
    for t in &transforms {
        let base = out.vertices.len();
        out.vertices.extend(m.vertices.iter().map(|&v| t(v)));
        out.faces.extend(
            m.faces
                .iter()
                .map(|f| f.iter().map(|v| base + v).collect::<Face>()),
        );
    }
    Ok(out)
}
