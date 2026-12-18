import { describe, expect, test } from 'bun:test';
import { diagnoseMesh, diagnoseScene, formatReport, repairMesh, repairScene, type MeshInput } from './index';
import { diagnose as modelingDiagnose } from '../modeling/diagnose';
import { seamAudit } from '../geometry04/shade';
import { buildLanternIsle } from '../examples/lantern-isle';
import type { Scene } from '../app/contracts';

/** Welded unit cube, outward CCW, 8 verts / 12 tris. */
function cube(): MeshInput & { positions: number[]; indices: number[]; uvs: number[] } {
  return {
    id: 'cube',
    positions: [0,0,0, 1,0,0, 1,1,0, 0,1,0, 0,0,1, 1,0,1, 1,1,1, 0,1,1],
    indices: [0,2,1, 0,3,2, 4,5,6, 4,6,7, 0,1,5, 0,5,4, 2,3,7, 2,7,6, 0,4,7, 0,7,3, 1,2,6, 1,6,5],
    uvs: [0,0, 1,0, 1,1, 0,1, 0.3,0.7, 1.3,0.7, 1.3,1.7, 0.3,1.7], // generic projection: no degenerate UV face
    materialId: 'mat-a',
    transform: { position: [1, 2, 3], rotation: [0, 0.5, 0], scale: [1, 1, 1] },
  };
}
const cat = (m: MeshInput, c: string, o = {}) =>
  diagnoseMesh(m, o).issues.find(i => i.category === c);

