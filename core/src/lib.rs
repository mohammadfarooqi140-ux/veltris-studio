//! Single-writer scene authority shared by desktop RPC and headless clients.
mod animation;
mod edit;
mod master_texture;
mod files;
mod model;
mod mutation;
use crate::{edit::Changes, model::*, mutation::geom_err};
use serde::Serialize;
use serde_json::{json, Value};
use std::{collections::VecDeque, time::Instant};
use veltris_geometry as geo;

type Result<T> = std::result::Result<T, Error>;
const MAX_BATCH: usize = 10_000;
const MAX_HISTORY: usize = 48;
const HISTORY_BUDGET: usize = 192 * 1024 * 1024;

#[derive(Debug, Serialize)]
pub struct Error {
    pub code: &'static str,
    pub message: String,
}
impl Error {
    fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
    fn invalid(message: impl Into<String>) -> Self {
        Self::new("invalid_args", message)
    }
}
impl From<serde_json::Error> for Error {
    fn from(e: serde_json::Error) -> Self {
        Self::invalid(e.to_string())
    }
}
impl From<std::io::Error> for Error {
    fn from(e: std::io::Error) -> Self {
        Self::new("io", e.to_string())
    }
}
fn valid(test: bool, message: impl Into<String>) -> Result<()> {
    if test {
        Ok(())
    } else {
        Err(Error::invalid(message))
    }
}
fn keys(v: &Value, allowed: &str) -> Result<()> {
    let map = v
        .as_object()
        .ok_or_else(|| Error::invalid("expected object"))?;
    for name in map.keys() {
        if !allowed.split_whitespace().any(|word| name == word) {
            return Err(Error::invalid(format!(
                "unexpected field {name}; allowed: {allowed}"
            )));
        }
    }
    Ok(())
}
fn required<'a>(v: &'a Value, key: &str) -> Result<&'a str> {
    v.get(key)
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| Error::invalid(format!("missing or invalid string {key}")))
}
fn args(v: &Value) -> Result<Value> {
    let obj = v.get("args").cloned().unwrap_or_else(|| json!({}));
    valid(obj.is_object(), "args must be an object")?;
    Ok(obj)
}
fn cost(s: &Scene) -> usize {
    // Conservative estimate: charge shared geometry on every checkpoint.
    let mesh: usize = s
        .meshes
        .iter()
        .map(|a| {
            let e = a.evaluated().unwrap();
            (e.mesh.vertices.len() + a.source.vertices.len()) * 24
                + (e.corners + e.source_corners) * 8
                + (e.mesh.faces.len() + a.source.faces.len()) * 40
                + (e.indices.len() + a.uvs.len() + a.normals.len()) * 8
                + 512
        })
        .sum();
    let metadata = serde_json::to_vec(&s.metadata).map_or(0, |v| v.len() * 3);
    let images: usize = s.materials.iter().map(|m| master_texture::charge(m)).sum();
    4096 + s.objects.len() * 512 + s.materials.len() * 768 + mesh + metadata + images
}

