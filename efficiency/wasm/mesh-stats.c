/* Alpha.6 WASM prototype: mesh bounds / area / signed volume / degenerates.
 * Freestanding wasm32, no libc, no imports. The host (wasm/mesh-stats.ts or
 * the browser prototype) writes f32 positions + u32 indices into linear
 * memory and reads 10 f64 results: lo[3], hi[3], area, volume, degenerate,
 * triangles. Volume is summed relative to the bounds corner, matching
 * optimise/mesh meshStats, so far-from-origin meshes do not cancel.
 * Returns 0 on success, negative on malformed input. Never traps on counts
 * the host has bounded; NaN positions are rejected, not propagated. */
typedef unsigned int u32;
typedef unsigned long long u64;

__attribute__((export_name("veltris_mesh_stats")))
int veltris_mesh_stats(const float *pos, u32 verts, const u32 *idx, u32 tris, double *out) {
  if (!pos || !idx || !out) return -1;
  if (verts == 0 || verts > 4000000u || tris == 0 || tris > 8000000u) return -2;
  double lo[3] = {1e300, 1e300, 1e300}, hi[3] = {-1e300, -1e300, -1e300};
  for (u32 i = 0; i < verts; i++) {
    for (int k = 0; k < 3; k++) {
      double v = (double)pos[i * 3 + k];
      if (v != v || v > 1e38 || v < -1e38) return -3; /* NaN / Inf-as-f32 */
      if (v < lo[k]) lo[k] = v;
      if (v > hi[k]) hi[k] = v;
    }
  }
  double area = 0.0, volume = 0.0, degenerate = 0.0;
  for (u32 t = 0; t < tris; t++) {
    u32 ia = idx[t * 3], ib = idx[t * 3 + 1], ic = idx[t * 3 + 2];
    if (ia >= verts || ib >= verts || ic >= verts) return -4;
    double a[3], b[3], c[3];
    for (int k = 0; k < 3; k++) {
      a[k] = (double)pos[ia * 3 + k] - lo[k];
      b[k] = (double)pos[ib * 3 + k] - lo[k];
      c[k] = (double)pos[ic * 3 + k] - lo[k];
    }
    double ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    double vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    double cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    double cross_len = __builtin_sqrt(cx * cx + cy * cy + cz * cz);
    if (cross_len < 1e-14) degenerate += 1.0;
    area += cross_len * 0.5;
    volume += (a[0] * (b[1] * c[2] - b[2] * c[1])
             - a[1] * (b[0] * c[2] - b[2] * c[0])
             + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6.0;
  }
  out[0] = lo[0]; out[1] = lo[1]; out[2] = lo[2];
  out[3] = hi[0]; out[4] = hi[1]; out[5] = hi[2];
  out[6] = area; out[7] = volume; out[8] = degenerate; out[9] = (double)tris;
  return 0;
}
__attribute__((export_name("veltris_abi_version")))
u32 veltris_abi_version(void) { return 1u; }
