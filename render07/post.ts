/**
 * Screen-space post effects for Alpha 7: joint bilateral denoise, SSAO,
 * depth-of-field gather, exponential height fog, PCF shadow sampling and a
 * progressive/adaptive accumulator.
 *
 * All buffers are scene-linear Float32Array RGB (3 floats per pixel) unless
 * noted. Depth convention: positive view-space distance along the camera
 * forward axis; Infinity (or <= 0) marks background. Pure CPU, no DOM/GPU.
 */
import type { Vec3 } from './env'

function fail(msg: string): never { throw new RangeError('render07 post: ' + msg) }
const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

function checkImage(width: number, height: number, rgb: Float32Array, name = 'rgb') {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      width > 8192 || height > 8192 || width * height > 16_777_216)
    fail('image dimensions must be positive integers within a 16M pixel budget')
  if (!(rgb instanceof Float32Array) || rgb.length !== width * height * 3)
    fail(name + ' must be a Float32Array of width*height*3')
  for (let i = 0; i < rgb.length; i++)
    if (!Number.isFinite(rgb[i]) || rgb[i] < 0) fail(name + ' values must be finite and >= 0')
}
function checkDepth(width: number, height: number, depth: Float32Array) {
  if (!(depth instanceof Float32Array) || depth.length !== width * height)
    fail('depth must be a Float32Array of width*height')
  for (let i = 0; i < depth.length; i++)
    if (Number.isNaN(depth[i])) fail('depth must not contain NaN')
}
const isBackground = (d: number) => !Number.isFinite(d) || d <= 0

// ---------------------------------------------------------------- bilateral
export interface BilateralOptions {
  width: number; height: number; rgb: Float32Array
  depth?: Float32Array
  /** View-space normals, 3 floats per pixel. */
  normals?: Float32Array
  radius?: number
  sigmaSpatial?: number
  /** Colour range sigma, relative to (0.05 + luminance). */
  sigmaRange?: number
  /** Depth sigma as a fraction of centre depth. */
  sigmaDepth?: number
  /** Minimum normal dot product before the normal weight falls off. */
  sigmaNormal?: number
}

/** Joint bilateral filter: smooths noise, respects colour/depth/normal edges. */
export function bilateralDenoise(o: BilateralOptions): Float32Array {
  checkImage(o.width, o.height, o.rgb)
  const { width: w, height: h, rgb } = o
  const radius = o.radius ?? 2
  if (!Number.isInteger(radius) || radius < 1 || radius > 8) fail('radius must be an integer in 1..8')
  const sigmaSpatial = o.sigmaSpatial ?? 1.6
  const sigmaRange = o.sigmaRange ?? 0.35
  const sigmaDepth = o.sigmaDepth ?? 0.08
  const sigmaNormal = o.sigmaNormal ?? 0.25
  for (const [name, v] of [['sigmaSpatial', sigmaSpatial], ['sigmaRange', sigmaRange],
      ['sigmaDepth', sigmaDepth], ['sigmaNormal', sigmaNormal]] as const)
    if (!Number.isFinite(v) || v <= 0) fail(name + ' must be finite and > 0')
  if (o.depth) checkDepth(w, h, o.depth)
  if (o.normals && (!(o.normals instanceof Float32Array) || o.normals.length !== w * h * 3))
    fail('normals must be a Float32Array of width*height*3')
  if (o.normals) for (let i = 0; i < o.normals.length; i++)
    if (!Number.isFinite(o.normals[i])) fail('normals must be finite (NaN would poison every weight)')

  const out = new Float32Array(rgb.length)
  const span = radius * 2 + 1
  const spatial = new Float64Array(span * span)
  for (let dy = -radius; dy <= radius; dy++)
    for (let dx = -radius; dx <= radius; dx++)
      spatial[(dy + radius) * span + dx + radius] =
        Math.exp(-(dx * dx + dy * dy) / (2 * sigmaSpatial * sigmaSpatial))
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x, ci = i * 3
      const cr = rgb[ci], cg = rgb[ci + 1], cb = rgb[ci + 2]
      const lum = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb
      const rangeScale = 1 / (sigmaRange * (0.05 + lum))
      const centreDepth = o.depth?.[i]
      let weightSum = 0, sr = 0, sg = 0, sb = 0
      for (let dy = -radius; dy <= radius; dy++) {
        const yy = y + dy
        if (yy < 0 || yy >= h) continue
        for (let dx = -radius; dx <= radius; dx++) {
          const xx = x + dx
          if (xx < 0 || xx >= w) continue
          const j = yy * w + xx, cj = j * 3
          // Lorentzian range kernel instead of Gaussian exp(): same edge
          // preservation in practice, several times faster in JS.
          let weight = spatial[(dy + radius) * span + dx + radius]
          const dr = (rgb[cj] - cr) * rangeScale
          const dg = (rgb[cj + 1] - cg) * rangeScale
          const db = (rgb[cj + 2] - cb) * rangeScale
          weight /= 1 + 0.5 * (dr * dr + dg * dg + db * db)
          if (o.depth && centreDepth !== undefined) {
            const d = o.depth[j]
            if (isBackground(d) !== isBackground(centreDepth)) continue
            if (!isBackground(d)) {
              const rel = (d - centreDepth) / (sigmaDepth * centreDepth)
              weight /= 1 + 0.5 * rel * rel
            }
          }
          if (o.normals) {
            const dotN = o.normals[ci] * o.normals[cj] + o.normals[ci + 1] * o.normals[cj + 1] +
              o.normals[ci + 2] * o.normals[cj + 2]
            weight /= 1 + (1 - dotN) / sigmaNormal
          }
          weightSum += weight
          sr += rgb[cj] * weight; sg += rgb[cj + 1] * weight; sb += rgb[cj + 2] * weight
        }
      }
      out[ci] = sr / weightSum; out[ci + 1] = sg / weightSum; out[ci + 2] = sb / weightSum
    }
  }
  return out
}

