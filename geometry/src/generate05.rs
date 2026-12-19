//! Alpha.5 parametric generators: profile extrusion with ear-clipped caps
//! and holes, involute gears, and helical-thread bolts and nuts.
//!
//! Each generator is a pure function of its JSON parameters. The core
//! stores those parameters as the mesh generator record, so diameter,
//! pitch, tooth count and friends stay editable in the native scene via
//! `set_generator` instead of baking into anonymous triangles.
//!
//! Thread model: the threaded surface is a single helical height field
//! r(theta, y) with a trapezoidal ISO-metric-style profile (crest flat
//! P/8, root flat P/4, depth 0.541P), sampled on a theta/y grid and
//! wrapped seamlessly. It is a visual/mechanical-approximation thread,
//! not a tolerance-class certified fastener model.
use super::*;
use std::f64::consts::{PI, TAU};

type Pt = [f64; 2];

fn cross2(a: Pt, b: Pt, c: Pt) -> f64 {
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
}
fn area2(poly: &[Pt]) -> f64 {
    (0..poly.len())
        .map(|i| {
            let a = poly[i];
            let b = poly[(i + 1) % poly.len()];
            a[0] * b[1] - b[0] * a[1]
        })
        .sum::<f64>()
        / 2.
}
fn on_segment(a: Pt, b: Pt, p: Pt) -> bool {
    cross2(a, b, p).abs() <= 1e-12
        && p[0] >= a[0].min(b[0]) - 1e-12
        && p[0] <= a[0].max(b[0]) + 1e-12
        && p[1] >= a[1].min(b[1]) - 1e-12
        && p[1] <= a[1].max(b[1]) + 1e-12
}
/// Proper crossing or touching of segments ab and cd.
fn segments_touch(a: Pt, b: Pt, c: Pt, d: Pt) -> bool {
    let d1 = cross2(c, d, a);
    let d2 = cross2(c, d, b);
    let d3 = cross2(a, b, c);
    let d4 = cross2(a, b, d);
    if ((d1 > 0.) != (d2 > 0.)) && ((d3 > 0.) != (d4 > 0.)) && d1 != 0. && d3 != 0. {
        return true;
    }
    (d1.abs() <= 1e-12 && on_segment(c, d, a))
        || (d2.abs() <= 1e-12 && on_segment(c, d, b))
        || (d3.abs() <= 1e-12 && on_segment(a, b, c))
        || (d4.abs() <= 1e-12 && on_segment(a, b, d))
}
fn point_in_polygon(p: Pt, poly: &[Pt]) -> bool {
    // Ray cast; boundary counts as outside for hole placement checks.
    let mut inside = false;
    for i in 0..poly.len() {
        let a = poly[i];
        let b = poly[(i + 1) % poly.len()];
        if on_segment(a, b, p) {
            return false;
        }
        if (a[1] > p[1]) != (b[1] > p[1]) {
            let x = a[0] + (p[1] - a[1]) / (b[1] - a[1]) * (b[0] - a[0]);
            if x > p[0] {
                inside = !inside;
            }
        }
    }
    inside
}

/// Validate and normalise one profile ring: finite points, no duplicate or
/// straight-through collinear points, simple (non-self-intersecting),
/// nonzero area. Returns the ring with the requested signed-area sign.
fn clean_ring(raw: &[Pt], want_positive: bool, what: &str) -> R<Vec<Pt>> {
    if raw.len() < 3 || raw.len() > 2048 {
        return Err(format!("{what}: expected 3..=2048 points"));
    }
    if raw
        .iter()
        .any(|p| !p.iter().all(|v| v.is_finite() && v.abs() <= 1e8))
    {
        return Err(format!("{what}: points must be finite"));
    }
    let mut pts: Vec<Pt> = Vec::new();
    for &p in raw {
        if pts.last().map_or(true, |&q| q != p) {
            pts.push(p);
        }
    }
    if pts.len() > 1 && pts.first() == pts.last() {
        pts.pop();
    }
    // Drop straight-through collinear points; a reversal spike is invalid.
    let mut changed = true;
    while changed && pts.len() > 3 {
        changed = false;
        for i in 0..pts.len() {
            let a = pts[(i + pts.len() - 1) % pts.len()];
            let b = pts[i];
            let c = pts[(i + 1) % pts.len()];
            if cross2(a, b, c).abs() <= 1e-14 {
                let dot = (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]);
                if dot < 0. {
                    return Err(format!("{what}: profile spikes back on itself"));
                }
                pts.remove(i);
                changed = true;
                break;
            }
        }
    }
    if pts.len() < 3 {
        return Err(format!("{what}: degenerate profile"));
    }
    let n = pts.len();
    for i in 0..n {
        for j in i + 2..n {
            if i == 0 && j == n - 1 {
                continue;
            }
            if segments_touch(pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n]) {
                return Err(format!("{what}: profile is self-intersecting"));
            }
        }
    }
    let area = area2(&pts);
    if area.abs() <= 1e-14 {
        return Err(format!("{what}: profile has zero area"));
    }
    if (area > 0.) != want_positive {
        pts.reverse();
    }
    Ok(pts)
}

