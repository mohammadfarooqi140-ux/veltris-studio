//! Linear lighting. Schlick Fresnel, anisotropic GGX local reflection, shadow rays,
//! weighted mirror/transmission continuation and optional single diffuse bounce.
use crate::bvh::*;
use std::f32::consts::PI;
pub struct Rng(pub u32);
impl Rng {
    pub fn rand(&mut self) -> f32 {
        self.0 = self.0.wrapping_mul(747796405).wrapping_add(2891336453);
        let w = ((self.0 >> ((self.0 >> 28) + 4)) ^ self.0).wrapping_mul(277803737);
        ((w ^ (w >> 22)) >> 8) as f32 / 16777216.
    }
    pub fn disk(&mut self) -> (f32, f32) {
        let r = self.rand().sqrt();
        let (s, c) = (self.rand() * 2. * PI).sin_cos();
        (r * c, r * s)
    }
}
pub struct Light {
    pub center: V,
    pub u: V,
    pub v: V,
    pub color: V,
    pub area: f32,
}
pub struct Texture {
    pub width: usize,
    pub height: usize,
    pub rgba: Vec<u8>,
}
impl Texture {
    fn sample(&self, uv: V, lut: Option<&[f32; 256]>) -> V {
        let w = self.width;
        let h = self.height;
        let x = uv.0.rem_euclid(1.) * w as f32 - 0.5;
        let y = uv.1.rem_euclid(1.) * h as f32 - 0.5;
        let a = (x.floor() as i32).rem_euclid(w as i32) as usize;
        let b = (y.floor() as i32).rem_euclid(h as i32) as usize;
        let dx = x - x.floor();
        let dy = y - y.floor();
        let at = |i: usize, j: usize| {
            let k = (j * w + i) * 4;
            let read = |c: usize| {
                if let Some(t) = lut {
                    t[self.rgba[k + c] as usize]
                } else {
                    self.rgba[k + c] as f32 / 255.
                }
            };
            V(read(0), read(1), read(2))
        };
        at(a, b)
            .mix(at((a + 1) % w, b), dx)
            .mix(at(a, (b + 1) % h).mix(at((a + 1) % w, (b + 1) % h), dx), dy)
    }
}
pub struct Mat {
    pub base: V,
    pub emit: V,
    pub metallic: f32,
    pub rough: f32,
    pub trans: f32,
    pub ior: f32,
    pub coat: f32,
    pub gloss: f32,
    pub aniso: f32,
    pub rotation: f32,
    pub repeat: V,
    pub bump: f32,
    pub absorption: V,
    pub color: Option<Texture>,
    pub orm: Option<Texture>,
    pub normal: Option<Texture>,
}
pub struct Scene {
    pub bvh: Bvh,
    pub mats: Vec<Mat>,
    pub lights: Vec<Light>,
    pub sky: V,
    pub horizon: V,
    pub bg: Option<V>,
    pub floor: Option<(f32, V)>,
    pub env: Vec<V>,
    pub ew: usize,
    pub eh: usize,
    pub lut: [f32; 256],
    pub indirect: bool,
    pub transparent: bool,
}
fn ggx(h: V, n: V, t: V, b: V, nv: f32, nl: f32, a: f32, r: f32) -> f32 {
    let q = (1. - 0.9 * a.abs()).sqrt();
    let rough = (r * r).max(0.006);
    let (x, y) = if a >= 0. {
        (rough / q, rough * q)
    } else {
        (rough * q, rough / q)
    };
    let f = (h.dot(t) / x).powi(2) + (h.dot(b) / y).powi(2) + n.dot(h).max(0.).powi(2);
    let d = 1. / (PI * x * y * f * f);
    let k = rough * 0.5;
    d / (4. * (nv * (1. - k) + k) * (nl * (1. - k) + k))
}
pub fn refract(d: V, n: V, eta: f32) -> Option<V> {
    let c = (-d).dot(n).clamp(0., 1.);
    let k = 1. - eta * eta * (1. - c * c);
    if k < 0. {
        None
    } else {
        Some((d * eta + n * (eta * c - k.sqrt())).unit())
    }
}
fn schlick(c: f32, f0: V) -> V {
    f0 + (ONE - f0) * (1. - c.clamp(0., 1.)).powi(5)
}
/// Unpolarized air / glass interface reflectance. eta = n_incident/n_exit.
/// Schlick alone misses the rapid rise in reflectance approaching total internal reflection.
fn dielectric(c: f32, eta: f32) -> f32 {
    if (eta - 1.).abs() < 1e-6 {
        return 0.;
    }
    let ci = c.clamp(0., 1.);
    let ct2 = 1. - eta * eta * (1. - ci * ci);
    if ct2 <= 0. {
        return 1.;
    }
    let ct = ct2.sqrt();
    let s = (eta * ci - ct) / (eta * ci + ct);
    let p = (ci - eta * ct) / (ci + eta * ct);
    0.5 * (s * s + p * p)
}

