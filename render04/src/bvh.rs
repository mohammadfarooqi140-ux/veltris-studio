//! No dependencies, no GPU. Derived acceleration structures only; canonical data stays in the native project.
use std::ops::{Add, Div, Mul, Neg, Sub};
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct V(pub f32, pub f32, pub f32);
pub const ZERO: V = V(0., 0., 0.);
pub const ONE: V = V(1., 1., 1.);
impl Add for V {
    type Output = Self;
    fn add(self, b: Self) -> Self {
        V(self.0 + b.0, self.1 + b.1, self.2 + b.2)
    }
}
impl Sub for V {
    type Output = Self;
    fn sub(self, b: Self) -> Self {
        V(self.0 - b.0, self.1 - b.1, self.2 - b.2)
    }
}
impl Neg for V {
    type Output = Self;
    fn neg(self) -> Self {
        V(-self.0, -self.1, -self.2)
    }
}
impl Mul for V {
    type Output = Self;
    fn mul(self, b: Self) -> Self {
        V(self.0 * b.0, self.1 * b.1, self.2 * b.2)
    }
}
impl Mul<f32> for V {
    type Output = Self;
    fn mul(self, b: f32) -> Self {
        V(self.0 * b, self.1 * b, self.2 * b)
    }
}
impl Div<f32> for V {
    type Output = Self;
    fn div(self, b: f32) -> Self {
        self * (1. / b)
    }
}
impl V {
    pub fn dot(self, b: Self) -> f32 {
        self.0 * b.0 + self.1 * b.1 + self.2 * b.2
    }
    pub fn cross(self, b: Self) -> Self {
        V(
            self.1 * b.2 - self.2 * b.1,
            self.2 * b.0 - self.0 * b.2,
            self.0 * b.1 - self.1 * b.0,
        )
    }
    pub fn mag(self) -> f32 {
        self.dot(self).sqrt()
    }
    pub fn unit(self) -> Self {
        self / self.mag().max(1.0e-20)
    }
    pub fn axis(self, k: usize) -> f32 {
        match k {
            0 => self.0,
            1 => self.1,
            _ => self.2,
        }
    }
    pub fn min(self, b: Self) -> Self {
        V(self.0.min(b.0), self.1.min(b.1), self.2.min(b.2))
    }
    pub fn max(self, b: Self) -> Self {
        V(self.0.max(b.0), self.1.max(b.1), self.2.max(b.2))
    }
    pub fn high(self) -> f32 {
        self.0.max(self.1).max(self.2)
    }
    pub fn low(self) -> f32 {
        self.0.min(self.1).min(self.2)
    }
    pub fn mix(self, b: Self, f: f32) -> Self {
        self + (b - self) * f
    }
    pub fn perpendicular(self) -> Self {
        self.cross(if self.1.abs() < 0.9 {
            V(0., 1., 0.)
        } else {
            V(1., 0., 0.)
        })
        .unit()
    }
}
#[derive(Clone, Copy, Debug, Default)]
pub struct Tri {
    pub p: V,
    pub a: V,
    pub b: V,
    pub mat: usize,
    pub uv0: V,
    pub uv1: V,
    pub uv2: V,
    pub n0: V,
    pub n1: V,
    pub n2: V,
}
#[derive(Clone, Copy)]
struct Node {
    lo: V,
    hi: V,
    start: usize,
    end: usize,
    split: usize,
    right: usize,
}
#[derive(Clone, Copy)]
pub struct Hit {
    pub t: f32,
    pub u: f32,
    pub v: f32,
    pub index: usize,
}
#[derive(Clone, Copy)]
pub struct Ray {
    pub o: V,
    pub d: V,
}
// Binned surface-area heuristic. The median mode is built only by the
// regression harness to isolate effects of hierarchy changes on the SAME rays.
#[derive(Clone, Copy)]
struct Bin {
    lo: V,
    hi: V,
    n: usize,
}
impl Bin {
    const EMPTY: Self = Self {
        lo: V(1e30, 1e30, 1e30),
        hi: V(-1e30, -1e30, -1e30),
        n: 0,
    };
    fn include(&mut self, x: Self) {
        self.lo = self.lo.min(x.lo);
        self.hi = self.hi.max(x.hi);
        self.n += x.n;
    }
    fn area(self) -> f32 {
        let V(x, y, z) = self.hi - self.lo;
        x * y + x * z + y * z
    }
}
fn center(t: &Tri) -> V {
    t.p * 3. + t.a + t.b
}
fn partition(ts: &mut [Tri], split: usize, depth: u32) -> (usize, usize) {
    let middle = ts.len() / 2;
    if !cfg!(feature = "median-reference") && ts.len() >= 12 && depth < 28 {
        const N: usize = 12;
        let mut bins = [[Bin::EMPTY; N]; 3];
        let mut cmin = Bin::EMPTY.lo;
        let mut cmax = Bin::EMPTY.hi;
        for t in ts.iter() {
            let c = center(t);
            cmin = cmin.min(c);
            cmax = cmax.max(c);
        }
        let span = cmax - cmin;
        let bin = |axis: usize, c: V| {
            let scale = N as f32 / span.axis(axis).max(1.0e-20);
            (((c.axis(axis) - cmin.axis(axis)) * scale) as usize).min(N - 1)
        };
        for t in ts.iter() {
            let c = center(t);
            let q = t.p + t.a;
            let r = t.p + t.b;
            let bounds = Bin {
                lo: t.p.min(q).min(r),
                hi: t.p.max(q).max(r),
                n: 1,
            };
            for (k, row) in bins.iter_mut().enumerate() {
                row[bin(k, c)].include(bounds)
            }
        }
        let mut best = f32::INFINITY;
        let mut choice = None;
        for (k, row) in bins.iter().enumerate() {
            let mut right = Bin::EMPTY;
            let mut cost = [0.; N];
            for i in (1..N).rev() {
                right.include(row[i]);
                cost[i] = right.area() * right.n as f32;
            }
            let mut left = Bin::EMPTY;
            for i in 1..N {
                left.include(row[i - 1]);
                if left.n == 0 || left.n == ts.len() {
                    continue;
                }
                let score = left.area() * left.n as f32 + cost[i];
                if score < best {
                    best = score;
                    choice = Some((k, i));
                }
            }
        }
        if let Some((k, i)) = choice {
            let mut left = 0;
            for j in 0..ts.len() {
                if bin(k, center(&ts[j])) < i {
                    ts.swap(left, j);
                    left += 1;
                }
            }
            if left > 0 && left < ts.len() {
                return (k, left);
            }
        }
    }
    // Tied centroids, tiny clusters and pathologically lop-sided SAH cuts
    // switch to equal counts. 800k triangles / leaf size 5: at most 18 more
    // internal levels after depth 28, safely below visit()'s 48-entry stack.
    let key = |t: &Tri| center(t).axis(split);
    ts.select_nth_unstable_by(middle, |a, b| key(a).total_cmp(&key(b)));
    (split, middle)
}
pub struct Bvh {
    // One local CPU lane. Counts actual visits, not theoretical rays per pixel.
    pub visits: std::cell::Cell<u64>,
    pub boxes: std::cell::Cell<u64>,
    pub primitives: std::cell::Cell<u64>,
    pub tris: Vec<Tri>,
    nodes: Vec<Node>,
}
impl Bvh {
    pub fn new(mut tris: Vec<Tri>) -> Self {
        fn rec(ts: &mut [Tri], nodes: &mut Vec<Node>, start: usize, depth: u32) -> usize {
            let mut lo = ONE * 1e30;
            let mut hi = -lo;
            for t in ts.iter() {
                lo = lo.min(t.p).min(t.p + t.a).min(t.p + t.b);
                hi = hi.max(t.p).max(t.p + t.a).max(t.p + t.b)
            }
            let span = hi - lo;
            let split = if span.0 >= span.1 && span.0 >= span.2 {
                0
            } else if span.1 > span.2 {
                1
            } else {
                2
            };
            let idx = nodes.len();
            nodes.push(Node {
                lo: lo - ONE * 1e-6,
                hi: hi + ONE * 1e-6,
                start,
                end: start + ts.len(),
                split,
                right: 0,
            });
            if ts.len() > 5 {
                let (axis, mid) = partition(ts, split, depth);
                nodes[idx].split = axis;
                let (l, r) = ts.split_at_mut(mid);
                rec(l, nodes, start, depth + 1);
                nodes[idx].right = rec(r, nodes, start + mid, depth + 1);
            }
            idx
        }
        let mut nodes = Vec::with_capacity(tris.len().max(1));
        rec(&mut tris, &mut nodes, 0, 0);
        Self {
            tris,
            nodes,
            visits: 0.into(),
            boxes: 0.into(),
            primitives: 0.into(),
        }
    }
    pub fn size(&self) -> usize {
        self.tris.capacity() * std::mem::size_of::<Tri>()
            + self.nodes.capacity() * std::mem::size_of::<Node>()
    }
    pub fn nodes(&self) -> usize {
        self.nodes.len()
    }
    #[inline(never)]
    pub fn visit(&self, ray: Ray, max_t: f32, any: bool) -> Hit {
        let mut h = Hit {
            t: max_t,
            u: 0.,
            v: 0.,
            index: usize::MAX,
        };
        let inv = |a: f32| {
            if a.abs() < 1e-20 {
                1e20f32.copysign(a)
            } else {
                1. / a
            }
        };
        let id = V(inv(ray.d.0), inv(ray.d.1), inv(ray.d.2));
        let mut stack = [0usize; 48];
        let mut len = 1;
        let mut boxes = 0u64;
        let mut primitives = 0u64;
        'search: while len > 0 {
            boxes += 1;
            len -= 1;
            let k = stack[len];
            let node = &self.nodes[k];
            let a = (node.lo - ray.o) * id;
            let b = (node.hi - ray.o) * id;
            let tmin = a.min(b).high();
            let tmax = a.max(b).low();
            if tmin > h.t || tmax < 0. || tmin > tmax {
                continue;
            }
            if node.right != 0 {
                let forward = ray.d.axis(node.split) >= 0.;
                stack[len] = if forward { node.right } else { k + 1 };
                stack[len + 1] = if forward { k + 1 } else { node.right };
                len += 2;
                continue;
            }
            for i in node.start..node.end {
                primitives += 1;
                let tri = &self.tris[i];
                let p = ray.d.cross(tri.b);
                let det = tri.a.dot(p);
                if det.abs() < 1e-14 {
                    continue;
                }
                let s = ray.o - tri.p;
                let u = s.dot(p) / det;
                if u < -1e-6 || u > 1.000001 {
                    continue;
                }
                let q = s.cross(tri.a);
                let v = ray.d.dot(q) / det;
                if v < -1e-6 || u + v > 1.000001 {
                    continue;
                }
                let t = tri.b.dot(q) / det;
                if t > 1e-6 && t < h.t {
                    h = Hit { t, u, v, index: i };
                    if any {
                        break 'search;
                    }
                }
            }
        }
        self.visits.set(self.visits.get() + 1);
        self.boxes.set(self.boxes.get() + boxes);
        self.primitives.set(self.primitives.get() + primitives);
        h
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parallel_and_both_sides() {
        let scene = Bvh::new(
            (0..57)
                .map(|i| Tri {
                    p: V(0., 0., i as f32),
                    a: V(1., 0., 0.),
                    b: V(0., 1., 0.),
                    ..Default::default()
                })
                .collect(),
        );
        for (z, dir, t) in [(-2., 1., 2.), (60., -1., 4.)] {
            let ray = Ray {
                o: V(0.2, 0.3, z),
                d: V(0., 0., dir),
            };
            let h = scene.visit(ray, 1e6, false);
            assert_eq!(h.t, t);
            assert!((h.u - 0.2).abs() < 0.0001);
            assert_eq!(scene.visit(ray, t - 0.1, true).index, usize::MAX);
        }
        assert_eq!(
            scene
                .visit(
                    Ray {
                        o: V(0.8, 0.8, -1.),
                        d: V(0., 0., 1.)
                    },
                    1e6,
                    false
                )
                .index,
            usize::MAX
        );
    }

