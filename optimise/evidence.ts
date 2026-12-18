/**
 * Evidence run (Alpha.4): representative meshes -> LOD chains, collision
 * sets, comparison/overlay renders, GLBs, benchmarks. Writes to argv[2]
 * (default ./optimise-evidence). Deterministic inputs; timings are this
 * machine, this run — reported as measured, never extrapolated.
 *   bun --no-env-file optimise/evidence.ts <outdir>
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildLanternIsle } from '../examples/lantern-isle';
import type { Args } from '../app/contracts';
import {
  type OptMesh, meshStats, mergeMeshes, triCount, findRepeatedGeometry,
} from './mesh';
import { generateLods, lodReportText } from './lod';
import { generateCollision, shapeToMesh } from './collision';
import { renderItems, renderLodSheet } from './render';
import { writeGlb } from './glb';
import { simplifyMesh } from './simplify';
import { displacedSphere, gear, lBracket, torus } from './fixtures';

const outDir = process.argv[2] ?? 'optimise-evidence';
mkdirSync(join(outDir, 'godot', 'assets'), { recursive: true });

async function lanternMeshes(): Promise<OptMesh[]> {
  const commands: { op: string; args: Args }[] = [];
  await buildLanternIsle({
    call: async (_op: string, args: Args) => {
      commands.push(...((args.commands as { op: string; args: Args }[]) ?? []));
    },
  });
  return commands.filter(c => c.op === 'create_mesh').map(c => {
    const vertices = c.args.vertices as number[][];
    const faces = c.args.faces as number[][];
    return {
      name: c.args.id as string,
      positions: vertices.flat(),
      indices: faces.flat(),
      faceMaterials: faces.map(() => (c.args.material_id as string) ?? null),
    };
  });
}

const report: Record<string, unknown> = { generatedAt: new Date().toISOString(), assets: [] as unknown[] };
const lines: string[] = ['# Optimisation & collision — evidence run', ''];

const lantern = await lanternMeshes();
const roof = lantern.find(m => m.name === 'lantern-isle-roof')!;
const isleMerged = mergeMeshes(lantern.map(mesh => ({ mesh })), 'lantern-isle-merged');
const repeated = findRepeatedGeometry(lantern);
lines.push(`Lantern Isle: ${lantern.length} meshes, ${lantern.reduce((s, m) => s + triCount(m), 0)} tris total.`);
lines.push(`Repeated-geometry groups among isle parts: ${repeated.length}` +
  (repeated.length ? ' — ' + repeated.map(g => `${g.kind} [${g.names.join(', ')}] saves ${g.instancingSavingTriangles} tris`).join('; ') : ''));
lines.push('');

const assets: { mesh: OptMesh; usage: 'static' | 'dynamic' }[] = [
  { mesh: roof, usage: 'static' },
  { mesh: isleMerged, usage: 'static' },
  { mesh: gear(), usage: 'dynamic' },
  { mesh: lBracket(), usage: 'static' },
  { mesh: displacedSphere(), usage: 'dynamic' },
  { mesh: torus(), usage: 'static' },
];

for (const { mesh, usage } of assets) {
  const st = meshStats(mesh);
  const chain = generateLods(mesh, { preset: 'balanced' });
  const collision = generateCollision(mesh, { usage });
  const slug = (mesh.name ?? 'mesh').replace(/[^A-Za-z0-9_.-]+/g, '_');
  writeFileSync(join(outDir, `${slug}-lod-sheet.png`), renderLodSheet(chain.levels, { width: 340, height: 280 }));
  const overlayColors: [number, number, number][] = [[255, 90, 90], [90, 255, 140], [90, 160, 255], [255, 210, 90], [220, 120, 255], [120, 255, 230], [255, 150, 90], [180, 255, 120]];
  writeFileSync(join(outDir, `${slug}-collision-overlay.png`), renderItems([
    { mesh: chain.levels[0].mesh, color: [150, 155, 165] },
    ...collision.shapes.map((s, i) => ({
      mesh: shapeToMesh(s), color: overlayColors[i % overlayColors.length],
      wireframe: true, wireColor: overlayColors[i % overlayColors.length],
    })),
  ], { width: 720, height: 540 }));
  const glb = writeGlb([...chain.levels.map(l => l.mesh), ...collision.shapes.map(s => shapeToMesh(s))]);
  writeFileSync(join(outDir, `${slug}.glb`), glb);
  writeFileSync(join(outDir, 'godot', 'assets', `${slug}.glb`), glb);
  lines.push(`## ${mesh.name} (${usage})`);
  lines.push(`Source: ${st.triangles} tris, ${st.vertices} verts, watertight=${st.watertight}, materials=[${st.materials.join(', ')}]`);
  lines.push('```', lodReportText(chain), '```');
  lines.push(`Collision (${collision.shapes.length} shape(s)): ` + collision.shapes.map(s =>
    `${s.name} vol=${s.volume.toFixed(3)} ratio=${s.volumeRatio?.toFixed(2) ?? 'n/a'} outside=${s.maxVertexOutside.toFixed(5)}`).join(' | '));
  for (const g of collision.guidance) lines.push(`- guidance: ${g}`);
  for (const w of collision.warnings) lines.push(`- warning: ${w}`);
  lines.push(`GLB: ${glb.length} bytes (LOD0-3 + collision)`);
  lines.push('');
  (report.assets as unknown[]).push({
    name: mesh.name, usage, sourceTriangles: st.triangles, watertight: st.watertight,
    lods: chain.levels.map(l => ({
      name: l.name, triangles: l.triangles, vertices: l.vertices,
      ratio: +l.ratioToLod0.toFixed(4),
      deviationMax: l.deviation ? +l.deviation.sampledMax.toFixed(6) : null,
      deviationMean: l.deviation ? +l.deviation.sampledMean.toFixed(6) : null,
      suggestedDistance: +l.suggestedDistance.toFixed(2),
    })),
    collision: collision.shapes.map(s => ({
      name: s.name, kind: s.kind, volume: +s.volume.toFixed(4),
      volumeRatio: s.volumeRatio ? +s.volumeRatio.toFixed(3) : null,
      maxVertexOutside: s.maxVertexOutside,
    })),
    glbBytes: glb.length, warnings: [...chain.warnings, ...collision.warnings],
  });
}

// Benchmarks: simplify scaling + collision on the biggest fixture.
lines.push('## Benchmarks (this machine, single run each after warm-up)');
const bench: Record<string, unknown>[] = [];
simplifyMesh(displacedSphere('warm', 32, 22), { targetRatio: 0.25 }); // JIT warm-up
for (const [segments, rings] of [[32, 22], [64, 44], [96, 64], [128, 88]] as const) {
  const m = displacedSphere(`bench-${segments}`, segments, rings);
  const memBefore = process.memoryUsage().heapUsed;
  const t = performance.now();
  const { mesh: s, report: r } = simplifyMesh(m, { targetRatio: 0.25 });
  const ms = performance.now() - t;
  const memDelta = (process.memoryUsage().heapUsed - memBefore) / 1048576;
  bench.push({ op: 'simplify-to-25%', triangles: triCount(m), outTriangles: triCount(s), ms: +ms.toFixed(1), heapDeltaMiB: +memDelta.toFixed(2), collapses: r.collapses });
  lines.push(`- simplify ${triCount(m)} -> ${triCount(s)} tris: ${ms.toFixed(0)} ms, heap delta ${memDelta.toFixed(2)} MiB (GC-dependent, indicative only)`);
}
for (const m of [torus(), lBracket(), isleMerged]) {
  const t = performance.now();
  const c = generateCollision(m, { usage: 'static' });
  const ms = performance.now() - t;
  bench.push({ op: 'collision-static', name: m.name, triangles: triCount(m), parts: c.shapes.length, ms: +ms.toFixed(1) });
  lines.push(`- collision(static) ${m.name} (${triCount(m)} tris) -> ${c.shapes.length} part(s): ${ms.toFixed(0)} ms`);
}
report.benchmarks = bench;
report.repeatedGeometry = repeated;

// Godot verification project: loads every GLB, walks the tree, counts
// MeshInstance3D / CollisionShape3D and prints shape classes.
writeFileSync(join(outDir, 'godot', 'project.godot'),
  '; Engine configuration file.\nconfig_version=5\n\n[application]\nconfig/name="veltris-optimise-evidence"\n');
const assetNames = assets.map(a => (a.mesh.name ?? 'mesh').replace(/[^A-Za-z0-9_.-]+/g, '_'));
writeFileSync(join(outDir, 'godot', 'check.gd'), `extends SceneTree

func _init() -> void:
	var failures := 0
	for asset in ${JSON.stringify(assetNames)}:
		var path: String = "res://assets/" + asset + ".glb"
		var scene = load(path)
		if scene == null:
			print("FAIL load ", path)
			failures += 1
			continue
		var root = scene.instantiate()
		var meshes := 0
		var collisions := 0
		var bodies := 0
		var names: Array[String] = []
		var stack: Array = [root]
		while not stack.is_empty():
			var node = stack.pop_back()
			names.append(node.name + ":" + node.get_class())
			if node is MeshInstance3D:
				meshes += 1
			if node is CollisionShape3D:
				collisions += 1
				var shape = node.shape
				print("  shape ", node.name, " -> ", shape.get_class() if shape else "null",
					" points=", shape.get_points().size() if shape and shape.has_method("get_points") else -1)
			if node is StaticBody3D:
				bodies += 1
			for child in node.get_children():
				stack.append(child)
		print(asset, ": MeshInstance3D=", meshes, " StaticBody3D=", bodies, " CollisionShape3D=", collisions)
		print("  nodes: ", ", ".join(names))
		if meshes == 0 or collisions == 0:
			print("FAIL ", asset, " missing mesh or collision nodes")
			failures += 1
	print("GODOT-CHECK ", "PASS" if failures == 0 else "FAIL (%d)" % failures)
	quit(1 if failures > 0 else 0)
`);

writeFileSync(join(outDir, 'evidence.md'), lines.join('\n'));
writeFileSync(join(outDir, 'evidence.json'), JSON.stringify(report, null, 2));
console.log(lines.join('\n'));
console.log(`\nWrote evidence to ${outDir}`);
