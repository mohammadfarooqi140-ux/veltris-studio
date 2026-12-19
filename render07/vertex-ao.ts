/**
 * Baked per-vertex ambient occlusion (Alpha 7).
 *
 * Cosine-weighted hemisphere rays from each vertex against the same mesh
 * (Moller-Trumbore, deterministic Halton sequence). Returns visibility:
 * 1 = fully open sky, 0 = fully occluded. Brute force with an explicit
 * work budget: large meshes must be decimated or split, never silently
 * truncated. Suitable for static geometry baked once, not per-frame use.
 */
export interface VertexAoOptions {
  positions: ArrayLike<number>
  indices: ArrayLike<number>
  /** Optional vertex normals; computed area-weighted when omitted. */
  normals?: ArrayLike<number>
  samples?: number
  /** Occlusion radius. Hits beyond it do not darken. Default: infinite. */
  maxDistance?: number
  /** Normal offset as a fraction of the bounding-box diagonal. */
  bias?: number
}

function fail(msg: string): never { throw new RangeError('render07 vertex-ao: ' + msg) }

function halton(index: number, base: number): number {
  let f = 1, r = 0, i = index
  while (i > 0) { f /= base; r += f * (i % base); i = Math.floor(i / base) }
  return r
}

export function bakeVertexAO(o: VertexAoOptions): Float32Array {
  const positions = o.positions, indices = o.indices
  if (!positions || positions.length === 0 || positions.length % 3 !== 0)
    fail('positions must be a non-empty xyz array')
  if (!indices || indices.length === 0 || indices.length % 3 !== 0)
    fail('indices must be a non-empty triangle index array')
  const vertexCount = positions.length / 3
  const triCount = indices.length / 3
  const samples = o.samples ?? 32
  const maxDistance = o.maxDistance ?? Infinity
  const biasFrac = o.bias ?? 1e-4
  if (!Number.isInteger(samples) || samples < 1 || samples > 1024)
    fail('samples must be an integer in 1..1024')
  if (!(maxDistance > 0)) fail('maxDistance must be > 0')
  if (!Number.isFinite(biasFrac) || biasFrac < 0 || biasFrac > 0.1)
    fail('bias must be in 0..0.1')
  // Honest budget: brute force is O(vertices * samples * triangles).
  if (vertexCount * samples * triCount > 400_000_000)
    fail('work budget exceeded (vertices*samples*triangles > 4e8); decimate or reduce samples')
  for (let i = 0; i < positions.length; i++)
    if (!Number.isFinite(positions[i])) fail('positions must be finite')
  for (let i = 0; i < indices.length; i++) {
    const idx = indices[i]
    if (!Number.isInteger(idx) || idx < 0 || idx >= vertexCount)
      fail('index out of range')
  }

  const normals = new Float64Array(vertexCount * 3)
  if (o.normals) {
    if (o.normals.length !== positions.length) fail('normals must match positions length')
    for (let i = 0; i < o.normals.length; i++) {
      if (!Number.isFinite(o.normals[i])) fail('normals must be finite')
      normals[i] = o.normals[i]
    }
  } else {
    for (let t = 0; t < indices.length; t += 3) {
      const [a, b, c] = [indices[t], indices[t + 1], indices[t + 2]]
      const ax = positions[a * 3], ay = positions[a * 3 + 1], az = positions[a * 3 + 2]
      const e1x = positions[b * 3] - ax, e1y = positions[b * 3 + 1] - ay, e1z = positions[b * 3 + 2] - az
      const e2x = positions[c * 3] - ax, e2y = positions[c * 3 + 1] - ay, e2z = positions[c * 3 + 2] - az
      const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x
      for (const v of [a, b, c]) {
        normals[v * 3] += nx; normals[v * 3 + 1] += ny; normals[v * 3 + 2] += nz
      }
    }
  }

  let minX = Infinity, minY = Infinity, minZ = Infinity
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
  for (let i = 0; i < vertexCount; i++) {
    minX = Math.min(minX, positions[i * 3]); maxX = Math.max(maxX, positions[i * 3])
    minY = Math.min(minY, positions[i * 3 + 1]); maxY = Math.max(maxY, positions[i * 3 + 1])
    minZ = Math.min(minZ, positions[i * 3 + 2]); maxZ = Math.max(maxZ, positions[i * 3 + 2])
  }
  const diag = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ)
  if (!(diag > 0)) fail('degenerate mesh bounds')
  const bias = Math.max(diag * biasFrac, 1e-9)

  // Pre-extract triangles.
  const tris = new Float64Array(triCount * 9)
  for (let t = 0; t < triCount; t++) {
    for (let k = 0; k < 3; k++) {
      const v = indices[t * 3 + k]
      tris[t * 9 + k * 3] = positions[v * 3]
      tris[t * 9 + k * 3 + 1] = positions[v * 3 + 1]
      tris[t * 9 + k * 3 + 2] = positions[v * 3 + 2]
    }
  }

  const out = new Float32Array(vertexCount).fill(1)
  for (let v = 0; v < vertexCount; v++) {
    let nx = normals[v * 3], ny = normals[v * 3 + 1], nz = normals[v * 3 + 2]
    const nl = Math.hypot(nx, ny, nz)
    if (!(nl > 1e-12)) continue // isolated vertex: leave fully open
    nx /= nl; ny /= nl; nz /= nl
    const ox = positions[v * 3] + nx * bias
    const oy = positions[v * 3 + 1] + ny * bias
    const oz = positions[v * 3 + 2] + nz * bias
    // Tangent frame.
    const ax = Math.abs(ny) < 0.9 ? 0 : 1, ay = Math.abs(ny) < 0.9 ? 1 : 0
    let tx = ay * nz, ty = -ax * nz, tz = ax * ny - ay * nx
    const tl = Math.hypot(tx, ty, tz) || 1
    tx /= tl; ty /= tl; tz /= tl
    const bx = ny * tz - nz * ty, by = nz * tx - nx * tz, bz = nx * ty - ny * tx

    let occlusion = 0
    for (let s = 0; s < samples; s++) {
      const u1 = halton(s + 1, 2), u2 = halton(s + 1, 3)
      const r = Math.sqrt(u1), phi = 2 * Math.PI * u2
      const lx = r * Math.cos(phi), ly = r * Math.sin(phi)
      const lz = Math.sqrt(Math.max(0, 1 - u1))
      const dx = tx * lx + bx * ly + nx * lz
      const dy = ty * lx + by * ly + ny * lz
      const dz = tz * lx + bz * ly + nz * lz
      let nearest = Infinity
      for (let t = 0; t < triCount; t++) {
        const o9 = t * 9
        const e1x = tris[o9 + 3] - tris[o9], e1y = tris[o9 + 4] - tris[o9 + 1], e1z = tris[o9 + 5] - tris[o9 + 2]
        const e2x = tris[o9 + 6] - tris[o9], e2y = tris[o9 + 7] - tris[o9 + 1], e2z = tris[o9 + 8] - tris[o9 + 2]
        const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x
        const det = e1x * px + e1y * py + e1z * pz
        if (Math.abs(det) < 1e-14) continue
        const inv = 1 / det
        const sx = ox - tris[o9], sy = oy - tris[o9 + 1], sz = oz - tris[o9 + 2]
        const u = (sx * px + sy * py + sz * pz) * inv
        if (u < 0 || u > 1) continue
        const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x
        const w = (dx * qx + dy * qy + dz * qz) * inv
        if (w < 0 || u + w > 1) continue
        const dist = (e2x * qx + e2y * qy + e2z * qz) * inv
        if (dist > bias && dist < nearest) nearest = dist
      }
      if (nearest !== Infinity && nearest <= maxDistance) {
        occlusion += Number.isFinite(maxDistance)
          ? Math.pow(1 - nearest / maxDistance, 2)
          : 1
      }
    }
    out[v] = Math.min(1, Math.max(0, 1 - occlusion / samples))
  }
  return out
}