describe('diagnostics: controlled fixtures', () => {
  test('clean cube (after normal recalc) is healthy and agrees with modeling diagnose + seamAudit', () => {
    const { mesh } = repairMesh(cube(), { recalculateNormals: 'always' });
    const report = diagnoseMesh(mesh, { knownMaterialIds: ['mat-a'] });
    // Seam-split (24 verts) but geometrically closed: info only, still healthy.
    expect(report.issues.every(i => i.severity === 'info')).toBeTrue();
    expect(report.stats.topology.geometric.boundaryEdges).toBe(0);
    expect(report.stats.topology.indexed.boundaryEdges).toBe(24);
    expect(report.healthy).toBeTrue();
    expect(report.stats.closedOrientedManifold).toBeTrue();
    expect(report.stats.signedVolume).toBeCloseTo(1, 9);
    expect(report.stats.eulerCharacteristic).toBe(2);
    // Cross-check against the pre-existing authoring diagnostics.
    const welded = repairMesh(cube(), { recalculateNormals: 'always', creaseAngleDegrees: 180 }).mesh;
    const legacy = modelingDiagnose({ positions: welded.positions, indices: welded.indices, uvs: welded.uvs, normals: welded.normals }, { maxPairs: 0 });
    expect(legacy.indexedClosed).toBeTrue();
    expect(legacy.signedVolume).toBeCloseTo(report.stats.signedVolume, 6);
    expect(seamAudit({ positions: welded.positions, indices: welded.indices })).toMatchObject({ boundary: 0, nonmanifold: 0, duplicate: 0, reversed: 0 });
    expect(formatReport(report)).toContain('cube');
  });

  test('every defect class is detected with bounded samples and structured fields', () => {
    const m = cube();
    m.positions = [...m.positions, 0,0,0, 5,5,5, NaN,0,0, 0.5,0.5,0]; // dup vert, isolated, NaN, extra
    m.indices = [...m.indices,
      0,2,1,        // duplicate face
      0,1,1,        // degenerate (repeated index)
      0,1,99,       // invalid index
      0,1,10,       // non-finite vertex face
      0,1,11,       // sliver on bottom edge -> non-manifold bottom edges
    ];
    m.normals = new Array(m.positions.length).fill(0); // zero normals
    (m as MeshInput).uvs = undefined;
    m.materialId = 'nope';
    const report = diagnoseMesh(m, { knownMaterialIds: ['mat-a'], maxSamples: 4, requireUVs: true });
    const byCat = Object.fromEntries(report.issues.map(i => [i.category, i]));
    for (const c of ['duplicate-vertices','duplicate-faces','degenerate-faces','invalid-indices',
      'non-finite-values','isolated-vertices','non-manifold-edges','invalid-normals',
      'missing-uvs','invalid-materials'])
      expect(byCat[c], c).toBeDefined();
    for (const issue of report.issues) {
      expect(issue.meshId).toBe('cube');
      expect(issue.samples.length).toBeLessThanOrEqual(4);
      expect(issue.recommendedRepair.length).toBeGreaterThan(0);
      expect(issue.exportImpact.length).toBeGreaterThan(0);
      expect(issue.renderImpact.length).toBeGreaterThan(0);
      expect(typeof issue.safeAutoRepair).toBe('boolean');
    }
    expect(report.healthy).toBeFalse();
  });

  test('open box: boundary edges, small hole loop, winding, components, scale, budget', () => {
    const m = cube();
    m.indices = (m.indices as number[]).slice(0, 30); // drop top face pair (2 tris)
    const report = diagnoseMesh(m);
    expect(report.stats.boundaryEdges).toBe(4);
    expect(report.stats.holes).toHaveLength(1);
    expect(report.stats.holes[0]).toMatchObject({ edges: 4, closed: true, small: true });
    expect(cat(m, 'small-holes')?.count).toBe(1);
    expect(cat(m, 'open-boundaries')?.count).toBe(4);

    const flipped = cube();
    const idx = [...(flipped.indices as number[])];
    [idx[1], idx[2]] = [idx[2], idx[1]];
    flipped.indices = idx;
    expect(cat(flipped, 'inconsistent-winding')?.count).toBe(3);

    const two = cube();
    two.positions = [...two.positions, ...(two.positions as number[]).map((v, i) => v + (i % 3 === 0 ? 5 : 0))];
    two.indices = [...two.indices, ...(two.indices as number[]).map(i => i + 8)];
    two.uvs = [...(two.uvs as number[]), ...(two.uvs as number[])];
    const twoReport = diagnoseMesh(two);
    expect(twoReport.stats.components).toHaveLength(2);
    expect(cat(two, 'disconnected-components')?.severity).toBe('info');

    const tiny = cube();
    tiny.positions = (tiny.positions as number[]).map(v => v * 1e-6);
    expect(cat(tiny, 'suspicious-scale')).toBeDefined();
    const mirrored = cube();
    mirrored.transform = { position: [0,0,0], rotation: [0,0,0], scale: [-1, 1, 1] };
    expect(cat(mirrored, 'suspicious-scale')?.samples[0].problem).toContain('negative');
    expect(cat(cube(), 'excessive-triangles', { maxTriangles: 4 })?.count).toBe(8);
  });

  test('non-manifold vertex (bowtie), missing normals, degenerate UVs, malformed arrays, empty', () => {
    // Two tetrahedra sharing exactly one vertex.
    const bowtie: MeshInput = {
      id: 'bowtie',
      positions: [0,0,0, 1,0,0, 0,1,0, 0,0,1, -1,0,0, 0,-1,0, 0,0,-1],
      indices: [0,2,1, 0,1,3, 0,3,2, 1,2,3, 0,4,5, 0,6,4, 0,5,6, 4,6,5],
    };
    expect(cat(bowtie, 'non-manifold-vertices')?.count).toBe(1);
    expect(cat(bowtie, 'missing-normals')).toBeDefined();
    expect(cat(bowtie, 'missing-uvs')).toBeDefined();

    const badUv = cube();
    badUv.uvs = new Array(16).fill(0.5);
    expect(cat(badUv, 'invalid-uvs')?.count).toBe(12);

    const malformed: MeshInput = { positions: [0,0,0,1], indices: [0,1], normals: [0,0], uvs: [0] };
    expect(cat(malformed, 'malformed-arrays')?.count).toBeGreaterThanOrEqual(3);
    expect(cat({ positions: [], indices: [] }, 'empty-mesh')?.severity).toBe('error');
    // Diagnostics never throw on garbage content, only on bad options.
    expect(() => diagnoseMesh({ positions: [NaN], indices: [Infinity, -1, 1.5] })).not.toThrow();
    expect(() => diagnoseMesh(cube(), { weldTolerance: -1 })).toThrow(RangeError);
  });
});

