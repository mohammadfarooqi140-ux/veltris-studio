/**
 * Cloth (Alpha.8): verlet particle grid with distance constraints.
 * Completed: structural + shear + bend constraints, pins (static or moving),
 * gravity/wind/damping, sphere + AABB colliders, optional tearing by strain,
 * normals, deterministic stepping.
 * Partial: no self-collision, no thickness, one-sided colliders only;
 * stiffness is iteration-count dependent (classic verlet behaviour).
 * Deferred: pressure/volume cloth, anisotropic fabric, GPU cloth.
 */
import { type Vec3, V3, check, finiteNum } from './math';

export type ClothCollider =
  | { kind: 'sphere'; center: Vec3; radius: number }
  | { kind: 'aabb'; min: Vec3; max: Vec3 };
export interface ClothOptions {
  cols: number; rows: number;          // particles per side, 2..128
  spacing?: number;                    // metres, default 0.1
  origin?: Vec3;                       // top-left particle, default [0,1,0]
  axisU?: Vec3; axisV?: Vec3;          // grid directions (normalised inside)
  pinTopRow?: boolean;                 // default true
  pins?: number[];                     // extra pinned particle indices
}
export interface ClothStepOptions {
  gravity?: Vec3; wind?: Vec3; damping?: number; // 0..1 velocity retained loss
  iterations?: number;                            // constraint passes, default 3
  colliders?: ClothCollider[];
  pinPositions?: Map<number, Vec3>;               // move pins this step
  tearStrain?: number;                            // e.g. 2.5 = tear at 2.5x rest
}
interface Constraint { a: number; b: number; rest: number; stiffness: number; torn?: boolean }

