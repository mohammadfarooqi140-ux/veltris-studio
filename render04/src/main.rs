mod bvh;
mod shade;
use bvh::*;
use shade::*;
use std::io::{Read, Write};
use std::time::Instant;
struct Input<'a>(&'a [u8]);
impl<'a> Input<'a> {
    fn bytes(&mut self, n: usize) -> &'a [u8] {
        let (a, b) = self.0.split_at(n);
        self.0 = b;
        a
    }
    fn u(&mut self, max: usize) -> usize {
        let x = u32::from_le_bytes(self.bytes(4).try_into().unwrap()) as usize;
        assert!(x <= max);
        x
    }
    fn f(&mut self) -> f32 {
        let x = f32::from_le_bytes(self.bytes(4).try_into().unwrap());
        assert!(x.is_finite() && x.abs() <= 1e12);
        x
    }
    fn v(&mut self) -> V {
        V(self.f(), self.f(), self.f())
    }
    fn opt(&mut self) -> Option<V> {
        if self.u(1) > 0 {
            Some(self.v())
        } else {
            None
        }
    }
    fn texture(&mut self) -> Option<Texture> {
        let width = self.u(4096);
        if width == 0 {
            return None;
        }
        let height = self.u(4096);
        assert!(height > 0);
        Some(Texture {
            width,
            height,
            rgba: self.bytes(width * height * 4).to_vec(),
        })
    }
    fn vertex(&mut self) -> (V, V, V) {
        (self.v(), self.v(), V(self.f(), self.f(), 0.))
    }
    fn scene(&mut self) -> Scene {
        let sky = self.v();
        let horizon = self.v();
        let bg = self.opt();
        let floor = if self.u(1) != 0 {
            Some((self.f(), self.v()))
        } else {
            None
        };
        let indirect = self.u(1) > 0;
        let transparent = self.u(1) > 0;
        let ew = self.u(4096);
        let eh = self.u(2048);
        assert!(ew * eh <= 2097152);
        let env: Vec<V> = (0..ew * eh).map(|_| self.v()).collect();
        let lights = (0..self.u(12))
            .map(|_| {
                let center = self.v();
                let u = self.v();
                let v = self.v();
                let color = self.v();
                let area = u.cross(v).mag() * 4.;
                assert!(area > 1e-12);
                Light {
                    center,
                    u,
                    v,
                    color,
                    area,
                }
            })
            .collect();
        let count = self.u(8193);
        assert!(count > 0);
        let mats = (0..count)
            .map(|_| Mat {
                base: self.v(),
                emit: self.v(),
                metallic: self.f(),
                rough: self.f(),
                trans: self.f(),
                ior: self.f(),
                coat: self.f(),
                gloss: self.f(),
                aniso: self.f(),
                rotation: self.f(),
                repeat: self.v(),
                bump: self.f(),
                absorption: self.v(),
                color: self.texture(),
                orm: self.texture(),
                normal: self.texture(),
            })
            .collect();
        let len = self.u(800000);
        assert!(len > 0 && self.0.len() == len * 100);
        let mut tris = Vec::with_capacity(len);
        for _ in 0..len {
            let mat = self.u(count - 1);
            let (p, n0, uv0) = self.vertex();
            let (y, n1, uv1) = self.vertex();
            let (z, n2, uv2) = self.vertex();
            let a = y - p;
            let b = z - p;
            if a.cross(b).mag() > 1e-14 {
                tris.push(Tri {
                    p,
                    a,
                    b,
                    mat,
                    n0,
                    n1,
                    n2,
                    uv0,
                    uv1,
                    uv2,
                })
            }
        }
        if tris.is_empty() {
            eprintln!("no nondegenerate triangles");
            std::process::exit(4)
        }
        let lut = std::array::from_fn(|i| {
            let x = i as f32 / 255.;
            if x <= 0.04045 {
                x / 12.92
            } else {
                ((x + 0.055) / 1.055).powf(2.4)
            }
        });
        Scene {
            bvh: Bvh::new(tris),
            mats,
            lights,
            sky,
            horizon,
            bg,
            floor,
            env_mips: if ew > 0 && eh > 0 {
                build_env_mips(&env, ew, eh)
            } else {
                vec![]
            },
            env,
            ew,
            eh,
            env_intensity: 1.,
            fog_density: 0.,
            fog_color: ZERO,
            fog_falloff: 0.,
            ao_samples: 1,
            lut,
            indirect,
            transparent,
        }
    }
}