/// Ear-clip a clockwise (negative-area in xz) polygon whose vertices are
/// indices into `pts`. Bridge duplicates share an index and are treated as
/// the same point. Only reflex vertices can block an ear.
fn ear_clip(pts: &[Pt], poly: &[usize]) -> R<Vec<[usize; 3]>> {
    let mut live: Vec<usize> = poly.to_vec();
    let mut tris = Vec::with_capacity(poly.len().saturating_sub(2));
    let eps = 1e-14;
    while live.len() > 3 {
        let n = live.len();
        let reflex: Vec<bool> = (0..n)
            .map(|i| {
                cross2(
                    pts[live[(i + n - 1) % n]],
                    pts[live[i]],
                    pts[live[(i + 1) % n]],
                ) > eps
            })
            .collect();
        let mut clipped = false;
        for i in 0..n {
            if reflex[i] {
                continue;
            }
            let a = live[(i + n - 1) % n];
            let b = live[i];
            let c = live[(i + 1) % n];
            if cross2(pts[a], pts[b], pts[c]) >= -eps {
                continue;
            }
            let blocked = (0..n).any(|j| {
                if !reflex[j] {
                    return false;
                }
                let d = live[j];
                if d == a || d == b || d == c {
                    return false;
                }
                let p = pts[d];
                cross2(pts[a], pts[b], p) <= eps
                    && cross2(pts[b], pts[c], p) <= eps
                    && cross2(pts[c], pts[a], p) <= eps
            });
            if blocked {
                continue;
            }
            tris.push([a, b, c]);
            live.remove(i);
            clipped = true;
            break;
        }
        if !clipped {
            return Err("cap triangulation failed; profile may be non-simple".into());
        }
    }
    if cross2(pts[live[0]], pts[live[1]], pts[live[2]]) >= -eps {
        return Err("cap triangulation produced a degenerate ear".into());
    }
    tris.push([live[0], live[1], live[2]]);
    Ok(tris)
}

pub(crate) struct ExtrudeSpec {
    pub profile: Vec<Pt>,
    pub holes: Vec<Vec<Pt>>,
    pub height: f64,
    pub base_y: f64,
    pub top_scale: f64,
    pub twist_deg: f64,
    pub steps: usize,
}

