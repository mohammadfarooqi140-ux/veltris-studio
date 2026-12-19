/**
 * Equirectangular environment (HDRI) sampling for Alpha 7.
 *
 * Convention matches the native ray worker (render04/src/shade.rs):
 * u = atan2(dir.z, dir.x) / (2*pi) + 0.5, v = acos(dir.y) / pi.
 * Row 0 is the +Y pole. Values are scene-linear radiance, never sRGB bytes.
 * This module is pure: no DOM, GPU, network or file access.
 */
export type Vec3 = [number, number, number]
export interface EnvImage { width: number; height: number; rgb: Float32Array }

const MAX_PIXELS = 2_097_152
const MAX_RADIANCE = 65504

function fail(msg: string): never { throw new RangeError('render07 env: ' + msg) }

export function validateEnv(env: EnvImage): EnvImage {
  if (!env || typeof env !== 'object') fail('expected an environment object')
  const { width, height, rgb } = env
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1)
    fail('width and height must be positive integers')
  if (width > 4096 || height > 2048 || width * height > MAX_PIXELS)
    fail('environment exceeds 4096x2048 / 2M pixel budget')
  if (!(rgb instanceof Float32Array) || rgb.length !== width * height * 3)
    fail('rgb must be a Float32Array of width*height*3')
  for (let i = 0; i < rgb.length; i++) {
    const v = rgb[i]
    if (!Number.isFinite(v) || v < 0 || v > MAX_RADIANCE)
      fail('radiance values must be finite, >= 0 and <= 65504')
  }
  return env
}

function checkDir(dir: readonly number[]): Vec3 {
  if ((!Array.isArray(dir) && !(dir instanceof Float32Array)) || dir.length !== 3
      || ![dir[0], dir[1], dir[2]].every(v => typeof v === 'number' && Number.isFinite(v)))
    fail('direction must be finite [x,y,z]')
  const [x, y, z] = dir as number[]
  const len = Math.hypot(x, y, z)
  if (!Number.isFinite(len) || len < 1e-12) fail('direction must be finite and non-zero')
  return [x / len, y / len, z / len]
}

/** Bilinear sample with horizontal wrap (seamless longitude) and clamped poles. */
export function sampleEnv(env: EnvImage, dir: readonly number[]): Vec3 {
  validateEnv(env)
  const [x, y, z] = checkDir(dir)
  return sampleRaw(env, x, y, z)
}

function sampleRaw(env: EnvImage, x: number, y: number, z: number): Vec3 {
  const { width: w, height: h, rgb } = env
  const u = Math.atan2(z, x) / (2 * Math.PI) + 0.5
  const v = Math.acos(Math.min(1, Math.max(-1, y))) / Math.PI
  const fx = u * w - 0.5
  const fy = Math.min(h - 1, Math.max(0, v * h - 0.5))
  const x0 = Math.floor(fx), y0 = Math.floor(fy)
  const tx = fx - x0, ty = fy - y0
  const xa = ((x0 % w) + w) % w, xb = (xa + 1) % w
  const ya = Math.min(h - 1, y0), yb = Math.min(h - 1, y0 + 1)
  const out: Vec3 = [0, 0, 0]
  for (let c = 0; c < 3; c++) {
    const top = rgb[(ya * w + xa) * 3 + c] * (1 - tx) + rgb[(ya * w + xb) * 3 + c] * tx
    const bot = rgb[(yb * w + xa) * 3 + c] * (1 - tx) + rgb[(yb * w + xb) * 3 + c] * tx
    out[c] = top * (1 - ty) + bot * ty
  }
  return out
}

/**
 * Box-filtered mip chain (wrap in longitude, clamp in latitude).
 * Approximation, not a true GGX prefilter: it blurs uniformly in UV space,
 * so poles are over-blurred. Good enough for rough reflections / irradiance
 * estimates; documented as experimental in docs/rendering-alpha7.md.
 */
