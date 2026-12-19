/**
 * Particles (Alpha.8): deterministic CPU emitter + pool.
 * Completed: seeded RNG (same seed + same dt sequence = identical output),
 * rate + burst emission, cone/box/sphere spawn shapes, gravity/drag/wind,
 * floor bounce-or-kill, life/size/colour-over-life, hard pool cap with
 * dropped-particle accounting, flat snapshot arrays for rendering.
 * Partial: point particles only (no rotation/trails/sub-emitters);
 * collisions are floor-plane only.
 * Deferred: GPU particles, mesh/depth collision, attractors/vortices.
 */
import { type Vec3, V3, check, finiteNum, clamp, rng } from './math';

export interface EmitterOptions {
  seed?: number;
  maxParticles?: number;          // default 4096, cap 65536
  rate?: number;                  // particles/second, default 60
  position?: Vec3;
  shape?: 'point' | 'sphere' | 'box';
  shapeRadius?: number;           // sphere radius / box half-extent (uniform)
  direction?: Vec3;               // mean velocity direction, default +Y
  speed?: number; speedSpread?: number;   // m/s, +/- fraction
  coneAngleDeg?: number;          // spread around direction, default 15
  life?: number; lifeSpread?: number;     // seconds, +/- fraction
  size?: number; sizeEnd?: number;        // metres
  color?: Vec3; colorEnd?: Vec3;          // linear RGB 0..1 (values clamped)
  gravity?: Vec3; drag?: number; wind?: Vec3;
  floorY?: number | null; floorBounce?: number; // restitution; null floor = none
}
interface Particle {
  pos: Vec3; vel: Vec3; age: number; life: number;
}
export interface ParticleSnapshot {
  count: number; positions: number[]; sizes: number[];
  colors: number[]; opacities: number[];
}
export class ParticleSystem {
  private particles: Particle[] = [];
  private random: () => number;
  private accumulator = 0;
  dropped = 0; emitted = 0;
  private o: Required<Omit<EmitterOptions, 'floorY'>> & { floorY: number | null };
  constructor(opts: EmitterOptions = {}) {
    this.o = {
      seed: opts.seed ?? 1,
      maxParticles: Math.floor(finiteNum(opts.maxParticles ?? 4096, 'maxParticles', 1, 65536)),
      rate: finiteNum(opts.rate ?? 60, 'rate', 0, 1e6),
      position: opts.position ?? [0, 0, 0],
      shape: opts.shape ?? 'point',
      shapeRadius: finiteNum(opts.shapeRadius ?? 0.1, 'shapeRadius', 0, 1e4),
      direction: opts.direction ?? [0, 1, 0],
      speed: finiteNum(opts.speed ?? 2, 'speed', 0, 1e4),
      speedSpread: finiteNum(opts.speedSpread ?? 0.25, 'speedSpread', 0, 1),
      coneAngleDeg: finiteNum(opts.coneAngleDeg ?? 15, 'coneAngleDeg', 0, 180),
      life: finiteNum(opts.life ?? 2, 'life', 1e-6, 3600),
      lifeSpread: finiteNum(opts.lifeSpread ?? 0.25, 'lifeSpread', 0, 0.99),
      size: finiteNum(opts.size ?? 0.05, 'size', 0, 100),
      sizeEnd: finiteNum(opts.sizeEnd ?? opts.size ?? 0.05, 'sizeEnd', 0, 100),
      color: opts.color ?? [1, 1, 1],
      colorEnd: opts.colorEnd ?? opts.color ?? [1, 1, 1],
      gravity: opts.gravity ?? [0, -9.81, 0],
      drag: finiteNum(opts.drag ?? 0, 'drag', 0, 100),
      wind: opts.wind ?? [0, 0, 0],
      floorY: opts.floorY === undefined ? null : opts.floorY,
      floorBounce: finiteNum(opts.floorBounce ?? 0.4, 'floorBounce', 0, 1),
    };
    check(['point', 'sphere', 'box'].includes(this.o.shape), `bad shape ${this.o.shape}`);
    for (const [name, v] of Object.entries({
      position: this.o.position, direction: this.o.direction, color: this.o.color,
      colorEnd: this.o.colorEnd, gravity: this.o.gravity, wind: this.o.wind,
    })) check(V3.finite(v as Vec3), `${name} must be finite Vec3`);
    check(V3.len(this.o.direction) > 1e-12, 'direction must be non-zero');
    this.random = rng(this.o.seed);
  }
  get count() { return this.particles.length; }
  private spawn() {
    if (this.particles.length >= this.o.maxParticles) { this.dropped++; return; }
    const r = this.random;
    const pos = [...this.o.position] as Vec3;
    if (this.o.shape === 'sphere') {
      // Uniform in sphere via rejection-free direction + cube-root radius.
      const theta = r() * Math.PI * 2, z = r() * 2 - 1;
      const s = Math.sqrt(Math.max(0, 1 - z * z));
      const rad = this.o.shapeRadius * Math.cbrt(r());
      pos[0] += s * Math.cos(theta) * rad;
      pos[1] += z * rad;
      pos[2] += s * Math.sin(theta) * rad;
    } else if (this.o.shape === 'box') {
      for (let i = 0; i < 3; i++) pos[i] += (r() * 2 - 1) * this.o.shapeRadius;
    }
    // Direction: rotate mean direction by a random cone angle.
    const dir = V3.norm(this.o.direction);
    const helper: Vec3 = Math.abs(dir[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const tangent = V3.norm(V3.cross(dir, helper));
    const bitangent = V3.cross(dir, tangent);
    const cone = (this.o.coneAngleDeg * Math.PI / 180) * Math.sqrt(r());
    const phi = r() * Math.PI * 2;
    const velDir = V3.norm(V3.add(
      V3.scale(dir, Math.cos(cone)),
      V3.add(V3.scale(tangent, Math.sin(cone) * Math.cos(phi)),
             V3.scale(bitangent, Math.sin(cone) * Math.sin(phi)))));
    const speed = this.o.speed * (1 + (r() * 2 - 1) * this.o.speedSpread);
    const life = this.o.life * (1 + (r() * 2 - 1) * this.o.lifeSpread);
    this.particles.push({ pos, vel: V3.scale(velDir, speed), age: 0, life });
    this.emitted++;
  }
  burst(n: number) {
    check(Number.isInteger(n) && n >= 0 && n <= 1_000_000, 'burst count out of range');
    for (let i = 0; i < n; i++) this.spawn();
  }
  step(dt: number): void {
    finiteNum(dt, 'dt', 1e-9, 0.25);
    this.accumulator += this.o.rate * dt;
    const toEmit = Math.floor(this.accumulator);
    this.accumulator -= toEmit;
    for (let i = 0; i < toEmit; i++) this.spawn();
    const dragFactor = Math.exp(-this.o.drag * dt);
    const alive: Particle[] = [];
    for (const p of this.particles) {
      p.age += dt;
      if (p.age >= p.life) continue;
      p.vel = V3.add(V3.scale(p.vel, dragFactor),
        V3.scale(V3.add(this.o.gravity, this.o.wind), dt));
      p.pos = V3.add(p.pos, V3.scale(p.vel, dt));
      if (this.o.floorY !== null && p.pos[1] < this.o.floorY) {
        p.pos[1] = this.o.floorY;
        if (p.vel[1] < 0) p.vel[1] = -p.vel[1] * this.o.floorBounce;
        p.vel[0] *= 0.8; p.vel[2] *= 0.8; // floor friction
      }
      alive.push(p);
    }
    this.particles = alive;
  }
  snapshot(): ParticleSnapshot {
    const positions: number[] = [], sizes: number[] = [],
      colors: number[] = [], opacities: number[] = [];
    for (const p of this.particles) {
      const u = clamp(p.age / p.life, 0, 1);
      positions.push(...p.pos);
      sizes.push(this.o.size + (this.o.sizeEnd - this.o.size) * u);
      const c = V3.lerp(this.o.color, this.o.colorEnd, u);
      colors.push(clamp(c[0], 0, 1), clamp(c[1], 0, 1), clamp(c[2], 0, 1));
      // Fade in/out over the first/last 10% of life.
      opacities.push(clamp(Math.min(u / 0.1, (1 - u) / 0.1, 1), 0, 1));
    }
    return { count: this.particles.length, positions, sizes, colors, opacities };
  }
  clear() { this.particles = []; this.accumulator = 0; }
}
