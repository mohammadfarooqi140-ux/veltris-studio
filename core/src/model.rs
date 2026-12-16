//! Canonical schema v1. Geometry and entity values are immutable between revisions.
use crate::{mutation::MeshAsset, valid, Error, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::{
    collections::{BTreeSet, HashMap, HashSet},
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};

pub type Extra = Map<String, Value>;
pub const VERSION: u32 = 1;
pub const MAX_OBJECTS: usize = 50_000;
pub const MAX_VERTICES: usize = 1_000_000;
pub const MAX_FACES: usize = 1_000_000;
pub const MAX_CORNERS: usize = 4_000_000;
pub const MAX_DEPTH: usize = 128;
pub fn identity() -> [f64; 3] {
    [1.; 3]
}
pub fn yes() -> bool {
    true
}
pub fn default_kind() -> String {
    "group".into()
}
pub fn white() -> [f32; 4] {
    [1.; 4]
}
pub fn rough() -> f32 {
    0.65
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Transform {
    #[serde(default)]
    pub position: [f64; 3],
    #[serde(default)]
    pub rotation: [f64; 3],
    #[serde(default = "identity")]
    pub scale: [f64; 3],
}
impl Transform {
    pub fn apply(&self, p: &mut [f64; 3]) {
        for (v, s) in p.iter_mut().zip(self.scale) {
            *v *= s;
        }
        // Intrinsic XYZ = R_x R_y R_z on column vectors, i.e. Z applied first.
        for i in [2, 1, 0] {
            let (a, b) = ((i + 1) % 3, (i + 2) % 3);
            let (s, c) = self.rotation[i].sin_cos();
            (p[a], p[b]) = (p[a] * c - p[b] * s, p[a] * s + p[b] * c);
        }
        for (v, t) in p.iter_mut().zip(self.position) {
            *v += t;
        }
    }
    pub fn valid(&self) -> bool {
        self.position
            .iter()
            .chain(&self.scale)
            .chain(&self.rotation)
            .all(|v| v.is_finite() && v.abs() <= 1e10)
            && self.scale.iter().all(|s| s.abs() >= 1e-8)
    }
}
impl Default for Transform {
    fn default() -> Self {
        Self {
            position: [0.; 3],
            rotation: [0.; 3],
            scale: identity(),
        }
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Object {
    pub id: String,
    pub name: String,
    #[serde(default = "default_kind")]
    pub kind: String,
    #[serde(default)]
    pub parent_id: Option<String>,
    #[serde(default)]
    pub transform: Transform,
    #[serde(default)]
    pub mesh_id: Option<String>,
    #[serde(default)]
    pub material_id: Option<String>,
    #[serde(default = "yes")]
    pub visible: bool,
    #[serde(default)]
    pub locked: bool,
    #[serde(default)]
    pub metadata: Extra,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Material {
    pub id: String,
    pub name: String,
    #[serde(default = "white")]
    pub base_color: [f32; 4],
    #[serde(default)]
    pub metallic: f32,
    #[serde(default = "rough")]
    pub roughness: f32,
    #[serde(flatten)]
    pub extra: Extra,
}
fn vector(v: &Value, n: usize) -> bool {
    v.as_array().is_some_and(|a| {
        a.len() == n
            && a.iter()
                .all(|v| v.as_f64().is_some_and(|n| n.is_finite() && n.abs() <= 1e10))
    })
}
// Inline base maps are deliberately tiny, versioned and inert; no URL dereference.
fn validate_embedded(value: &Value) -> Result<()> {
    if value.is_null() {
        return Ok(());
    }
    crate::keys(value, "codec data")?;
    valid(value["codec"] == "vst1", "unsupported embedded_base codec")?;
    let data = crate::required(value, "data")?.as_bytes();
    valid(
        (12..=87396).contains(&data.len()) && data.len() % 4 == 0,
        "embedded_base length out of range",
    )?;
    let pad = data.iter().rev().take_while(|&&v| v == b'=').count();
    valid(pad <= 2, "invalid embedded_base padding")?;
    let mut bytes = Vec::with_capacity(data.len() / 4 * 3);
    let (mut carry, mut bits) = (0u16, 0u8);
    for &ch in &data[..data.len() - pad] {
        let six = match ch {
            b'A'..=b'Z' => ch - b'A',
            b'a'..=b'z' => ch - b'a' + 26,
            b'0'..=b'9' => ch - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return Err(Error::invalid("invalid embedded_base alphabet")),
        };
        carry = (carry << 6) | u16::from(six);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            bytes.push((carry >> bits) as u8);
            carry &= (1u16 << bits) - 1;
        }
    }
    valid(
        carry == 0 && bytes.len() >= 9 && bytes[..4] == [86, 83, 84, 1],
        "invalid VST1 header or padding",
    )?;
    let w = u16::from_le_bytes([bytes[4], bytes[5]]) as usize;
    let h = u16::from_le_bytes([bytes[6], bytes[7]]) as usize;
    valid(
        (1..=128).contains(&w) && (1..=128).contains(&h),
        "VST1 dimensions must be in 1..128",
    )?;
    let raw = 4 * w * h;
    let body = &bytes[9..];
    match bytes[8] {
        0 => valid(body.len() == raw, "incorrect VST1 RGBA length"),
        1 => {
            valid(
                body.len() <= raw && body.len() % 5 == 0,
                "invalid VST1 run length",
            )?;
            let mut count = 0;
            for run in body.chunks_exact(5) {
                valid(run[0] != 0, "empty VST1 run")?;
                count += run[0] as usize;
            }
            valid(count == w * h, "VST1 run total does not match dimensions")
        }
        _ => Err(Error::invalid("unsupported VST1 storage mode")),
    }
}
impl Material {
    pub fn validate(&self) -> Result<()> {
        valid(
            self.base_color
                .iter()
                .chain([&self.metallic, &self.roughness])
                .all(|n| (0.0..=1.0).contains(n)),
            format!(
                "material {} requires RGBA, metallic, roughness in [0,1]",
                self.id
            ),
        )?;
        for (name, n) in [("texture_scale", 2), ("emissive", 3)] {
            if let Some(v) = self.extra.get(name) {
                valid(
                    vector(v, n),
                    format!("material {name} must be a vector of length {n}"),
                )?;
            }
        }
        for key in ["ior", "normal_strength", "opacity"] {
            if let Some(v) = self.extra.get(key) {
                valid(
                    v.as_f64()
                        .is_some_and(|n| n >= 0. && (key != "opacity" || n <= 1.)),
                    format!("invalid {key}"),
                )?;
            }
        }
        if let Some(base) = self.extra.get("embedded_base") {
            validate_embedded(base)?;
        }
        if let Some(base) = self.extra.get("master_base") {
            crate::master_texture::validate(base)?;
        }
        if let Some(m) = self.extra.get("maps") {
            valid(m.is_object(), "maps must be an object")?;
        }
        Ok(())
    }
}
pub fn check_id(id: &str) -> Result<()> {
    valid(
        !id.is_empty()
            && id.len() <= 180
            && id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || "-_.:".contains(c)),
        format!("invalid ID {id:?}; use 1-180 ASCII letters, digits, - _ . :"),
    )
}
pub(crate) fn check_name(name: &str) -> Result<()> {
    valid(
        !name.trim().is_empty() && name.len() <= 512 && !name.chars().any(char::is_control),
        "invalid display name",
    )
}
fn unique<'a>(ids: impl Iterator<Item = &'a str>) -> Result<HashSet<&'a str>> {
    let mut set = HashSet::new();
    for id in ids {
        check_id(id)?;
        if !set.insert(id) {
            return Err(Error::new(
                "duplicate_id",
                format!("ID already exists: {id}"),
            ));
        }
    }
    Ok(set)
}
fn check_metadata(o: &Object) -> Result<()> {
    if matches!(o.kind.as_str(), "camera" | "light") {
        for key in ["target", "color"] {
            if let Some(v) = o.metadata.get(key) {
                valid(vector(v, 3), format!("{}.{key} needs a 3-vector", o.id))?
            }
        }
        for key in ["fov", "near", "far", "intensity"] {
            if let Some(v) = o.metadata.get(key) {
                valid(
                    v.as_f64().is_some_and(|n| {
                        n >= 0. && (key != "fov" || n > 0. && n < 180.) && (key != "near" || n > 0.)
                    }),
                    format!("invalid {}.{key}", o.id),
                )?;
            }
        }
        if o.kind == "camera" {
            let near = o
                .metadata
                .get("near")
                .and_then(Value::as_f64)
                .unwrap_or(0.01);
            let far = o
                .metadata
                .get("far")
                .and_then(Value::as_f64)
                .unwrap_or(10000.);
            valid(near < far, "camera near must be less than far")?;
        }
    }
    Ok(())
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Scene {
    pub schema_version: u32,
    pub id: String,
    pub name: String,
    pub revision: u64,
    #[serde(default)]
    pub next_id: u64,
    pub objects: Vec<Arc<Object>>,
    pub meshes: Vec<Arc<MeshAsset>>,
    pub materials: Vec<Arc<Material>>,
    #[serde(default)]
    pub metadata: Extra,
}
impl Default for Scene {
    fn default() -> Self {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        Self {
            schema_version: VERSION,
            id: format!("scene-{:x}-{stamp:x}", std::process::id()),
            name: "Untitled".into(),
            revision: 0,
            next_id: 1,
            objects: vec![],
            meshes: vec![],
            materials: vec![],
            metadata: Extra::new(),
        }
    }
}
impl Scene {
    pub fn generate(&mut self, prefix: &str) -> String {
        loop {
            let id = format!("{prefix}-{:06}", self.next_id);
            self.next_id = self.next_id.wrapping_add(1);
            if !self.objects.iter().any(|o| o.id == id)
                && !self.meshes.iter().any(|m| m.id == id)
                && !self.materials.iter().any(|m| m.id == id)
            {
                return id;
            }
        }
    }
    pub fn object_index(&self, id: &str) -> Result<usize> {
        self.objects
            .iter()
            .position(|o| o.id == id)
            .ok_or_else(|| Error::new("not_found", format!("object not found: {id}")))
    }
    pub fn object(&self, id: &str) -> Result<&Object> {
        Ok(&self.objects[self.object_index(id)?])
    }
    pub fn mesh(&self, id: &str) -> Result<&MeshAsset> {
        self.meshes
            .iter()
            .find(|m| m.id == id)
            .map(Arc::as_ref)
            .ok_or_else(|| Error::new("not_found", format!("mesh not found: {id}")))
    }
    pub fn object_mesh(&self, id: &str) -> Result<&MeshAsset> {
        self.mesh(
            self.object(id)?
                .mesh_id
                .as_deref()
                .ok_or_else(|| Error::new("no_mesh", "object has no mesh"))?,
        )
    }
    pub fn validate(&self) -> Result<()> {
        if self.schema_version != VERSION {
            return Err(Error::new(
                "unsupported_version",
                format!(
                    "expected format {}, received {}",
                    VERSION, self.schema_version
                ),
            ));
        }
        check_id(&self.id)?;
        check_name(&self.name)?;
        valid(
            self.objects.len() <= MAX_OBJECTS
                && self.meshes.len() <= MAX_OBJECTS
                && self.materials.len() <= MAX_OBJECTS,
            "scene record limit exceeded",
        )?;
        let objects = unique(self.objects.iter().map(|o| o.id.as_str()))?;
        let meshes = unique(self.meshes.iter().map(|m| m.id.as_str()))?;
        let materials = unique(self.materials.iter().map(|m| m.id.as_str()))?;
        let (mut verts, mut faces, mut corners) = (0, 0, 0);
        for m in &self.meshes {
            let eval = m.evaluated()?;
            verts += eval.mesh.vertices.len().max(m.source.vertices.len());
            faces += eval.mesh.faces.len().max(m.source.faces.len());
            corners += eval.corners.max(eval.source_corners);
        }
        valid(
            verts <= MAX_VERTICES && faces <= MAX_FACES && corners <= MAX_CORNERS,
            "scene geometry budget exceeded",
        )?;
        valid(self.materials.iter().map(|m| crate::master_texture::charge(m)).sum::<usize>() <= 24 * 1024 * 1024,
            "scene exceeds 24 MiB inline image budget")?;
        crate::animation::validate(self)?;
        for m in &self.materials {
            check_name(&m.name)?;
            m.validate()?;
        }
        let parents: HashMap<_, _> = self
            .objects
            .iter()
            .map(|o| (o.id.as_str(), o.parent_id.as_deref()))
            .collect();
        for o in &self.objects {
            check_name(&o.name)?;
            check_metadata(o)?;
            valid(
                matches!(
                    o.kind.as_str(),
                    "mesh" | "group" | "camera" | "light" | "empty"
                ),
                format!("unsupported object kind {}", o.kind),
            )?;
            valid(
                o.transform.valid(),
                format!("{} has invalid transform or zero scale", o.id),
            )?;
            valid(
                (o.kind == "mesh") == o.mesh_id.is_some(),
                format!("{} must have mesh_id exactly when kind is mesh", o.id),
            )?;
            if let Some(id) = &o.mesh_id {
                valid(
                    meshes.contains(id.as_str()),
                    format!("{} references missing mesh {id}", o.id),
                )?;
            }
            if let Some(id) = &o.material_id {
                valid(
                    materials.contains(id.as_str()),
                    format!("{} references missing material {id}", o.id),
                )?;
            }
            let mut parent = o.parent_id.as_deref();
            let mut depth = 0;
            while let Some(p) = parent {
                valid(
                    objects.contains(p),
                    format!("{} references missing parent {p}", o.id),
                )?;
                if p == o.id || depth >= MAX_DEPTH {
                    return Err(Error::new(
                        "invalid_hierarchy",
                        format!("cycle or hierarchy deeper than {MAX_DEPTH} at {}", o.id),
                    ));
                }
                parent = parents[p];
                depth += 1;
            }
        }
        Ok(())
    }
    pub fn dirty(
        &self,
        entities: &BTreeSet<String>,
        meshes: &BTreeSet<String>,
        materials: &BTreeSet<String>,
    ) -> BTreeSet<String> {
        let mut changed = entities.clone();
        for o in &self.objects {
            if o.mesh_id.as_ref().is_some_and(|m| meshes.contains(m))
                || o.material_id
                    .as_ref()
                    .is_some_and(|m| materials.contains(m))
            {
                changed.insert(o.id.clone());
            }
        }
        for _ in 0..MAX_DEPTH {
            let before = changed.len();
            for o in &self.objects {
                if o.parent_id.as_ref().is_some_and(|id| changed.contains(id)) {
                    changed.insert(o.id.clone());
                }
            }
            if before == changed.len() {
                break;
            }
        }
        changed
    }
    pub fn public(&self) -> Result<Value> {
        let meshes = self
            .meshes
            .iter()
            .map(|m| m.public())
            .collect::<Result<Vec<_>>>()?;
        Ok(
            json!({"schema_version":self.schema_version,"id":self.id,"name":self.name,"revision":self.revision,
            "objects":self.objects,"meshes":meshes,"materials":self.materials,"metadata":self.metadata}),
        )
    }
}