export function buildEnvMips(env: EnvImage, maxLevels = 12): EnvImage[] {
  validateEnv(env)
  if (!Number.isInteger(maxLevels) || maxLevels < 1 || maxLevels > 16)
    fail('maxLevels must be an integer in 1..16')
  const levels: EnvImage[] = [{ width: env.width, height: env.height, rgb: env.rgb }]
  while (levels.length < maxLevels) {
    const prev = levels[levels.length - 1]
    if (prev.width === 1 && prev.height === 1) break
    const w = Math.max(1, Math.ceil(prev.width / 2))
    const h = Math.max(1, Math.ceil(prev.height / 2))
    const rgb = new Float32Array(w * h * 3)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let n = 0
        const acc = [0, 0, 0]
        for (let dy = 0; dy < 2; dy++) {
          const sy = Math.min(prev.height - 1, y * 2 + dy)
          for (let dx = 0; dx < 2; dx++) {
            const sx = (x * 2 + dx) % prev.width
            const i = (sy * prev.width + sx) * 3
            acc[0] += prev.rgb[i]; acc[1] += prev.rgb[i + 1]; acc[2] += prev.rgb[i + 2]
            n++
          }
        }
        const o = (y * w + x) * 3
        rgb[o] = acc[0] / n; rgb[o + 1] = acc[1] / n; rgb[o + 2] = acc[2] / n
      }
    }
    levels.push({ width: w, height: h, rgb })
  }
  return levels
}

/** Roughness-aware environment sample: trilinear across the mip chain. */
export function sampleEnvRough(mips: EnvImage[], dir: readonly number[], roughness: number): Vec3 {
  if (!Array.isArray(mips) || mips.length === 0 || mips.length > 16)
    fail('mips must be a non-empty array from buildEnvMips')
  // Validate levels: a hand-built mip chain with NaN radiance would
  // otherwise propagate NaN into every sample instead of failing loudly.
  for (const mip of mips) validateEnv(mip)
  if (!Number.isFinite(roughness) || roughness < 0 || roughness > 1)
    fail('roughness must be in 0..1')
  const [x, y, z] = checkDir(dir)
  const level = Math.pow(roughness, 1.5) * (mips.length - 1)
  const lo = Math.floor(level), hi = Math.min(mips.length - 1, lo + 1), t = level - lo
  const a = sampleRaw(mips[lo], x, y, z)
  if (t === 0 || lo === hi) return a
  const b = sampleRaw(mips[hi], x, y, z)
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
}

/**
 * Diffuse irradiance estimate: fully blurred environment in the normal
 * direction. For a constant environment this returns the constant exactly,
 * so diffuse outgoing = baseColor * irradiance (before Fresnel split).
 */
export function envIrradiance(mips: EnvImage[], normal: readonly number[]): Vec3 {
  return sampleEnvRough(mips, normal, 1)
}

/** Solid-angle weighted mean radiance of the whole panorama. */
export function envMean(env: EnvImage): Vec3 {
  validateEnv(env)
  const acc = [0, 0, 0]
  let weight = 0
  for (let y = 0; y < env.height; y++) {
    const w = Math.sin((y + 0.5) * Math.PI / env.height)
    weight += w * env.width
    for (let x = 0; x < env.width; x++) {
      const i = (y * env.width + x) * 3
      acc[0] += w * env.rgb[i]; acc[1] += w * env.rgb[i + 1]; acc[2] += w * env.rgb[i + 2]
    }
  }
  return [acc[0] / weight, acc[1] / weight, acc[2] / weight]
}

/** Procedural gradient sky as an environment, for scenes without an HDRI file. */
export function gradientEnv(top: Vec3, horizon: Vec3, ground: Vec3, width = 64, height = 32): EnvImage {
  for (const c of [top, horizon, ground])
    if (!Array.isArray(c) || c.length !== 3 || c.some(v => !Number.isFinite(v) || v < 0))
      fail('gradient colours must be finite non-negative RGB triples')
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2
      || width > 4096 || height > 2048 || width * height > MAX_PIXELS)
    fail('gradient size must be at least 2x2 within the 4096x2048 / 2M pixel budget')
  const rgb = new Float32Array(width * height * 3)
  for (let y = 0; y < height; y++) {
    const cosT = Math.cos((y + 0.5) / height * Math.PI) // +1 at zenith, -1 at nadir
    const t = cosT >= 0 ? cosT : -cosT
    const from = horizon, to = cosT >= 0 ? top : ground
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3
      for (let c = 0; c < 3; c++) rgb[i + c] = from[c] + (to[c] - from[c]) * Math.pow(t, 0.65)
    }
  }
  return validateEnv({ width, height, rgb })
}
