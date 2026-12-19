/**
 * meshboolean benchmark: bun meshboolean/bench.ts
 * Prints wall time (median of runs), output size and volume error against
 * the volume identity union + intersection = a + b where applicable.
 * Not a test; numbers depend on the machine. Shared-CPU VMs read slow.
 */
import { booleanDifference, booleanIntersection, booleanUnion, signedVolume } from './index';

type Mesh = { name: string; positions: number[]; indices: number[] };

function box(cx: number, cy: number, cz: number, s: number): Mesh {
  const h = s / 2;
  const p: number[] = [];
  for (const z of [cz - h, cz + h]) for (const y of [cy - h, cy + h]) for (const x of [cx - h, cx + h]) p.push(x, y, z);
  // verts: 0..3 z-, 4..7 z+ (x fastest, then y)
  return {
    name: 'box', positions: p,
    indices: [0, 2, 3, 0, 3, 1, 4, 5, 7, 4, 7, 6, 0, 1, 5, 0, 5, 4, 2, 6, 7, 2, 7, 3, 0, 4, 6, 0, 6, 2, 1, 3, 7, 1, 7, 5],
  };
}

function sphere(cx: number, r: number, W: number, H: number): Mesh {
  const positions: number[] = [cx, r, 0];
  for (let j = 1; j < H; j++) {
    const phi = (Math.PI * j) / H;
    for (let i = 0; i < W; i++) {
      const th = (2 * Math.PI * i) / W;
      positions.push(cx + r * Math.sin(phi) * Math.cos(th), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(th));
    }
  }
  const bottom = positions.length / 3;
  positions.push(cx, -r, 0);
  const ring = (j: number, i: number) => 1 + (j - 1) * W + ((i % W) + W) % W;
  const indices: number[] = [];
  for (let i = 0; i < W; i++) indices.push(0, ring(1, i + 1), ring(1, i));
  for (let j = 1; j < H - 1; j++)
    for (let i = 0; i < W; i++) {
      const a = ring(j, i), b = ring(j, i + 1), c = ring(j + 1, i + 1), d = ring(j + 1, i);
      indices.push(a, b, c, a, c, d);
    }
  for (let i = 0; i < W; i++) indices.push(bottom, ring(H - 1, i), ring(H - 1, i + 1));
  return { name: 'sphere', positions, indices };
}

function cylinder(r: number, h: number, segs: number): Mesh {
  const positions: number[] = [];
  for (const y of [-h / 2, h / 2])
    for (let i = 0; i < segs; i++) {
      const t = (2 * Math.PI * i) / segs;
      positions.push(r * Math.cos(t), y, r * Math.sin(t));
    }
  const bottomC = positions.length / 3; positions.push(0, -h / 2, 0);
  const topC = positions.length / 3; positions.push(0, h / 2, 0);
  const indices: number[] = [];
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % segs;
    indices.push(i, segs + i, segs + j, i, segs + j, j);
    indices.push(bottomC, i, j);
    indices.push(topC, segs + j, segs + i);
  }
  return { name: 'cylinder', positions, indices };
}

function bench(label: string, runs: number, fn: () => { tris: number; volume: number }): void {
  const times: number[] = [];
  let out = { tris: 0, volume: 0 };
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    out = fn();
    times.push(performance.now() - t0);
  }
  times.sort((x, y) => x - y);
  const median = times[Math.floor(times.length / 2)]!;
  console.log(
    `${label.padEnd(46)} median ${median.toFixed(1).padStart(9)} ms  ` +
    `out ${String(out.tris).padStart(7)} tris  vol ${out.volume.toFixed(6)}`);
}

console.log('meshboolean bench (median wall time)');
bench('box union box (12+12 tris)', 21, () => {
  const r = booleanUnion(box(0, 0, 0, 2), box(1, 0, 0, 2));
  return { tris: r.stats.outputTriangles, volume: r.stats.outputVolume };
});
for (const [W, H] of [[16, 12], [24, 16], [32, 24], [48, 32], [64, 48]] as const) {
  const a = sphere(0, 1, W, H), b = sphere(1, 1, W, H);
  const tris = a.indices.length / 3;
  bench(`sphere union sphere (${tris}+${tris} tris)`, tris > 3000 ? 3 : 5, () => {
    const r = booleanUnion(a, b);
    return { tris: r.stats.outputTriangles, volume: r.stats.outputVolume };
  });
}
{
  const ball = sphere(0, 1, 48, 32);
  const drill = cylinder(0.4, 3, 48);
  bench(`sphere(${ball.indices.length / 3}) - cylinder(${drill.indices.length / 3})`, 3, () => {
    const r = booleanDifference(ball, drill);
    return { tris: r.stats.outputTriangles, volume: r.stats.outputVolume };
  });
  const a = sphere(0, 1, 32, 24), b = sphere(1, 1, 32, 24);
  const u = booleanUnion(a, b).stats.outputVolume;
  const i = booleanIntersection(a, b).stats.outputVolume;
  const identityError = Math.abs(u + i - signedVolume(a.positions, a.indices) - signedVolume(b.positions, b.indices));
  console.log(`volume identity |union+intersection-a-b| (32x24 spheres): ${identityError.toExponential(3)}`);
}