// --------------------------------------------------------------------- SSAO
export interface SsaoOptions {
  width: number; height: number
  depth: Float32Array
  /** View-space normals facing the camera (z toward viewer is negative-forward convention agnostic: only orientation vs. view matters through the tangent frame). */
  normals: Float32Array
  /** tan(verticalFov / 2). */
  tanHalfFov: number
  aspect?: number
  /** Hemisphere radius in view-space units. */
  radius?: number
  samples?: number
  bias?: number
  intensity?: number
}

/**
 * Screen-space ambient occlusion. Returns 1 = unoccluded, 0 = fully occluded.
 * Deterministic golden-spiral hemisphere kernel; background pixels return 1.
 * Known limits: only on-screen occluders, haloing at depth discontinuities,
 * radius is in view units so it must scale with scene size.
 */
export function ssao(o: SsaoOptions): Float32Array {
  const { width: w, height: h, depth, normals } = o
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1) fail('bad dimensions')
  checkDepth(w, h, depth)
  if (!(normals instanceof Float32Array) || normals.length !== w * h * 3)
    fail('normals must be a Float32Array of width*height*3')
  for (let i = 0; i < normals.length; i++)
    if (!Number.isFinite(normals[i])) fail('normals must be finite (NaN normals are not background)')
  const tanHalfFov = o.tanHalfFov
  if (!Number.isFinite(tanHalfFov) || tanHalfFov <= 0 || tanHalfFov > 10)
    fail('tanHalfFov must be finite in (0, 10]')
  const aspect = o.aspect ?? w / h
  const radius = o.radius ?? 0.5
  const samples = o.samples ?? 16
  const bias = o.bias ?? 0.02
  const intensity = o.intensity ?? 1
  if (!Number.isFinite(aspect) || aspect <= 0) fail('aspect must be finite and > 0')
  if (!Number.isFinite(radius) || radius <= 0) fail('radius must be finite and > 0')
  if (!Number.isInteger(samples) || samples < 1 || samples > 128) fail('samples must be an integer in 1..128')
  if (!Number.isFinite(bias) || bias < 0) fail('bias must be finite and >= 0')
  if (!Number.isFinite(intensity) || intensity < 0 || intensity > 4) fail('intensity must be in 0..4')

  // Cosine-weighted hemisphere directions (z = up in tangent space).
  const kernel: [number, number, number][] = []
  for (let s = 0; s < samples; s++) {
    const t = (s + 0.5) / samples
    const r = Math.sqrt(t)
    const phi = s * 2.399963 // golden angle
    // Bias samples toward the centre so near occluders dominate.
    const scale = 0.25 + 0.75 * t * t
    kernel.push([Math.cos(phi) * r * scale, Math.sin(phi) * r * scale, Math.sqrt(Math.max(0, 1 - t)) * scale])
  }

  const out = new Float32Array(w * h).fill(1)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const z = depth[i]
      if (isBackground(z)) continue
      const ci = i * 3
      let nx = normals[ci], ny = normals[ci + 1], nz = normals[ci + 2]
      const nl = Math.hypot(nx, ny, nz)
      if (!Number.isFinite(nl) || nl < 1e-9) continue
      nx /= nl; ny /= nl; nz /= nl
      // View-space position. x right, y up, z = distance forward (positive).
      const px = (2 * (x + 0.5) / w - 1) * tanHalfFov * aspect * z
      const py = (1 - 2 * (y + 0.5) / h) * tanHalfFov * z
      // Tangent frame around the normal.
      const ax = Math.abs(ny) < 0.9 ? 0 : 1, ay = Math.abs(ny) < 0.9 ? 1 : 0
      let tx = ay * nz - 0 * ny, ty = 0 * nx - ax * nz, tz = ax * ny - ay * nx
      const tl = Math.hypot(tx, ty, tz) || 1
      tx /= tl; ty /= tl; tz /= tl
      const bx = ny * tz - nz * ty, by = nz * tx - nx * tz, bz = nx * ty - ny * tx
      let occluded = 0
      for (const [kx, ky, kz] of kernel) {
        const sx = px + (tx * kx + bx * ky + nx * kz) * radius
        const sy = py + (ty * kx + by * ky + ny * kz) * radius
        const sz = z + (tz * kx + bz * ky + nz * kz) * radius
        if (sz <= 0) continue
        const u = (sx / (tanHalfFov * aspect * sz) + 1) * 0.5 * w - 0.5
        const v = (1 - sy / (tanHalfFov * sz)) * 0.5 * h - 0.5
        const ix = Math.round(u), iy = Math.round(v)
        if (ix < 0 || ix >= w || iy < 0 || iy >= h) continue
        const stored = depth[iy * w + ix]
        if (isBackground(stored)) continue
        // Occluder in front of the sample point, with range falloff so
        // distant background does not darken foreground silhouettes.
        const range = clamp01(1 - Math.abs(z - stored) / (radius * 2))
        if (stored < sz - bias * z) occluded += range
      }
      out[i] = clamp01(1 - intensity * occluded / samples)
    }
  }
  return out
}

