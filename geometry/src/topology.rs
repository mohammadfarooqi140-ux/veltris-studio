use super::*;
pub(crate) fn bounds(m: &Mesh) -> [Point; 2] {
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    for p in &m.vertices {
        for k in 0..3 {
            lo[k] = lo[k].min(p[k]);
            hi[k] = hi[k].max(p[k]);
        }
    }
    [lo, hi]
}
type V2 = [f64; 2];
fn turn(a: V2, b: V2, c: V2) -> f64 {
    (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])
}
fn touches(a: V2, b: V2, c: V2, d: V2, t: f64) -> bool {
    for k in 0..2 {
        if a[k].max(b[k]) < c[k].min(d[k]) || c[k].max(d[k]) < a[k].min(b[k]) {
            return false;
        }
    }
    let one_side = |x: f64, y: f64| (x > t && y > t) || (x < -t && y < -t);
    !one_side(turn(a, b, c), turn(a, b, d)) && !one_side(turn(c, d, a), turn(c, d, b))
}
/// Project along dominant Newell component and clip wound ears. A polygon
/// with a crossing in that projection has no unambiguous surface here.
fn triangulate_face(m: &Mesh, f: &[usize], out: &mut Vec<[usize; 3]>) -> R<()> {
    let n = area_vector(m, f);
    let mut k = 0;
    for i in 1..3 {
        if n[i].abs() > n[k].abs() {
            k = i
        }
    }
    let s = n[k].signum();
    let origin = m.vertices[f[0]];
    let span = f
        .iter()
        .map(|&i| {
            let v = sub(m.vertices[i], origin);
            dot(v, v)
        })
        .fold(0., f64::max);
    let tol = span * 1e-12;
    if n[k].abs() <= tol {
        return Err("zero area or ill-conditioned polygon".into());
    }
    if f.len() == 3 {
        out.push([f[0], f[1], f[2]]);
        return Ok(());
    }
    let uv: Vec<_> = f
        .iter()
        .map(|&i| {
            let a = m.vertices[i];
            [a[(k + 1) % 3], a[(k + 2) % 3]]
        })
        .collect();
    let size = f.len();
    for i in 0..size {
        let b = (i + 1) % size;
        if uv[i] == uv[b] {
            return Err("zero length projected edge".into());
        }
        for j in i + 2..size {
            if (j + 1) % size != i && touches(uv[i], uv[b], uv[j], uv[(j + 1) % size], tol) {
                return Err("self-intersection in polygon projection".into());
            }
        }
    }
    let ccw = |a: usize, b: usize, c: usize| s * turn(uv[a], uv[b], uv[c]);
    if (0..size).all(|i| ccw(i, (i + 1) % size, (i + 2) % size) > tol) {
        for i in 1..size - 1 {
            if ccw(0, i, i + 1) <= tol {
                return Err("collapsed fan triangle".into());
            }
            out.push([f[0], f[i], f[i + 1]])
        }
        return Ok(());
    }
    let mut live: Vec<usize> = (0..size).collect();
    while live.len() > 3 {
        let l = live.len();
        let mut clipped = false;
        for j in 0..l {
            let (a, b, c) = (live[(j + l - 1) % l], live[j], live[(j + 1) % l]);
            if ccw(a, b, c) <= tol {
                continue;
            }
            if live.iter().any(|&d| {
                d != a
                    && d != b
                    && d != c
                    && ccw(a, b, d) >= -tol
                    && ccw(b, c, d) >= -tol
                    && ccw(c, a, d) >= -tol
            }) {
                continue;
            }
            out.push([f[a], f[b], f[c]]);
            live.remove(j);
            clipped = true;
            break;
        }
        if !clipped {
            return Err("no valid ear; split non-simple or warped face".into());
        }
    }
    if ccw(live[0], live[1], live[2]) <= tol {
        return Err("degenerate ear".into());
    }
    out.push([f[live[0]], f[live[1]], f[live[2]]]);
    Ok(())
}
fn traverse(m: &Mesh, keep: bool) -> R<Vec<[usize; 3]>> {
    budget(
        m.vertices.len(),
        m.faces.len(),
        m.faces.iter().map(Vec::len).sum(),
    )?;
    if m.faces.is_empty() || m.vertices.len() < 3 {
        return Err("empty mesh".into());
    }
    for v in &m.vertices {
        if !v.iter().all(|n| n.is_finite() && n.abs() <= 1e8) {
            return Err("invalid vertex: finite +/-1e8 coordinate required".into());
        }
    }
    let mut triangles = Vec::new();
    let mut marks = vec![usize::MAX; m.vertices.len()];
    let mut work = 0usize;
    for (id, f) in m.faces.iter().enumerate() {
        if !(3..=512).contains(&f.len()) {
            return Err(format!("face {id}: expected 3..512 corners"));
        }
        work += f.len() * f.len();
        if work > 40_000_000 {
            return Err("polygon complexity exceeds operation budget; split large ngons".into());
        }
        for &v in f {
            if v >= marks.len() {
                return Err(format!("face {id}: index {v} out of range"));
            }
            if marks[v] == id {
                return Err(format!("face {id}: repeated index {v}"));
            }
            marks[v] = id;
        }
        triangulate_face(m, f, &mut triangles).map_err(|e| format!("face {id}: {e}"))?;
        if !keep {
            triangles.clear()
        }
    }
    Ok(triangles)
}
pub fn validate(m: &Mesh) -> R<()> {
    traverse(m, false).map(|_| ())
}
pub fn triangles(m: &Mesh) -> R<Vec<[usize; 3]>> {
    traverse(m, true)
}
/// Unit polygon normals plus area-weighted smooth point normals. Unused or
/// cancelling point normals are returned as zero, never NaN.
pub fn normals(m: &Mesh) -> R<(Vec<Point>, Vec<Point>)> {
    validate(m)?;
    let mut points = vec![[0.; 3]; m.vertices.len()];
    let mut faces = Vec::with_capacity(m.faces.len());
    for f in &m.faces {
        let a = area_vector(m, f);
        faces.push(norm(a));
        for &i in f {
            points[i] = add(points[i], a);
        }
    }
    Ok((faces, points.into_iter().map(norm).collect()))
}
/// Undirected edge -> incident (polygon, oriented edge) loops.
pub(crate) fn edges(m: &Mesh) -> BTreeMap<Edge, Vec<(usize, Edge)>> {
    let mut result = BTreeMap::<_, Vec<_>>::new();
    for (i, f) in m.faces.iter().enumerate() {
        for e in pairs(f) {
            result.entry(key(e)).or_default().push((i, e));
        }
    }
    result
}
fn root(tree: &mut [usize], mut i: usize) -> usize {
    while tree[i] != i {
        tree[i] = tree[tree[i]];
        i = tree[i];
    }
    i
}
fn join(tree: &mut [usize], a: usize, b: usize) {
    let x = root(tree, a);
    let y = root(tree, b);
    tree[x] = y;
}
pub fn inspect(m: &Mesh) -> R<Value> {
    let tris = triangles(m)?;
    let edge = edges(m);
    let mut boundary = 0usize;
    let mut nonmanifold = 0usize;
    let mut winding = 0usize;
    let mut offsets = vec![0usize];
    for f in &m.faces {
        offsets.push(offsets.last().unwrap() + f.len())
    }
    let mut fan: Vec<usize> = (0..*offsets.last().unwrap()).collect();
    for (&(a, b), inc) in &edge {
        match inc.len() {
            1 => boundary += 1,
            2 => {
                if inc[0].1 == inc[1].1 {
                    winding += 1
                }
                for v in [a, b] {
                    let corner = |face: usize| {
                        offsets[face] + m.faces[face].iter().position(|&i| i == v).unwrap()
                    };
                    join(&mut fan, corner(inc[0].0), corner(inc[1].0));
                }
            }
            _ => nonmanifold += 1,
        }
    }
    let mut parts = vec![0usize; m.vertices.len()];
    for (i, f) in m.faces.iter().enumerate() {
        for (j, &v) in f.iter().enumerate() {
            let a = offsets[i] + j;
            if root(&mut fan, a) == a {
                parts[v] += 1
            }
        }
    }
    let loose = parts.iter().filter(|&&n| n == 0).count();
    let split = parts.iter().filter(|&&n| n > 1).count();
    let mut area = 0.;
    let mut vol = 0.;
    let o = m.vertices[0];
    for &[a, b, c] in &tris {
        let [x, y, z] = [a, b, c].map(|v| sub(m.vertices[v], o));
        let n = cross(sub(y, x), sub(z, x));
        area += len(n) / 2.;
        vol += dot(n, x) / 6.;
    }
    let closed = boundary + nonmanifold + winding + split == 0;
    let [min, max] = bounds(m);
    Ok(
        json!({"vertices":m.vertices.len(),"edges":edge.len(),"faces":m.faces.len(),"triangles":tris.len(),
        "boundary_edges":boundary,"non_manifold_edges":nonmanifold,"disconnected_vertex_fans":split,
        "winding_conflicts":winding,"loose_vertices":loose,"closed_oriented_manifold":closed,
        "surface_area":area,"signed_volume":closed.then_some(vol),"bounds":{"min":min,"max":max}}),
    )
}