#[derive(Default)]
struct Stack {
    entries: VecDeque<(Scene, usize)>,
    size: usize,
}
impl Stack {
    fn push(&mut self, scene: Scene) {
        let bytes = cost(&scene);
        while !self.entries.is_empty()
            && (self.size + bytes > HISTORY_BUDGET || self.entries.len() >= MAX_HISTORY)
        {
            self.size -= self.entries.pop_front().unwrap().1;
        }
        self.entries.push_back((scene, bytes));
        self.size += bytes;
    }
    fn pop(&mut self) -> Result<Scene> {
        let (scene, size) = self
            .entries
            .pop_back()
            .ok_or_else(|| Error::new("empty_history", "no history entry available"))?;
        self.size -= size;
        Ok(scene)
    }
}
#[derive(Default)]
pub struct Engine {
    scene: Scene,
    undo: Stack,
    redo: Stack,
}
impl Engine {
    pub fn new() -> Self {
        Self::default()
    }
    pub fn revision(&self) -> u64 {
        self.scene.revision
    }
    fn next_revision(&self) -> Result<u64> {
        self.revision()
            .checked_add(1)
            .ok_or_else(|| Error::new("revision_limit", "revision exhausted"))
    }
    fn stage(&self, op: &str, a: &Value) -> Result<(Scene, Changes)> {
        let mut candidate = self.scene.clone();
        let mut changes = Changes::default();
        let mut apply_one = |name: &str, params: &Value| -> Result<()> {
            changes.apply(&mut candidate, name, params)?;
            if matches!(
                name,
                "create_object"
                    | "transform_object"
                    | "update_object"
                    | "create_instance"
                    | "assign_material"
                    | "upsert_material"
                    | "modify_material"
                    | "create_material"
                    | "create_light"
                    | "create_camera"
            ) {
                return Ok(());
            }
            // Bound expansion during a batch before accepting another geometry operation.
            let mut vertices = 0;
            let mut corners = 0;
            for a in &candidate.meshes {
                let e = a.evaluated()?;
                vertices += a.source.vertices.len().max(e.mesh.vertices.len());
                corners += e.source_corners.max(e.corners);
            }
            valid(
                vertices <= MAX_VERTICES && corners <= MAX_CORNERS,
                "transaction exceeds geometry budget",
            )
        };
        if matches!(op, "transaction" | "batch" | "preview_transaction") {
            if op == "preview_transaction" {
                keys(a, "commands")?;
                valid(a["commands"].as_array().is_some_and(|list| list.len() <= 256),
                    "preview requires at most 256 editable operations")?;
            } else {
                keys(a, "commands name")?;
                if let Some(name) = a.get("name") {
                    valid(name.as_str().is_some_and(|n| !n.trim().is_empty() && n.chars().count() <= 96 &&
                          !n.chars().any(char::is_control)), "invalid transaction name")?;
                }
            }
            let list = a["commands"]
                .as_array()
                .ok_or_else(|| Error::invalid("commands must be an array"))?;
            valid(
                !list.is_empty() && list.len() <= MAX_BATCH,
                "transaction requires 1 to 10000 operations",
            )?;
            for (i, item) in list.iter().enumerate() {
                let f = || -> Result<(&str, Value)> {
                    keys(item, "op args id")?;
                    Ok((required(item, "op")?, args(item)?))
                };
                f().and_then(|(name, params)| apply_one(name, &params))
                    .map_err(|mut e| {
                        e.message = format!("commands[{i}]: {}", e.message);
                        e
                    })?;
            }
        } else {
            apply_one(op, a)?;
        }
        candidate.validate()?;
        Ok((candidate, changes))
    }
    fn apply(&mut self, op: &str, a: &Value) -> Result<Value> {
        let (mut candidate, changes) = self.stage(op, a)?;
        candidate.revision = self.next_revision()?;
        let changed = candidate.dirty(&changes.objects, &changes.meshes, &changes.materials);
        let result = json!({"ids":changes.ids,"revision":candidate.revision,"affected_objects":changed,"changed_meshes":changes.meshes,
            "changed_materials":changes.materials,"warnings":changes.warnings,"transaction_name":a.get("name").filter(|_| op=="transaction"||op=="batch")});
        self.undo
            .push(std::mem::replace(&mut self.scene, candidate));
        self.redo = Stack::default();
        Ok(result)
    }
    fn move_history(&mut self, undo: bool) -> Result<Value> {
        let next = self.next_revision()?;
        let (source, dest) = if undo {
            (&mut self.undo, &mut self.redo)
        } else {
            (&mut self.redo, &mut self.undo)
        };
        let mut restored = source.pop()?;
        restored.revision = next;
        restored.next_id = restored.next_id.max(self.scene.next_id);
        dest.push(std::mem::replace(&mut self.scene, restored));
        Ok(json!({"revision":next,"reset":true,"ids":[]}))
    }
    fn replace(&mut self, mut s: Scene) -> Result<Value> {
        s.validate()?;
        s.revision = s.revision.max(self.next_revision()?);
        valid(s.revision < u64::MAX, "invalid project revision")?;
        let result = json!({"id":s.id,"name":s.name,"revision":s.revision,"reset":true});
        self.scene = s;
        self.undo = Stack::default();
        self.redo = Stack::default();
        Ok(result)
    }
    fn execute(&mut self, request: &Value) -> Result<Value> {
        keys(request, "id op args expected_revision")?;
        if let Some(expected) = request.get("expected_revision") {
            if expected.as_u64() != Some(self.scene.revision) {
                return Err(Error::new(
                    "revision_conflict",
                    format!("current revision: {}", self.revision()),
                ));
            }
        }
        let op = required(request, "op")?;
        let a = &args(request)?;
        let s = &self.scene;
        match op {
            "ping" => {
                keys(a, "")?;
                Ok(
                    json!({"engine":"veltris-core","version":env!("CARGO_PKG_VERSION"),"schema_version":VERSION,"revision":s.revision}),
                )
            }
            "query_scene" => {
                keys(a, "")?;
                s.public()
            }
            "preview_transaction" => {
                // No undo entry, generated-ID advance, revision change, file writes or redo invalidation.
                self.stage(op, a)?.0.public()
            }
            "query_catalog" => {
                keys(a, "filter kind offset limit")?;
                let read_str = |key: &str| -> Result<&str> {
                    match a.get(key) {
                        None => Ok(""),
                        Some(v) => v.as_str().filter(|s|s.chars().count()<=120)
                            .ok_or_else(||Error::invalid("catalog filter must be a short string")),
                    }
                };
                let read_int = |key: &str, default: u64| -> Result<u64> {
                    match a.get(key) {
                        None => Ok(default),
                        Some(v) => v.as_u64().ok_or_else(||Error::invalid("catalog pagination must be a nonnegative integer")),
                    }
                };
                let filter=read_str("filter")?.to_lowercase();
                let kind=read_str("kind")?;
                let offset = read_int("offset",0)?;
                let limit = read_int("limit",64)?;
                valid(offset<=1_000_000 && (1..=256).contains(&limit),"catalog page is out of bounds")?;
                let mut total=0;
                let mut objects=Vec::new();
                for o in &s.objects {
                    if (!kind.is_empty() && o.kind != kind) ||
                        (!filter.is_empty() && !o.id.to_lowercase().contains(&filter) &&
                            !o.name.to_lowercase().contains(&filter)) {continue;}
                    if total>=offset && objects.len() < limit as usize {
                        objects.push(json!({"id":o.id,"name":o.name,"kind":o.kind,
                          "parent_id":o.parent_id,"mesh_id":o.mesh_id,"material_id":o.material_id,
                          "visible":o.visible,"locked":o.locked,"transform":o.transform}));
                    }
                    total+=1;
                }
                let next = offset + objects.len() as u64;
                Ok(json!({"scene_id":s.id,"revision":s.revision,"objects":objects,"total":total,"offset":offset,
                    "next_offset": (next<total).then_some(next)}))
            }
            "query_object" => {
                keys(a, "id")?;
                Ok(serde_json::to_value(s.object(required(a, "id")?)?)?)
            }
            "query_mesh" => {
                keys(a, "id mesh_id source")?;
                let m = if let Some(id) = a.get("mesh_id") {
                    s.mesh(
                        id.as_str()
                            .ok_or_else(|| Error::invalid("mesh_id must be string"))?,
                    )?
                } else {
                    s.object_mesh(required(a, "id")?)?
                };
                if a.get("source").is_some() {
                    valid(a["source"].is_boolean(), "source must be boolean")?;
                }
                if a["source"] == true {
                    Ok(serde_json::to_value(m)?)
                } else {
                    Ok(serde_json::to_value(&m.evaluated()?.mesh)?)
                }
            }
            "query_dependencies" => {
                keys(a, "id")?;
                let o = s.object(required(a, "id")?)?;
                let children = s
                    .objects
                    .iter()
                    .filter(|c| c.parent_id.as_ref() == Some(&o.id))
                    .map(|c| &c.id)
                    .collect::<Vec<_>>();
                let instances = s
                    .objects
                    .iter()
                    .filter(|c| o.mesh_id.is_some() && c.id != o.id && c.mesh_id == o.mesh_id)
                    .map(|c| &c.id)
                    .collect::<Vec<_>>();
                Ok(
                    json!({"id":o.id,"parent_id":o.parent_id,"mesh_id":o.mesh_id,"material_id":o.material_id,"children":children,"other_instances":instances}),
                )
            }
            "inspect_geometry" | "generate_preview" => {
                keys(
                    a,
                    if op == "generate_preview" {
                        "id max_triangles"
                    } else {
                        "id"
                    },
                )?;
                let m = s.object_mesh(required(a, "id")?)?.evaluated()?;
                if op == "inspect_geometry" {
                    geo::inspect(&m.mesh).map_err(geom_err)
                } else {
                    let (_, result) = geo::execute(op, a, Some(&m.mesh)).map_err(geom_err)?;
                    Ok(result)
                }
            }
            "validate_scene" | "stats" => {
                keys(a, "")?;
                s.validate()?;
                let triangles = s
                    .meshes
                    .iter()
                    .map(|m| m.evaluated().unwrap().indices.len() / 3)
                    .sum::<usize>();
                Ok(
                    json!({"valid":true,"id":s.id,"revision":s.revision,"objects":s.objects.len(),"materials":s.materials.len(),"meshes":s.meshes.len(),
                     "unique_triangles":triangles,"undo_steps":self.undo.entries.len(),"redo_steps":self.redo.entries.len(),
                     "estimated_scene_bytes":cost(s),"estimated_history_bytes":self.undo.size+self.redo.size}),
                )
            }
            "undo" | "undo_operation" | "redo" | "redo_operation" => {
                keys(a, "")?;
                self.move_history(op.starts_with("undo"))
            }
            "create_project" | "new_scene" => {
                keys(a, "id name metadata")?;
                let mut scene = Scene::default();
                if a.get("id").is_some() {
                    scene.id = required(a, "id")?.into();
                }
                if a.get("name").is_some() {
                    scene.name = required(a, "name")?.into();
                }
                if let Some(meta) = a.get("metadata") {
                    scene.metadata = serde_json::from_value(meta.clone())?;
                }
                self.replace(scene)
            }
            "save_scene" | "save_project" => {
                keys(a, "path")?;
                files::save(s, required(a, "path")?)
            }
            "export_asset" => {
                keys(a, "path format")?;
                valid(
                    a.get("format").is_none() || a["format"] == "glb",
                    "only glb is supported",
                )?;
                files::export(s, required(a, "path")?)
            }
            "load_scene" | "open_project" | "recover_project" | "recover_scene" => {
                keys(a, "path")?;
                self.replace(files::open(
                    required(a, "path")?,
                    op.starts_with("recover"),
                )?)
            }
            _ => self.apply(op, a),
        }
    }
    pub fn process(&mut self, request: Value) -> Value {
        let started = Instant::now();
        let id = &request["id"];
        let result =
            std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| self.execute(&request)))
                .unwrap_or_else(|_| {
                    Err(Error::new(
                        "operation_failed",
                        "native operation interrupted",
                    ))
                });
        let mut response = json!({"id":id,"ok":result.is_ok(),"elapsed_us":started.elapsed().as_micros() as u64,"revision":self.scene.revision});
        match result {
            Ok(value) => response["result"] = value,
            Err(error) => response["error"] = json!(error),
        }
        response
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn shared_revisions_do_not_clone_mesh_buffers() {
        let mut engine = Engine::new();
        assert_eq!(
            engine.process(json!({"op":"create_primitive","args":{"id":"s","primitive":"box"}}))
                ["ok"],
            true
        );
        let mesh = engine.scene.meshes[0].clone();
        assert_eq!(
            engine.process(json!({"op":"transform_object","args":{"id":"s","position":[1,2,3]}}))
                ["ok"],
            true
        );
        assert!(std::sync::Arc::ptr_eq(&mesh, &engine.scene.meshes[0]));
        assert_eq!(
            engine.process(json!({"op":"subdivide_surface","args":{"id":"s","levels":1}}))["ok"],
            true
        );
        assert!(!std::sync::Arc::ptr_eq(&mesh, &engine.scene.meshes[0]));
        assert!(std::sync::Arc::ptr_eq(
            &mesh.source,
            &engine.scene.meshes[0].source
        ));
        assert_eq!(engine.process(json!({"op":"undo"}))["ok"], true);
        assert!(std::sync::Arc::ptr_eq(&mesh, &engine.scene.meshes[0]));
    }
    #[test]
    fn previews_do_not_mutate_revisions_history_or_ids() {
        let mut engine = Engine::new();
        let commands=json!([
            {"op":"create_primitive","args":{"primitive":"box"}},
            {"op":"update_metadata","args":{"key":"studio_creation","value":{"label":"Native proof"}}}
        ]);
        let p=engine.process(json!({"op":"preview_transaction","expected_revision":0,"args":{"commands":commands}}));
        assert_eq!(p["ok"],true,"{p}");
        assert_eq!(p["result"]["objects"].as_array().unwrap().len(),1);
        assert_eq!(p["revision"],0);
        assert_eq!(engine.scene.objects.len(),0);
        assert_eq!(engine.scene.next_id,1);
        assert!(engine.undo.entries.is_empty());
        let fail=engine.process(json!({"op":"preview_transaction","args":{"commands":[{"op":"create_primitive","args":{"primitive":"box"}},{"op":"save_project","args":{"path":"escape"}}]}}));
        assert_eq!(fail["ok"],false);
        assert_eq!(engine.scene.next_id,1);
        let a=engine.process(json!({"op":"transaction","expected_revision":0,"args":{"commands":commands,"name":"Native proof"}}));
        assert_eq!(a["ok"],true,"{a}");
        assert_eq!(a["result"]["transaction_name"],"Native proof");
        assert_eq!(p["result"]["objects"][0]["id"],a["result"]["ids"][0]);
        assert_eq!(engine.scene.metadata["studio_creation"]["label"],"Native proof");
        assert_eq!(engine.process(json!({"op":"preview_transaction","expected_revision":0,"args":{"commands":commands}}))["error"]["code"],"revision_conflict");
        assert_eq!(engine.process(json!({"op":"undo"}))["ok"], true);
        assert!(!engine.scene.metadata.contains_key("studio_creation"));
    }

    #[test]
    fn bounded_history_and_identifier_high_water() {
        let mut engine = Engine::new();
        for _ in 0..=MAX_HISTORY {
            assert_eq!(engine.process(json!({"op":"create_object"}))["ok"], true);
        }
        assert_eq!(engine.undo.entries.len(), MAX_HISTORY);
        let old = engine.scene.objects.last().unwrap().id.clone();
        engine.process(json!({"op":"undo"}));
        engine.process(json!({"op":"create_object"}));
        assert_ne!(engine.scene.objects.last().unwrap().id, old);
        assert!(engine.redo.entries.is_empty());
    }
}
