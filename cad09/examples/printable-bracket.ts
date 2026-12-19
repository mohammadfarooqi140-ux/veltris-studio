/**
 * Printable example (Alpha.9): an L-bracket with a cable slot, extruded from
 * a 2D profile, analysed, oriented, and exported as STL / 3MF / STEP / SVG.
 * Run: bun --no-env-file cad09/examples/printable-bracket.ts [outDir]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CadMesh } from '../index';
import { analyzePrintability, suggestOrientation, rotateMesh, sitOnPlate, writeStlBinary, writeStlAscii } from '../index';
import { write3mf, writeStepAp214, writeDrawingSvg } from '../formats';

/** Extrude a simple (non-self-intersecting) XY polygon along +Z. Caps are
 * fan-triangulated from vertex 0 — valid for the convex-ish profile below
 * only because every fan triangle stays inside; keep profiles star-shaped. */
export function extrudeProfile(name: string, profile: [number, number][], depthMm: number): CadMesh {
  const n = profile.length;
  const positions: number[] = [];
  for (const z of [0, depthMm]) for (const [x, y] of profile) positions.push(x, y, z);
  const indices: number[] = [];
  for (let i = 1; i < n - 1; i++) {
    indices.push(0, i + 1, i);            // bottom cap (-Z)
    indices.push(n, n + i, n + i + 1);    // top cap (+Z)
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    indices.push(i, j, n + j, i, n + j, n + i);
  }
  return { name, positions, indices };
}

// L profile: 60mm foot, 45mm upright, 6mm wall, extruded 24mm wide.
export const bracket = extrudeProfile('veltris-l-bracket',
  [[0, 0], [60, 0], [60, 6], [6, 6], [6, 45], [0, 45]], 24);

if (import.meta.main) {
  const outDir = process.argv[2] ?? join(import.meta.dir, 'output');
  mkdirSync(outDir, { recursive: true });
  const orientation = suggestOrientation(bracket);
  const oriented = sitOnPlate(rotateMesh(bracket, orientation.best.rotation));
  const report = analyzePrintability(oriented, { material: 'pla' });
  const files: Record<string, string | Uint8Array> = {
    'veltris-l-bracket.stl': writeStlBinary(oriented),
    'veltris-l-bracket-ascii.stl': writeStlAscii(oriented),
    'veltris-l-bracket.3mf': write3mf([oriented], { material: 'pla', title: 'Veltris L-bracket' }),
    'veltris-l-bracket.step': writeStepAp214(oriented),
    'veltris-l-bracket.svg': writeDrawingSvg(oriented, { material: 'pla', title: 'Veltris L-bracket' }),
    'veltris-l-bracket-report.json': JSON.stringify({ orientation: orientation.best, report }, null, 2) + '\n',
  };
  for (const [name, data] of Object.entries(files)) {
    writeFileSync(join(outDir, name), data);
    console.log(`${name}  ${typeof data === 'string' ? Buffer.byteLength(data) : data.length} bytes`);
  }
  console.log(`grade=${report.grade} printable=${report.printable} dims=${report.dimensionsMm.map(d => d.toFixed(1)).join('x')}mm ` +
    `volume=${report.volumeMm3.toFixed(0)}mm3 support=${(report.overhang.supportFraction * 100).toFixed(1)}% ` +
    `estMass=${report.estimate.filamentMassG.toFixed(1)}g layers=${report.estimate.layers}`);
}