/// Extrude an [x,z] profile along Y. Caps are ear-clipped, so concave
/// profiles and holes cap correctly (the old fan cap did not). Optional
/// top scale (taper) and twist are interpolated over `steps` rings.
pub(crate) fn extrude_spec(spec: &ExtrudeSpec) -> R<Mesh> {
    if !spec.height.is_finite() || spec.height.abs() <= EPS {
        return Err("extrusion height must be nonzero".into());
    }
    if !(spec.top_scale > EPS && spec.top_scale <= 100.) {
        return Err("top_scale must be in (0, 100]".into());
    }
    if spec.steps < 1 || spec.steps > 128 {
        return Err("steps must be in 1..=128".into());
    }
    if spec.holes.len() > 32 {
        return Err("at most 32 holes".into());
    }
    // Outer ring clockwise in xz (top cap normal +Y), holes opposite.
    let outer = clean_ring(&spec.profile, false, "profile")?;
    let mut holes = Vec::new();
    for (i, h) in spec.holes.iter().enumerate() {
        holes.push(clean_ring(h, true, &format!("hole {i}"))?);
    }
    for (i, hole) in holes.iter().enumerate() {
        for &p in hole {
            if !point_in_polygon(p, &outer) {
                return Err(format!("hole {i} is not strictly inside the profile"));
            }
        }
        for a in 0..hole.len() {
            let (p, q) = (hole[a], hole[(a + 1) % hole.len()]);
            for b in 0..outer.len() {
                if segments_touch(p, q, outer[b], outer[(b + 1) % outer.len()]) {
                    return Err(format!("hole {i} crosses the profile boundary"));
                }
            }
            for (j, other) in holes.iter().enumerate() {
                if j == i {
                    continue;
                }
                if point_in_polygon(hole[0], other) {
                    return Err("holes must not nest or overlap".into());
                }
                for b in 0..other.len() {
                    if segments_touch(p, q, other[b], other[(b + 1) % other.len()]) {
                        return Err("holes must not touch or overlap".into());
                    }
                }
            }
        }
    }

    // Combined point list: outer first, then each hole.
    let mut pts: Vec<Pt> = outer.clone();
    let mut ring_starts = vec![0usize];
    for hole in &holes {
        ring_starts.push(pts.len());
        pts.extend(hole.iter().copied());
    }
    let total = pts.len();
    budget(total * (spec.steps + 1), total * spec.steps + total, total * 6)?;

    // Cap polygon: bridge each hole into the outer ring at a visible
    // vertex, then ear-clip the merged ring once for both caps.
    let mut merged: Vec<usize> = (0..outer.len()).collect();
    for (hi, hole) in holes.iter().enumerate() {
        let start = ring_starts[hi + 1];
        let h_local = (0..hole.len())
            .max_by(|&a, &b| {
                hole[a][0]
                    .total_cmp(&hole[b][0])
                    .then(hole[a][1].total_cmp(&hole[b][1]))
            })
            .unwrap();
        let h = start + h_local;
        let hp = pts[h];
        let mut candidates: Vec<usize> = merged.clone();
        candidates.sort_by(|&a, &b| {
            let da = (pts[a][0] - hp[0]).powi(2) + (pts[a][1] - hp[1]).powi(2);
            let db = (pts[b][0] - hp[0]).powi(2) + (pts[b][1] - hp[1]).powi(2);
            da.total_cmp(&db)
        });
        candidates.dedup();
        let visible = candidates.iter().copied().find(|&c| {
            let cp = pts[c];
            let mid = [(hp[0] + cp[0]) / 2., (hp[1] + cp[1]) / 2.];
            if !point_in_polygon(mid, &outer)
                || holes.iter().any(|hole| point_in_polygon(mid, hole))
            {
                return false;
            }
            // The bridge must not cross any ring edge except at its ends.
            let crosses = |ring: &[Pt], offset: usize| {
                (0..ring.len()).any(|i| {
                    let a = ring[i];
                    let b = ring[(i + 1) % ring.len()];
                    if offset + i == h || offset + (i + 1) % ring.len() == h {
                        // Edges at the hole point may share that endpoint.
                        return segments_touch(hp, cp, a, b)
                            && !on_segment(hp, cp, a)
                            && !on_segment(hp, cp, b);
                    }
                    segments_touch(hp, cp, a, b)
                        && !(a == cp || b == cp)
                })
            };
            !crosses(&outer, 0)
                && holes
                    .iter()
                    .enumerate()
                    .all(|(j, hole)| !crosses(hole, ring_starts[j + 1]))
        });
        let c = visible.ok_or("could not bridge a hole into the profile cap")?;
        let pos = merged.iter().position(|&x| x == c).unwrap();
        let mut spliced: Vec<usize> = merged[..=pos].to_vec();
        for k in 0..hole.len() {
            spliced.push(start + (h_local + k) % hole.len());
        }
        spliced.push(h);
        spliced.push(c);
        spliced.extend_from_slice(&merged[pos + 1..]);
        merged = spliced;
    }
    let cap = ear_clip(&pts, &merged)?;

    let centroid = {
        let s = outer.iter().fold([0.; 2], |s, p| [s[0] + p[0], s[1] + p[1]]);
        [s[0] / outer.len() as f64, s[1] / outer.len() as f64]
    };
    let mut out = Mesh::default();
    for level in 0..=spec.steps {
        let t = level as f64 / spec.steps as f64;
        let y = spec.base_y + spec.height * t;
        let scale = 1. + (spec.top_scale - 1.) * t;
        let (sin, cos) = (spec.twist_deg.to_radians() * t).sin_cos();
        for p in &pts {
            let q = [(p[0] - centroid[0]) * scale, (p[1] - centroid[1]) * scale];
            out.vertices.push([
                centroid[0] + q[0] * cos - q[1] * sin,
                y,
                centroid[1] + q[0] * sin + q[1] * cos,
            ]);
        }
    }
    let at = |level: usize, idx: usize| level * total + idx;
    for tri in &cap {
        out.faces
            .push(vec![at(0, tri[2]), at(0, tri[1]), at(0, tri[0])]);
        out.faces.push(vec![
            at(spec.steps, tri[0]),
            at(spec.steps, tri[1]),
            at(spec.steps, tri[2]),
        ]);
    }
    let rings: Vec<(usize, usize)> = ring_starts
        .iter()
        .enumerate()
        .map(|(i, &s)| {
            let len = if i == 0 {
                outer.len()
            } else {
                holes[i - 1].len()
            };
            (s, len)
        })
        .collect();
    for level in 0..spec.steps {
        for &(start, len) in &rings {
            for i in 0..len {
                let a = start + i;
                let b = start + (i + 1) % len;
                out.faces.push(vec![
                    at(level, a),
                    at(level, b),
                    at(level + 1, b),
                    at(level + 1, a),
                ]);
            }
        }
    }
    if spec.height < 0. {
        for f in &mut out.faces {
            f.reverse();
        }
    }
    Ok(out)
}

