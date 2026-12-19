import { test, expect } from 'bun:test'
import {
  sampleEnv, buildEnvMips, sampleEnvRough, envIrradiance, envMean, gradientEnv,
  f0, schlick, evaluateBRDF, directLight, envSpecular, envDiffuse,
  bilateralDenoise, ssao, dofPost, applyFog, pcfShadow, ProgressiveAccumulator,
  bakeVertexAO, type EnvImage, type Vec3,
} from './index'

const constEnv = (c: Vec3, w = 8, h = 4): EnvImage => {
  const rgb = new Float32Array(w * h * 3)
  for (let i = 0; i < w * h; i++) rgb.set(c, i * 3)
  return { width: w, height: h, rgb }
}
const mean = (a: Float32Array) => a.reduce((s, v) => s + v, 0) / a.length
const variance = (a: Float32Array) => { const m = mean(a); return mean(Float32Array.from(a, v => (v - m) ** 2)) }

// --------------------------------------------------------------------- env
test('env: constant panorama is exact in every direction and at every roughness', () => {
  const env = constEnv([0.2, 0.4, 0.6])
  const mips = buildEnvMips(env)
  for (const dir of [[1, 0, 0], [0, 1, 0], [0.3, -0.8, 0.52], [-1, 0.01, -0.01]] as Vec3[]) {
    expect(sampleEnv(env, dir)).toEqual([0.20000000298023224, 0.4000000059604645, 0.6000000238418579])
    const rough = sampleEnvRough(mips, dir, 0.85)
    rough.forEach((v, c) => expect(v).toBeCloseTo([0.2, 0.4, 0.6][c], 6))
  }
  expect(envIrradiance(mips, [0, 1, 0])[1]).toBeCloseTo(0.4, 6)
  expect(envMean(env)[2]).toBeCloseTo(0.6, 6)
})

test('env: bilinear interpolation, seam wrap and roughness blur toward the mean', () => {
  // Left half red, right half blue in longitude.
  const w = 16, h = 8, rgb = new Float32Array(w * h * 3)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++)
    rgb.set(x < w / 2 ? [1, 0, 0] : [0, 0, 1], (y * w + x) * 3)
  const env = { width: w, height: h, rgb }
  const mips = buildEnvMips(env)
  // Seam: directions either side of the atan2 wrap must agree (no hard seam).
  const a = sampleEnv(env, [-1, 0, 0.002]), b = sampleEnv(env, [-1, 0, -0.002])
  a.forEach((v, c) => expect(Math.abs(v - b[c])).toBeLessThan(0.05))
  // Sharp sample deep in the red half is red; rough sample mixes toward mean.
  const sharp = sampleEnvRough(mips, [0, 0, -1], 0)
  const rough = sampleEnvRough(mips, [0, 0, -1], 1)
  expect(Math.max(...sharp)).toBeGreaterThan(0.9)
  expect(Math.abs(rough[0] - 0.5)).toBeLessThan(Math.abs(sharp[0] - 0.5))
  expect(Math.abs(rough[2] - 0.5)).toBeLessThan(0.15)
  // Mip chain ends at 1x1 near the panorama mean.
  const last = mips[mips.length - 1]
  expect([last.width, last.height]).toEqual([1, 1])
  expect(last.rgb[0]).toBeCloseTo(0.5, 5)
})

test('env: gradient sky, malformed inputs rejected', () => {
  const sky = gradientEnv([0.3, 0.5, 0.9], [0.8, 0.8, 0.8], [0.1, 0.1, 0.1])
  expect(sampleEnv(sky, [0, 1, 0])[2]).toBeGreaterThan(sampleEnv(sky, [0, -1, 0])[2])
  expect(() => sampleEnv({ width: 2, height: 2, rgb: new Float32Array(3) }, [1, 0, 0])).toThrow(/render07/)
  expect(() => sampleEnv(constEnv([Number.NaN, 0, 0]), [1, 0, 0])).toThrow(/radiance/)
  expect(() => sampleEnv(constEnv([-1, 0, 0]), [1, 0, 0])).toThrow(/radiance/)
  expect(() => sampleEnv(constEnv([1, 1, 1]), [0, 0, 0])).toThrow(/direction/)
  expect(() => sampleEnvRough([], [1, 0, 0], 0.5)).toThrow(/mips/)
  expect(() => sampleEnvRough(buildEnvMips(constEnv([1, 1, 1])), [1, 0, 0], 2)).toThrow(/roughness/)
})

