/**
 * Metallic-roughness PBR evaluation (GGX + Smith + Schlick), Alpha 7.
 *
 * Mirrors the shading model of the native ray worker so CPU-side material
 * previews, tests and energy checks agree with rendered output. Pure math,
 * scene-linear values, no clamping of HDR radiance.
 */
import type { Vec3 } from './env'
export type { Vec3 }

export interface PbrMaterial {
  /** Linear base colour, each channel 0..1. */
  baseColor: Vec3
  metallic: number
  roughness: number
  /** Index of refraction for the dielectric F0. Default 1.5. */
  ior?: number
}

function fail(msg: string): never { throw new RangeError('render07 pbr: ' + msg) }
const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

export function validateMaterial(m: PbrMaterial): Required<PbrMaterial> {
  if (!m || typeof m !== 'object') fail('expected a material object')
  const { baseColor, metallic, roughness, ior = 1.5 } = m
  if (!Array.isArray(baseColor) || baseColor.length !== 3 ||
      baseColor.some(v => !Number.isFinite(v) || v < 0 || v > 1))
    fail('baseColor must be three finite values in 0..1')
  if (!Number.isFinite(metallic) || metallic < 0 || metallic > 1) fail('metallic must be in 0..1')
  if (!Number.isFinite(roughness) || roughness < 0 || roughness > 1) fail('roughness must be in 0..1')
  if (!Number.isFinite(ior) || ior < 1 || ior > 5) fail('ior must be in 1..5')
  return { baseColor: [...baseColor] as Vec3, metallic, roughness, ior }
}

function unit(v: readonly number[], name: string): Vec3 {
  if (!v || v.length !== 3 || ![v[0], v[1], v[2]].every(x => typeof x === 'number' && Number.isFinite(x)))
    fail(name + ' must be finite [x,y,z]')
  const len = Math.hypot(v[0], v[1], v[2])
  if (!Number.isFinite(len) || len < 1e-12) fail(name + ' must be finite and non-zero')
  return [v[0] / len, v[1] / len, v[2] / len]
}
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

/** Normal-incidence reflectance: dielectric from IOR, tinted by base colour for metals. */
export function f0(material: PbrMaterial): Vec3 {
  const m = validateMaterial(material)
  const d = Math.pow((m.ior - 1) / (m.ior + 1), 2)
  return [0, 1, 2].map(c => d + (m.baseColor[c] - d) * m.metallic) as Vec3
}

export function schlick(cosTheta: number, f0v: Vec3): Vec3 {
  if (!Number.isFinite(cosTheta)) fail('cosTheta must be finite')
  if (!Array.isArray(f0v) || f0v.length !== 3
      || f0v.some(v => typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1))
    fail('f0 must be three finite values in 0..1')
  const p = Math.pow(1 - clamp01(cosTheta), 5)
  return [0, 1, 2].map(c => f0v[c] + (1 - f0v[c]) * p) as Vec3
}

/** GGX normal distribution. alpha = roughness^2, floored to avoid a delta spike. */
export function ggxD(cosNH: number, roughness: number): number {
  if (!Number.isFinite(cosNH) || !Number.isFinite(roughness) || roughness < 0 || roughness > 1)
    fail('ggxD needs finite cosNH and roughness in 0..1')
  const a = Math.max(0.006, roughness * roughness)
  const a2 = a * a
  const denom = cosNH * cosNH * (a2 - 1) + 1
  return a2 / (Math.PI * denom * denom)
}

/** Height-correlated Smith visibility term (already includes 1/(4 nl nv)). */
export function smithVisibility(cosNL: number, cosNV: number, roughness: number): number {
  if (![cosNL, cosNV, roughness].every(Number.isFinite) || roughness < 0 || roughness > 1)
    fail('smithVisibility needs finite cosines and roughness in 0..1')
  const a = Math.max(0.006, roughness * roughness)
  const a2 = a * a
  const gl = cosNV * Math.sqrt(cosNL * cosNL * (1 - a2) + a2)
  const gv = cosNL * Math.sqrt(cosNV * cosNV * (1 - a2) + a2)
  return 0.5 / Math.max(1e-9, gl + gv)
}

/**
 * Full BRDF (diffuse + specular), per steradian. Multiply by incoming
 * radiance and cosNL for outgoing radiance. Returns zero below the horizon.
 */
export function evaluateBRDF(material: PbrMaterial, normal: readonly number[],
    lightDir: readonly number[], viewDir: readonly number[]): Vec3 {
  const m = validateMaterial(material)
  const n = unit(normal, 'normal'), l = unit(lightDir, 'lightDir'), v = unit(viewDir, 'viewDir')
  const nl = dot(n, l), nv = dot(n, v)
  if (nl <= 0 || nv <= 0) return [0, 0, 0]
  const h = unit([l[0] + v[0], l[1] + v[1], l[2] + v[2]], 'halfVector')
  const nh = Math.max(0, dot(n, h)), vh = clamp01(dot(v, h))
  const F = schlick(vh, f0(m))
  const spec = ggxD(nh, m.roughness) * smithVisibility(nl, nv, m.roughness)
  return [0, 1, 2].map(c => {
    const diffuse = m.baseColor[c] * (1 - m.metallic) * (1 - F[c]) / Math.PI
    return diffuse + F[c] * spec
  }) as Vec3
}

/** Outgoing radiance for one direct light with the given radiance. */
export function directLight(material: PbrMaterial, normal: readonly number[],
    lightDir: readonly number[], viewDir: readonly number[], radiance: Vec3): Vec3 {
  if (!Array.isArray(radiance) || radiance.length !== 3 ||
      radiance.some(v => !Number.isFinite(v) || v < 0))
    fail('radiance must be three finite non-negative values')
  const n = unit(normal, 'normal'), l = unit(lightDir, 'lightDir')
  const nl = Math.max(0, dot(n, l))
  const brdf = evaluateBRDF(material, n, l, viewDir)
  return [0, 1, 2].map(c => brdf[c] * radiance[c] * nl) as Vec3
}

/**
 * Image-based specular approximation (Lagarde roughness-aware Fresnel).
 * envColor should come from sampleEnvRough at the reflection direction.
 * This is an approximation, not a split-sum LUT integration.
 */
export function envSpecular(material: PbrMaterial, envColor: Vec3, cosNV: number): Vec3 {
  const m = validateMaterial(material)
  if (!Array.isArray(envColor) || envColor.length !== 3 ||
      envColor.some(v => !Number.isFinite(v) || v < 0))
    fail('envColor must be three finite non-negative values')
  if (!Number.isFinite(cosNV)) fail('cosNV must be finite')
  const base = f0(m)
  const p = Math.pow(1 - clamp01(cosNV), 5)
  return [0, 1, 2].map(c => {
    const fr = base[c] + (Math.max(1 - m.roughness, base[c]) - base[c]) * p
    return envColor[c] * fr
  }) as Vec3
}

/** Diffuse image-based term: base colour split by metallic and Fresnel at normal incidence. */
export function envDiffuse(material: PbrMaterial, irradiance: Vec3): Vec3 {
  const m = validateMaterial(material)
  if (!Array.isArray(irradiance) || irradiance.length !== 3 ||
      irradiance.some(v => !Number.isFinite(v) || v < 0))
    fail('irradiance must be three finite non-negative values')
  const F = f0(m)
  return [0, 1, 2].map(c =>
    m.baseColor[c] * (1 - m.metallic) * (1 - F[c]) * irradiance[c]) as Vec3
}