fn parse_profile(p: &Value, key: &str) -> R<Vec<Pt>> {
    let arr = p[key]
        .as_array()
        .ok_or_else(|| format!("{key}: expected [[x,z],...]"))?;
    arr.iter()
        .map(|pt| {
            let pair = pt
                .as_array()
                .filter(|a| a.len() == 2)
                .ok_or_else(|| format!("{key}: each point must be [x,z]"))?;
            let mut out = [0.; 2];
            for i in 0..2 {
                out[i] = pair[i]
                    .as_f64()
                    .filter(|v| v.is_finite() && v.abs() <= 1e8)
                    .ok_or_else(|| format!("{key}: invalid coordinate"))?;
            }
            Ok(out)
        })
        .collect()
}

pub(crate) fn create_extrusion(p: &Value) -> R<Mesh> {
    let profile = parse_profile(p, "profile")?;
    let holes = match p.get("holes") {
        None => Vec::new(),
        Some(v) => {
            let arr = v.as_array().ok_or("holes must be an array of profiles")?;
            let mut out = Vec::new();
            for h in arr {
                out.push(parse_profile(
                    &serde_json::json!({ "h": h }),
                    "h",
                )?);
            }
            out
        }
    };
    let height = if p.get("height").is_some() {
        number(p, "height", 0.)?
    } else {
        number(p, "depth", 0.)?
    };
    if height == 0. {
        return Err("extrusion needs a nonzero height".into());
    }
    let twist = number(p, "twist_deg", 0.)?;
    if twist.abs() > 720. {
        return Err("twist_deg must be within +/-720".into());
    }
    let steps = count(
        p,
        "steps",
        if twist != 0. { 16 } else { 1 },
        1,
        128,
    )?;
    extrude_spec(&ExtrudeSpec {
        profile,
        holes,
        height,
        base_y: number(p, "base_y", 0.)?,
        top_scale: number(p, "top_scale", 1.)?,
        twist_deg: twist,
        steps,
    })
}