// --------------------------------------------------------------------- pbr
test('pbr: F0, Fresnel limits and metal/dielectric split', () => {
  expect(f0({ baseColor: [1, 1, 1], metallic: 0, roughness: 0.5 })[0]).toBeCloseTo(0.04, 6)
  expect(f0({ baseColor: [0.9, 0.6, 0.2], metallic: 1, roughness: 0.5 })).toEqual([0.9, 0.6, 0.2])
  expect(schlick(1, [0.04, 0.04, 0.04])[0]).toBeCloseTo(0.04, 9)
  expect(schlick(0, [0.04, 0.04, 0.04])[0]).toBeCloseTo(1, 9)
  // Metal has no diffuse: with light/view at grazing-ish angles the BRDF is
  // tinted by base colour; dielectric diffuse is not.
  const n: Vec3 = [0, 1, 0]
  const metal = evaluateBRDF({ baseColor: [1, 0, 0], metallic: 1, roughness: 1 }, n, [0.5, 0.86, 0], [0.5, 0.86, 0])
  expect(metal[1]).toBeLessThan(metal[0] * 0.2)
  expect(evaluateBRDF({ baseColor: [1, 1, 1], metallic: 0, roughness: 0.5 }, n, [0, -1, 0], n)).toEqual([0, 0, 0])
})

test('pbr: hemisphere energy never exceeds 1 (no free energy)', () => {
  // Integrate BRDF * cos(theta) over the hemisphere for fixed view = normal.
  const integrate = (metallic: number, roughness: number) => {
    const mat = { baseColor: [0.9, 0.9, 0.9] as Vec3, metallic, roughness }
    let total = 0
    const nTheta = 180, nPhi = 72
    for (let i = 0; i < nTheta; i++) {
      const theta = (i + 0.5) / nTheta * Math.PI / 2
      for (let j = 0; j < nPhi; j++) {
        const phi = (j + 0.5) / nPhi * 2 * Math.PI
        const l: Vec3 = [Math.sin(theta) * Math.cos(phi), Math.cos(theta), Math.sin(theta) * Math.sin(phi)]
        const brdf = evaluateBRDF(mat, [0, 1, 0], l, [0, 1, 0])
        total += brdf[0] * Math.cos(theta) * Math.sin(theta)
      }
    }
    return total * (Math.PI / 2 / nTheta) * (2 * Math.PI / nPhi)
  }
  for (const metallic of [0, 1]) {
    for (const roughness of [0.05, 0.3, 0.7, 1]) {
      const e = integrate(metallic, roughness)
      expect(e).toBeLessThan(1.02)
      expect(e).toBeGreaterThan(0.25) // not a black hole either
    }
  }
  // Rougher = broader, lower peak.
  const peak = (roughness: number) =>
    evaluateBRDF({ baseColor: [1, 1, 1], metallic: 1, roughness }, [0, 1, 0], [0, 1, 0], [0, 1, 0])[0]
  expect(peak(0.1)).toBeGreaterThan(peak(0.9) * 3)
})

test('pbr: direct light, env terms, malformed materials', () => {
  const mat = { baseColor: [0.5, 0.5, 0.5] as Vec3, metallic: 0, roughness: 0.8 }
  const lit = directLight(mat, [0, 1, 0], [0, 1, 0], [0, 1, 0], [3, 3, 3])
  expect(lit[0]).toBeGreaterThan(0.3)
  expect(lit[0]).toBeLessThan(1.6)
  // Grazing env reflection is stronger than normal-incidence for dielectric.
  const normal = envSpecular(mat, [1, 1, 1], 1)[0]
  const grazing = envSpecular(mat, [1, 1, 1], 0.05)[0]
  expect(grazing).toBeGreaterThan(normal * 4)
  expect(envDiffuse({ ...mat, metallic: 1 }, [1, 1, 1])).toEqual([0, 0, 0])
  expect(() => f0({ baseColor: [2, 0, 0], metallic: 0, roughness: 0 })).toThrow(/baseColor/)
  expect(() => evaluateBRDF({ baseColor: [1, 1, 1], metallic: 0, roughness: Number.NaN }, [0, 1, 0], [0, 1, 0], [0, 1, 0])).toThrow(/roughness/)
  expect(() => directLight(mat, [0, 1, 0], [0, 1, 0], [0, 1, 0], [-1, 0, 0])).toThrow(/radiance/)
})

