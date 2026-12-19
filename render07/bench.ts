/**
 * Alpha 7 render benchmarks. Run: bun render07/bench.ts
 * Prints JSON medians. Requires the native ray worker for the ray rows
 * (cargo build --locked --release --manifest-path render04/Cargo.toml);
 * rows are skipped with a note when it is missing. Timings are machine
 * measurements, not guarantees; record the machine alongside any quote.
 */
import { stillLife } from '../render04/fixture'
import { renderPro, rayAvailable } from '../render04/index'
import { bilateralDenoise, ssao, dofPost, applyFog } from './post'
import { bakeVertexAO } from './vertex-ao'
import { buildEnvMips, sampleEnvRough } from './env'

function median(fn: () => void, runs = 3): number {
  const times: number[] = []
  for (let i = 0; i < runs; i++) {
    const t = performance.now()
    fn()
    times.push(performance.now() - t)
  }
  return times.sort((a, b) => a - b)[Math.floor(runs / 2)]
}
const round = (v: number) => Math.round(v * 10) / 10

const results: Record<string, unknown> = {
  machine: `${process.platform} ${process.arch}`,
  note: 'median of 3 (ray rows: 2), milliseconds unless noted',
}

if (rayAvailable()) {
  const scene = stillLife()
  const base = { width: 192, height: 108, views: ['perspective'] as const, azimuth: 0, elevation: 12 }
  const env = { width: 64, height: 32, rgb: new Float32Array(64 * 32 * 3).fill(0.35) }
  const rows: Record<string, object> = {}
  for (const [name, opts] of Object.entries({
    'ray 192x108 spp4 bounces3': { ...base, spp: 4, bounces: 3 },
    'ray 192x108 spp4 bounces3 +HDRI': { ...base, spp: 4, bounces: 3, env },
    'ray 192x108 spp4 bounces3 +HDRI+fog+ao8': {
      ...base, spp: 4, bounces: 3, env, fog: { density: 0.25, heightFalloff: 0.5 }, aoSamples: 8,
    },
    'ray 192x108 spp16 bounces4 (studio-ish)': { ...base, spp: 16, bounces: 4 },
    'ray 192x108 spp4 denoise off': { ...base, spp: 4, bounces: 3, denoise: false },
  })) {
    let stats: ReturnType<typeof renderPro>['stats'] | undefined
    const ms = median(() => { stats = renderPro(scene, opts as never).stats }, 2)
    rows[name] = {
      wallMs: round(ms),
      nativeMs: round(stats!.nativeMs),
      traceMs: stats!.traceMs === null ? null : round(stats!.traceMs),
      denoiseMs: stats!.denoiseMs === null ? null : round(stats!.denoiseMs),
      triangles: stats!.triangles,
      samples: stats!.samples,
      msPerSample: round(ms / stats!.samples * 1000) / 1000,
    }
  }
  results.ray = rows
} else {
  results.ray = 'skipped: native worker not built'
}

// Post effects on a 512x288 linear buffer.
const W = 512, H = 288
const rgb = new Float32Array(W * H * 3)
const depth = new Float32Array(W * H)
const normals = new Float32Array(W * H * 3)
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const i = y * W + x
  rgb.set([0.4 + 0.2 * Math.sin(x / 40), 0.35, 0.3 + 0.2 * Math.cos(y / 30)], i * 3)
  depth[i] = 4 + Math.sin(x / 60) + (x > W / 2 ? 1.5 : 0)
  normals.set([0, 0, -1], i * 3)
}
results.post512x288 = {
  bilateralRadius2Ms: round(median(() => bilateralDenoise({ width: W, height: H, rgb, depth, normals }))),
  ssao16Ms: round(median(() => ssao({ width: W, height: H, depth, normals, tanHalfFov: 0.5, radius: 0.5, samples: 16 }))),
  dofMaxRadius8Ms: round(median(() => dofPost({ width: W, height: H, rgb, depth, focusDistance: 4, maxRadius: 8 }))),
  fogMs: round(median(() => applyFog({ width: W, height: H, rgb, depth, density: 0.08, color: [0.6, 0.65, 0.7] }))),
}

// Baked vertex AO on a subdivided plane with a box occluder (approx 2k verts).
{
  const positions: number[] = [], indices: number[] = []
  const N = 40
  for (let y = 0; y <= N; y++) for (let x = 0; x <= N; x++) positions.push(x / N * 4 - 2, 0, y / N * 4 - 2)
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const a = y * (N + 1) + x, b = a + 1, c = a + N + 1, d = c + 1
    indices.push(a, c, b, b, c, d)
  }
  const base = positions.length / 3
  positions.push(-1, 0.6, -1, 1, 0.6, -1, 1, 0.6, 1, -1, 0.6, 1)
  indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
  results.vertexAo = {
    vertices: positions.length / 3, triangles: indices.length / 3, samples: 32,
    ms: round(median(() => bakeVertexAO({ positions, indices, samples: 32, maxDistance: 3 }), 1)),
  }
}

// Environment mip build + rough sampling throughput.
{
  const env = { width: 1024, height: 512, rgb: new Float32Array(1024 * 512 * 3).fill(0.5) }
  const mips = buildEnvMips(env)
  const dirs: [number, number, number][] = Array.from({ length: 1024 }, (_, i) => {
    const a = i * 2.399963
    return [Math.cos(a), Math.sin(i / 100), Math.sin(a)]
  })
  results.env = {
    mipBuild1024x512Ms: round(median(() => buildEnvMips(env))),
    roughSamplesPerMs: Math.round(100 * 1024 / median(() => {
      for (let r = 0; r < 100; r++) for (const d of dirs) sampleEnvRough(mips, d, 0.6)
    })),
  }
}

console.log(JSON.stringify(results, null, 2))