describe('repair: conservative and advanced', () => {
  test('damaged cube: conservative repair cleans it, original untouched, identity preserved', () => {
    const m = cube();
    m.positions = [...m.positions, 0,0,0, 9,9,9, NaN,0,0];
    m.uvs = [...(m.uvs as number[]), 0,0, 0,0, 0,0];
    m.indices = [...m.indices, 0,2,1, 0,1,1, 0,1,42, 0,1,10];
    const idx = [...(m.indices as number[])];
    [idx[13], idx[14]] = [idx[14], idx[13]]; // flip one face
    m.indices = idx;
    const snapshot = JSON.stringify(m);
    const { mesh, changes, before, after, vertexSource, faceSource } = repairMesh(m, { knownMaterialIds: ['mat-a'] });
    expect(JSON.stringify(m)).toBe(snapshot);
    expect(before.healthy).toBeFalse();
    expect(changes.removedDuplicateFaces).toBe(1);
    expect(changes.removedDegenerateFaces).toBe(1);
    expect(changes.removedInvalidFaces).toBe(2);
    expect(changes.flippedFaces).toBeGreaterThanOrEqual(1);
    expect(changes.mergedVertices).toBe(1);
    expect(mesh.id).toBe('cube');
    expect(mesh.materialId).toBe('mat-a');
    expect(mesh.transform).toEqual(m.transform);
    expect(after.stats.closedOrientedManifold).toBeTrue();
    expect(after.stats.signedVolume).toBeCloseTo(1, 9);
    expect(after.issues.filter(i => i.severity === 'error')).toHaveLength(0);
    expect(vertexSource.every(s => s >= 0)).toBeTrue();
    expect(faceSource).toHaveLength(mesh.indices.length / 3);
    expect(mesh.normals).toBeDefined();
  });

  test('UV seam vertices are preserved by default, merged only when forced in advanced mode', () => {
    // Two triangles sharing an edge geometrically, split at the seam by UV.
    const seam: MeshInput = {
      id: 'seam',
      positions: [0,0,0, 1,0,0, 1,1,0, 0,0,0, 1,1,0, 0,1,0],
      indices: [0,1,2, 3,4,5],
      uvs: [0,0, 1,0, 1,1, 0.5,0.5, 0.6,0.6, 0,1],
    };
    const kept = repairMesh(seam);
    expect(kept.changes.seamClustersPreserved).toBe(2);
    expect(kept.changes.mergedVertices).toBe(0);
    expect(kept.mesh.positions.length / 3).toBe(6);
    const forced = repairMesh(seam, { mode: 'advanced', forceMergeSeams: true });
    expect(forced.changes.mergedVertices).toBe(2);
    expect(forced.changes.warnings.join(' ')).toContain('seam destroyed');
    const conservativeForce = repairMesh(seam, { forceMergeSeams: true });
    expect(conservativeForce.changes.mergedVertices).toBe(0);
  });

  test('weld tolerance merges near-duplicates only within tolerance', () => {
    const m = cube();
    m.positions = [...m.positions, 0.0005, 0, 0];
    m.uvs = [...(m.uvs as number[]), 0, 0];
    m.indices = [...(m.indices as number[]).slice(0, 3), 8, 3, 2, ...(m.indices as number[]).slice(6)];
    expect(repairMesh(m, { weldTolerance: 1e-6 }).changes.mergedVertices).toBe(0);
    expect(repairMesh(m, { weldTolerance: 1e-3 }).changes.mergedVertices).toBe(1);
  });

  test('hole fill: advanced fills the open box top; conservative does not; non-planar/large loops skipped with reasons', () => {
    const open = cube();
    open.indices = (open.indices as number[]).filter((_, i) => Math.floor(i / 3) !== 6 && Math.floor(i / 3) !== 7);
    const conservative = repairMesh(open);
    expect(conservative.changes.filledHoles).toBe(0);
    expect(conservative.after.stats.boundaryEdges).toBe(4);
    const advanced = repairMesh(open, { mode: 'advanced' });
    expect(advanced.changes.filledHoles).toBe(1);
    expect(advanced.changes.filledHoleFaces).toBe(4);
    expect(advanced.after.stats.boundaryEdges).toBe(0);
    expect(advanced.after.stats.closedOrientedManifold).toBeTrue();
    expect(advanced.after.stats.signedVolume).toBeCloseTo(1, 6);
    expect(advanced.faceSource.filter(s => s === -1)).toHaveLength(4);
    expect(advanced.vertexSource.filter(s => s === -1)).toHaveLength(1);

    const tooSmall = repairMesh(open, { mode: 'advanced', maxHoleEdges: 3 });
    expect(tooSmall.changes.filledHoles).toBe(0);
    expect(tooSmall.changes.skipped.some(s => s.operation === 'fill-hole')).toBeTrue();
  });

  test('material boundaries: per-face materials preserved, mixed-material hole not filled, fallback only on request', () => {
    const m = cube();
    m.faceMaterialIds = Array.from({ length: 12 }, (_, i) => (i < 6 ? 'mat-a' : 'mat-b'));
    m.indices = [...m.indices, 0,2,1]; // duplicate of a mat-a face
    m.faceMaterialIds.push('mat-a');
    const { mesh, changes } = repairMesh(m, { knownMaterialIds: ['mat-a', 'mat-b'] });
    expect(changes.removedDuplicateFaces).toBe(1);
    expect(mesh.faceMaterialIds).toHaveLength(12);
    expect(mesh.faceMaterialIds!.filter(x => x === 'mat-b')).toHaveLength(6);

    const open = cube();
    open.indices = (open.indices as number[]).filter((_, i) => Math.floor(i / 3) !== 6 && Math.floor(i / 3) !== 7);
    open.faceMaterialIds = Array.from({ length: 10 }, (_, i) => (i % 2 ? 'mat-a' : 'mat-b'));
    const mixed = repairMesh(open, { mode: 'advanced' });
    expect(mixed.changes.filledHoles).toBe(0);
    expect(mixed.changes.skipped.some(s => s.reason.includes('material boundary'))).toBeTrue();
    const allowed = repairMesh(open, { mode: 'advanced', allowMixedMaterialHoleFill: true });
    expect(allowed.changes.filledHoles).toBe(1);

    const unknown = cube(); unknown.materialId = 'ghost';
    expect(repairMesh(unknown, { knownMaterialIds: ['mat-a'] }).mesh.materialId).toBe('ghost');
    const fixed = repairMesh(unknown, { knownMaterialIds: ['mat-a'], fallbackMaterialId: 'mat-a' });
    expect(fixed.mesh.materialId).toBe('mat-a');
    expect(fixed.changes.materialsReassigned).toBe(1);
  });

  test('normals: hard edges/crease split keeps cube corners sharp; flat mode splits every face', () => {
    const smooth = repairMesh(cube(), { recalculateNormals: 'always' });
    // 8 welded corners split into 24 shading vertices at 90° creases.
    expect(smooth.mesh.positions.length / 3).toBe(24);
    expect(smooth.changes.normalSplitVertices).toBe(16);
    for (let i = 0; i < smooth.mesh.normals!.length; i += 3) {
      const n = smooth.mesh.normals!.slice(i, i + 3);
      expect(Math.hypot(...n)).toBeCloseTo(1, 9);
      expect(Math.max(...n.map(Math.abs))).toBeCloseTo(1, 9); // axis-aligned face normal
    }
    const flat = repairMesh(cube(), { recalculateNormals: 'always', normalMode: 'flat' });
    expect(flat.mesh.positions.length / 3).toBe(36);
    const never = repairMesh(cube(), { recalculateNormals: 'never' });
    expect(never.mesh.normals).toBeUndefined();
    expect(never.after.issues.some(i => i.category === 'missing-normals')).toBeTrue();
  });

  test('split components and remove-small-fragments only on request', () => {
    const m = cube();
    // Add a tiny floating tetra fragment.
    m.positions = [...m.positions, 5,5,5, 5.1,5,5, 5,5.1,5, 5,5,5.1];
    m.uvs = [...(m.uvs as number[]), 0,0, 0,0, 0,0, 0,0];
    m.indices = [...m.indices, 8,10,9, 8,9,11, 8,11,10, 9,10,11];
    const kept = repairMesh(m, { mode: 'advanced' });
    expect(kept.after.stats.components).toHaveLength(2); // advanced does NOT delete debris
    const cleaned = repairMesh(m, { removeSmallFragments: { minFaces: 5 } });
    expect(cleaned.changes.removedFragmentComponents).toBe(1);
    expect(cleaned.changes.removedFragmentFaces).toBe(4);
    expect(cleaned.after.stats.components).toHaveLength(1);
    const split = repairMesh(m, { splitComponents: true });
    expect(split.components).toHaveLength(2);
    expect(split.components![0].id).toBe('cube#component-0');
    expect(split.components![0].indices.length / 3).toBe(12);
    expect(split.components![1].indices.length / 3).toBe(4);
    expect(split.components![0].transform).toEqual(m.transform);
  });

  test('generateMissingUVs is explicit and labelled; winding fix orients a fully inverted cube outward', () => {
    const noUv: MeshInput = cube(); delete noUv.uvs;
    expect(repairMesh(noUv).mesh.uvs).toBeUndefined();
    const gen = repairMesh(noUv, { generateMissingUVs: true });
    expect(gen.changes.generatedUVs).toBeTrue();
    expect(gen.mesh.uvs).toHaveLength(gen.mesh.positions.length / 3 * 2);
    expect(gen.changes.warnings.join(' ')).toContain('planar projection');

    const inverted = cube();
    const idx = [...(inverted.indices as number[])];
    for (let f = 0; f < 12; f++) [idx[3 * f + 1], idx[3 * f + 2]] = [idx[3 * f + 2], idx[3 * f + 1]];
    inverted.indices = idx;
    expect(diagnoseMesh(inverted).stats.signedVolume).toBeCloseTo(-1, 9);
    const fixed = repairMesh(inverted);
    expect(fixed.changes.flippedFaces).toBe(12);
    expect(fixed.after.stats.signedVolume).toBeCloseTo(1, 9);
  });

  test('open component with flipped seed face is not inverted wholesale', () => {
    const open = cube();
    open.indices = (open.indices as number[]).filter((_, i) => Math.floor(i / 3) !== 6 && Math.floor(i / 3) !== 7);
    const idx = [...(open.indices as number[])];
    [idx[1], idx[2]] = [idx[2], idx[1]]; // flip the seed face itself
    open.indices = idx;
    const { changes, after } = repairMesh(open);
    expect(changes.flippedFaces).toBe(1);
    expect(after.stats.signedVolume).toBeGreaterThan(0.5);
    expect(after.stats.windingConflicts).toBe(0);
  });

  test('non-manifold edge is reported partial, not silently deleted', () => {
    const m = cube();
    m.positions = [...m.positions, 0.5, 0.5, -1];
    m.uvs = [...(m.uvs as number[]), 0, 0];
    m.indices = [...m.indices, 0, 1, 8]; // third face on bottom-front edge
    const { changes, after } = repairMesh(m, { mode: 'advanced' });
    expect(after.issues.some(i => i.category === 'non-manifold-edges')).toBeTrue();
    expect(changes.warnings.join(' ')).toContain('partial');
  });
});