// ---------------------------------------------------------------------- DOF
export interface DofOptions {
  width: number; height: number; rgb: Float32Array; depth: Float32Array
  focusDistance: number
  /** Pixels of blur radius at infinite defocus. */
  maxRadius?: number
  /** Scales circle-of-confusion growth away from the focus plane. */
  cocScale?: number
}

/**
 * Post depth-of-field gather. Circle of confusion from relative defocus;
 * neighbours only contribute when their own CoC reaches the centre pixel,
 * which limits (but does not eliminate) foreground/background bleeding.
 * The ray worker's aperture sampling remains the reference-quality route.
 */
export function dofPost(o: DofOptions): Float32Array {
  checkImage(o.width, o.height, o.rgb)
  checkDepth(o.width, o.height, o.depth)
  const { width: w, height: h, rgb, depth } = o
  const focus = o.focusDistance
  const maxRadius = o.maxRadius ?? 8
  const cocScale = o.cocScale ?? 1
  if (!Number.isFinite(focus) || focus <= 0) fail('focusDistance must be finite and > 0')
  if (!Number.isFinite(maxRadius) || maxRadius < 0 || maxRadius > 32) fail('maxRadius must be in 0..32')
  if (!Number.isFinite(cocScale) || cocScale < 0 || cocScale > 16) fail('cocScale must be in 0..16')
  if (maxRadius === 0 || cocScale === 0) return new Float32Array(rgb)

  const coc = new Float32Array(w * h)
  for (let i = 0; i < coc.length; i++) {
    const d = depth[i]
    coc[i] = isBackground(d)
      ? maxRadius
      : Math.min(maxRadius, maxRadius * cocScale * Math.abs(1 - focus / d))
  }
  const out = new Float32Array(rgb.length)
  const reach = Math.ceil(maxRadius)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x, ci = i * 3
      if (coc[i] < 0.5) { out.set(rgb.subarray(ci, ci + 3), ci); continue }
      let weightSum = 0, sr = 0, sg = 0, sb = 0
      const r = Math.ceil(coc[i])
      for (let dy = -r; dy <= r; dy++) {
        const yy = y + dy
        if (yy < 0 || yy >= h) continue
        for (let dx = -r; dx <= r; dx++) {
          const xx = x + dx
          if (xx < 0 || xx >= w) continue
          const dist = Math.hypot(dx, dy)
          if (dist > coc[i] + 0.5) continue
          const j = yy * w + xx, cj = j * 3
          // A sharp neighbour must not smear into a blurred pixel and vice versa.
          if (coc[j] < dist - 0.5 && dist > 0.5) continue
          const weight = 1 / (1 + dist * dist * 0.35)
          weightSum += weight
          sr += rgb[cj] * weight; sg += rgb[cj + 1] * weight; sb += rgb[cj + 2] * weight
        }
      }
      void reach
      out[ci] = sr / weightSum; out[ci + 1] = sg / weightSum; out[ci + 2] = sb / weightSum
    }
  }
  return out
}

