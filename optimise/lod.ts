/**
 * LOD chain generation (Alpha.4): LOD0 = vertex-optimised original,
 * LOD1..3 = QEM simplifications of LOD0 (never chained from each other, so
 * error does not compound silently), each with a measured deviation estimate.
 */
import {
  type OptMesh, triCount, vertCount, optimiseVertices, measureDeviation,
  type DeviationReport, meshStats,
} from './mesh';
import { simplifyMesh, PRESETS, type PresetName, type SimplifyOptions, type SimplifyReport } from './simplify';

export interface LodLevel {
  level: number; name: string; mesh: OptMesh;
  triangles: number; vertices: number; ratioToLod0: number;
  targetRatio: number;
  deviation: DeviationReport | null;      // null for LOD0 (it is the reference)
  simplifyReport: SimplifyReport | null;
  /** Suggested switch distance (world units) for a 60° vertical FOV where
   *  the level's sampled deviation subtends ~1 pixel at 1080p. Guidance
   *  only — engines should drive LOD by screen size where available. */
  suggestedDistance: number;
}
export interface LodChain {
  sourceName: string; preset: PresetName | 'custom';
  levels: LodLevel[]; warnings: string[]; elapsedMs: number;
}
export interface LodOptions {
  preset?: PresetName;
  /** Custom LOD1..3 ratios (overrides preset). */
  ratios?: [number, number, number];
  /** Custom simplify options merged over the preset's. */
  simplify?: SimplifyOptions;
  /** Skip deviation measurement (faster; reports then carry null). */
  measureDeviation?: boolean;
}
export function generateLods(input: OptMesh, opts: LodOptions = {}): LodChain {
  const started = performance.now();
  const presetName = opts.preset ?? 'balanced';
  const preset = PRESETS[presetName];
  if (!preset) throw new Error(`generateLods: unknown preset ${JSON.stringify(presetName)} (expected ${Object.keys(PRESETS).join('|')})`);
  const ratios = opts.ratios ?? preset.lodRatios;
  if (ratios.some(r => !(r > 0 && r < 1))) throw new Error('LOD ratios must be in (0,1)');
  const base = (input.name ?? 'mesh').replace(/[^A-Za-z0-9_.-]+/g, '_');
  const warnings: string[] = [];
  const { mesh: lod0 } = optimiseVertices(input);
  lod0.name = `${base}_LOD0`;
  const diag = meshStats(lod0).diagonal || 1;
  // 1px at 1080p, 60° vFOV: angular size per pixel = 60°/1080 in radians.
  const pixelAngle = (60 * Math.PI / 180) / 1080;
  const levels: LodLevel[] = [{
    level: 0, name: lod0.name, mesh: lod0,
    triangles: triCount(lod0), vertices: vertCount(lod0), ratioToLod0: 1,
    targetRatio: 1, deviation: null, simplifyReport: null, suggestedDistance: 0,
  }];
  ratios.forEach((ratio, i) => {
    const { mesh, report } = simplifyMesh(lod0, { ...preset.simplify, ...opts.simplify, targetRatio: ratio });
    mesh.name = `${base}_LOD${i + 1}`;
    const deviation = opts.measureDeviation === false ? null : measureDeviation(lod0, mesh);
    if (report.stoppedReason === 'no-valid-collapse') {
      warnings.push(`${mesh.name}: target ratio ${ratio} unreachable (stopped at ${report.after.triangles} tris, ${(report.achievedRatio * 100).toFixed(1)}%) — feature locks / link condition / flip rejection exhausted valid collapses`);
    }
    if (i > 0 && triCount(mesh) >= levels[i].triangles) {
      warnings.push(`${mesh.name}: no smaller than LOD${i} (${triCount(mesh)} tris) — chain is not monotonic at this step`);
    }
    levels.push({
      level: i + 1, name: mesh.name, mesh,
      triangles: triCount(mesh), vertices: vertCount(mesh),
      ratioToLod0: triCount(lod0) ? triCount(mesh) / triCount(lod0) : 1,
      targetRatio: ratio, deviation, simplifyReport: report,
      suggestedDistance: deviation && deviation.sampledMax > 0
        ? Math.max(diag, deviation.sampledMax / pixelAngle)
        : diag * preset.lodDistanceMultiples[i],
    });
  });
  return {
    sourceName: base, preset: opts.ratios || opts.simplify ? 'custom' : presetName,
    levels, warnings, elapsedMs: performance.now() - started,
  };
}
export function lodReportText(chain: LodChain): string {
  const lines = [`LOD chain for ${chain.sourceName} (preset=${chain.preset}, ${chain.elapsedMs.toFixed(0)} ms)`];
  for (const l of chain.levels) {
    lines.push(
      `  ${l.name}: ${l.triangles} tris, ${l.vertices} verts, ${(l.ratioToLod0 * 100).toFixed(1)}% of LOD0`
      + (l.deviation ? `, sampled deviation max=${l.deviation.sampledMax.toFixed(5)} mean=${l.deviation.sampledMean.toFixed(5)} (${(l.deviation.relativeToDiagonal * 100).toFixed(2)}% of diagonal, ${l.deviation.samplesUsed} samples)` : '')
      + `, suggested switch >= ${l.suggestedDistance.toFixed(2)} world units`);
  }
  for (const w of chain.warnings) lines.push('  warning: ' + w);
  return lines.join('\n');
}