describe('scene level + real asset (Lantern Isle)', () => {
  test('diagnoseScene/repairScene preserve objects, materials, transforms; original untouched', () => {
    const c = cube();
    const scene: Scene = {
      schema_version: 6, id: 's', name: 'S', revision: 1,
      objects: [{
        id: 'obj-1', name: 'Cube', kind: 'mesh', parent_id: null, visible: true, locked: false,
        transform: { position: [1,2,3], rotation: [0,0,0], scale: [2,2,2] },
        material_id: 'ghost', mesh_id: 'cube', metadata: {},
      }],
      meshes: [{ id: 'cube', positions: [...c.positions], indices: [...c.indices, 0,2,1], normals: [], uvs: [...(c.uvs as number[])] }],
      materials: [{ id: 'mat-a', name: 'A', base_color: [1,1,1,1], roughness: 0.5, metallic: 0 }],
      metadata: {},
    };
    const snapshot = JSON.stringify(scene);
    const report = diagnoseScene(scene);
    expect(report.sceneIssues.some(i => i.samples[0].problem === 'unknown-material')).toBeTrue();
    const { scene: next, results } = repairScene(scene, { fallbackMaterialId: 'mat-a' });
    expect(JSON.stringify(scene)).toBe(snapshot);
    expect(next.objects[0].transform).toEqual(scene.objects[0].transform);
    expect(next.objects[0].material_id).toBe('mat-a');
    expect(next.materials).toEqual(scene.materials);
    expect(results.get('cube')!.changes.removedDuplicateFaces).toBe(1);
    expect(next.meshes[0].normals.length).toBe(next.meshes[0].positions.length);
    expect(() => repairScene(scene, { splitComponents: true })).toThrow(RangeError);
  });

  test('Lantern Isle authored geometry: full-scene diagnose + conservative repair', async () => {
    const commands: { op: string; args: Record<string, unknown> }[] = [];
    await buildLanternIsle({ call: async (op, args) => { commands.push(...(args.commands as typeof commands)); } });
    const materials = commands.filter(c => c.op === 'create_material')
      .map(c => ({ id: c.args.id as string, name: c.args.name as string, base_color: c.args.base_color as [number,number,number,number], roughness: 0.8, metallic: 0 }));
    const meshCmds = commands.filter(c => c.op === 'create_mesh');
    expect(meshCmds.length).toBeGreaterThan(10);
    const scene: Scene = {
      schema_version: 6, id: 'lantern', name: 'Lantern Isle', revision: 1,
      objects: meshCmds.map(c => ({
        id: c.args.id as string, name: c.args.name as string, kind: 'mesh',
        parent_id: (c.args.parent_id as string) ?? null, visible: true, locked: false,
        transform: { position: [0,0,0] as [number,number,number], rotation: [0,0,0] as [number,number,number], scale: [1,1,1] as [number,number,number] },
        material_id: c.args.material_id as string, mesh_id: c.args.id as string, metadata: {},
      })),
      meshes: meshCmds.map(c => {
        const vertices = c.args.vertices as [number,number,number][];
        const faces = c.args.faces as [number,number,number][];
        return {
          id: c.args.id as string,
          positions: vertices.flat(), indices: faces.flat(),
          normals: [], uvs: [],
        };
      }),
      materials, metadata: {},
    };
    const t0 = performance.now();
    const report = diagnoseScene(scene);
    const diagnoseMs = performance.now() - t0;
    expect(report.totals.triangles).toBeGreaterThan(1000);
    // Authored without normals/UVs: those warnings are expected and honest.
    expect(report.summary.error).toBe(0);
    expect(report.meshes.every(r => r.issues.some(i => i.category === 'missing-normals'))).toBeTrue();
    expect(report.meshes.some(r => r.issues.some(i => i.category === 'duplicate-vertices'))).toBeTrue();

    const t1 = performance.now();
    const { scene: repaired, after, results } = repairScene(scene);
    const repairMs = performance.now() - t1;
    console.log(`Lantern Isle: ${report.totals.meshes} meshes, ${report.totals.triangles} tris, ` +
      `diagnose ${diagnoseMs.toFixed(1)}ms, repair+rediagnose ${repairMs.toFixed(1)}ms`);
    expect(after.summary.error).toBe(0);
    for (const m of repaired.meshes) {
      expect(m.normals.length).toBe(m.positions.length);
      expect(m.indices.every(i => i >= 0 && i < m.positions.length / 3)).toBeTrue();
    }
    const totalMerged = [...results.values()].reduce((n, r) => n + r.changes.mergedVertices, 0);
    expect(totalMerged).toBeGreaterThan(0);
    // No mesh lost its identity or material assignment.
    expect(repaired.objects.map(o => o.material_id)).toEqual(scene.objects.map(o => o.material_id));
  }, 30000);
});