// Outlier-resistant screen filter guided by centre-ray surface id, normal and depth.
// Avoid blending small engravings, background edges and cutouts across boundaries.
#[derive(Clone, Copy)]
struct Guide {
    mat: usize,
    n: V,
    z: f32,
}
fn guide(scene: &Scene, ray: Ray) -> Guide {
    let h = scene.bvh.visit(ray, 1e8, false);
    if h.index == usize::MAX {
        return Guide {
            mat: h.index,
            n: V(0., 1., 0.),
            z: 0.,
        };
    }
    let tri = &scene.bvh.tris[h.index];
    let mut n = (tri.n0 * (1. - h.u - h.v) + tri.n1 * h.u + tri.n2 * h.v).unit();
    if n.mag() < 0.5 {
        n = tri.a.cross(tri.b).unit()
    }
    Guide {
        mat: tri.mat,
        n,
        z: h.t,
    }
}
fn denoise(dst: &mut [[f32; 4]], guide: &[Guide], w: usize, h: usize) {
    let src = dst.to_vec();
    for y in 0..h {
        for x in 0..w {
            let i = y * w + x;
            let c = src[i];
            if c[3] < 0.9999 {
                continue;
            }
            let g = guide[i];
            let mut weight = 0.;
            let mut sum = ZERO;
            let color = V(c[0], c[1], c[2]);
            for v in y.saturating_sub(2)..h.min(y + 3) {
                for u in x.saturating_sub(2)..w.min(x + 3) {
                    let j = v * w + u;
                    let ob = guide[j];
                    if ob.mat != g.mat
                        || g.n.dot(ob.n) < 0.93
                        || (g.z - ob.z).abs() > 0.08
                        || src[j][3] < 0.9999
                    {
                        continue;
                    }
                    let q = V(src[j][0], src[j][1], src[j][2]);
                    let diff = color - q;
                    let d = (x.abs_diff(u).pow(2) + y.abs_diff(v).pow(2)) as f32;
                    let lum = 0.06 + color.high() * 0.45;
                    let r = diff.dot(diff) / (lum * lum);
                    let wt = 1. / ((1. + 0.45 * d) * (1. + r * r));
                    weight += wt;
                    sum = sum + q * wt;
                }
            }
            if weight > 0. {
                let a = sum / weight;
                dst[i] = [a.0, a.1, a.2, c[3]]
            }
        }
    }
}