    #[test]
    fn closest_matches_brute_force_and_early_blocker() {
        let mut v: u32 = 135;
        let mut r = || {
            v = v.wrapping_mul(1664525).wrapping_add(1013904223);
            v as f32 / u32::MAX as f32
        };
        let scene = Bvh::new(
            (0..701)
                .map(|j| Tri {
                    p: V(r(), r(), r()),
                    a: V(0.02 + r() * 0.3, 0., 0.),
                    b: V(0., 0.02 + r() * 0.3, 0.),
                    mat: j,
                    ..Default::default()
                })
                .collect(),
        );
        for _ in 0..1000 {
            let x = r();
            let y = r();
            let ray = Ray {
                o: V(x, y, 2.),
                d: V(0., 0., -1.),
            };
            let hit = scene.visit(ray, 99., false);
            let mut z = 99.0f32;
            for tri in &scene.tris {
                let u = (x - tri.p.0) / tri.a.0;
                let v = (y - tri.p.1) / tri.b.1;
                if u >= -1e-6 && v >= -1e-6 && u + v <= 1.000001 {
                    z = z.min(2. - tri.p.2)
                }
            }
            assert!((hit.t - z).abs() < 2e-5);
            let cutoff = 1. + r();
            assert_eq!(
                scene.visit(ray, cutoff, true).index != usize::MAX,
                z < cutoff
            );
        }
    }
    #[test]
    fn coincident_bounds_are_finite_and_bounded() {
        let scene = Bvh::new(vec![
            Tri {
                p: ZERO,
                a: V(1., 0., 0.),
                b: V(0., 1., 0.),
                ..Default::default()
            };
            8192
        ]);
        let h = scene.visit(
            Ray {
                o: V(0.1, 0.2, 1.),
                d: V(0., 0., -1.),
            },
            3.,
            false,
        );
        assert_eq!(h.t, 1.);
        assert!(scene.nodes() < 8192);
    }
}
