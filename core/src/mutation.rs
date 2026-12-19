//! Immutable polygon source + serializable construction record and replayable operations.
//! The projected triangle cache is never persisted.
use crate::{keys, model::*, required, valid, Error, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::Arc;
use veltris_geometry::{self as geo, Mesh};

pub const EDITS: &[&str] = &[
    "loop_cut",
    "extrude_faces",
    "inset_faces",
    "bevel_edges",
    "chamfer_edges",
    "shell_mesh",
    "subdivide_surface",
    "mirror_mesh",
    "array_mesh",
    "move_vertices",
    "sculpt_brush",
    "edit_selection",
    "project_uv",
    "transform_uv",
    "repair_mesh",
    "triangulate",
    "apply_boolean",
];
pub const CREATE: &[&str] = &[
    "create_mesh",
    "create_primitive",
    "create_curve",
    "create_extrusion",
    "create_gear",
    "create_bolt",
    "create_nut",
];
const MAX_STACK: usize = 32;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Operator {
    pub op: String,
    pub args: Value,
    #[serde(default = "yes")]
    pub enabled: bool,
}

#[derive(Debug)]
pub struct Evaluated {
    pub mesh: Arc<Mesh>,
    pub indices: Vec<usize>,
    pub uvs: Vec<f64>,
    pub source_corners: usize,
    pub corners: usize,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct MeshAsset {
    pub id: String,
    #[serde(flatten)]
    pub source: Arc<Mesh>,
    #[serde(default)]
    pub uvs: Vec<f64>,
    #[serde(default)]
    pub normals: Vec<f64>,
    #[serde(default)]
    pub generator: Option<Operator>,
    #[serde(default)]
    pub modifiers: Vec<Operator>,
    #[serde(skip)]
    cached: Option<Arc<Evaluated>>,
}
pub fn shape_fields(op: &str) -> Result<&'static str> {
    match op {
        "create_mesh" => Ok("vertices faces mesh positions indices"),
        "create_primitive" => Ok("primitive size radius height segments rings minor_radius"),
        "create_curve" => Ok("points radius samples segments"),
        "create_extrusion" => Ok("profile holes height depth base_y top_scale twist_deg steps"),
        "create_gear" => Ok(
            "module teeth thickness bore_diameter pressure_angle_deg backlash helix_angle_deg",
        ),
        "create_bolt" => Ok(
            "diameter pitch length thread_length head_height across_flats segments handedness",
        ),
        "create_nut" => Ok("diameter pitch height across_flats clearance segments handedness"),
        "loop_cut" => Ok("edge"),
        "extrude_faces" => Ok("faces distance offset"),
        "inset_faces" => Ok("faces factor distance depth"),
        "bevel_edges" => Ok("width segments profile edges angle_deg"),
        "chamfer_edges" => Ok("width edges angle_deg"),
        "shell_mesh" => Ok("thickness direction open_faces"),
        "subdivide_surface" => Ok("levels method crease_edges"),
        "mirror_mesh" => Ok("axis offset duplicate"),
        "array_mesh" => Ok("mode count offset count2 offset2 axis center angle radius"),
        "move_vertices" => Ok("vertices offset"),
        "sculpt_brush" => Ok("brush center radius strength delta normal mask weights symmetry"),
        "edit_selection" => Ok("vertices edges faces grow pivot scale rotation offset"),
        "project_uv" => Ok("projection scale pivot offset rotation"),
        "transform_uv" => Ok("vertices island scale pivot offset rotation"),
        "repair_mesh" => Ok("epsilon"),
        "triangulate" => Ok(""),
        "apply_boolean" => Ok("operation cutter"),
        _ => Err(Error::new(
            "invalid_operator",
            format!("unsupported geometry operator {op}"),
        )),
    }
}
pub fn geom_err(message: String) -> Error {
    Error::new("geometry", message)
}
fn data(v: &Value, n: usize, key: &str) -> Result<Vec<f64>> {
    let mut out = vec![];
    let values = v
        .as_array()
        .ok_or_else(|| Error::invalid(format!("{key} must be an array")))?;
    for item in values {
        if let Some(a) = item.as_array() {
            valid(a.len() == n, format!("{key} tuples require {n} values"))?;
            for x in a {
                out.push(
                    x.as_f64()
                        .ok_or_else(|| Error::invalid(format!("{key} must be numeric")))?,
                );
            }
        } else {
            out.push(
                item.as_f64()
                    .ok_or_else(|| Error::invalid(format!("{key} must be numeric")))?,
            );
        }
    }
    valid(
        out.len() % n == 0 && out.iter().all(|v| v.is_finite() && v.abs() <= 1e10),
        format!("invalid {key} array"),
    )?;
    Ok(out)
}
fn bound(m: &Mesh) -> Result<usize> {
    let n: usize = m.faces.iter().map(Vec::len).sum();
    valid(
        m.vertices.len() <= MAX_VERTICES && m.faces.len() <= MAX_FACES && n <= MAX_CORNERS,
        "mesh size exceeds geometry budget",
    )?;
    valid(
        !m.vertices.is_empty()
            && !m.faces.is_empty()
            && m.vertices
                .iter()
                .flatten()
                .all(|v| v.is_finite() && v.abs() <= 1e10),
        "mesh needs bounded positions and faces",
    )?;
    geo::validate(m).map_err(geom_err)?;
    Ok(n)
}
fn execute(op: &str, args: &Value, mesh: Option<&Mesh>) -> Result<Mesh> {
    let result = geo::execute(op, args, mesh).map_err(geom_err)?;
    result
        .0
        .ok_or_else(|| geom_err(format!("{op} did not generate geometry")))
}
impl MeshAsset {
    pub fn create(id: String, op: &str, args: &Value) -> Result<Self> {
        let mut params = json!({});
        for f in shape_fields(op)?.split_whitespace() {
            if let Some(v) = args.get(f) {
                params[f] = v.clone();
            }
        }
        if op == "create_mesh" && params.get("positions").is_some() {
            valid(
                params.get("vertices").is_none()
                    && params.get("mesh").is_none()
                    && params.get("faces").is_none(),
                "use positions + indices OR vertices + faces",
            )?;
            let coords = data(&params["positions"], 3, "positions")?;
            let indices: Vec<usize> = serde_json::from_value(params["indices"].clone())?;
            valid(
                indices.len() % 3 == 0,
                "indices must form complete triangles",
            )?;
            params = json!({"vertices":coords.chunks_exact(3).collect::<Vec<_>>(),"faces":indices.chunks_exact(3).collect::<Vec<_>>()});
        }
        let source = Arc::new(execute(op, &params, None)?);
        let generator = (op != "create_mesh").then(|| Operator {
            op: op.into(),
            args: params,
            enabled: true,
        });
        let uvs = args
            .get("uvs")
            .map(|u| data(u, 2, "uvs"))
            .transpose()?
            .unwrap_or_default();
        let normals = args
            .get("normals")
            .map(|u| data(u, 3, "normals"))
            .transpose()?
            .unwrap_or_default();
        let modifiers = args
            .get("modifiers")
            .map(|m| serde_json::from_value(m.clone()))
            .transpose()?
            .unwrap_or_default();
        let mut asset = Self {
            id,
            source,
            uvs,
            normals,
            generator,
            modifiers,
            cached: None,
        };
        asset.evaluate()?;
        Ok(asset)
    }
    pub fn evaluated(&self) -> Result<&Evaluated> {
        self.cached.as_deref().ok_or_else(|| {
            Error::new(
                "not_evaluated",
                format!("asset {} was not evaluated", self.id),
            )
        })
    }
    pub fn evaluate(&mut self) -> Result<()> {
        check_id(&self.id)?;
        let source_corners = bound(&self.source)?;
        let n = self.source.vertices.len();
        valid(
            self.uvs.is_empty() || self.uvs.len() == n * 2,
            "UV count must match source positions",
        )?;
        valid(
            self.normals.is_empty() || self.normals.len() == n * 3,
            "normal count must match source positions",
        )?;
        valid(
            self.uvs
                .iter()
                .chain(self.normals.iter())
                .all(|x| x.is_finite() && x.abs() <= 1e10),
            "attributes outside numeric bounds",
        )?;
        valid(
            self.modifiers.len() <= MAX_STACK,
            "modifier limit reached; bake or remove modifiers",
        )?;
        if let Some(g) = &self.generator {
            valid(
                CREATE.contains(&g.op.as_str()) && g.op != "create_mesh",
                "invalid generator",
            )?;
            keys(&g.args, shape_fields(&g.op)?)?;
        }
        let mut mesh = self.source.clone();
        let mut corners = source_corners;
        let mut uvs = self.uvs.clone();
        for m in &self.modifiers {
            valid(
                EDITS.contains(&m.op.as_str()),
                format!("unsupported modifier {}", m.op),
            )?;
            keys(&m.args, shape_fields(&m.op)?)?;
            if !m.enabled {
                continue;
            }
            if matches!(m.op.as_str(), "project_uv" | "transform_uv") {
                uvs = geo::uv_edit(&m.op, &mesh, &uvs, &m.args).map_err(geom_err)?;
                continue;
            }
            // Attribute continuity depends on vertex identity, not merely count.
            if !matches!(
                m.op.as_str(),
                "move_vertices" | "edit_selection" | "sculpt_brush" | "triangulate"
            ) {
                uvs.clear();
            }
            mesh = Arc::new(execute(&m.op, &m.args, Some(&mesh))?);
            corners = bound(&mesh)?;
        }
        let indices = geo::triangles(&mesh)
            .map_err(geom_err)?
            .into_iter()
            .flatten()
            .collect::<Vec<_>>();
        valid(!indices.is_empty(), "mesh contains no drawable triangles")?;
        self.cached = Some(Arc::new(Evaluated {
            mesh,
            indices,
            corners,
            source_corners,
            uvs,
        }));
        Ok(())
    }
    pub fn public(&self) -> Result<Value> {
        let eval = self.evaluated()?;
        let unmodified = Arc::ptr_eq(&self.source, &eval.mesh);
        let uvs: &[f64] = &eval.uvs;
        let normals: &[f64] = if unmodified { &self.normals } else { &[] };
        let positions = eval
            .mesh
            .vertices
            .iter()
            .flatten()
            .copied()
            .collect::<Vec<_>>();
        Ok(
            json!({"id":self.id,"positions":positions,"indices":eval.indices,"normals":normals,"uvs":uvs,
            "modifiers":self.modifiers,"generator":self.generator,"face_count":eval.mesh.faces.len(),
            "source_vertex_count":self.source.vertices.len()}),
        )
    }
    pub fn modify(&mut self, op: &str, args: &Value) -> Result<()> {
        match op {
            "bake_modifiers" => {
                keys(args, "id linked")?;
                let changed = !Arc::ptr_eq(&self.source, &self.evaluated()?.mesh);
                self.uvs = self.evaluated()?.uvs.clone();
                self.source = self.evaluated()?.mesh.clone();
                self.generator = None;
                self.modifiers.clear();
                if changed {
                    self.normals.clear();
                }
            }
            "set_generator" => {
                keys(args, "id linked args")?;
                let g = self
                    .generator
                    .as_mut()
                    .ok_or_else(|| Error::invalid("mesh has no parametric generator"))?;
                let changes = args["args"]
                    .as_object()
                    .ok_or_else(|| Error::invalid("generator args must be an object"))?;
                for (k, v) in changes {
                    g.args[k] = v.clone();
                }
                keys(&g.args, shape_fields(&g.op)?)?;
                self.source = Arc::new(execute(&g.op, &g.args, None)?);
                self.uvs.clear();
                self.normals.clear();
            }
            "add_modifier" => {
                keys(args, "id linked op args enabled")?;
                self.modifiers.push(Operator {
                    op: required(args, "op")?.into(),
                    args: args["args"].clone(),
                    enabled: args
                        .get("enabled")
                        .map(|v| {
                            v.as_bool()
                                .ok_or_else(|| Error::invalid("enabled must be boolean"))
                        })
                        .transpose()?
                        .unwrap_or(true),
                });
            }
            "set_modifier" | "remove_modifier" => {
                keys(
                    args,
                    if op == "remove_modifier" {
                        "id linked index"
                    } else {
                        "id linked index args enabled"
                    },
                )?;
                let index = args["index"]
                    .as_u64()
                    .filter(|i| (*i as usize) < self.modifiers.len())
                    .ok_or_else(|| Error::invalid("modifier index out of range"))?
                    as usize;
                if op == "remove_modifier" {
                    self.modifiers.remove(index);
                } else {
                    let m = &mut self.modifiers[index];
                    if let Some(a) = args.get("args") {
                        m.args = a.clone();
                    }
                    if let Some(e) = args.get("enabled") {
                        m.enabled = e
                            .as_bool()
                            .ok_or_else(|| Error::invalid("enabled must be boolean"))?;
                    }
                }
            }
            _ => {
                keys(args, &format!("id linked {}", shape_fields(op)?))?;
                let mut params = args.clone();
                for k in ["id", "linked"] {
                    params.as_object_mut().unwrap().remove(k);
                }
                self.modifiers.push(Operator {
                    op: op.into(),
                    args: params,
                    enabled: true,
                });
            }
        }
        self.evaluate()
    }
}
