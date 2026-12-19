/**
 * Rigid-body basics (Alpha.8): deterministic fixed-substep impulse solver.
 * Completed: spheres + axis-aligned boxes, gravity, ground plane,
 * sphere-sphere / sphere-box / box-box contacts, restitution, Coulomb
 * friction (tangential impulse clamp), positional correction, sleeping
 * threshold for resting bodies, momentum/energy helpers.
 * Partial: boxes do not rotate (AABB only); spheres carry angular velocity
 * for rolling friction but no torque coupling beyond contact friction.
 * Deferred: OBB/convex bodies, joints/constraints, CCD (fast bodies can
 * tunnel — substeps bound it, they do not eliminate it), stacking solver
 * iterations beyond sequential impulses.
 */
import { type Vec3, V3, check, finiteNum, clamp } from './math';

export interface RigidBody {
  id: string;
  shape: 'sphere' | 'box';
  position: Vec3; velocity: Vec3;
  radius?: number;          // sphere
  halfExtents?: Vec3;       // box (axis-aligned)
  mass: number;             // 0 = static
  restitution?: number;     // 0..1, default 0.2
  friction?: number;        // 0..2, default 0.5
  angularVelocity?: Vec3;   // sphere rolling only
  sleeping?: boolean;
}
export interface ContactEvent {
  a: string; b: string; normal: Vec3; depth: number; impulse: number;
}
export interface RigidWorldOptions {
  gravity?: Vec3;           // default [0,-9.81,0]
  groundY?: number | null;  // default 0; null disables
  substeps?: number;        // default 4
  sleepSpeed?: number;      // default 0.05 m/s
}
const invMass = (b: RigidBody) => (b.mass > 0 ? 1 / b.mass : 0);
const halfOf = (b: RigidBody): Vec3 =>
  b.shape === 'sphere' ? [b.radius!, b.radius!, b.radius!] : b.halfExtents!;