// ---------------------------------------------------------------------- fog
export interface FogOptions {
  width: number; height: number; rgb: Float32Array; depth: Float32Array
  /** Extinction coefficient per view-space unit. 0 disables fog. */
  density: number
  color: Vec3
  /** Exponential density falloff with height. 0 = uniform fog. */
  heightFalloff?: number
  cameraHeight?: number
  /** Per-pixel ray direction Y component (unit ray). Required for height fog. */
  rayY?: Float32Array
  /** Effective distance for background pixels. Default: fully fogged. */
  backgroundDistance?: number
}

/**
 * Exponential fog with optional analytic height falloff:
 * optical depth = integral of density * exp(-falloff * height(s)) ds.
 */
export function applyFog(o: FogOptions): Float32Array {
  checkImage(o.width, o.height, o.rgb)
  checkDepth(o.width, o.height, o.depth)
  const { width: w, height: h, rgb, depth } = o
  const density = o.density
  const falloff = o.heightFalloff ?? 0
  const cameraHeight = o.cameraHeight ?? 0
  if (!Number.isFinite(density) || density < 0 || density > 10) fail('density must be in 0..10')
  if (!Array.isArray(o.color) || o.color.length !== 3 ||
      o.color.some(v => !Number.isFinite(v) || v < 0)) fail('color must be finite non-negative RGB')
  if (!Number.isFinite(falloff) || falloff < 0 || falloff > 10) fail('heightFalloff must be in 0..10')
  if (!Number.isFinite(cameraHeight)) fail('cameraHeight must be finite')
  if (falloff > 0 && (!(o.rayY instanceof Float32Array) || o.rayY.length !== w * h))
    fail('height fog requires rayY per pixel')
  if (o.rayY) {
    if (!(o.rayY instanceof Float32Array) || o.rayY.length !== w * h)
      fail('rayY must be a Float32Array of width*height')
    for (let i = 0; i < o.rayY.length; i++)
      if (!Number.isFinite(o.rayY[i])) fail('rayY must be finite (NaN would fog to NaN)')
  }
  if (o.backgroundDistance !== undefined &&
      (!Number.isFinite(o.backgroundDistance) || o.backgroundDistance < 0))
    fail('backgroundDistance must be finite and >= 0')
  const out = new Float32Array(rgb)
  if (density === 0) return out
  for (let i = 0; i < w * h; i++) {
    const bg = isBackground(depth[i])
    const dist = bg ? (o.backgroundDistance ?? Infinity) : depth[i]
    let optical: number
    if (!Number.isFinite(dist)) optical = Infinity
    else if (falloff === 0) optical = density * dist
    else {
      const dy = Math.min(1, Math.max(-1, o.rayY![i]))
      const base = density * Math.exp(-falloff * cameraHeight)
      const k = falloff * dy
      optical = Math.abs(k) < 1e-6
        ? base * dist
        : base * (1 - Math.exp(-k * dist)) / k
    }
    const f = optical === Infinity ? 1 : 1 - Math.exp(-Math.max(0, optical))
    const ci = i * 3
    for (let c = 0; c < 3; c++) out[ci + c] = rgb[ci + c] * (1 - f) + o.color[c] * f
  }
  return out
}

// ---------------------------------------------------------------------- PCF
export interface PcfOptions {
  /** Shadow-map depth, row-major, smaller = closer to the light. */
  shadowDepth: Float32Array
  width: number; height: number
  /** Sample position in texel coordinates. */
  u: number; v: number
  /** Receiver depth in the same units as shadowDepth. */
  receiverDepth: number
  /** Kernel radius in texels (1 = 3x3). */
  radiusTexels?: number
  bias?: number
}