/// Involute spur gear (optional helix twist), axis Y, centred on origin.
/// Flanks below the base circle are radial lines to the root circle, the
/// standard drafting approximation; this is not a hobbed-tooth simulation.
pub(crate) fn create_gear(p: &Value) -> R<Mesh> {
    let module = positive(p, "module", 0.002)?;
    let teeth = count(p, "teeth", 18, 6, 64)?;
    let thickness = positive(p, "thickness", 0.01)?;
    let bore = number(p, "bore_diameter", 0.)?;
    let alpha_deg = number(p, "pressure_angle_deg", 20.)?;
    if !(5. ..=35.).contains(&alpha_deg) {
        return Err("pressure_angle_deg must be in 5..=35".into());
    }
    let backlash = number(p, "backlash", 0.)?;
    if !(0. ..0.5).contains(&backlash) {
        return Err("backlash must be a fraction in [0, 0.5)".into());
    }
    let helix_deg = number(p, "helix_angle_deg", 0.)?;
    if helix_deg.abs() > 45. {
        return Err("helix_angle_deg must be within +/-45".into());
    }
    let z = teeth as f64;
    let pitch_r = module * z / 2.;
    let tip_r = pitch_r + module;
    let root_r = pitch_r - 1.25 * module;
    if root_r <= EPS {
        return Err("module/teeth give a non-positive root circle".into());
    }
    if bore < 0. || bore >= 2. * root_r - module {
        return Err("bore_diameter must leave a rim inside the root circle".into());
    }
    let alpha = alpha_deg.to_radians();
    let base_r = pitch_r * alpha.cos();
    let inv = |a: f64| a.tan() - a;
    let half_tooth = |r: f64| -> f64 {
        let ar = (base_r / r.max(base_r)).min(1.).acos();
        PI / (2. * z) * (1. - backlash) + inv(alpha) - inv(ar)
    };
    let eta_tip = half_tooth(tip_r);
    let eta_root = half_tooth(root_r.max(base_r));
    if eta_tip <= 0.001 {
        return Err("teeth come to a point at the tip; change module, teeth or pressure angle".into());
    }
    if eta_root >= PI / z {
        return Err("adjacent teeth merge at the root; change module or teeth".into());
    }
    let polar = |r: f64, a: f64| [r * a.cos(), r * a.sin()];
    let mut profile: Vec<Pt> = Vec::new();
    let flank_steps = 4;
    for k in 0..teeth {
        let c = TAU * k as f64 / z;
        // Root arc point before this tooth, then up the left flank.
        profile.push(polar(root_r, c - PI / z + (PI / z - eta_root) / 2.));
        profile.push(polar(root_r, c - eta_root));
        for i in 0..=flank_steps {
            let r = base_r.max(root_r) + (tip_r - base_r.max(root_r)) * i as f64 / flank_steps as f64;
            profile.push(polar(r, c - half_tooth(r)));
        }
        profile.push(polar(tip_r, c));
        for i in (0..=flank_steps).rev() {
            let r = base_r.max(root_r) + (tip_r - base_r.max(root_r)) * i as f64 / flank_steps as f64;
            profile.push(polar(r, c + half_tooth(r)));
        }
        profile.push(polar(root_r, c + eta_root));
    }
    let holes = if bore > EPS {
        let n = (teeth * 2).clamp(24, 128);
        vec![(0..n)
            .map(|i| polar(bore / 2., TAU * i as f64 / n as f64))
            .collect()]
    } else {
        Vec::new()
    };
    let twist_deg = (thickness * helix_deg.to_radians().tan() / pitch_r).to_degrees();
    extrude_spec(&ExtrudeSpec {
        profile,
        holes,
        height: thickness,
        base_y: -thickness / 2.,
        top_scale: 1.,
        twist_deg,
        steps: if helix_deg == 0. { 1 } else { 16 },
    })
}

/// Trapezoidal thread profile fraction: 1 on the crest flat, 0 on the
/// root flat, linear flanks between. Phase is in turns.
fn thread_fraction(phase: f64) -> f64 {
    let u = phase.rem_euclid(1.);
    let d = u.min(1. - u);
    if d <= 0.0625 {
        1.
    } else if d >= 0.375 {
        0.
    } else {
        1. - (d - 0.0625) / 0.3125
    }
}

struct ThreadParams {
    diameter: f64,
    pitch: f64,
    segments: usize,
    right_hand: bool,
}

fn thread_params(p: &Value) -> R<ThreadParams> {
    let diameter = positive(p, "diameter", 0.008)?;
    let pitch = positive(p, "pitch", diameter / 6.4)?;
    if pitch > diameter * 0.35 {
        return Err("pitch is too coarse for this diameter".into());
    }
    let segments = count(p, "segments", 72, 36, 180)?;
    if segments % 6 != 0 {
        return Err("segments must be a multiple of 6 so hex corners land on samples".into());
    }
    let right_hand = match string(p, "handedness", "right")? {
        "right" => true,
        "left" => false,
        _ => return Err("handedness must be right or left".into()),
    };
    Ok(ThreadParams {
        diameter,
        pitch,
        segments,
        right_hand,
    })
}

