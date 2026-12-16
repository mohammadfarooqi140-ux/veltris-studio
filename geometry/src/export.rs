//! Binary glTF 2.0. Authoritative coordinates remain f64. This is the only
//! f32 conversion boundary; reject precision loss that collapses a triangle.
use super::*;
fn chunk(bytes: &mut Vec<u8>, kind: &[u8; 4], data: &[u8]) {
    bytes.extend((data.len() as u32).to_le_bytes());
    bytes.extend(kind);
    bytes.extend(data);
}
fn align(bytes: &mut Vec<u8>, fill: u8) {
    while bytes.len() % 4 != 0 {
        bytes.push(fill)
    }
}
type V3 = [f32; 3];
fn as_f64(v: V3) -> Point {
    v.map(f64::from)
}
fn positions(data: &mut Vec<u8>, pts: &[V3]) {
    for p in pts {
        for x in p {
            data.extend(x.to_le_bytes())
        }
    }
}
/// A node and one indexed primitive per world-space mesh. Colours must
/// already be in linear RGBA. Mesh names are preserved verbatim in nodes.
pub fn glb(objects: &[(String, Mesh, [f32; 4])]) -> R<Vec<u8>> {
    if objects.is_empty() {
        return Err("cannot export empty selection".into());
    }
    let mut data = Vec::new();
    let mut nodes = Vec::new();
    let mut meshes = Vec::new();
    let mut views = Vec::new();
    let mut accessors = Vec::new();
    let mut palette = BTreeMap::new();
    let mut materials = Vec::new();
    for (name, m, color) in objects {
        if color.iter().any(|c| !(0.0..=1.0).contains(c)) {
            return Err("expected linear RGBA in [0,1]".into());
        }
        let tri = triangles(m).map_err(|e| format!("{name}: {e}"))?;
        if data.len() + tri.len() * 84 > 256 * 1024 * 1024 {
            return Err("GLB memory budget reached; export a selection".into());
        }
        let mut mapping = BTreeMap::new();
        let mut vs = Vec::<V3>::new();
        let mut ns = Vec::<V3>::new();
        let mut ix = Vec::with_capacity(tri.len() * 3);
        let mut min = [f32::INFINITY; 3];
        let mut max = [f32::NEG_INFINITY; 3];
        for t in tri {
            let points = t.map(|i| m.vertices[i].map(|x| x as f32));
            let [a, b, c] = points.map(as_f64);
            let face = cross(sub(b, a), sub(c, a));
            let [x, y, z] = t.map(|i| m.vertices[i]);
            if dot(face, cross(sub(y, x), sub(z, x))) <= 0. {
                return Err(format!(
                    "{name}: f32 conversion collapses or flips a triangle; rebase closer to origin"
                ));
            }
            let normal = norm(face).map(|n| if n == 0. { 0.0f32 } else { n as f32 });
            for (i, point) in t.into_iter().zip(points) {
                let idx = mapping
                    .entry((i, normal.map(f32::to_bits)))
                    .or_insert_with(|| {
                        for k in 0..3 {
                            min[k] = min[k].min(point[k]);
                            max[k] = max[k].max(point[k]);
                        }
                        vs.push(point);
                        ns.push(normal);
                        (vs.len() - 1) as u32
                    });
                ix.push(*idx);
            }
        }
        let a = accessors.len();
        for (which, vec) in [&vs, &ns].into_iter().enumerate() {
            views.push(json!({"buffer":0,"byteOffset":data.len(),"byteLength":vec.len()*12,"target":34962}));
            let mut accessor = json!({"bufferView":views.len()-1,"componentType":5126,"count":vec.len(),"type":"VEC3"});
            if which == 0 {
                accessor["min"] = json!(min);
                accessor["max"] = json!(max);
            }
            accessors.push(accessor);
            positions(&mut data, vec);
        }
        let small = vs.len() < 65536;
        views.push(json!({"buffer":0,"byteOffset":data.len(),"byteLength":ix.len()*if small {2}else{4},"target":34963}));
        accessors.push(json!({"bufferView":views.len()-1,"componentType":if small {5123}else{5125},"count":ix.len(),"type":"SCALAR"}));
        for i in ix {
            if small {
                data.extend((i as u16).to_le_bytes())
            } else {
                data.extend(i.to_le_bytes())
            }
        }
        align(&mut data, 0);
        let material=*palette.entry(color.map(f32::to_bits)).or_insert_with(||{
            materials.push(json!({"pbrMetallicRoughness":{"baseColorFactor":color,"metallicFactor":0.0,"roughnessFactor":0.72},
                "doubleSided":true,"alphaMode":if color[3]<1. {"BLEND"}else{"OPAQUE"}}));materials.len()-1
        });
        nodes.push(json!({"name":name,"mesh":meshes.len()}));
        meshes.push(json!({"name":name,"primitives":[{"attributes":{"POSITION":a,"NORMAL":a+1},"indices":a+2,"material":material}]}));
    }
    let doc = json!({"asset":{"version":"2.0","generator":"Veltris Studio"},"scene":0,
        "scenes":[{"nodes":(0..nodes.len()).collect::<Vec<_>>()}],"nodes":nodes,"meshes":meshes,
        "buffers":[{"byteLength":data.len()}],"bufferViews":views,"accessors":accessors,"materials":materials});
    let mut json = serde_json::to_vec(&doc).map_err(|e| e.to_string())?;
    align(&mut json, b' ');
    let n = 28 + json.len() + data.len();
    if n > u32::MAX as usize {
        return Err("GLB over 4 GiB".into());
    }
    let mut bytes = Vec::with_capacity(n);
    bytes.extend(b"glTF");
    bytes.extend(2u32.to_le_bytes());
    bytes.extend((n as u32).to_le_bytes());
    chunk(&mut bytes, b"JSON", &json);
    chunk(&mut bytes, b"BIN\0", &data);
    Ok(bytes)
}
