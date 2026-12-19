/**
 * Semantic-geometry benchmarks (Alpha.5). Run:
 *   bun --no-env-file semantic/bench.ts
 * Prints JSON timings (median of 3 after one warmup) at three scales so
 * regressions are visible without a benchmark framework. Correctness
 * anchors are asserted inline — a fast wrong answer fails the bench.
 */
import {
  clearanceBetween, fillHoles, generateUvs, selectFaces, wallThickness,
  type SemanticMesh,
} from './index';

/** UV sphere, ~2*lat*lon triangles, radius 0.5, material by hemisphere. */
function sphere(lat: number, lon: number): SemanticMesh {
  const positions: number[] = [], indices: number[] = [], faceMaterials: (string | null)[] = [];
  for (let i = 0; i <= lat; i++) {
    const phi = (i / lat) * Math.PI;
    for (let j = 0; j <= lon; j++) {
      const theta = (j / lon) * Math.PI * 2;
      positions.push(0.5 * Math.sin(phi) * Math.cos(theta), 0.5 * Math.cos(phi), 0.5 * Math.sin(phi) * Math.sin(theta));
    }
  }
  for (let i = 0; i < lat; i++) for (let j = 0; j < lon; j++) {
    const a = i * (lon + 1) + j, b = a + lon + 1;
    indices.push(a, a + 1, b, b, a + 1, b + 1);
    faceMaterials.push(i < lat / 2 ? 'north' : 'south', i < lat / 2 ? 'north' : 'south');
  }
  return { name: `sphere-${lat}x${lon}`, positions, indices, faceMaterials };
}

function bench(label: string, fn: () => void): { label: string; medianMs: number } {
  fn(); // warmup (JIT)
  const times: number[] = [];
  for (let r = 0; r < 3; r++) {
    const start = performance.now();
    fn();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return { label, medianMs: Math.round(times[1]! * 100) / 100 };
}

const results: { label: string; triangles: number; medianMs: number }[] = [];
for (const [lat, lon] of [[16, 32], [64, 128], [128, 256]] as const) {
  const mesh = sphere(lat, lon);
  const triangles = mesh.indices.length / 3;
  const shifted: SemanticMesh = {
    ...mesh, name: 'shifted',
    positions: mesh.positions.map((v, i) => (i % 3 === 0 ? v + 1.2 : v)),
  };
  const mid = Math.floor(triangles / 2);
  const damaged: SemanticMesh = {
    ...mesh, name: 'damaged',
    indices: [...mesh.indices.slice(0, mid * 3), ...mesh.indices.slice((mid + 100) * 3)],
    faceMaterials: [...mesh.faceMaterials!.slice(0, mid), ...mesh.faceMaterials!.slice(mid + 100)],
  };
  const runs = [
    bench('select material+normal', () => {
      const r = selectFaces([{ id: 's', name: 's', mesh }],
        { materials: ['north'], normal: { direction: [0, 1, 0], maxAngleDeg: 45 } });
      if (!r.totals.selectedFaces) throw new Error('select anchor failed');
    }),
    bench('thickness', () => {
      const r = wallThickness(mesh, { maxSamples: 5000 });
      if (!r.measured) throw new Error('thickness anchor failed');
    }),
    bench('clearance vs shifted copy', () => {
      const r = clearanceBetween(mesh, shifted);
      if (Math.abs(r.distance - 0.2) > 0.02) throw new Error(`clearance anchor failed: ${r.distance}`);
    }),
    bench('uv spherical', () => {
      const r = generateUvs(mesh, { projection: 'spherical' });
      if (!r.mesh.uvs.length) throw new Error('uv anchor failed');
    }),
    bench('fill holes (100 faces removed)', () => {
      const r = fillHoles(damaged, { maxEdges: 4096, fillMaterial: 'patch' });
      if (!r.filled) throw new Error('fill anchor failed');
    }),
  ];
  for (const run of runs) results.push({ triangles, ...run });
}
console.log(JSON.stringify({ bench: 'semantic-alpha5', results }, null, 2));
