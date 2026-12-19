//! Integration tests talking only to the shipped binary through the actual pipe.
use serde_json::{json, Value};
use std::{
    fs,
    io::{BufRead, BufReader, Write},
    path::PathBuf,
    process::{Child, ChildStdout, Command, Stdio},
};
struct Client {
    child: Child,
    reader: BufReader<ChildStdout>,
    seq: u64,
    root: PathBuf,
}
impl Client {
    fn new(test: &str) -> Self {
        let root = std::env::current_dir()
            .unwrap()
            .join("target")
            .join(format!("wire-{test}-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        let mut child = Command::new(env!("CARGO_BIN_EXE_veltris-core"))
            .current_dir(&root)
            .env("VELTRIS_PROJECT_ROOT", &root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let reader = BufReader::new(child.stdout.take().unwrap());
        Self {
            child,
            reader,
            seq: 0,
            root,
        }
    }
    fn raw(&mut self, line: &str) -> Value {
        writeln!(self.child.stdin.as_mut().unwrap(), "{line}").unwrap();
        let mut r = String::new();
        self.reader.read_line(&mut r).unwrap();
        serde_json::from_str(&r).unwrap()
    }
    fn req(&mut self, op: &str, args: Value) -> Value {
        self.seq += 1;
        let r = self.raw(&json!({"id":self.seq,"op":op,"args":args}).to_string());
        assert_eq!(r["id"], self.seq);
        r
    }
    fn ok(&mut self, op: &str, args: Value) -> Value {
        let r = self.req(op, args);
        assert_eq!(r["ok"], true, "{op}: {r}");
        r["result"].clone()
    }
    fn fail(&mut self, op: &str, args: Value) -> Value {
        let r = self.req(op, args);
        assert_eq!(r["ok"], false, "{op}: {r}");
        r["error"].clone()
    }
    fn scene(&mut self) -> Value {
        self.ok("query_scene", json!({}))
    }
}
impl Drop for Client {
    fn drop(&mut self) {
        drop(self.child.stdin.take());
        let _ = self.child.wait();
    }
}
fn box_args() -> Value {
    json!({"id":"box","mesh_id":"form","primitive":"box","size":[1,2,3]})
}
#[test]
fn invalid_requests_and_guardrails() {
    let mut c = Client::new("guards");
    assert_eq!(c.raw("{oops")["error"]["code"], "invalid_json");
    c.ok("create_project", json!({"name":"Racks"}));
    c.ok("create_primitive", box_args());
    let state = c.scene();
    c.fail("update_object", json!({"id":"box","positoin":[1,0,0]}));
    c.fail("update_object", json!({"id":"box","scale":[1,0,0]}));
    c.fail("create_primitive", box_args());
    c.fail("create_camera", json!({"near":100,"far":10}));
    c.fail(
        "create_mesh",
        json!({"vertices":[[1,0,0],[2,0,0],[3,0,0]],"faces":[[0,1,9999]]}),
    );
    c.fail(
        "extrude_faces",
        json!({"id":"box","faces":[999999],"distance":0.25}),
    );
    c.fail(
        "create_primitive",
        json!({"primitive":"cylinder","segments":100000000}),
    );
    c.fail("delete_mesh", json!({"id":"form"}));
    c.fail("save_scene", json!({"path":"../not-allowed.veltris"}));
    c.fail("save_scene", json!({"path":"project.exe"}));
    assert_eq!(
        c.raw(r#"{"op":"delete_object","expected_revision":0,"args":{"id":"box"}}"#)["error"]
            ["code"],
        "revision_conflict"
    );
    c.fail("unknown", json!({}));
    assert_eq!(c.scene(), state);
}
#[test]
fn rollback_hierarchy_and_history() {
    let mut c = Client::new("history");
    c.ok("transaction",json!({"commands":[
        {"op":"create_object","args":{"id":"ship"}},
        {"op":"create_primitive","args":{"id":"mast","parent_id":"ship","primitive":"cylinder","height":4}},
        {"op":"create_camera","args":{"id":"cam","metadata":{"target":[1,2,3]}}},
        {"op":"create_light","args":{"id":"sun","intensity":1.2}}
    ]}));
    let state = c.scene();
    c.fail(
        "batch",
        json!({"commands":[{"op":"transform_object","args":{"id":"ship","position":[7,2,1]}},
        {"op":"assign_material","args":{"id":"mast","material_id":"missing"}}]}),
    );
    c.fail(
        "transaction",
        json!({"commands":[{"op":"save_project","args":{"path":"outside.veltris"}}]}),
    );
    assert!(!c.root.join("outside.veltris").exists());
    c.fail("update_object", json!({"id":"ship","parent_id":"mast"}));
    c.fail("delete_object", json!({"id":"ship"}));
    assert_eq!(state, c.scene());
    let r = c.ok("transform_object", json!({"id":"ship","position":[2,0,0]}));
    assert_eq!(r["affected_objects"], json!(["mast", "ship"]));
    c.ok("undo_operation", json!({}));
    let mut restored = c.scene();
    assert!(restored["revision"].as_u64() > state["revision"].as_u64());
    restored["revision"] = state["revision"].clone();
    assert_eq!(state, restored);
    c.ok("redo_operation", json!({}));
    c.ok("delete_object", json!({"id":"ship","cascade":true}));
    c.fail("query_object", json!({"id":"mast"}));
    c.ok("undo", json!({}));
    c.ok("update_object", json!({"id":"mast","locked":true}));
    c.fail("delete_object", json!({"id":"ship","cascade":true}));
    c.fail("redo", json!({}));
}
#[test]
fn instances_modifiers_and_materials() {
    let mut c = Client::new("instances");
    c.ok("create_primitive", box_args());
    c.ok("create_instance", json!({"id":"box","new_id":"facing"}));
    c.ok("duplicate_object", json!({"id":"box","new_id":"isolated"}));
    c.ok(
        "upsert_material",
        json!({"id":"stone","base_color":[0.2,0.3,0.4,1],"preset":"limestone"}),
    );
    c.ok(
        "assign_material",
        json!({"id":"facing","material_id":"stone"}),
    );
    c.fail("modify_material", json!({"id":"stone","roughness":1.8}));
    let r = c.ok("modify_material", json!({"id":"stone","roughness":0.7}));
    assert_eq!(r["affected_objects"], json!(["facing"]));
    let r = c.ok(
        "extrude_faces",
        json!({"id":"box","linked":true,"distance":1.0,"faces":[1]}),
    );
    assert_eq!(r["affected_objects"], json!(["box", "facing"]));
    let stats = c.ok("inspect_geometry", json!({"id":"facing"}));
    assert!(stats["vertices"].as_u64().unwrap() > 8);
    assert_eq!(
        c.ok("inspect_geometry", json!({"id":"isolated"}))["vertices"],
        8
    );
    c.ok(
        "set_modifier",
        json!({"id":"box","index":0,"enabled":false}),
    );
    assert_eq!(c.ok("inspect_geometry", json!({"id":"box"}))["vertices"], 8);
    assert_eq!(c.ok("inspect_geometry", json!({"id":"facing"})), stats);
    c.ok("remove_modifier", json!({"id":"box","index":0}));
    c.ok("set_generator", json!({"id":"box","args":{"size":[3,3,3]}}));
    assert_eq!(
        c.ok("query_dependencies", json!({"id":"box"}))["other_instances"],
        json!([])
    );
    let before = c.scene();
    c.fail("generate_preview", json!({"id":"facing","max_triangles":8}));
    c.ok(
        "generate_preview",
        json!({"id":"facing","max_triangles":12}),
    );
    assert_eq!(c.scene(), before);
}
#[test]
fn persistence_and_recovery() {
    let mut c = Client::new("restore");
    let file = "harbour.veltris.json";
    let path = c.root.join(file);
    let p = json!({"path":file});
    c.ok("create_mesh",json!({"id":"truss","vertices":[[0,0,0],[1,0,0],[0,1,0]],"faces":[[0,1,2]],"uvs":[[0,0],[1,0],[0,1]]}));
    c.ok("create_primitive", box_args());
    c.ok("subdivide_surface", json!({"id":"box","levels":1}));
    c.ok("save_project", p.clone());
    let a = c.scene();
    c.ok(
        "transform_object",
        json!({"id":"box","scale":[1.2,1.2,1.2]}),
    );
    let b = c.scene();
    c.ok("save_scene", p.clone());
    c.ok("new_scene", json!({}));
    c.ok("open_project", p.clone());
    let mut read = c.scene();
    read["revision"] = b["revision"].clone();
    assert_eq!(read, b);
    let mut bad: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    bad["schema_version"] = json!(999u32);
    fs::write(&path, bad.to_string()).unwrap();
    assert_eq!(
        c.fail("load_scene", p.clone())["code"],
        "unsupported_version"
    );
    fs::write(&path, b"{").unwrap();
    c.fail("open_project", p.clone());
    assert_eq!(c.scene()["objects"], b["objects"]);
    c.ok("recover_scene", p.clone());
    let mut recovered = c.scene();
    recovered["revision"] = a["revision"].clone();
    assert_eq!(recovered, a);
    c.ok("save_scene", p.clone());
    c.ok("load_scene", p.clone());
    c.ok("validate_scene", json!({}));
}
#[test]
fn export_hierarchy() {
    let mut c = Client::new("glb");
    c.ok(
        "create_object",
        json!({"id":"base","position":[10,4,1],"rotation":[0,0,std::f64::consts::FRAC_PI_2]}),
    );
    c.ok("create_primitive", box_args());
    c.ok(
        "update_object",
        json!({"id":"box","parent_id":"base","position":[2,0,0]}),
    );
    let start = c.scene();
    c.ok("export_asset", json!({"path":"harbour.glb"}));
    let glb = fs::read(c.root.join("harbour.glb")).unwrap();
    assert_eq!(&glb[..4], b"glTF");
    let n = u32::from_le_bytes(glb[12..16].try_into().unwrap()) as usize;
    let doc: Value = serde_json::from_slice(&glb[20..20 + n]).unwrap();
    let pos = doc["meshes"][0]["primitives"][0]["attributes"]["POSITION"]
        .as_u64()
        .unwrap();
    let m = &doc["accessors"][pos as usize];
    for (axis, expected) in [10., 6., 1.].iter().enumerate() {
        let center = (m["min"][axis].as_f64().unwrap() + m["max"][axis].as_f64().unwrap()) / 2.;
        assert!((center - expected).abs() < 1e-5, "{m}");
    }
    assert_eq!(c.scene(), start);
}

#[test]
fn published_geometry_paths() {
    let mut c = Client::new("modeling");
    c.ok("create_primitive", box_args());
    c.ok(
        "create_primitive",
        json!({"id":"tool","primitive":"box","size":[0.5,1.0,2.0]}),
    );
    let cutter = c.ok("query_mesh", json!({"id":"tool"}));
    let master = c.ok("query_mesh", json!({"id":"box","source":true}));
    for (op, a) in [
        ("subdivide_surface", json!({"id":"box","levels":1})),
        ("bevel_edges", json!({"id":"box","width":0.04})),
        ("loop_cut", json!({"id":"box","edge":[0,1]})),
        ("inset_faces", json!({"id":"box","faces":[1],"factor":0.2})),
        (
            "apply_boolean",
            json!({"id":"box","operation":"difference","cutter":cutter}),
        ),
    ] {
        c.ok(op, a);
        let viewed = c.ok("query_mesh", json!({"id":"box"}));
        assert_ne!(viewed["vertices"], master["vertices"], "{op}");
        let stack = c.ok("query_mesh", json!({"id":"box","source":true}));
        assert_eq!(stack["vertices"], master["vertices"]);
        c.ok("undo", json!({}));
        assert_eq!(
            c.ok("query_mesh", json!({"id":"box","source":true})),
            master
        );
    }
}
#[test]
fn replacement_is_atomic_when_staging_fails() {
    let mut c = Client::new("staging");
    let file = "original.veltris";
    let p = json!({"path":file});
    c.ok("create_primitive", box_args());
    c.ok("save_project", p.clone());
    let bytes = fs::read(c.root.join(file)).unwrap();
    c.ok("update_object", json!({"id":"box","name":"Edited"}));
    let stage = c.root.join(format!("{file}.{}.stage", c.child.id()));
    fs::write(&stage, b"do-not-overwrite").unwrap();
    c.fail("save_project", p.clone());
    assert_eq!(fs::read(c.root.join(file)).unwrap(), bytes);
    assert_eq!(fs::read(stage).unwrap(), b"do-not-overwrite");
    assert_eq!(c.ok("query_object", json!({"id":"box"}))["name"], "Edited");
}

#[test]
fn inline_textures_are_bounded_and_validated() {
    let mut c = Client::new("textures");
    for data in ["VlNUAQEAAQAA/38A/w==", "VlNUAQIAAQABAv9/AP8="] {
        c.ok(
            "upsert_material",
            json!({"id":"veneer","embedded_base":{"codec":"vst1","data":data}}),
        );
    }
    let before = c.scene();
    for data in [
        "VlNUAQIAAQABA/9/AP8=",
        "file:///not-a-texture",
        "====",
        "broken==",
        "A".repeat(87400).as_str(),
    ] {
        c.fail(
            "modify_material",
            json!({"id":"veneer","embedded_base":{"codec":"vst1","data":data}}),
        );
    }
    assert_eq!(c.scene(), before);
}

#[test]
fn alpha5_modelling_parameters_stay_editable_in_native_scene() {
    let mut c = Client::new("alpha5");
    c.ok(
        "create_gear",
        json!({"id":"gear","module":0.002,"teeth":18,"thickness":0.01,"bore_diameter":0.01}),
    );
    c.ok(
        "create_bolt",
        json!({"id":"bolt","diameter":0.008,"pitch":0.00125,"length":0.024,"position":[0.05,0,0]}),
    );
    c.ok(
        "create_nut",
        json!({"id":"nut","diameter":0.008,"pitch":0.00125,"position":[0.08,0,0]}),
    );
    c.ok(
        "create_extrusion",
        json!({"id":"plate","profile":[[0,0],[0.04,0],[0.04,0.04],[0,0.04]],
               "holes":[[[0.015,0.015],[0.025,0.015],[0.025,0.025],[0.015,0.025]]],
               "height":0.004,"position":[0,0,0.08]}),
    );
    for id in ["gear", "bolt", "nut", "plate"] {
        let stats = c.ok("inspect_geometry", json!({"id":id}));
        assert_eq!(stats["closed_oriented_manifold"], true, "{id}: {stats}");
    }
    // Generator parameters are stored, not baked.
    let source = c.ok("query_mesh", json!({"id":"gear","source":true}));
    assert_eq!(source["generator"]["op"], "create_gear");
    assert_eq!(source["generator"]["args"]["teeth"], 18);
    let before = c.ok("query_mesh", json!({"id":"gear"}));
    c.ok(
        "set_generator",
        json!({"id":"gear","args":{"teeth":24}}),
    );
    let after = c.ok("query_mesh", json!({"id":"gear"}));
    assert_ne!(before["vertices"], after["vertices"]);
    let source = c.ok("query_mesh", json!({"id":"gear","source":true}));
    assert_eq!(source["generator"]["args"]["teeth"], 24);
    assert_eq!(source["generator"]["args"]["module"], 0.002);

    // Rounded enclosure via the editable modifier stack.
    c.ok(
        "create_primitive",
        json!({"id":"enclosure","primitive":"box","size":0.12,"position":[0.2,0.06,0]}),
    );
    c.ok(
        "bevel_edges",
        json!({"id":"enclosure","width":0.012,"segments":4,"profile":"round"}),
    );
    c.ok(
        "shell_mesh",
        json!({"id":"enclosure","thickness":0.003,"open_faces":[1]}),
    );
    let stats = c.ok("inspect_geometry", json!({"id":"enclosure"}));
    assert_eq!(stats["closed_oriented_manifold"], true, "{stats}");
    let source = c.ok("query_mesh", json!({"id":"enclosure","source":true}));
    let ops: Vec<&str> = source["modifiers"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m["op"].as_str().unwrap())
        .collect();
    assert_eq!(ops, ["bevel_edges", "shell_mesh"]);
    assert_eq!(source["modifiers"][0]["args"]["width"], 0.012);
    assert_eq!(source["modifiers"][1]["args"]["thickness"], 0.003);
    // Editing a stack entry replays the whole chain.
    c.ok(
        "set_modifier",
        json!({"id":"enclosure","index":0,
               "args":{"width":0.006,"segments":4,"profile":"round"}}),
    );
    let stats = c.ok("inspect_geometry", json!({"id":"enclosure"}));
    assert_eq!(stats["closed_oriented_manifold"], true, "{stats}");

    // Save and reopen: parameters survive the native file round trip.
    let p = json!({"path":"alpha5.veltris"});
    c.ok("save_project", p.clone());
    c.ok("open_project", p);
    let source = c.ok("query_mesh", json!({"id":"gear","source":true}));
    assert_eq!(source["generator"]["args"]["teeth"], 24);
    let source = c.ok("query_mesh", json!({"id":"enclosure","source":true}));
    assert_eq!(source["modifiers"][0]["args"]["width"], 0.006);
    let stats = c.ok("inspect_geometry", json!({"id":"bolt"}));
    assert_eq!(stats["closed_oriented_manifold"], true, "{stats}");
    // Malformed modelling calls fail without touching the scene.
    let scene = c.scene();
    c.fail("create_gear", json!({"id":"bad","teeth":2}));
    c.fail("shell_mesh", json!({"id":"enclosure","thickness":1}));
    c.fail("chamfer_edges", json!({"id":"enclosure","width":0.01,"segments":3}));
    assert_eq!(c.scene(), scene);
}