impl ThreadParams {
    fn phase(&self, theta: f64, y: f64) -> f64 {
        let turn = theta / TAU;
        if self.right_hand {
            y / self.pitch + turn
        } else {
            y / self.pitch - turn
        }
    }
    fn root_radius(&self) -> f64 {
        (self.diameter - 1.0825 * self.pitch) / 2.
    }
    fn depth(&self) -> f64 {
        0.54125 * self.pitch
    }
}

/// Hexagon radius at angle theta for the given across-flats size, with a
/// flat facing +X. Sampled at multiples of 60 degrees it hits corners.
fn hex_radius(theta: f64, across_flats: f64) -> f64 {
    let apothem = across_flats / 2.;
    let sector = (theta + PI / 6.).rem_euclid(PI / 3.) - PI / 6.;
    apothem / sector.cos()
}

fn ring_vertex(theta: f64, y: f64, r: f64) -> Point {
    [r * theta.cos(), y, r * theta.sin()]
}

/// Quad strip between two sampled rings; `outward` picks the winding for
/// an external surface, otherwise the surface faces the axis (a bore).
fn strip(out: &mut Mesh, a: usize, b: usize, n: usize, outward: bool) {
    for j in 0..n {
        let k = (j + 1) % n;
        if outward {
            out.faces.push(vec![a + j, b + j, b + k, a + k]);
        } else {
            out.faces.push(vec![a + j, a + k, b + k, b + j]);
        }
    }
}

/// Hex-head bolt: threaded shaft (full or partial thread with runout),
/// chamfered tip, washer-face annulus and chamfered hex head. Axis Y,
/// tip at y=0, head on top. All dimensions in metres.
pub(crate) fn create_bolt(p: &Value) -> R<Mesh> {
    let tp = thread_params(p)?;
    let length = positive(p, "length", tp.diameter * 4.)?;
    if length < tp.pitch * 2. {
        return Err("bolt length must be at least two pitches".into());
    }
    let thread_length = number(p, "thread_length", length)?;
    if thread_length <= 0. || thread_length > length {
        return Err("thread_length must be in (0, length]".into());
    }
    let head_height = positive(p, "head_height", tp.diameter * 0.7)?;
    let across_flats = positive(p, "across_flats", tp.diameter * 1.6)?;
    if across_flats <= tp.diameter {
        return Err("across_flats must exceed the shaft diameter".into());
    }
    let n = tp.segments;
    let rows_per_pitch = 16usize;
    let rows = ((length / tp.pitch) * rows_per_pitch as f64).ceil() as usize + 1;
    budget(rows * n + 4 * n, rows * n + 4 * n, (rows * n + 4 * n) * 4)?;
    let root = tp.root_radius();
    let major = tp.diameter / 2.;
    let mut out = Mesh::default();
    // Shaft grid from tip to head underside. Amplitude ramps in over the
    // first pitch (tip chamfer) and out over the runout pitch; the plain
    // shank sits at major radius.
    for i in 0..rows {
        let y = length * i as f64 / (rows - 1) as f64;
        let from_tip = (y / tp.pitch).clamp(0., 1.);
        let thread_end = thread_length;
        let amp = if y <= thread_end {
            from_tip
        } else {
            (1. - (y - thread_end) / tp.pitch).clamp(0., 1.)
        };
        for j in 0..n {
            let theta = TAU * j as f64 / n as f64;
            let r = if y > thread_end + tp.pitch {
                major
            } else {
                let crest = root + tp.depth() * thread_fraction(tp.phase(theta, y));
                // Blend threaded surface up to the plain shank radius.
                let base = root + (major - root) * (1. - amp);
                base + (crest - root) * amp
            };
            let r = if i == 0 { r * 0.82 } else { r };
            out.vertices.push(ring_vertex(theta, y, r));
        }
    }
    for i in 0..rows - 1 {
        strip(&mut out, i * n, (i + 1) * n, n, true);
    }
    // Tip cap fan.
    let tip_center = out.vertices.len();
    out.vertices.push([0., 0., 0.]);
    for j in 0..n {
        out.faces.push(vec![tip_center, j, (j + 1) % n]);
    }
    // Washer-face annulus, hex head, chamfer ring, top cap.
    let shaft_top = (rows - 1) * n;
    let head_base = out.vertices.len();
    for j in 0..n {
        let theta = TAU * j as f64 / n as f64;
        out.vertices
            .push(ring_vertex(theta, length, hex_radius(theta, across_flats)));
    }
    for j in 0..n {
        let k = (j + 1) % n;
        out.faces
            .push(vec![shaft_top + j, head_base + j, head_base + k, shaft_top + k]);
    }
    let chamfer = (head_height * 0.18).min(tp.pitch);
    let head_top = out.vertices.len();
    for j in 0..n {
        let theta = TAU * j as f64 / n as f64;
        out.vertices.push(ring_vertex(
            theta,
            length + head_height - chamfer,
            hex_radius(theta, across_flats),
        ));
    }
    strip(&mut out, head_base, head_top, n, true);
    let crown = out.vertices.len();
    for j in 0..n {
        let theta = TAU * j as f64 / n as f64;
        out.vertices.push(ring_vertex(
            theta,
            length + head_height,
            hex_radius(theta, across_flats) * 0.88,
        ));
    }
    strip(&mut out, head_top, crown, n, true);
    let top_center = out.vertices.len();
    out.vertices.push([0., length + head_height, 0.]);
    for j in 0..n {
        out.faces
            .push(vec![top_center, crown + (j + 1) % n, crown + j]);
    }
    Ok(out)
}