/** Percentage-closer filtering: returns visibility 1 = lit, 0 = shadowed. */
export function pcfShadow(o: PcfOptions): number {
  const { shadowDepth, width: w, height: h } = o
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1) fail('bad shadow map dimensions')
  if (!(shadowDepth instanceof Float32Array) || shadowDepth.length !== w * h)
    fail('shadowDepth must be a Float32Array of width*height')
  const radius = o.radiusTexels ?? 1
  const bias = o.bias ?? 0
  if (!Number.isInteger(radius) || radius < 0 || radius > 8) fail('radiusTexels must be an integer in 0..8')
  if (![o.u, o.v, o.receiverDepth, bias].every(Number.isFinite)) fail('pcf inputs must be finite')
  const cx = Math.round(o.u), cy = Math.round(o.v)
  let lit = 0, total = 0
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const x = Math.min(w - 1, Math.max(0, cx + dx))
      const y = Math.min(h - 1, Math.max(0, cy + dy))
      const stored = shadowDepth[y * w + x]
      if (Number.isNaN(stored)) fail('shadowDepth must not contain NaN')
      // Soft edge weight: centre taps count more, giving a smoother penumbra
      // than a flat box kernel at the same radius.
      const weight = 1 / (1 + dx * dx + dy * dy)
      total += weight
      if (o.receiverDepth - bias <= stored) lit += weight
    }
  }
  return lit / total
}

// ------------------------------------------------------- progressive sampling
/**
 * Running mean/variance accumulator for progressive rendering.
 * Feed one linear RGB frame per sample batch; query convergence to drive
 * adaptive stopping (globally or per pixel via activeMask).
 */
export class ProgressiveAccumulator {
  readonly width: number
  readonly height: number
  private sum: Float64Array
  private sumSq: Float64Array
  private count = 0

  constructor(width: number, height: number) {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
        width * height > 16_777_216)
      fail('accumulator dimensions must be positive within a 16M pixel budget')
    this.width = width; this.height = height
    this.sum = new Float64Array(width * height * 3)
    this.sumSq = new Float64Array(width * height * 3)
  }

  get samples(): number { return this.count }

  add(frame: Float32Array): number {
    checkImage(this.width, this.height, frame, 'frame')
    for (let i = 0; i < frame.length; i++) {
      this.sum[i] += frame[i]
      this.sumSq[i] += frame[i] * frame[i]
    }
    return ++this.count
  }

  mean(): Float32Array {
    if (this.count === 0) fail('no samples accumulated yet')
    const out = new Float32Array(this.sum.length)
    for (let i = 0; i < out.length; i++) out[i] = this.sum[i] / this.count
    return out
  }

  /** Per-channel variance of the sample mean (standard error squared). */
  varianceOfMean(): Float32Array {
    if (this.count < 2) fail('variance needs at least 2 samples')
    const out = new Float32Array(this.sum.length)
    const n = this.count
    for (let i = 0; i < out.length; i++) {
      const mean = this.sum[i] / n
      const sampleVar = Math.max(0, this.sumSq[i] / n - mean * mean) * n / (n - 1)
      out[i] = sampleVar / n
    }
    return out
  }

  /** Worst-pixel relative standard error across channels. */
  maxRelativeError(): number {
    const variance = this.varianceOfMean()
    let worst = 0
    for (let i = 0; i < variance.length; i++) {
      const mean = this.sum[i] / this.count
      const rel = Math.sqrt(variance[i]) / (mean + 0.01)
      if (rel > worst) worst = rel
    }
    return worst
  }

  converged(relativeThreshold: number, minSamples = 4): boolean {
    if (!Number.isFinite(relativeThreshold) || relativeThreshold <= 0)
      fail('relativeThreshold must be finite and > 0')
    if (!Number.isInteger(minSamples) || minSamples < 2) fail('minSamples must be an integer >= 2')
    return this.count >= minSamples && this.maxRelativeError() < relativeThreshold
  }

  /** 1 where a pixel still needs samples at the given relative threshold. */
  activeMask(relativeThreshold: number): Uint8Array {
    if (!Number.isFinite(relativeThreshold) || relativeThreshold <= 0)
      fail('relativeThreshold must be finite and > 0')
    const variance = this.varianceOfMean()
    const mask = new Uint8Array(this.width * this.height)
    for (let p = 0; p < mask.length; p++) {
      for (let c = 0; c < 3; c++) {
        const i = p * 3 + c
        const mean = this.sum[i] / this.count
        if (Math.sqrt(variance[i]) / (mean + 0.01) >= relativeThreshold) { mask[p] = 1; break }
      }
    }
    return mask
  }
}