describe('QA2 regressions (QA1 defects 1 and 3)', () => {
  test('missing-triangle cube with duplicate vertex fills (QA1 exact fixture)', () => {
    const verts = [0,0,0, 1,0,0, 1,1,0, 0,1,0, 0,0,1, 1,0,1, 1,1,1, 0,1,1, 1,1,1];
    let faces = [0,2,1, 0,3,2, 4,5,6, 4,6,7, 0,1,5, 0,5,4, 2,3,7, 2,7,6,
      0,4,7, 0,7,3, 1,2,6, 1,6,5, 0,2,1, 0,0,1];
    faces = faces.slice(0, 21).concat(faces.slice(24)); // one triangle missing
    const result = repairMesh(
      { name: 'qa1-broken-cube', positions: verts, indices: faces },
      { mode: 'advanced', fillSmallHoles: true, generateMissingUVs: true });
    expect(result.changes.filledHoles).toBe(1);
    expect(result.changes.skipped.filter(s => s.operation === 'fill-hole')).toEqual([]);
    expect(result.after.stats.topology.geometric.boundaryEdges).toBe(0);
    expect(result.after.stats.closedOrientedManifold).toBeTrue();
  });

  test('hole in a normal-split (seam-copy) cube fills on the second pass', () => {
    const split = repairMesh(cube(), { recalculateNormals: 'always' }).mesh;
    expect(split.positions.length / 3).toBe(24); // every corner has seam copies
    const holed = { ...split, indices: split.indices.slice(0, -3) };
    const result = repairMesh(holed, { mode: 'advanced', fillSmallHoles: true });
    expect(result.changes.filledHoles).toBe(1);
    expect(result.after.stats.topology.geometric.boundaryEdges).toBe(0);
  });

  test('duplicate face authored through seam copies is removed geometrically', () => {
    const split = repairMesh(cube(), { recalculateNormals: 'always' }).mesh;
    // Re-author face 0 through different seam copies of the same corners.
    const pos = split.positions;
    const copyOf = (v: number, exclude: number[]) => {
      for (let i = 0; i < pos.length / 3; i++)
        if (!exclude.includes(i) && pos[3*i] === pos[3*v] && pos[3*i+1] === pos[3*v+1] && pos[3*i+2] === pos[3*v+2]) return i;
      throw new Error('no seam copy');
    };
    const f0 = split.indices.slice(0, 3);
    const dup = f0.map(v => copyOf(v, f0));
    const result = repairMesh(
      { ...split, indices: [...split.indices, ...dup] }, { mode: 'conservative' });
    expect(result.changes.removedDuplicateFaces).toBe(1);
  });

  test('missing normals/UVs are single info issues; open-boundary count is geometric', () => {
    const m = cube();
    m.indices = (m.indices as number[]).slice(0, -3);
    (m as MeshInput).uvs = undefined;
    const report = diagnoseMesh(m);
    expect(report.issues.find(i => i.category === 'missing-normals'))
      .toMatchObject({ severity: 'info', count: 1 });
    expect(report.issues.find(i => i.category === 'missing-uvs'))
      .toMatchObject({ severity: 'info', count: 1 });
    expect(report.issues.find(i => i.category === 'open-boundaries')?.count).toBe(3);
    expect(diagnoseMesh(m, { requireNormals: true }).issues
      .find(i => i.category === 'missing-normals')?.severity).toBe('warning');
  });
});