/// Visibility for an integrated rectangular highlight should probe its footprint,
/// not a random unrelated point on the entire softbox. Project the reflection
/// into the panel and sample around the nearest point, broadening with alpha.
/// Approximate, intentionally bounded to one occlusion query per emitter.
fn panel_sample(l: &Light, center: V, offset: V, random: V, radius: f32) -> V {
    let axis = |v: V| {
        let h2 = v.dot(v).max(1e-16);
        let x = (offset.dot(v) / h2).clamp(-1., 1.);
        let w = (radius / h2.sqrt()).clamp(0., 1.);
        v * (x * (1. - w) + (random.dot(v) / h2).clamp(-1., 1.) * w)
    };
    center + axis(l.u) + axis(l.v)
}

impl Scene {
    fn environment(&self, d: V) -> V {
        if self.env.is_empty() {
            return self.horizon.mix(self.sky, 0.5 + 0.5 * d.1);
        }
        let x = (d.2.atan2(d.0) / (2. * PI) + 0.5) * (self.ew as f32);
        let y = d.1.clamp(-1., 1.).acos() / PI * (self.eh as f32);
        self.env[(y as usize).min(self.eh - 1) * self.ew + x as usize % self.ew]
    }
    fn irradiance(&self, n: V) -> V {
        self.horizon.mix(self.sky, 0.5 + n.1 / 3.) // hemispheric env fit prepared by caller
    }
    fn visible(&self, ray: Ray, t: f32) -> f32 {
        let v = self.bvh.visit(ray, t, true);
        if v.index == usize::MAX {
            return 1.;
        }
        let a = &self.mats[self.bvh.tris[v.index].mat];
        if a.trans < 0.02 {
            return 0.;
        }
        let mut start = ray.o;
        let mut dist = t;
        let mut factor = 1.;
        for _ in 0..8 {
            let v = self.bvh.visit(Ray { o: start, d: ray.d }, dist, false);
            if v.index == usize::MAX {
                return factor;
            }
            factor *= self.mats[self.bvh.tris[v.index].mat].trans * 0.96;
            if factor < 0.001 {
                return 0.;
            }
            start = start + ray.d * (v.t + 8e-6);
            dist -= v.t + 8e-6;
        }
        0.
    }
    pub fn trace(&self, ray: Ray, rng: &mut Rng, left: u32, primary: bool, gi: bool) -> (V, f32) {
        let d = ray.d;
        let view = -d;
        let mut limit = 1e12;
        let mut plane = None;
        if let Some((y, c)) = self.floor {
            if d.1 < -1e-7 && (!primary || !self.transparent) {
                let t = (y - ray.o.1) / d.1;
                if t > 0. {
                    limit = t;
                    plane = Some(c)
                }
            }
        }
        let h = self.bvh.visit(ray, limit, false);
        if h.index == usize::MAX && plane.is_none() {
            return if primary && self.transparent {
                (ZERO, 0.)
            } else if primary {
                (self.bg.unwrap_or_else(|| self.environment(d)), 1.)
            } else {
                (self.environment(d), 1.)
            };
        }
        let pos = ray.o + d * h.t;
        let ground = h.index == usize::MAX;
        let mut n = V(0., 1., 0.);
        let mut gn = n;
        let mut t = V(1., 0., 0.);
        let mut b = V(0., 0., 1.);
        let mut base = plane.unwrap_or(ZERO);
        let mut rough = 0.9;
        let mut metal = 0.;
        let mut occlusion = 1.;
        let mut ior: f32 = 1.5;
        let mut emit = ZERO;
        let mut trans = 0.;
        let mut coat = 0.;
        let mut gloss = 0.1;
        let mut aniso = 0.;
        let mut inside = false;
        let mut absorb = ZERO;
        if !ground {
            let z = &self.bvh.tris[h.index];
            let m = &self.mats[z.mat];
            let w = 1. - h.u - h.v;
            let normal = z.a.cross(z.b).unit();
            inside = normal.dot(d) > 0.;
            gn = if inside { -normal } else { normal };
            n = (z.n0 * w + z.n1 * h.u + z.n2 * h.v).unit();
            if n.dot(gn) < 0. {
                n = -n
            }
            if n.dot(view) <= 0. || n.dot(gn) < 0.1 {
                n = gn
            }
            let uv = (z.uv0 * w + z.uv1 * h.u + z.uv2 * h.v) * m.repeat;
            base = m
                .color
                .as_ref()
                .map_or(m.base, |x| x.sample(uv, Some(&self.lut)) * m.base);
            rough = m.rough;
            metal = m.metallic;
            if let Some(x) = &m.orm {
                let p = x.sample(uv, None);
                occlusion = p.0;
                rough = p.1;
                metal = p.2
            }
            let du = z.uv1 - z.uv0;
            let dv = z.uv2 - z.uv0;
            let det = du.0 * dv.1 - du.1 * dv.0;
            let tangent = (z.a * dv.1 - z.b * du.1) * det.signum();
            t = (tangent - n * n.dot(tangent)).unit();
            if t.dot(t) < 0.5 || det.abs() < 1e-10 {
                t = n.perpendicular()
            }
            b = n.cross(t) * (if det < 0. { -1. } else { 1. }) * (if inside { -1. } else { 1. });
            if let Some(x) = &m.normal {
                let q = x.sample(uv, None) * 2. - ONE;
                let corrected = (n * q.2 + (t * q.0 - b * q.1) * m.bump).unit();
                if corrected.dot(gn) > 0.1 && corrected.dot(view) > 0. {
                    n = corrected
                }
                t = (t - n * n.dot(t)).unit();
                b = n.cross(t);
            }
            ior = m.ior;
            emit = m.emit;
            trans = m.trans;
            coat = m.coat;
            gloss = m.gloss;
            aniso = m.aniso;
            absorb = m.absorption;
            if aniso != 0. {
                let (c, s) = (m.rotation.cos(), m.rotation.sin());
                t = t * c + b * s;
                b = n.cross(t)
            }
        }
        let nv = n.dot(view).max(1e-5);
        let f0 = (ONE * ((ior - 1.) / (ior + 1.)).powi(2)).mix(base, metal);
        let eta = if inside { ior } else { 1. / ior };
        let spec = if trans > 0. && metal < 1e-4 {
            ONE * dielectric(nv, eta)
        } else {
            schlick(nv, f0)
        };
        let diff = base * (1. - metal) * (1. - trans) * (ONE - spec);
        let offset = pos + gn * 1.2e-5;
        let mut color = emit;
        for l in &self.lights {
            // Centre quadrature for the diffuse term, rectangular silhouette approximation
            // for concentrated lobes and Monte Carlo visibility for finite-emitter penumbrae.
            let center = l.center - pos;
            let ln = l.u.cross(l.v).unit();
            // A closed dielectric rear face sees no unoccluded studio panel
            // from inside. The recursive reflected/transmitted ray carries it.
            if inside && trans >= 1. {
                continue;
            }
            let delta = l.u * (2. * rng.rand() - 1.) + l.v * (2. * rng.rand() - 1.);
            let mut hit = center + delta;
            let dist = center.mag().max(1e-6);
            let wi = center / dist;
            let nl = n.dot(wi).max(0.);
            let refl = d + n * (2. * nv);
            let cos = ln.dot(refl);
            let plane = ln.dot(center) / cos;
            let mut integral = ZERO;
            if nl > 0. && gn.dot(wi) > 0. {
                let hv = (wi + view).unit();
                let vh = hv.dot(view);
                let omega = (l.area * wi.dot(ln).abs() / (dist * dist)).min(PI);
                let rough_eff = (rough.powi(4) + omega / (4. * PI)).powf(0.25);
                let specular = schlick(vh, f0) * ggx(hv, n, t, b, nv, nl, aniso, rough_eff);
                let diffuse = diff * (1. / PI);
                let k = ((rough - 0.15) / 0.30).clamp(0., 1.);
                integral = (diffuse + specular * k) * (nl * omega);
            }
            if (rough < 0.45 || coat > 0.) && plane > 0. && cos.abs() > 1e-6 && refl.dot(gn) > 0. {
                let shift = refl * plane - center;
                if metal > 0.5 || trans > 0.8 {
                    hit = panel_sample(l, center, shift, delta, rough * rough * plane);
                }
                let panel = |radius: f32, anis: f32| {
                    let q = radius * radius * plane;
                    let edge = |v: V, r: f32| {
                        let h = v.mag();
                        let x = shift.dot(v) / h;
                        let soft = (q * r).max(0.002);
                        0.5 * (((x + h) / soft).atan() - ((x - h) / soft).atan()) / (0.5 * PI)
                    };
                    edge(l.u, 1. + anis * 0.8) * edge(l.v, 1. - anis * 0.8)
                };
                let k = ((0.45 - rough) / 0.30).clamp(0., 1.);
                integral = integral + spec * (panel(rough, aniso) * k);
                if coat > 0. {
                    let fc = schlick(nv, ONE * 0.04) * coat;
                    integral = integral * (ONE - fc) + fc * panel(gloss, 0.);
                }
            }
            if integral.high() > 1e-6 && hit.dot(gn) > 0. {
                let limit = hit.mag().max(1e-6);
                let vis = self.visible(
                    Ray {
                        o: offset,
                        d: hit / limit,
                    },
                    limit,
                );
                let surface = if inside { 1. - trans } else { 1. };
                color = color + (integral * l.color * (vis * surface)).min(ONE * 24.);
            }
        }
        if diff.high() > 0.001 {
            let (x, y) = rng.disk();
            let z = (1. - x * x - y * y).max(0.).sqrt();
            let d = (t * x + b * y + n * z).unit();
            let r = Ray { o: offset, d };
            let ambient = if gi && left > 0 {
                self.trace(r, rng, left - 1, false, false).0
            } else if primary {
                let h = self.bvh.visit(r, 0.50, false);
                let ao = if h.index == usize::MAX {
                    1.
                } else {
                    0.20 + 0.80 * (h.t * 2.).sqrt()
                };
                self.irradiance(n) * ao
            } else {
                self.irradiance(n) * 0.75
            };
            color = color + diff * ambient * occlusion;
        }
        if !ground {
            let mut reflection = d + n * (2. * nv);
            let mut transmitted = None;
            let mut f = spec;
            if trans > 0. {
                transmitted = refract(d, n, eta);
                if transmitted.is_none() {
                    f = ONE
                }
            }
            let a = rough * rough;
            if rough > 0.05 {
                let (x, y) = rng.disk();
                let perturbed =
                    (reflection + t * (x * a * (1. + aniso)) + b * (y * a * (1. - aniso))).unit();
                if perturbed.dot(gn) > 0. {
                    reflection = perturbed
                }
            }
            if reflection.dot(gn) <= 0. {
                reflection = d - gn * (2. * gn.dot(d))
            }
            let r = Ray {
                o: offset,
                d: reflection,
            };
            let refl = if left > 0
                && (primary || metal > 0.25 || trans > 0. || coat > 0.)
                && f.high() > 0.015
            {
                self.trace(r, rng, left - 1, false, false).0
            } else {
                self.environment(reflection)
            };
            color = color + refl * f * (1. - 0.55 * a);
            if let Some(dir) = transmitted {
                let tr = if left > 0 {
                    self.trace(
                        Ray {
                            o: pos - gn * 1.2e-5,
                            d: dir,
                        },
                        rng,
                        left - 1,
                        false,
                        false,
                    )
                    .0
                } else {
                    self.environment(dir)
                };
                color = color + tr * (ONE - f) * trans;
            }
            if inside && trans > 0. {
                color = color
                    * V(
                        (-absorb.0 * h.t).exp(),
                        (-absorb.1 * h.t).exp(),
                        (-absorb.2 * h.t).exp(),
                    )
            }
        }
        if ground {
            let k = ((pos.mag() - 1.2) / 3.).clamp(0., 1.);
            color = color.mix(
                self.bg.unwrap_or_else(|| self.environment(d)),
                k * k * (3. - 2. * k),
            );
        }
        (color, 1.)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn panel_probe_tracks_gloss_and_broadens() {
        let c = V(0., 0., 3.);
        let light = Light {
            center: c,
            u: V(1., 0., 0.),
            v: V(0., 2., 0.),
            color: ONE,
            area: 8.,
        };
        let p = V(0.5, -4., 0.);
        assert_eq!(panel_sample(&light, c, p, ZERO, 0.), V(0.5, -2., 3.));
        assert_eq!(panel_sample(&light, c, p, ONE, 2.), V(1., 1., 3.));
    }
    #[test]
    fn critical_angle_from_inside() {
        assert!((dielectric(1., 1.5) - 0.04).abs() < 1e-6);
        assert_eq!(dielectric(0.74, 1.5), 1.);
        assert!(dielectric(0.75, 1.5) < 0.6);
        assert_eq!(dielectric(0., 1.), 0.);
        assert!((dielectric(0.5, 1. / 1.5) - 0.089187).abs() < 1e-5);
    }
    #[test]
    fn tir_and_fresnel() {
        let up = V(0., 1., 0.);
        assert_eq!(refract(-up, up, 1. / 1.5), Some(-up));
        assert!(refract(V(0.9, -0.1, 0.).unit(), up, 1.5).is_none());
        assert_eq!(schlick(1., ONE * 0.04), ONE * 0.04);
        assert_eq!(schlick(0., ONE * 0.04), ONE);
    }

    fn slab(metallic: f32, trans: f32, emitter_z: f32) -> Scene {
        let mat = |metallic, trans, emit| Mat {
            base: ONE,
            emit,
            metallic,
            rough: 0.,
            trans,
            ior: 1.5,
            coat: 0.,
            gloss: 0.,
            aniso: 0.,
            rotation: 0.,
            repeat: ONE,
            bump: 0.,
            absorption: ZERO,
            color: None,
            orm: None,
            normal: None,
        };
        let face = |z, mat| Tri {
            p: V(-2., -2., z),
            a: V(4., 0., 0.),
            b: V(2., 4., 0.),
            mat,
            ..Default::default()
        };
        Scene {
            bvh: Bvh::new(vec![face(0., 0), face(emitter_z, 1)]),
            mats: vec![mat(metallic, trans, ZERO), mat(0., 0., V(1., 0., 0.))],
            lights: vec![],
            sky: ZERO,
            horizon: ZERO,
            bg: None,
            floor: None,
            env: vec![],
            ew: 0,
            eh: 0,
            lut: [0.; 256],
            indirect: false,
            transparent: false,
        }
    }
    #[test]
    fn actual_geometry_reflected_and_transmitted() {
        // Facing -Z. Only the mirror ray can see the red emitter *behind* the camera.
        let camera = Ray {
            o: V(0., 0., 1.),
            d: V(0., 0., -1.),
        };
        let mirror = slab(1., 0., 2.);
        assert_eq!(mirror.trace(camera, &mut Rng(42), 0, true, false).0, ZERO);
        assert_eq!(
            mirror.trace(camera, &mut Rng(42), 1, true, false).0,
            V(1., 0., 0.)
        );
        // The emitter behind the pane contributes only along the transmission path.
        let glass = slab(0., 1., -1.);
        let out = glass.trace(camera, &mut Rng(42), 1, true, false).0;
        assert!((out.0 - 0.96).abs() < 0.0001 && out.1 == 0. && out.2 == 0.);
    }
    #[test]
    fn shadow_blocker_and_finite_light_distance() {
        let ray = Ray {
            o: V(0., 0., 1.),
            d: V(0., 0., -1.),
        };
        let block = slab(0., 0., -1.);
        assert_eq!(block.visible(ray, 0.99), 1.);
        assert_eq!(block.visible(ray, 1.01), 0.);
        let pane = slab(0., 0.5, -1.);
        assert!((pane.visible(ray, 1.5) - 0.48).abs() < 0.0001);
        assert_eq!(pane.visible(ray, 3.), 0.);
    }
    #[test]
    fn repeat_and_bilinear_sampling() {
        let map = Texture {
            width: 2,
            height: 1,
            rgba: vec![255, 0, 0, 255, 0, 255, 0, 255],
        };
        assert_eq!(map.sample(V(-0.75, 2., 0.), None), V(1., 0., 0.));
        assert_eq!(map.sample(V(0., 0., 0.), None), V(0.5, 0.5, 0.));
    }
}
