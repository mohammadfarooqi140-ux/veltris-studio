//! Mutation-only dispatcher. No I/O, no nested transactions and no shared mutable aliases.
use crate::{keys, model::*, mutation::*, required, valid, Error, Result};
use serde_json::{json, Value};
use std::{collections::BTreeSet, sync::Arc};

const COMMON:&str="id name parent_id transform metadata visible locked mesh_id material_id kind position rotation scale";
const CAMERA: &str = "fov near far target";
const LIGHT: &str = "type intensity color target";
fn apply(obj: &mut Value, args: &Value) -> Result<()> {
    for k in COMMON.split_whitespace().filter(|&k| {
        !matches!(
            k,
            "transform" | "metadata" | "position" | "rotation" | "scale" | "id"
        )
    }) {
        if let Some(v) = args.get(k) {
            obj[k] = v.clone();
        }
    }
    if let Some(v) = args.get("metadata") {
        let map = v
            .as_object()
            .ok_or_else(|| Error::invalid("metadata must be an object"))?;
        for (k, v) in map {
            obj["metadata"][k] = v.clone();
        }
    }
    if let Some(v) = args.get("transform") {
        keys(v, "position rotation scale")?;
        for (k, v) in v.as_object().unwrap() {
            obj["transform"][k] = v.clone();
        }
    }
    for k in ["position", "rotation", "scale"] {
        if let Some(v) = args.get(k) {
            obj["transform"][k] = v.clone();
        }
    }
    let attrs = match obj["kind"].as_str() {
        Some("camera") => CAMERA,
        Some("light") => LIGHT,
        _ => "",
    };
    for k in attrs.split_whitespace() {
        if let Some(v) = args.get(k) {
            obj["metadata"][k] = v.clone();
        }
    }
    Ok(())
}
fn optional(args: &Value, name: &str) -> Result<Option<String>> {
    args.get(name)
        .map(|_| required(args, name).map(str::to_string))
        .transpose()
}
fn optional_bool(args: &Value, key: &str) -> Result<bool> {
    args.get(key)
        .map(|v| {
            v.as_bool()
                .ok_or_else(|| Error::invalid(format!("{key} must be boolean")))
        })
        .transpose()
        .map(|v| v.unwrap_or(false))
}
fn check_open(o: &Object) -> Result<()> {
    if o.locked {
        Err(Error::new("locked", format!("object {} locked", o.id)))
    } else {
        Ok(())
    }
}
#[derive(Default)]
pub struct Changes {
    pub ids: Vec<String>,
    pub objects: BTreeSet<String>,
    pub meshes: BTreeSet<String>,
    pub materials: BTreeSet<String>,
    pub warnings: BTreeSet<String>,
}
impl Changes {
    fn touch(&mut self, id: String) {
        self.objects.insert(id.clone());
        self.ids.push(id);
    }
    pub fn apply(&mut self, s: &mut Scene, op: &str, a: &Value) -> Result<()> {
        match op {
            "set_animation" | "set_animation_clip" | "set_animation_key" | "clear_animation" => {
                crate::animation::apply(s, op, a, self)?;
            }
            "rename_scene" => {
                keys(a, "name id")?;
                let name=required(a, "name")?;
                check_name(name)?;
                s.name=name.to_owned();
                if a.get("id").is_some() {
                    let new_id=required(a,"id")?;
                    check_id(new_id)?;
                    s.id=new_id.to_owned();
                }
            }
            "update_metadata" => {
                keys(a, "key value")?;
                let key = required(a, "key")?;
                valid(key == "studio_creation", "unsupported project metadata key")?;
                let value = a.get("value").ok_or_else(|| Error::invalid("metadata value is required"))?;
                valid(value.is_object() && serde_json::to_vec(value)?.len() <= 32_768, "creation metadata budget exceeded")?;
                s.metadata.insert(key.into(), value.clone());
            }
            "create_object" | "create_light" | "create_camera" | "create_mesh" | "create_curve"
            | "create_primitive" | "create_extrusion" | "create_gear" | "create_bolt"
            | "create_nut" => {
                let geometry = CREATE.contains(&op);
                let extra = match op {
                    "create_camera" => CAMERA,
                    "create_light" => LIGHT,
                    _ if geometry => shape_fields(op)?,
                    _ => "",
                };
                keys(
                    a,
                    &format!(
                        "{COMMON} {extra} {}",
                        if geometry {
                            "uvs normals modifiers"
                        } else {
                            ""
                        }
                    ),
                )?;
                let id = optional(a, "id")?.unwrap_or_else(|| s.generate("obj"));
                check_id(&id)?;
                if s.objects.iter().any(|o| o.id == id) {
                    return Err(Error::new(
                        "duplicate_id",
                        format!("object already exists: {id}"),
                    ));
                }
                let kind = match op {
                    "create_camera" => "camera",
                    "create_light" => "light",
                    _ if geometry || a["mesh_id"].is_string() => "mesh",
                    _ => a["kind"].as_str().unwrap_or("group"),
                };
                let mut obj = json!({"id":id,"name":id,"kind":kind,"metadata":{},"transform":{}});
                apply(&mut obj, a)?;
                valid(
                    obj["kind"] == kind,
                    "kind conflicts with creation operation",
                )?;
                if geometry {
                    let mid = optional(a, "mesh_id")?.unwrap_or_else(|| s.generate("mesh"));
                    if s.meshes.iter().any(|m| m.id == mid) {
                        return Err(Error::new(
                            "duplicate_id",
                            format!("mesh already exists: {mid}"),
                        ));
                    }
                    s.meshes
                        .push(Arc::new(MeshAsset::create(mid.clone(), op, a)?));
                    obj["mesh_id"] = json!(mid);
                    self.meshes.insert(mid);
                }
                s.objects.push(Arc::new(serde_json::from_value(obj)?));
                self.touch(id);
            }
            "update_object" | "transform_object" | "assign_material" => {
                let id = required(a, "id")?;
                let i = s.object_index(id)?;
                let old = &s.objects[i];
                if old.locked {
                    if a.get("locked") == Some(&Value::Bool(false)) {
                        keys(a, "id locked")?;
                    } else {
                        check_open(old)?;
                    }
                }
                match op {
                    "transform_object" => keys(a, "id transform position rotation scale")?,
                    "assign_material" => {
                        keys(a, "id material_id")?;
                        valid(a.get("material_id").is_some(), "material_id missing")?;
                    }
                    _ => keys(
                        a,
                        &format!(
                            "{COMMON} {}",
                            match old.kind.as_str() {
                                "camera" => CAMERA,
                                "light" => LIGHT,
                                _ => "",
                            }
                        ),
                    )?,
                }
                let mut obj = serde_json::to_value(old)?;
                apply(&mut obj, a)?;
                s.objects[i] = Arc::new(serde_json::from_value(obj)?);
                self.touch(id.into());
            }
            "duplicate_object" | "create_instance" => {
                keys(a, &format!("{COMMON} new_id"))?;
                let id = required(a, "id")?;
                let new_id = optional(a, "new_id")?.unwrap_or_else(|| s.generate("obj"));
                let src = s.object(id)?;
                valid(
                    op != "create_instance" || src.mesh_id.is_some(),
                    "instance requires mesh object",
                )?;
                valid(
                    a.get("mesh_id").is_none(),
                    "duplicate and instance use the source mesh",
                )?;
                let mut obj = serde_json::to_value(src)?;
                obj["id"] = json!(new_id);
                obj["name"] = json!(format!("{} copy", src.name));
                if op == "duplicate_object" {
                    if let Some(mid) = src.mesh_id.as_ref() {
                        let mut m = s.mesh(mid)?.clone();
                        m.id = s.generate("mesh");
                        self.meshes.insert(m.id.clone());
                        obj["mesh_id"] = json!(m.id);
                        s.meshes.push(Arc::new(m));
                    }
                }
                apply(&mut obj, a)?;
                s.objects.push(Arc::new(serde_json::from_value(obj)?));
                self.touch(new_id);
            }
            "delete_object" => {
                keys(a, "id cascade")?;
                let id = required(a, "id")?;
                check_open(s.object(id)?)?;
                let mut deleted = BTreeSet::from([id.to_string()]);
                if optional_bool(a, "cascade")? {
                    for _ in 0..MAX_DEPTH {
                        let before = deleted.len();
                        for o in &s.objects {
                            if o.parent_id.as_ref().is_some_and(|p| deleted.contains(p)) {
                                check_open(o)?;
                                deleted.insert(o.id.clone());
                            }
                        }
                        if before == deleted.len() {
                            break;
                        }
                    }
                } else {
                    valid(
                        !s.objects.iter().any(|o| o.parent_id.as_deref() == Some(id)),
                        "object has children: pass cascade:true or reparent first",
                    )?;
                }
                s.objects.retain(|o| !deleted.contains(&o.id));
                for id in deleted {
                    self.touch(id);
                }
            }
            "upsert_material" | "create_material" | "modify_material" => {
                let id = optional(a, "id")?.unwrap_or_else(|| s.generate("mat"));
                let index = s.materials.iter().position(|m| m.id == id);
                if op == "modify_material" && index.is_none() {
                    return Err(Error::new("not_found", format!("material not found: {id}")));
                }
                if op == "create_material" && index.is_some() {
                    return Err(Error::new(
                        "duplicate_id",
                        format!("material already exists: {id}"),
                    ));
                }
                let mut mat = if let Some(i) = index {
                    serde_json::to_value(&s.materials[i])?
                } else {
                    json!({"id":id,"name":id})
                };
                for (k, v) in a.as_object().unwrap() {
                    mat[k] = v.clone();
                }
                let material = Arc::new(serde_json::from_value::<Material>(mat)?);
                material.validate()?;
                if let Some(i) = index {
                    s.materials[i] = material;
                } else {
                    s.materials.push(material);
                }
                self.materials.insert(id.clone());
                self.ids.push(id);
            }
            "upsert_mesh" => {
                keys(
                    a,
                    "id vertices faces mesh positions indices normals uvs modifiers",
                )?;
                let id = optional(a, "id")?.unwrap_or_else(|| s.generate("mesh"));
                let mesh = Arc::new(MeshAsset::create(id.clone(), "create_mesh", a)?);
                if let Some(i) = s.meshes.iter().position(|m| m.id == id) {
                    for o in &s.objects {
                        if o.mesh_id.as_deref() == Some(id.as_str()) {
                            check_open(o)?;
                        }
                    }
                    s.meshes[i] = mesh;
                } else {
                    s.meshes.push(mesh);
                }
                self.meshes.insert(id.clone());
                self.ids.push(id);
            }
            "delete_material" | "delete_mesh" => {
                keys(a, "id")?;
                let id = required(a, "id")?;
                if op == "delete_material" {
                    let before = s.materials.len();
                    s.materials.retain(|m| m.id != id);
                    valid(s.materials.len() < before, "material does not exist")?;
                    self.materials.insert(id.into());
                } else {
                    let before = s.meshes.len();
                    s.meshes.retain(|m| m.id != id);
                    valid(s.meshes.len() < before, "mesh does not exist")?;
                    self.meshes.insert(id.into());
                }
                self.ids.push(id.into());
            }
            _ if EDITS.contains(&op)
                || matches!(
                    op,
                    "set_generator"
                        | "add_modifier"
                        | "set_modifier"
                        | "remove_modifier"
                        | "bake_modifiers"
                ) =>
            {
                let id = required(a, "id")?;
                let i = s.object_index(id)?;
                check_open(&s.objects[i])?;
                let mut mesh = s.object_mesh(id)?.clone();
                let old = mesh.id.clone();
                let linked = optional_bool(a, "linked")?;
                let shared = s
                    .objects
                    .iter()
                    .filter(|o| o.mesh_id.as_ref() == Some(&old))
                    .count()
                    > 1;
                if shared && linked {
                    for o in &s.objects {
                        if o.mesh_id.as_ref() == Some(&old) {
                            check_open(o)?;
                        }
                    }
                }
                let attrs = !mesh.uvs.is_empty() || !mesh.normals.is_empty();
                mesh.modify(op, a)?;
                if attrs && (!mesh.modifiers.is_empty() || mesh.uvs.is_empty()) {
                    self.warnings.insert("edited topology: authored attributes are only used on the unchanged source; reproject before baking".into());
                }
                if shared && !linked {
                    mesh.id = s.generate("mesh");
                    Arc::make_mut(&mut s.objects[i]).mesh_id = Some(mesh.id.clone());
                    self.meshes.insert(mesh.id.clone());
                    s.meshes.push(Arc::new(mesh));
                } else {
                    let index = s.meshes.iter().position(|m| m.id == old).unwrap();
                    self.meshes.insert(old);
                    s.meshes[index] = Arc::new(mesh);
                }
                self.touch(id.into());
            }
            _ => {
                return Err(Error::new(
                    "unsupported_operation",
                    format!("unknown or non-transactional op: {op}"),
                ))
            }
        }
        valid(
            s.objects.len() <= MAX_OBJECTS
                && s.meshes.len() <= MAX_OBJECTS
                && s.materials.len() <= MAX_OBJECTS,
            "scene record limit exceeded",
        )?;
        Ok(())
    }
}