// The local controller is optional and trusted. No path is read from the
// wire. Reparse points and symlink directories are not accepted as leases.
fn regular_dir(d: &std::path::Path) -> bool {
    let Ok(meta) = d.symlink_metadata() else {
        return false;
    };
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return false;
        }
    }
    meta.is_dir() && !meta.is_symlink()
}
fn controller() -> Option<std::path::PathBuf> {
    let id = std::env::var("VELTRIS_RAY_STOP_ID").ok()?;
    if id.is_empty() {
        return None;
    }
    assert!(
        id.len() == 32
            && id
                .bytes()
                .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
    );
    let root = std::path::Path::new(".veltris");
    let dir = root.join(format!("ray-stop-{}", id));
    assert!(regular_dir(root) && regular_dir(&dir));
    Some(dir)
}
fn stopped(path: &std::path::Path, completed: usize) {
    if !regular_dir(path) || path.join("stop").try_exists().unwrap_or(true) {
        eprintln!("cancelled after {} samples", completed);
        std::process::exit(5)
    }
}
fn main() {
    let control = controller();
    let mut last_poll = Instant::now();
    let mut signalled = false;
    let start = Instant::now();
    let mut bytes = Vec::new();
    std::io::stdin()
        .lock()
        .take(192 * 1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .unwrap();
    assert!(bytes.len() <= 192 * 1024 * 1024);
    let mut src = Input(&bytes);
    if bytes.len() < 4 || src.bytes(4) != b"R4.3" {
        eprintln!("renderer protocol mismatch: rebuild with cargo build --locked --release --manifest-path render04/Cargo.toml");
        std::process::exit(3)
    }
    let w = src.u(4096);
    let h = src.u(4096);
    assert!(w * h > 0 && w * h <= 4194304);
    let first = src.u(256);
    let spp = src.u(256);
    assert!(spp > 0 && first + spp <= 256);
    let depth = src.u(6) as u32;
    let seed = src.u(u32::MAX as usize) as u32;
    let timeout = src.u(600000) as u128;
    let adaptive = src.f();
    let origin = src.v();
    let right = src.v();
    let up = src.v();
    let forward = src.v();
    let ortho = src.u(1) > 0;
    let aperture = src.f();
    let focus = src.f();
    let filter = src.u(1) > 0;
    // R4.3 additions: fog, AO samples, environment intensity.
    let fog_density = src.f();
    assert!((0. ..=4.).contains(&fog_density));
    let fog_color = src.v();
    let fog_falloff = src.f();
    assert!((0. ..=8.).contains(&fog_falloff));
    let ao_samples = src.u(16);
    assert!(ao_samples >= 1);
    let env_intensity = src.f();
    assert!((0. ..=16.).contains(&env_intensity));
    let mut scene = src.scene();
    scene.fog_density = fog_density;
    scene.fog_color = fog_color;
    scene.fog_falloff = fog_falloff;
    scene.ao_samples = ao_samples as u32;
    scene.env_intensity = env_intensity;
    drop(bytes);
    let setup = start.elapsed();
    let nx = right.unit();
    let ny = up.unit();
    let mut guides = Vec::with_capacity(if filter { w * h } else { 0 });
    if filter {
        guides.resize(
            w * h,
            Guide {
                mat: 0,
                n: ZERO,
                z: 0.,
            },
        )
    }
    let mut pixels = vec![[0f32; 4]; w * h];
    let mut total = 0usize;
    let trace_start = Instant::now();
    for ty in (0..h).step_by(16) {
        for tx in (0..w).step_by(16) {
            for y in ty..h.min(ty + 16) {
                if start.elapsed().as_millis() >= timeout {
                    eprintln!("ray budget reached; no complete frame");
                    std::process::exit(2)
                }
                if let Some(ref dir) = control {
                    if total > 0 && !signalled {
                        let active = dir.join("active");
                        if !active.exists() {
                            std::fs::OpenOptions::new()
                                .write(true)
                                .create_new(true)
                                .open(active)
                                .expect("mark progress");
                        }
                        signalled = true;
                    }
                    if last_poll.elapsed().as_millis() >= 8 {
                        stopped(dir, total);
                        last_poll = Instant::now();
                    }
                }
                for x in tx..w.min(tx + 16) {
                    let idx = y * w + x;
                    if filter {
                        let xy = right * (2. * (x as f32 + 0.5) / w as f32 - 1.)
                            + up * (1. - 2. * (y as f32 + 0.5) / h as f32);
                        let ray = if ortho {
                            Ray {
                                o: origin + xy,
                                d: forward.unit(),
                            }
                        } else {
                            Ray {
                                o: origin,
                                d: (forward + xy).unit(),
                            }
                        };
                        guides[idx] = guide(&scene, ray);
                    }
                    let scramble = (idx as u32).wrapping_mul(0x9e3779b9).wrapping_add(seed);
                    let mut rot = Rng(scramble);
                    let jx = rot.rand();
                    let jy = rot.rand();
                    let mut sum = ZERO;
                    let mut alpha = 0.;
                    let mut count = 0.;
                    let mut mean = [0f32; 4];
                    let mut var = [0f32; 4];
                    for s in first..first + spp {
                        let mut rng = Rng(scramble ^ (s as u32).wrapping_mul(0x6d2b79f5));
                        let dx = (jx + 0.7548777 * s as f32).fract();
                        let dy = (jy + 0.5698403 * s as f32).fract();
                        let xy = right * (2. * (x as f32 + dx) / w as f32 - 1.)
                            + up * (1. - 2. * (y as f32 + dy) / h as f32);
                        let ray = if ortho {
                            Ray {
                                o: origin + xy,
                                d: forward.unit(),
                            }
                        } else if aperture > 0. {
                            let (u, v) = rng.disk();
                            let shift = (nx * u + ny * v) * aperture;
                            Ray {
                                o: origin + shift,
                                d: ((forward + xy) * focus - shift).unit(),
                            }
                        } else {
                            Ray {
                                o: origin,
                                d: (forward + xy).unit(),
                            }
                        };
                        let (sample, opacity) =
                            scene.trace(ray, &mut rng, depth, true, scene.indirect);
                        sum = sum + sample;
                        alpha += opacity;
                        count += 1.;
                        if adaptive > 0. {
                            // Red, blue or changing coverage can be noisy even
                            // when green is constant. All channels must converge.
                            let mut converged = count >= 6.;
                            for (k, v) in [sample.0, sample.1, sample.2, opacity]
                                .into_iter()
                                .enumerate()
                            {
                                let delta = v - mean[k];
                                mean[k] += delta / count;
                                var[k] += delta * (v - mean[k]);
                                let limit = adaptive
                                    * adaptive
                                    * (mean[k] + 0.01).powi(2)
                                    * count
                                    * (count - 1.);
                                converged &= var[k] < limit;
                            }
                            if converged {
                                break;
                            }
                        }
                    }
                    total += count as usize;
                    let c = sum / count;
                    assert!(c.0.is_finite() && c.1.is_finite() && c.2.is_finite());
                    pixels[idx] = [c.0.max(0.), c.1.max(0.), c.2.max(0.), alpha / count];
                }
            }
        }
    }
    let trace = trace_start.elapsed();
    let denoise_start = Instant::now();
    if filter {
        denoise(&mut pixels, &guides, w, h)
    }
    if let Some(ref dir) = control {
        stopped(dir, total);
    }
    let post = denoise_start.elapsed();
    let transfer_start = Instant::now();
    let mut out = std::io::BufWriter::new(std::io::stdout().lock());
    for p in &pixels {
        for v in p {
            out.write_all(&v.to_le_bytes()).unwrap()
        }
    }
    out.flush().unwrap();
    eprintln!(
        "{} {} {} {} {} {} {} {} {} {} {}",
        setup.as_micros(),
        start.elapsed().as_micros(),
        scene.bvh.nodes(),
        scene.bvh.size(),
        total,
        trace.as_micros(),
        post.as_micros(),
        transfer_start.elapsed().as_micros(),
        scene.bvh.visits.get(),
        scene.bvh.boxes.get(),
        scene.bvh.primitives.get()
    );
}