describe('QA2 non-planar hole fill', () => {
  test('broken sphere (hole + flip + duplicate + degenerate + invalid) closes fully', () => {
    const positions: number[] = [], indices: number[] = [];
    const rings = 12, segments = 18;
    for (let r = 0; r <= rings; r++) {
      const phi = (r / rings) * Math.PI;
      for (let s = 0; s < segments; s++) {
        const theta = (s / segments) * Math.PI * 2;
        positions.push(Math.sin(phi) * Math.cos(theta), Math.cos(phi), Math.sin(phi) * Math.sin(theta));
      }
    }
    const at = (r: number, s: number) => r * segments + (s % segments);
    for (let r = 0; r < rings; r++) for (let s = 0; s < segments; s++)
      indices.push(at(r, s), at(r + 1, s), at(r + 1, s + 1), at(r, s), at(r + 1, s + 1), at(r, s + 1));
    const broken = [...indices];
    broken.splice(60, 12);
    [broken[0], broken[1]] = [broken[1]!, broken[0]!];
    broken.push(indices[30]!, indices[31]!, indices[32]!, 0, 0, 1, 0, 1, 99999);
    const result = repairMesh({ name: 'broken-sphere', positions, indices: broken }, { mode: 'advanced' });
    expect(result.changes.filledHoles).toBe(1);
    expect(result.after.stats.topology.geometric.boundaryEdges).toBe(0);
    expect(result.after.healthy).toBeTrue();
  });
});

describe('QA2 duplicate-cluster cell-boundary bug', () => {
  test('pole copies across a spatial-hash cell boundary are duplicates', () => {
    // Index order opposes cell order: the copy in the lower cell has the
    // higher vertex index. Half-neighbourhood search used to skip it.
    const m: MeshInput = {
      positions: [1.2e-16, -1, 0, 1, -1, 0, 0, 0, 1, -2e-17, -1, 1.2e-16],
      indices: [0, 1, 2, 3, 2, 1],
    };
    const report = diagnoseMesh(m);
    expect(report.issues.find(i => i.category === 'duplicate-vertices')?.count).toBe(1);
  });
});