export class RigidWorld {
  bodies: RigidBody[] = [];
  private opts: Required<RigidWorldOptions>;
  constructor(opts: RigidWorldOptions = {}) {
    this.opts = {
      gravity: opts.gravity ?? [0, -9.81, 0],
      groundY: opts.groundY === undefined ? 0 : opts.groundY,
      substeps: Math.floor(finiteNum(opts.substeps ?? 4, 'substeps', 1, 64)),
      sleepSpeed: finiteNum(opts.sleepSpeed ?? 0.05, 'sleepSpeed', 0, 10),
    };
    check(V3.finite(this.opts.gravity), 'gravity must be finite Vec3');
    if (this.opts.groundY !== null) finiteNum(this.opts.groundY, 'groundY');
  }
  add(body: RigidBody): RigidBody {
    check(body && typeof body.id === 'string' && body.id.length > 0, 'body needs an id');
    check(!this.bodies.some(b => b.id === body.id), `duplicate body id ${body.id}`);
    check(this.bodies.length < 1024, 'rigid world exceeds 1024 bodies');
    check(body.shape === 'sphere' || body.shape === 'box', `bad shape ${body.shape}`);
    check(V3.finite(body.position) && V3.finite(body.velocity), `body ${body.id} position/velocity`);
    finiteNum(body.mass, 'mass', 0, 1e9);
    if (body.shape === 'sphere') finiteNum(body.radius ?? NaN, 'radius', 1e-6, 1e6);
    else check(V3.finite(body.halfExtents) && body.halfExtents!.every(h => h > 0),
      `body ${body.id} halfExtents must be positive Vec3`);
    if (body.angularVelocity !== undefined)
      check(V3.finite(body.angularVelocity), `body ${body.id} angularVelocity must be finite Vec3`);
    finiteNum(body.restitution ?? 0.2, 'restitution', 0, 1);
    finiteNum(body.friction ?? 0.5, 'friction', 0, 2);
    const copy: RigidBody = {
      ...body, position: [...body.position] as Vec3, velocity: [...body.velocity] as Vec3,
      halfExtents: body.halfExtents ? [...body.halfExtents] as Vec3 : undefined,
      angularVelocity: body.angularVelocity ? [...body.angularVelocity] as Vec3 : [0, 0, 0],
      restitution: body.restitution ?? 0.2, friction: body.friction ?? 0.5,
      sleeping: false,
    };
    this.bodies.push(copy);
    return copy;
  }
  get(id: string): RigidBody {
    const b = this.bodies.find(x => x.id === id);
    check(b, `unknown body ${id}`);
    return b!;
  }
  /** Advance dt seconds (0 < dt <= 0.25). Returns contacts from the last substep. */
  step(dt: number): ContactEvent[] {
    finiteNum(dt, 'dt', 1e-9, 0.25);
    const h = dt / this.opts.substeps;
    let contacts: ContactEvent[] = [];
    for (let s = 0; s < this.opts.substeps; s++) contacts = this.substep(h);
    return contacts;
  }
  private substep(h: number): ContactEvent[] {
    const contacts: ContactEvent[] = [];
    for (const b of this.bodies) {
      if (b.mass === 0 || b.sleeping) continue;
      b.velocity = V3.add(b.velocity, V3.scale(this.opts.gravity, h));
      b.position = V3.add(b.position, V3.scale(b.velocity, h));
    }
    // Pairwise contacts in insertion order — deterministic.
    for (let i = 0; i < this.bodies.length; i++)
      for (let j = i + 1; j < this.bodies.length; j++) {
        const c = this.collide(this.bodies[i], this.bodies[j]);
        if (c) contacts.push(c);
      }
    if (this.opts.groundY !== null)
      for (const b of this.bodies) {
        const c = this.collideGround(b, this.opts.groundY);
        if (c) contacts.push(c);
      }
    // Sleep: slow dynamic bodies touching something stop jittering.
    const touched = new Set(contacts.flatMap(c => [c.a, c.b]));
    for (const b of this.bodies) {
      if (b.mass === 0) continue;
      if (touched.has(b.id) && V3.len(b.velocity) < this.opts.sleepSpeed &&
          V3.len(this.opts.gravity) > 0) {
        // Only sleep if gravity is being resisted (resting), not at apex.
        const resting = contacts.some(c =>
          (c.a === b.id && c.normal[1] > 0.5) || (c.b === b.id && c.normal[1] < -0.5));
        if (resting) { b.sleeping = true; b.velocity = [0, 0, 0]; }
      } else if (V3.len(b.velocity) >= this.opts.sleepSpeed) b.sleeping = false;
    }
    return contacts;
  }
  private resolve(a: RigidBody, b: RigidBody | null, normal: Vec3, depth: number): ContactEvent {
    // normal points from a toward b (or away from ground when b is null,
    // in which case normal is the ground normal and a is pushed along it).
    const ima = invMass(a), imb = b ? invMass(b) : 0;
    const total = ima + imb;
    if (total === 0) return { a: a.id, b: b?.id ?? 'ground', normal, depth, impulse: 0 };
    if (a.sleeping && ima > 0) a.sleeping = false;
    if (b?.sleeping && imb > 0) b.sleeping = false;
    // Positional correction (full depth, split by inverse mass).
    if (b) {
      a.position = V3.sub(a.position, V3.scale(normal, depth * (ima / total)));
      b.position = V3.add(b.position, V3.scale(normal, depth * (imb / total)));
    } else {
      a.position = V3.add(a.position, V3.scale(normal, depth));
    }
    const va = a.velocity, vb = b ? b.velocity : [0, 0, 0] as Vec3;
    const rel = b ? V3.sub(vb, va) : V3.scale(va, -1);
    // Pair: approaching when (vb-va).n < 0. Ground: normal points out of the
    // ground toward a, so approaching when va.n < 0.
    const relNormal = b ? V3.dot(rel, normal) : V3.dot(va, normal);
    let impulse = 0;
    if (relNormal < 0) {
      const e = Math.min(a.restitution!, b?.restitution ?? a.restitution!);
      const restitution = relNormal < -0.5 ? e : 0; // no bounce on gentle contact
      impulse = (-(1 + restitution) * relNormal) / total;
      const jn = V3.scale(normal, impulse);
      // Pair: a is pushed against the a->b normal. Ground: a is pushed
      // along the ground normal (out of the ground).
      a.velocity = b ? V3.sub(a.velocity, V3.scale(jn, ima))
                     : V3.add(a.velocity, V3.scale(jn, ima));
      if (b) b.velocity = V3.add(b.velocity, V3.scale(jn, imb));
      // Coulomb friction on the tangential relative velocity.
      const rel2 = b ? V3.sub(b.velocity, a.velocity) : V3.scale(a.velocity, -1);
      const tangent = V3.sub(rel2, V3.scale(normal, V3.dot(rel2, normal)));
      const tLen = V3.len(tangent);
      if (tLen > 1e-9) {
        const mu = Math.sqrt(a.friction! * (b?.friction ?? a.friction!));
        const jt = Math.min(tLen / total, mu * impulse);
        const jf = V3.scale(V3.scale(tangent, 1 / tLen), jt);
        a.velocity = V3.add(a.velocity, V3.scale(jf, ima));
        if (b) b.velocity = V3.sub(b.velocity, V3.scale(jf, imb));
        // Sphere rolling: spin toward rolling without slipping.
        for (const body of [a, b]) {
          if (body?.shape === 'sphere' && body.mass > 0) {
            const n = body === a ? V3.scale(normal, -1) : normal;
            body.angularVelocity = V3.scale(V3.cross(n, body.velocity), 1 / body.radius!);
          }
        }
      }
    }
    return { a: a.id, b: b?.id ?? 'ground', normal, depth, impulse };
  }
  private collide(a: RigidBody, b: RigidBody): ContactEvent | null {
    if (a.mass === 0 && b.mass === 0) return null;
    // Broadphase: bounding-sphere reject before any shape work.
    const ra = a.shape === 'sphere' ? a.radius! : Math.hypot(...a.halfExtents!);
    const rb = b.shape === 'sphere' ? b.radius! : Math.hypot(...b.halfExtents!);
    const dx = b.position[0] - a.position[0], dy = b.position[1] - a.position[1],
      dz = b.position[2] - a.position[2], rr = ra + rb;
    if (dx * dx + dy * dy + dz * dz > rr * rr) return null;
    if (a.shape === 'sphere' && b.shape === 'sphere') {
      const delta = V3.sub(b.position, a.position);
      const dist = V3.len(delta), min = a.radius! + b.radius!;
      if (dist >= min) return null;
      const normal = dist > 1e-12 ? V3.scale(delta, 1 / dist) : [1, 0, 0] as Vec3;
      return this.resolve(a, b, normal, min - dist);
    }
    if (a.shape === 'box' && b.shape === 'box') {
      const ha = halfOf(a), hb = halfOf(b);
      const delta = V3.sub(b.position, a.position);
      const overlap: Vec3 = [
        ha[0] + hb[0] - Math.abs(delta[0]),
        ha[1] + hb[1] - Math.abs(delta[1]),
        ha[2] + hb[2] - Math.abs(delta[2]),
      ];
      if (overlap.some(o => o <= 0)) return null;
      const axis = overlap.indexOf(Math.min(...overlap));
      const normal: Vec3 = [0, 0, 0];
      normal[axis] = delta[axis] >= 0 ? 1 : -1;
      return this.resolve(a, b, normal, overlap[axis]);
    }
    // sphere-box (normalise order: a=sphere, b=box, flip sign at the end)
    const sphere = a.shape === 'sphere' ? a : b;
    const box = a.shape === 'sphere' ? b : a;
    const half = halfOf(box);
    const closest: Vec3 = [0, 1, 2].map(i =>
      clamp(sphere.position[i], box.position[i] - half[i], box.position[i] + half[i])) as Vec3;
    const delta = V3.sub(sphere.position, closest);
    const dist = V3.len(delta);
    if (dist > sphere.radius!) return null;
    let normal: Vec3, depth: number;
    if (dist > 1e-12) { normal = V3.scale(delta, 1 / dist); depth = sphere.radius! - dist; }
    else { // centre inside the box: exit along the shallowest axis
      const local = V3.sub(sphere.position, box.position);
      const gaps = [0, 1, 2].map(i => half[i] - Math.abs(local[i]));
      const axis = gaps.indexOf(Math.min(...gaps));
      normal = [0, 0, 0]; normal[axis] = local[axis] >= 0 ? 1 : -1;
      depth = gaps[axis] + sphere.radius!;
    }
    // resolve() wants normal from first arg toward second; sphere is pushed
    // along +normal, so pass (box, sphere) with normal box->sphere.
    return this.resolve(box, sphere, normal, depth);
  }
  private collideGround(b: RigidBody, groundY: number): ContactEvent | null {
    if (b.mass === 0) return null;
    const bottom = b.position[1] - halfOf(b)[1];
    if (bottom >= groundY) return null;
    return this.resolve(b, null, [0, 1, 0], groundY - bottom);
  }
  momentum(): Vec3 {
    return this.bodies.reduce((acc, b) =>
      V3.add(acc, V3.scale(b.velocity, b.mass)), [0, 0, 0] as Vec3);
  }
  kineticEnergy(): number {
    return this.bodies.reduce((acc, b) =>
      acc + 0.5 * b.mass * V3.dot(b.velocity, b.velocity), 0);
  }
}
