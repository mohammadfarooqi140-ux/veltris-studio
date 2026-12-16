//! Side effects are isolated here and never invoked from a transaction.
use crate::{model::*, mutation::geom_err, valid, Error, Result};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    env,
    fs::{self, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::Arc,
};
use veltris_geometry as geo;
const FILE_LIMIT: u64 = 64 * 1024 * 1024;
const EXPORT_VERTS: usize = 2_000_000;

fn sibling(path: &Path, suffix: &str) -> PathBuf {
    let mut buf = path.as_os_str().to_owned();
    buf.push(suffix);
    PathBuf::from(buf)
}
fn allowed(input: &str, export: bool) -> Result<PathBuf> {
    let name = Path::new(input)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    valid(
        if export {
            name.ends_with(".glb")
        } else {
            name.ends_with(".veltris") || name.ends_with(".veltris.json")
        },
        if export {
            "GLB filename must end in .glb"
        } else {
            "expected .veltris or .veltris.json"
        },
    )?;
    valid(
        !input.starts_with("//")
            && !input.starts_with(r"\\")
            && !input.chars().any(char::is_control)
            && !name.contains(':'),
        "use a local file path",
    )?;
    let path = PathBuf::from(input);
    let dir = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."))
        .canonicalize()?;
    if let Some(root) = env::var_os("VELTRIS_PROJECT_ROOT") {
        valid(
            dir.starts_with(PathBuf::from(root).canonicalize()?),
            "outside configured project root",
        )?;
    }
    let path = dir.join(path.file_name().unwrap());
    for item in [&path, &sibling(&path, ".bak")] {
        match fs::symlink_metadata(item) {
            Ok(meta) => valid(
                meta.is_file() && !meta.file_type().is_symlink(),
                "expected regular project file",
            )?,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
            Err(err) => return Err(err.into()),
        }
    }
    Ok(path)
}
fn replace(path: &Path, body: &[u8]) -> Result<()> {
    let tmp = sibling(path, &format!(".{}.stage", std::process::id()));
    let mut handle = OpenOptions::new().create_new(true).write(true).open(&tmp)?;
    let written = handle.write_all(body).and_then(|_| handle.sync_all());
    drop(handle);
    let result = written.and_then(|_| fs::rename(&tmp, path));
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result?;
    Ok(())
}
fn read(path: &Path) -> Result<Vec<u8>> {
    let f = fs::File::open(path)?;
    valid(
        f.metadata()?.len() <= FILE_LIMIT,
        "project exceeds 64 MiB limit",
    )?;
    let mut buf = Vec::new();
    f.take(FILE_LIMIT + 1).read_to_end(&mut buf)?;
    valid(
        buf.len() as u64 <= FILE_LIMIT,
        "project exceeds 64 MiB limit",
    )?;
    Ok(buf)
}
fn parse(data: &[u8]) -> Result<Scene> {
    let mut scene: Scene =
        serde_json::from_slice(data).map_err(|e| Error::new("invalid_project", e.to_string()))?;
    if scene.schema_version != VERSION {
        return Err(Error::new(
            "unsupported_version",
            format!("unsupported schema version {}", scene.schema_version),
        ));
    }
    let mut vertices = 0;
    let mut corners = 0;
    for asset in &mut scene.meshes {
        Arc::make_mut(asset).evaluate()?;
        let mesh = asset.evaluated()?;
        vertices += mesh.mesh.vertices.len().max(asset.source.vertices.len());
        corners += mesh.corners.max(mesh.source_corners);
        valid(
            vertices <= MAX_VERTICES && corners <= MAX_CORNERS,
            "loaded geometry exceeds budget",
        )?;
    }
    scene.validate()?;
    Ok(scene)
}
pub fn open(input: &str, recover: bool) -> Result<Scene> {
    let path = allowed(input, false)?;
    let path = if recover {
        sibling(&path, ".bak")
    } else {
        path
    };
    parse(&read(&path)?)
}
pub fn save(scene: &Scene, input: &str) -> Result<Value> {
    let path = allowed(input, false)?;
    let backup = sibling(&path, ".bak");
    let data = serde_json::to_vec(scene)?;
    valid(
        data.len() as u64 <= FILE_LIMIT,
        "project exceeds 64 MiB; original file preserved",
    )?;
    if path.try_exists()? {
        let previous = read(&path)?;
        match parse(&previous) {
            Ok(_) => replace(&backup, &previous)?,
            Err(err) => {
                // Never rotate corrupted bytes over a valid backup, nor replace a foreign file.
                let intact = read(&backup)
                    .and_then(|b| parse(&b))
                    .map(|s| s.id == scene.id)
                    .unwrap_or(false);
                if !intact {
                    return Err(Error::new(
                        "unsafe_overwrite",
                        format!("save as a different filename: {}", err.message),
                    ));
                }
            }
        }
    } else if !backup.try_exists()? {
        replace(&backup, &data)?;
    }
    replace(&path, &data)?;
    Ok(
        json!({"path":input,"backup":format!("{input}.bak"),"bytes":data.len(),"revision":scene.revision,"id":scene.id}),
    )
}
/// Bake nested local transforms only into an export copy, never into source geometry.
pub fn export(scene: &Scene, input: &str) -> Result<Value> {
    let path = allowed(input, true)?;
    let mut objects = Vec::new();
    let mut vertices = 0;
    let mut corners = 0;
    let index: HashMap<_, _> = scene
        .objects
        .iter()
        .map(|o| (o.id.as_str(), &**o))
        .collect();
    let assets: HashMap<_, _> = scene.meshes.iter().map(|m| (m.id.as_str(), &**m)).collect();
    let colors: HashMap<_, _> = scene
        .materials
        .iter()
        .map(|m| (m.id.as_str(), m.base_color))
        .collect();
    for object in &scene.objects {
        let Some(mid) = object.mesh_id.as_deref() else {
            continue;
        };
        let mut chain = vec![];
        let mut cursor = Some(&**object);
        while let Some(item) = cursor {
            chain.push(item);
            cursor = item.parent_id.as_deref().map(|id| index[id]);
        }
        if chain.iter().any(|o| !o.visible) {
            continue;
        }
        let eval = assets[mid].evaluated()?;
        vertices += eval.mesh.vertices.len();
        corners += eval.corners;
        valid(
            vertices <= EXPORT_VERTS && corners <= MAX_CORNERS * 2,
            "expanded export exceeds budget; export a smaller scene",
        )?;
        let mut mesh = (*eval.mesh).clone();
        let mut mirrored = false;
        for item in chain {
            for point in &mut mesh.vertices {
                item.transform.apply(point);
            }
            for scale in item.transform.scale {
                mirrored ^= scale < 0.;
            }
        }
        valid(
            mesh.vertices
                .iter()
                .flatten()
                .all(|x| x.is_finite() && x.abs() <= 1e12),
            "export transform outside supported numeric range",
        )?;
        if mirrored {
            for poly in &mut mesh.faces {
                poly.reverse();
            }
        }
        let color = object
            .material_id
            .as_deref()
            .map(|k| colors[k])
            .unwrap_or([0.72, 0.75, 0.80, 1.]);
        objects.push((object.name.clone(), mesh, color));
    }
    valid(!objects.is_empty(), "no visible mesh objects to export")?;
    let data = geo::glb(&objects).map_err(geom_err)?;
    valid(
        data.len() > 20
            && &data[..4] == b"glTF"
            && u32::from_le_bytes(data[8..12].try_into().unwrap()) as usize == data.len(),
        "invalid GLB output header",
    )?;
    replace(&path, &data)?;
    Ok(
        json!({"path":input,"bytes":data.len(),"vertices":vertices,"objects":objects.len(),
             "revision":scene.revision,"warnings":["GLB snapshot bakes transforms and base colors; save .veltris.json to preserve editable data."]}),
    )
}