// ------------------------------------------------------------------ post
test('bilateral: constant image unchanged, noise reduced, step edge preserved', () => {
  const w = 32, h = 32
  const flat = new Float32Array(w * h * 3).fill(0.4)
  expect(bilateralDenoise({ width: w, height: h, rgb: flat })).toEqual(flat)

  // Deterministic pseudo-noise around 0.5.
  const noisy = new Float32Array(w * h * 3)
  let seed = 42
  const rand = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
  for (let i = 0; i < noisy.length; i++) noisy[i] = 0.5 + (rand() - 0.5) * 0.3
  const denoised = bilateralDenoise({ width: w, height: h, rgb: noisy })
  expect(variance(denoised)).toBeLessThan(variance(noisy) * 0.45)
  expect(mean(denoised)).toBeCloseTo(mean(noisy), 2)

  // Hard vertical step: pixels away from the edge keep their side's value.
  const step = new Float32Array(w * h * 3)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++)
    step.set(x < w / 2 ? [0.05, 0.05, 0.05] : [0.95, 0.95, 0.95], (y * w + x) * 3)
  const out = bilateralDenoise({ width: w, height: h, rgb: step })
  expect(out[(16 * w + 4) * 3]).toBeLessThan(0.12)
  expect(out[(16 * w + 27) * 3]).toBeGreaterThan(0.88)
  expect(() => bilateralDenoise({ width: w, height: h, rgb: new Float32Array(3) })).toThrow(/rgb/)
  expect(() => bilateralDenoise({ width: w, height: h, rgb: flat, radius: 0 })).toThrow(/radius/)
  const nan = new Float32Array(flat); nan[0] = Number.NaN
  expect(() => bilateralDenoise({ width: w, height: h, rgb: nan })).toThrow(/finite/)
})

test('ssao: flat wall unoccluded, occluder step darkens the corner', () => {
  const w = 48, h = 48
  const normals = new Float32Array(w * h * 3)
  for (let i = 0; i < w * h; i++) normals.set([0, 0, -1], i * 3)
  const flatDepth = new Float32Array(w * h).fill(5)
  const flat = ssao({ width: w, height: h, depth: flatDepth, normals, tanHalfFov: 0.5, radius: 0.6 })
  expect(Math.min(...flat)).toBeGreaterThan(0.92)

  // Left half is a nearer wall; pixels just right of the step sit in a corner.
  const stepDepth = new Float32Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++)
    stepDepth[y * w + x] = x < w / 2 ? 4.4 : 5
  const ao = ssao({ width: w, height: h, depth: stepDepth, normals, tanHalfFov: 0.5, radius: 1, bias: 0.005, samples: 32 })
  const corner = ao[24 * w + w / 2 + 2]
  const open = ao[24 * w + w - 4]
  expect(corner).toBeLessThan(open - 0.05)
  expect(open).toBeGreaterThan(0.9)
  // Background stays 1.
  const bgDepth = new Float32Array(w * h).fill(Infinity)
  expect(ssao({ width: w, height: h, depth: bgDepth, normals, tanHalfFov: 0.5 })[0]).toBe(1)
  expect(() => ssao({ width: w, height: h, depth: flatDepth, normals, tanHalfFov: 0 })).toThrow(/tanHalfFov/)
  const nanDepth = new Float32Array(flatDepth); nanDepth[3] = Number.NaN
  expect(() => ssao({ width: w, height: h, depth: nanDepth, normals, tanHalfFov: 0.5 })).toThrow(/NaN/)
})

