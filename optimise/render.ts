/**
 * Tiny software rasteriser for evidence renders: LOD comparison sheets and
 * collision overlays. Deliberately dependency-free (own PNG encoder via
 * node:zlib) so it runs headless anywhere bun runs. Not a beauty renderer —
 * flat shading + wireframe overlay is the point: you can see the triangles.
 */
import { deflateSync } from 'node:zlib';
import { type OptMesh, type Vec3, at, sub, cross, dot, len, norm, scale, add, triCount, meshStats, centroid } from './mesh';

export interface RenderItem {
  mesh: OptMesh; color: [number, number, number];
  wireframe?: boolean; wireColor?: [number, number, number]; flat?: boolean;
}
export interface ViewOptions {
  width?: number; height?: number;
  /** Orbit angles in degrees. */
  yawDeg?: number; pitchDeg?: number;
  background?: [number, number, number];
  /** Frame all items by their combined bounds (default) or use given center/radius. */
  center?: Vec3; radius?: number;
}
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; }
  return t;
})();
function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
export function encodePng(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length);
    out.set(new TextEncoder().encode(type), 4);
    out.set(data, 8);
    dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width); dv.setUint32(4, height);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const raw = new Uint8Array(height * (1 + width * 4));
  for (let y = 0; y < height; y++) raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (1 + width * 4) + 1);
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 6 })), chunk('IEND', new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

export function renderItems(items: RenderItem[], opts: ViewOptions = {}): Uint8Array {
  return encodePng(opts.width ?? 640, opts.height ?? 480, rasterize(items, opts));
}
function rasterize(items: RenderItem[], opts: ViewOptions = {}): Uint8Array {
  const width = opts.width ?? 640, height = opts.height ?? 480;
  const bg = opts.background ?? [24, 26, 32];
  const rgba = new Uint8Array(width * height * 4);
  const depth = new Float32Array(width * height).fill(-Infinity);
  for (let i = 0; i < width * height; i++) { rgba[i * 4] = bg[0]; rgba[i * 4 + 1] = bg[1]; rgba[i * 4 + 2] = bg[2]; rgba[i * 4 + 3] = 255; }
  let center = opts.center, radius = opts.radius;
  if (!center || !radius) {
    const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const item of items) {
      const st = meshStats(item.mesh);
      for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], st.boundsMin[k]); hi[k] = Math.max(hi[k], st.boundsMax[k]); }
    }
    center = center ?? scale(add(lo, hi), 0.5);
    radius = radius ?? Math.max(len(sub(hi, lo)) / 2, 1e-6);
  }
  const yaw = (opts.yawDeg ?? 35) * Math.PI / 180, pitch = (opts.pitchDeg ?? 22) * Math.PI / 180;
  const eyeDir: Vec3 = [Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch), Math.cos(pitch) * Math.cos(yaw)];
  const right = norm(cross([0, 1, 0], eyeDir));
  const up = cross(eyeDir, right);
  const light = norm(add(eyeDir, [0.4, 0.7, 0.2]));
  const fit = Math.min(width, height) * 0.46 / radius;
  const project = (p: Vec3): [number, number, number] => {
    const d = sub(p, center!);
    return [width / 2 + dot(d, right) * fit, height / 2 - dot(d, up) * fit, dot(d, eyeDir)];
  };
  const plot = (x: number, y: number, z: number, color: [number, number, number], bias = 0) => {
    const xi = Math.round(x), yi = Math.round(y);
    if (xi < 0 || yi < 0 || xi >= width || yi >= height) return;
    const i = yi * width + xi;
    if (z + bias < depth[i]) return;
    depth[i] = z + bias;
    rgba[i * 4] = color[0]; rgba[i * 4 + 1] = color[1]; rgba[i * 4 + 2] = color[2]; rgba[i * 4 + 3] = 255;
  };
  for (const item of items) {
    const m = item.mesh;
    const projected = Array.from({ length: m.positions.length / 3 }, (_, i) => project(at(m.positions, i)));
    for (let t = 0; t < triCount(m); t++) {
      const idx = [m.indices[t * 3], m.indices[t * 3 + 1], m.indices[t * 3 + 2]];
      const [a, b, c] = idx.map(i => at(m.positions, i));
      const n = norm(cross(sub(b, a), sub(c, a)));
      const shade = 0.32 + 0.68 * Math.abs(dot(n, light));
      const color: [number, number, number] = [
        Math.min(255, item.color[0] * shade), Math.min(255, item.color[1] * shade), Math.min(255, item.color[2] * shade),
      ];
      const [p0, p1, p2] = idx.map(i => projected[i]);
      const minX = Math.max(0, Math.floor(Math.min(p0[0], p1[0], p2[0]))), maxX = Math.min(width - 1, Math.ceil(Math.max(p0[0], p1[0], p2[0])));
      const minY = Math.max(0, Math.floor(Math.min(p0[1], p1[1], p2[1]))), maxY = Math.min(height - 1, Math.ceil(Math.max(p0[1], p1[1], p2[1])));
      const denom = (p1[1] - p2[1]) * (p0[0] - p2[0]) + (p2[0] - p1[0]) * (p0[1] - p2[1]);
      if (Math.abs(denom) < 1e-9) continue;
      for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
        const w0 = ((p1[1] - p2[1]) * (x - p2[0]) + (p2[0] - p1[0]) * (y - p2[1])) / denom;
        const w1 = ((p2[1] - p0[1]) * (x - p2[0]) + (p0[0] - p2[0]) * (y - p2[1])) / denom;
        const w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        plot(x, y, w0 * p0[2] + w1 * p1[2] + w2 * p2[2], color);
      }
      if (item.wireframe) {
        const wc = item.wireColor ?? [255, 210, 80];
        const pts = [p0, p1, p2];
        for (let e = 0; e < 3; e++) {
          const A = pts[e], B = pts[(e + 1) % 3];
          const steps = Math.max(1, Math.ceil(Math.hypot(B[0] - A[0], B[1] - A[1])));
          for (let s = 0; s <= steps; s++) {
            const t = s / steps;
            plot(A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t, wc, radius * 0.004);
          }
        }
      }
    }
  }
  return rgba;
}

/** Side-by-side LOD sheet: same camera framing for every level. */
export function renderLodSheet(levels: { name: string; mesh: OptMesh }[], opts: ViewOptions = {}): Uint8Array {
  const cellW = opts.width ?? 360, cellH = opts.height ?? 300;
  const colors: [number, number, number][] = [[120, 190, 255], [110, 220, 160], [255, 200, 110], [255, 140, 120]];
  const st = meshStats(levels[0].mesh);
  const center = centroid(levels[0].mesh);
  const radius = st.diagonal / 2;
  // Each cell rendered raw with identical framing, then stitched.
  const cells = levels.map((level, i) => renderRaw(
    [{ mesh: level.mesh, color: colors[i % colors.length], wireframe: true, wireColor: [20, 24, 30] }],
    { ...opts, width: cellW, height: cellH, center, radius }));
  const width = cellW * levels.length, height = cellH;
  const rgba = new Uint8Array(width * height * 4);
  cells.forEach((cell, ci) => {
    for (let y = 0; y < cellH; y++) {
      rgba.set(cell.subarray(y * cellW * 4, (y + 1) * cellW * 4), (y * width + ci * cellW) * 4);
    }
  });
  return encodePng(width, height, rgba);
}
export function renderRaw(items: RenderItem[], opts: ViewOptions = {}): Uint8Array {
  return rasterize(items, opts);
}
