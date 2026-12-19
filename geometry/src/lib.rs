//! Veltris Studio indexed polygon modelling kernel. Y up, metres, CCW winding.
//! Operations are pure: successful edits return a new mesh, never mutate the input.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
mod edit;
mod generate05;
mod model05;
mod sculpt;
mod uv;
pub use uv::uv_edit;
mod export;
mod primitives;
mod refine;
mod solids;
mod topology;
pub use export::glb;
pub use topology::{inspect, normals, triangles, validate};

pub type Point = [f64; 3];
type Face = Vec<usize>;
type Edge = (usize, usize);
type R<T> = Result<T, String>;
const VERTICES: usize = 300_000;
const FACES: usize = 300_000;
const CORNERS: usize = 1_200_000;
const EPS: f64 = 1e-10;
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Mesh {
    pub vertices: Vec<Point>,
    pub faces: Vec<Vec<usize>>,
}

fn add(a: Point, b: Point) -> Point {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}
fn mul(a: Point, k: f64) -> Point {
    [a[0] * k, a[1] * k, a[2] * k]
}
fn sub(a: Point, b: Point) -> Point {
    add(a, mul(b, -1.))
}
fn dot(a: Point, b: Point) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn cross(a: Point, b: Point) -> Point {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
fn len(a: Point) -> f64 {
    dot(a, a).sqrt()
}
fn norm(a: Point) -> Point {
    let n = len(a);
    if n > 0. {
        mul(a, 1. / n)
    } else {
        [0.; 3]
    }
}
fn mean(pts: impl Iterator<Item = Point>) -> Point {
    let (s, n) = pts.fold(([0.; 3], 0usize), |(s, n), p| (add(s, p), n + 1));
    mul(s, 1. / n.max(1) as f64)
}
fn pairs(f: &[usize]) -> impl Iterator<Item = Edge> + '_ {
    f.iter()
        .copied()
        .zip(f.iter().copied().cycle().skip(1))
        .take(f.len())
}
fn key((a, b): Edge) -> Edge {
    (a.min(b), a.max(b))
}
fn center(m: &Mesh, f: &[usize]) -> Point {
    mean(f.iter().map(|&i| m.vertices[i]))
}
fn area_vector(m: &Mesh, f: &[usize]) -> Point {
    let origin = m.vertices[f[0]];
    pairs(f).fold([0.; 3], |sum, (a, b)| {
        add(
            sum,
            cross(sub(m.vertices[a], origin), sub(m.vertices[b], origin)),
        )
    })
}
fn budget(v: usize, f: usize, c: usize) -> R<()> {
    if v > VERTICES || f > FACES || c > CORNERS {
        Err(format!(
            "geometry budget exceeded: {v} vertices, {f} polygons, {c} corners"
        ))
    } else {
        Ok(())
    }
}
fn number(p: &Value, k: &str, default: f64) -> R<f64> {
    let Some(v) = p.get(k) else {
        return Ok(default);
    };
    v.as_f64()
        .filter(|v| v.is_finite() && v.abs() <= 1e8)
        .ok_or_else(|| format!("{k} must be finite, magnitude <= 1e8"))
}
fn positive(p: &Value, k: &str, d: f64) -> R<f64> {
    let n = number(p, k, d)?;
    if n > EPS {
        Ok(n)
    } else {
        Err(format!("{k} must be positive"))
    }
}
fn count(p: &Value, k: &str, d: usize, min: usize, max: usize) -> R<usize> {
    let Some(a) = p.get(k) else { return Ok(d) };
    a.as_u64()
        .filter(|v| *v >= min as u64 && *v <= max as u64)
        .map(|v| v as usize)
        .ok_or_else(|| format!("{k} must be an integer in {min}..={max}"))
}
fn triple(v: &Value) -> R<Point> {
    let arr = v
        .as_array()
        .filter(|a| a.len() == 3)
        .ok_or("expected three coordinates")?;
    let mut out = [0.; 3];
    for i in 0..3 {
        out[i] = arr[i]
            .as_f64()
            .filter(|n| n.is_finite() && n.abs() <= 1e8)
            .ok_or("invalid coordinate")?;
    }
    Ok(out)
}
fn string<'a>(p: &'a Value, k: &str, d: &'a str) -> R<&'a str> {
    p.get(k).map_or(Ok(d), |v| {
        v.as_str().ok_or_else(|| format!("{k} must be a string"))
    })
}
fn indices(p: &Value, k: &str, upper: usize) -> R<BTreeSet<usize>> {
    let array = p[k]
        .as_array()
        .filter(|a| !a.is_empty() && a.len() <= upper)
        .ok_or_else(|| format!("expected non-empty {k} index array"))?;
    let mut out = BTreeSet::new();
    for v in array {
        let i = v
            .as_u64()
            .filter(|i| *i < upper as u64)
            .ok_or_else(|| format!("invalid {k} index"))? as usize;
        if !out.insert(i) {
            return Err(format!("duplicate {k} index"));
        }
    }
    Ok(out)
}
fn parse_mesh(p: &Value) -> R<Mesh> {
    let m: Mesh = Deserialize::deserialize(p).map_err(|e| format!("invalid mesh: {e}"))?;
    validate(&m)?;
    Ok(m)
}
/// Flat command parameters in, optional replacement mesh and JSON report out.
pub fn execute(op: &str, p: &Value, mesh: Option<&Mesh>) -> R<(Option<Mesh>, Value)> {
    if !p.is_object() {
        return Err("expected command object".into());
    }
    let out = match op {
        "create_mesh" => parse_mesh(p.get("mesh").unwrap_or(p))?,
        "create_primitive" => primitives::create(p)?,
        "create_curve" => primitives::tube(p)?,
        "create_extrusion" => generate05::create_extrusion(p)?,
        "create_gear" => generate05::create_gear(p)?,
        "create_bolt" => generate05::create_bolt(p)?,
        "create_nut" => generate05::create_nut(p)?,
        _ => {
            let m = mesh.ok_or("mesh required")?;
            validate(m)?;
            match op {
                "inspect_geometry" => return Ok((None, inspect(m)?)),
                "generate_preview" => return Ok((None, refine::preview(m, p)?)),
                "extrude_faces" => edit::extrude(m, p)?,
                "inset_faces" => model05::inset(m, p)?,
                "bevel_edges" => model05::bevel(m, p, false)?,
                "chamfer_edges" => model05::bevel(m, p, true)?,
                "shell_mesh" => model05::shell(m, p)?,
                "apply_boolean" => solids::boolean(m, &parse_mesh(&p["cutter"])?, p)?,
                "loop_cut" => edit::loop_cut(m, p)?,
                "subdivide_surface" => refine::subdivide(m, p)?,
                "mirror_mesh" => edit::mirror(m, p)?,
                "array_mesh" => model05::array(m, p)?,
                "move_vertices" => edit::translate(m, p)?,
                "sculpt_brush" => sculpt::stroke(m, p)?,
                "edit_selection" => sculpt::transform(m, p)?,
                "repair_mesh" => edit::repair(m, p)?,
                "triangulate" => Mesh {
                    vertices: m.vertices.clone(),
                    faces: triangles(m)?.into_iter().map(|t| t.to_vec()).collect(),
                },
                _ => return Err(format!("unknown geometry operation: {op}")),
            }
        }
    };
    validate(&out)?;
    let report = json!({"vertices":out.vertices.len(),"faces":out.faces.len(),"triangles":out.faces.iter().map(|f|f.len()-2).sum::<usize>()});
    Ok((Some(out), report))
}