test('dof: focus plane sharp, defocus spreads a point, malformed rejected', () => {
  const w = 41, h = 41
  const rgb = new Float32Array(w * h * 3)
  rgb.set([10, 10, 10], (20 * w + 20) * 3)
  const focused = dofPost({ width: w, height: h, rgb, depth: new Float32Array(w * h).fill(5), focusDistance: 5 })
  expect(focused).toEqual(rgb)
  const blurred = dofPost({ width: w, height: h, rgb, depth: new Float32Array(w * h).fill(10), focusDistance: 5, maxRadius: 6 })
  expect(blurred[(20 * w + 20) * 3]).toBeLessThan(10)
  expect(blurred[(20 * w + 23) * 3]).toBeGreaterThan(0)
  expect(blurred[(2 * w + 2) * 3]).toBe(0)
  // Energy roughly conserved (gather with CoC gating is not exact).
  const sum = (a: Float32Array) => a.reduce((s, v) => s + v, 0)
  expect(sum(blurred)).toBeGreaterThan(sum(rgb) * 0.4)
  expect(sum(blurred)).toBeLessThan(sum(rgb) * 2.5)
  expect(() => dofPost({ width: w, height: h, rgb, depth: new Float32Array(w * h).fill(5), focusDistance: -1 })).toThrow(/focusDistance/)
})

test('fog: identity at zero density, far pixels reach fog colour, height thins upward', () => {
  const w = 4, h = 1
  const rgb = new Float32Array([1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0])
  const depth = new Float32Array([0.1, 2, 20, Infinity])
  const none = applyFog({ width: w, height: h, rgb, depth, density: 0, color: [0, 0, 1] })
  expect(none).toEqual(rgb)
  const fogged = applyFog({ width: w, height: h, rgb, depth, density: 0.5, color: [0, 0, 1] })
  expect(fogged[0]).toBeGreaterThan(0.9)
  expect(fogged[6]).toBeLessThan(0.01)
  expect(fogged[8]).toBeCloseTo(1, 3)
  expect(fogged[11]).toBe(1) // background fully fogged by default
  // Height fog: looking up accumulates less than looking down.
  const up = applyFog({ width: 1, height: 1, rgb: new Float32Array([1, 0, 0]), depth: new Float32Array([4]), density: 0.5, color: [0, 0, 1], heightFalloff: 1, rayY: new Float32Array([1]) })
  const down = applyFog({ width: 1, height: 1, rgb: new Float32Array([1, 0, 0]), depth: new Float32Array([4]), density: 0.5, color: [0, 0, 1], heightFalloff: 1, rayY: new Float32Array([-1]) })
  expect(up[0]).toBeGreaterThan(down[0] + 0.15)
  expect(() => applyFog({ width: w, height: h, rgb, depth, density: 0.5, color: [0, 0, 1], heightFalloff: 1 })).toThrow(/rayY/)
  expect(() => applyFog({ width: w, height: h, rgb, depth, density: -1, color: [0, 0, 1] })).toThrow(/density/)
})

test('pcf: lit, shadowed and penumbra values', () => {
  const w = 8, h = 8
  const map = new Float32Array(w * h).fill(10)
  expect(pcfShadow({ shadowDepth: map, width: w, height: h, u: 4, v: 4, receiverDepth: 5 })).toBe(1)
  expect(pcfShadow({ shadowDepth: map, width: w, height: h, u: 4, v: 4, receiverDepth: 15 })).toBe(0)
  // Half the kernel occluded -> partial visibility (soft edge).
  for (let y = 0; y < h; y++) for (let x = 0; x < 4; x++) map[y * w + x] = 1
  const penumbra = pcfShadow({ shadowDepth: map, width: w, height: h, u: 4, v: 4, receiverDepth: 5, radiusTexels: 2 })
  expect(penumbra).toBeGreaterThan(0.15)
  expect(penumbra).toBeLessThan(0.85)
  // Bias rescues a receiver just behind the stored depth (acne control).
  expect(pcfShadow({ shadowDepth: new Float32Array(w * h).fill(5), width: w, height: h, u: 4, v: 4, receiverDepth: 5.01, bias: 0.02 })).toBe(1)
  expect(() => pcfShadow({ shadowDepth: map, width: w, height: h, u: Number.NaN, v: 0, receiverDepth: 1 })).toThrow(/finite/)
})