/// Hex nut with a helical internal thread, phase-shifted half a pitch so
/// its ridge sits in the mating bolt's groove. Axis Y, base at y=0.
pub(crate) fn create_nut(p: &Value) -> R<Mesh> {
    let tp = thread_params(p)?;
    let height = positive(p, "height", tp.diameter * 0.85)?;
    if height < tp.pitch {
        return Err("nut height must be at least one pitch".into());
    }
    let across_flats = positive(p, "across_flats", tp.diameter * 1.6)?;
    let clearance = number(p, "clearance", 0.)?;
    if !(0. ..=tp.pitch * 0.25).contains(&clearance) {
        return Err("clearance must be in [0, pitch/4]".into());
    }
    let minor = tp.root_radius() + clearance;
    if across_flats / 2. <= tp.diameter / 2. + clearance {
        return Err("across_flats leaves no wall around the thread".into());
    }
    let n = tp.segments;
    let rows_per_pitch = 16usize;
    let rows = ((height / tp.pitch) * rows_per_pitch as f64).ceil() as usize + 1;
    budget(rows * n + 4 * n, rows * n + 4 * n, (rows * n + 4 * n) * 4)?;
    let mut out = Mesh::default();
    // Internal thread surface: crest at the minor radius, root at major.
    for i in 0..rows {
        let y = height * i as f64 / (rows - 1) as f64;
        // Chamfer the thread entry at both faces over half a pitch.
        let entry = ((y / (tp.pitch * 0.5)).min((height - y) / (tp.pitch * 0.5))).clamp(0., 1.);
        for j in 0..n {
            let theta = TAU * j as f64 / n as f64;
            let f = thread_fraction(tp.phase(theta, y) + 0.5);
            let r = minor + tp.depth() * (1. - f) * entry
                + tp.depth() * 0.55 * (1. - entry);
            out.vertices.push(ring_vertex(theta, y, r));
        }
    }
    for i in 0..rows - 1 {
        strip(&mut out, i * n, (i + 1) * n, n, false);
    }
    // Outer hex, sampled on the same angles so annuli are clean quads.
    let outer_base = out.vertices.len();
    for j in 0..n {
        let theta = TAU * j as f64 / n as f64;
        out.vertices
            .push(ring_vertex(theta, 0., hex_radius(theta, across_flats)));
    }
    let outer_top = out.vertices.len();
    for j in 0..n {
        let theta = TAU * j as f64 / n as f64;
        out.vertices
            .push(ring_vertex(theta, height, hex_radius(theta, across_flats)));
    }
    strip(&mut out, outer_base, outer_top, n, true);
    let inner_top = (rows - 1) * n;
    for j in 0..n {
        let k = (j + 1) % n;
        // Top annulus (+Y) and bottom annulus (-Y).
        out.faces
            .push(vec![inner_top + j, inner_top + k, outer_top + k, outer_top + j]);
        out.faces
            .push(vec![j, outer_base + j, outer_base + k, k]);
    }
    Ok(out)
}
