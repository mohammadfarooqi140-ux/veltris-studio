/** CAD benchmark: subdivided sphere-ish mesh (icosphere) through the full
 * Alpha.9 pipeline. Run: bun --no-env-file cad09/benchmark.ts [subdivisions] */
import type { CadMesh } from './index';
import { readStl, writeStlBinary, analyzePrintability, suggestOrientation } from './index';
import { read3mf, write3mf, writeStepAp214, writeDrawingSvg } from './formats';

export function icosphere(radiusMm: number, subdivisions: number): CadMesh {
  const t = (1 + Math.sqrt(5)) / 2;
  let verts: [number, number, number][] = [
    [-1,t,0],[1,t,0],[-1,-t,0],[1,-t,0],[0,-1,t],[0,1,t],[0,-1,-t],[0,1,-t],[t,0,-1],[t,0,1],[-t,0,-1],[-t,0,1]];
  let faces: [number, number, number][] = [
    [0,11,5],[0,5,1],[0,1,7],[0,7,10],[0,10,11],[1,5,9],[5,11,4],[11,10,2],[10,7,6],[7,1,8],
    [3,9,4],[3,4,2],[3,2,6],[3,6,8],[3,8,9],[4,9,5],[2,4,11],[6,2,10],[8,6,7],[9,8,1]];
  for (let s = 0; s < subdivisions; s++) {
    const cache = new Map<string, number>();
    const mid = (a: number, b: number): number => {
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      let id = cache.get(key);
      if (id === undefined) {
        const va = verts[a]!, vb = verts[b]!;
        id = verts.length;
        verts.push([(va[0] + vb[0]) / 2, (va[1] + vb[1]) / 2, (va[2] + vb[2]) / 2]);
        cache.set(key, id);
      }
      return id;
    };
    const next: [number, number, number][] = [];
    for (const [a, b, c] of faces) {
      const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
      next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    faces = next;
  }
  const positions = verts.flatMap(v => {
    const l = Math.hypot(...v);
    return v.map(x => x / l * radiusMm + radiusMm);
  });
  return { name: `icosphere-${subdivisions}`, positions, indices: faces.flat() };
}

if (import.meta.main) {
  const subdivisions = Number(process.argv[2] ?? 5);
  const mesh = icosphere(25, subdivisions);
  const tris = mesh.indices.length / 3;
  const run = (label: string, fn: () => unknown) => {
    const start = performance.now();
    const out = fn();
    const ms = performance.now() - start;
    const size = out instanceof Uint8Array ? `${out.length} B` : typeof out === 'string' ? `${Buffer.byteLength(out)} B` : '';
    console.log(`${label.padEnd(28)} ${ms.toFixed(1).padStart(9)} ms  ${size}`);
    return out;
  };
  console.log(`icosphere r=25mm subdivisions=${subdivisions} triangles=${tris} vertices=${mesh.positions.length / 3}`);
  const stl = run('write STL binary', () => writeStlBinary(mesh)) as Uint8Array;
  run('read STL binary', () => readStl(stl));
  const mf = run('write 3MF', () => write3mf([mesh])) as Uint8Array;
  run('read 3MF', () => read3mf(mf));
  run('write STEP AP214', () => writeStepAp214(mesh));
  run('write SVG drawing', () => writeDrawingSvg(mesh));
  run('printability (incl. walls)', () => analyzePrintability(mesh));
  run('orientation (24 candidates)', () => suggestOrientation(mesh));
}