test('progressive: exact mean/variance, convergence and active mask', () => {
  const acc = new ProgressiveAccumulator(2, 1)
  acc.add(new Float32Array([1, 2, 3, 0.5, 0.5, 0.5]))
  acc.add(new Float32Array([3, 2, 1, 0.5, 0.5, 0.5]))
  expect(acc.samples).toBe(2)
  expect(Array.from(acc.mean())).toEqual([2, 2, 2, 0.5, 0.5, 0.5])
  // Pixel 1 is constant -> converged; pixel 0 is noisy -> still active.
  const mask = acc.activeMask(0.01)
  expect(mask[0]).toBe(1)
  expect(mask[1]).toBe(0)
  expect(acc.converged(0.01, 2)).toBe(false)
  for (let i = 0; i < 200; i++) acc.add(new Float32Array([2, 2, 2, 0.5, 0.5, 0.5]))
  expect(acc.converged(0.05)).toBe(true)
  expect(() => new ProgressiveAccumulator(0, 1)).toThrow(/dimensions/)
  expect(() => acc.add(new Float32Array(3))).toThrow(/frame/)
  expect(() => new ProgressiveAccumulator(1, 1).mean()).toThrow(/no samples/)
})

// --------------------------------------------------------------- vertex AO
test('vertex AO: open triangle is 1, covered vertex is dark, deterministic', () => {
  const open = bakeVertexAO({
    positions: [0, 0, 0, 1, 0, 0, 0, 1, 0],
    indices: [0, 1, 2],
    samples: 64,
  })
  open.forEach(v => expect(v).toBe(1))

  // Floor vertex under a large ceiling quad 0.5 above.
  const positions = [
    0, 0, 0, // 0: floor centre vertex (normal up via supplied normals)
    -2, 0.5, -2, 2, 0.5, -2, 2, 0.5, 2, -2, 0.5, 2, // ceiling quad
    -2, 0, -2, 2, 0, -2, 2, 0, 2, -2, 0, 2, // floor quad (for bounds)
  ]
  const indices = [1, 2, 3, 1, 3, 4, 5, 6, 7, 5, 7, 8]
  const normals = new Float32Array(positions.length)
  for (let i = 0; i < positions.length / 3; i++) normals.set([0, 1, 0], i * 3)
  const baked = bakeVertexAO({ positions, indices, normals, samples: 128 })
  expect(baked[0]).toBeLessThan(0.35)
  const again = bakeVertexAO({ positions, indices, normals, samples: 128 })
  expect(again).toEqual(baked)
  // Finite radius beyond the ceiling distance restores openness.
  const near = bakeVertexAO({ positions, indices, normals, samples: 128, maxDistance: 0.2 })
  expect(near[0]).toBe(1)
  expect(() => bakeVertexAO({ positions: [0, 0, 0], indices: [0, 1, 2] })).toThrow(/index/)
  expect(() => bakeVertexAO({ positions: [0, 0, Number.NaN, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2] })).toThrow(/finite/)
  expect(() => bakeVertexAO({ positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2], samples: 0 })).toThrow(/samples/)
})

test('QA: render07 NaN guards fail loudly instead of propagating NaN', () => {
  const env = constEnv([0.2, 0.4, 0.6])
  const nanMip: EnvImage = { width: 2, height: 2, rgb: new Float32Array(12).fill(NaN) }
  expect(() => sampleEnvRough([env, nanMip], [0, 1, 0], 0.5)).toThrow(/radiance/)
  expect(() => sampleEnv(env, [NaN, 0, 0])).toThrow(/direction/)
  expect(() => sampleEnv(env, ['1' as never, 0, 0])).toThrow(/direction/)
  expect(() => gradientEnv([1, 1, 1], [0.5, 0.5, 0.5], [0, 0, 0], 100000, 100000)).toThrow(/budget/)
  expect(() => schlick(0.5, [NaN, 0.04, 0.04])).toThrow(/f0/)
  expect(() => schlick(NaN, [0.04, 0.04, 0.04])).toThrow(/cosTheta/)
  const rgb = new Float32Array(4 * 4 * 3).fill(0.5)
  const nanNormals = new Float32Array(4 * 4 * 3).fill(NaN)
  expect(() => bilateralDenoise({ width: 4, height: 4, rgb, normals: nanNormals })).toThrow(/normals/)
  const depth = new Float32Array(16).fill(2)
  expect(() => ssao({ width: 4, height: 4, depth, normals: nanNormals, tanHalfFov: 0.5 })).toThrow(/normals/)
  expect(() => applyFog({
    width: 4, height: 4, rgb, depth, density: 0.1, color: [1, 1, 1],
    heightFalloff: 0.5, rayY: new Float32Array(16).fill(NaN),
  })).toThrow(/rayY/)
})