export class Cloth {
  positions: Vec3[]; private prev: Vec3[];
  readonly cols: number; readonly rows: number;
  private constraints: Constraint[] = [];
  private pinned = new Set<number>();
  tornCount = 0;
  constructor(opts: ClothOptions) {
    const { cols, rows } = opts;
    check(Number.isInteger(cols) && cols >= 2 && cols <= 128, 'cols must be 2..128');
    check(Number.isInteger(rows) && rows >= 2 && rows <= 128, 'rows must be 2..128');
    const spacing = finiteNum(opts.spacing ?? 0.1, 'spacing', 1e-6, 100);
    const origin = opts.origin ?? [0, 1, 0];
    check(V3.finite(origin), 'origin must be finite Vec3');
    const u = V3.norm(opts.axisU ?? [1, 0, 0]);
    const v = V3.norm(opts.axisV ?? [0, -1, 0]);
    check(Math.abs(V3.dot(u, v)) < 0.999, 'axisU and axisV must not be parallel');
    this.cols = cols; this.rows = rows;
    this.positions = []; this.prev = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const p = V3.add(origin, V3.add(V3.scale(u, c * spacing), V3.scale(v, r * spacing)));
      this.positions.push(p); this.prev.push([...p] as Vec3);
    }
    const idx = (c: number, r: number) => r * cols + c;
    const link = (a: number, b: number, stiffness: number) => {
      this.constraints.push({ a, b, rest: V3.dist(this.positions[a], this.positions[b]), stiffness });
    };
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      if (c + 1 < cols) link(idx(c, r), idx(c + 1, r), 1);          // structural
      if (r + 1 < rows) link(idx(c, r), idx(c, r + 1), 1);
      if (c + 1 < cols && r + 1 < rows) {                            // shear
        link(idx(c, r), idx(c + 1, r + 1), 0.9);
        link(idx(c + 1, r), idx(c, r + 1), 0.9);
      }
      if (c + 2 < cols) link(idx(c, r), idx(c + 2, r), 0.5);         // bend
      if (r + 2 < rows) link(idx(c, r), idx(c, r + 2), 0.5);
    }
    if (opts.pinTopRow !== false) for (let c = 0; c < cols; c++) this.pinned.add(idx(c, 0));
    for (const p of opts.pins ?? []) {
      check(Number.isInteger(p) && p >= 0 && p < cols * rows, `pin index ${p} out of range`);
      this.pinned.add(p);
    }
  }
  get particleCount() { return this.positions.length; }
  get constraintCount() { return this.constraints.filter(c => !c.torn).length; }
  isPinned(i: number) { return this.pinned.has(i); }
  pin(i: number) { check(i >= 0 && i < this.positions.length, 'pin out of range'); this.pinned.add(i); }
  unpin(i: number) { this.pinned.delete(i); }
  /** Max |current-rest|/rest over live constraints — stretch diagnostic. */
  maxStrain(): number {
    let m = 0;
    for (const c of this.constraints) {
      if (c.torn) continue;
      m = Math.max(m, Math.abs(V3.dist(this.positions[c.a], this.positions[c.b]) - c.rest) / c.rest);
    }
    return m;
  }
  step(dt: number, opts: ClothStepOptions = {}): void {
    finiteNum(dt, 'dt', 1e-9, 0.1);
    const gravity = opts.gravity ?? [0, -9.81, 0];
    const wind = opts.wind ?? [0, 0, 0];
    check(V3.finite(gravity) && V3.finite(wind), 'gravity/wind must be finite Vec3');
    if (opts.tearStrain !== undefined) finiteNum(opts.tearStrain, 'tearStrain', 1, 1e6);
    const damping = finiteNum(opts.damping ?? 0.02, 'damping', 0, 1);
    const iterations = Math.floor(finiteNum(opts.iterations ?? 3, 'iterations', 1, 64));
    const accel = V3.add(gravity, wind);
    for (const [i, p] of opts.pinPositions ?? []) {
      check(this.pinned.has(i), `pinPositions index ${i} is not pinned`);
      check(V3.finite(p), 'pin position must be finite Vec3');
      this.positions[i] = [...p] as Vec3; this.prev[i] = [...p] as Vec3;
    }
    // Verlet integrate.
    for (let i = 0; i < this.positions.length; i++) {
      if (this.pinned.has(i)) { this.prev[i] = [...this.positions[i]] as Vec3; continue; }
      const p = this.positions[i];
      const vel = V3.scale(V3.sub(p, this.prev[i]), 1 - damping);
      this.prev[i] = p;
      this.positions[i] = V3.add(p, V3.add(vel, V3.scale(accel, dt * dt)));
    }
    for (let it = 0; it < iterations; it++) {
      for (const c of this.constraints) {
        if (c.torn) continue;
        const pa = this.positions[c.a], pb = this.positions[c.b];
        const dx = pb[0] - pa[0], dy = pb[1] - pa[1], dz = pb[2] - pa[2];
        const dist = Math.hypot(dx, dy, dz) || 1e-12;
        if (opts.tearStrain !== undefined && dist > c.rest * opts.tearStrain) {
          c.torn = true; this.tornCount++; continue;
        }
        const diff = ((dist - c.rest) / dist) * c.stiffness;
        const aPinned = this.pinned.has(c.a), bPinned = this.pinned.has(c.b);
        if (aPinned && bPinned) continue;
        const wa = aPinned ? 0 : bPinned ? 1 : 0.5;
        const wb = bPinned ? 0 : aPinned ? 1 : 0.5;
        pa[0] += dx * diff * wa; pa[1] += dy * diff * wa; pa[2] += dz * diff * wa;
        pb[0] -= dx * diff * wb; pb[1] -= dy * diff * wb; pb[2] -= dz * diff * wb;
      }
      for (const col of opts.colliders ?? []) this.collide(col);
    }
  }
  private collide(col: ClothCollider) {
    if (col.kind === 'sphere') {
      check(V3.finite(col.center), 'sphere collider centre');
      finiteNum(col.radius, 'collider radius', 1e-9, 1e6);
      for (let i = 0; i < this.positions.length; i++) {
        if (this.pinned.has(i)) continue;
        const delta = V3.sub(this.positions[i], col.center);
        const dist = V3.len(delta);
        if (dist < col.radius)
          this.positions[i] = V3.add(col.center,
            V3.scale(dist > 1e-12 ? delta : [0, 1, 0] as Vec3, col.radius / (dist || 1)));
      }
    } else if (col.kind === 'aabb') {
      check(V3.finite(col.min) && V3.finite(col.max), 'aabb collider bounds');
      check(col.min.every((v, k) => v <= col.max[k]),
        'aabb collider min must be <= max on every axis (inverted collider)');
      for (let i = 0; i < this.positions.length; i++) {
        if (this.pinned.has(i)) continue;
        const p = this.positions[i];
        if (p[0] <= col.min[0] || p[0] >= col.max[0] ||
            p[1] <= col.min[1] || p[1] >= col.max[1] ||
            p[2] <= col.min[2] || p[2] >= col.max[2]) continue;
        const gaps = [p[0]-col.min[0], col.max[0]-p[0], p[1]-col.min[1],
                      col.max[1]-p[1], p[2]-col.min[2], col.max[2]-p[2]];
        const axis = gaps.indexOf(Math.min(...gaps));
        const out = [...p] as Vec3;
        out[Math.floor(axis / 2)] = axis % 2 === 0 ? col.min[Math.floor(axis / 2)]
                                                    : col.max[Math.floor(axis / 2)];
        this.positions[i] = out;
      }
    } else {
      check(false, `unknown collider kind ${(col as { kind: string }).kind}`);
    }
  }
  /** Flat positions + triangle indices + smooth normals for rendering/export. */
  mesh(): { positions: number[]; indices: number[]; normals: number[] } {
    const positions = this.positions.flat();
    const indices: number[] = [];
    const idx = (c: number, r: number) => r * this.cols + c;
    for (let r = 0; r + 1 < this.rows; r++) for (let c = 0; c + 1 < this.cols; c++) {
      indices.push(idx(c, r), idx(c, r + 1), idx(c + 1, r));
      indices.push(idx(c + 1, r), idx(c, r + 1), idx(c + 1, r + 1));
    }
    const normals = new Array(positions.length).fill(0);
    for (let t = 0; t < indices.length; t += 3) {
      const [a, b, c] = [indices[t], indices[t + 1], indices[t + 2]];
      const n = V3.cross(V3.sub(this.positions[b], this.positions[a]),
                         V3.sub(this.positions[c], this.positions[a]));
      for (const i of [a, b, c]) {
        normals[i*3] += n[0]; normals[i*3+1] += n[1]; normals[i*3+2] += n[2];
      }
    }
    for (let i = 0; i < this.positions.length; i++) {
      const n = V3.norm([normals[i*3], normals[i*3+1], normals[i*3+2]], [0, 0, 1]);
      normals[i*3] = n[0]; normals[i*3+1] = n[1]; normals[i*3+2] = n[2];
    }
    return { positions, indices, normals };
  }
}
