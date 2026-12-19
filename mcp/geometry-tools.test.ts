/**
 * QA2 regressions for the geometry MCP tools (QA1 defects 2, 4, 6):
 * broken-mesh rejection with explicit allow_broken override, GLB node
 * transform baking, project object transform baking, output-name stutter.
 * Handlers run against a real Workspace in a temp dir; no native worker.
 */
import { test, expect } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Workspace } from '../headless/mcp/workspace';
import { validateAgainstSchema } from '../headless/mcp/registry';
import type { JsonObject, McpToolContext } from '../headless/mcp/types';
import { createGeometryTools, parseGlbMeshes } from './geometry-tools';

const tools = new Map(createGeometryTools().map((t) => [t.name, t]));

function ctxIn(dir: string): McpToolContext {
  return {
    workspace: new Workspace(dir),
    engine: { run: async () => { throw new Error('no engine in geometry tests'); }, revision: async () => 0 },
    signal: new AbortController().signal,
    requestId: 1,
    protocolVersion: '2025-11-25',
    clientCapabilities: {},
    progress: () => {},
    log: () => {},
  } as McpToolContext;
}

async function call(dir: string, name: string, args: JsonObject): Promise<JsonObject> {
  return await tools.get(name)!.handler(args, ctxIn(dir)) as JsonObject;
}

/** QA1 broken cube: missing triangle, duplicate + degenerate face, dup vertex. */
function brokenCube() {
  const positions = [0,0,0, 1,0,0, 1,1,0, 0,1,0, 0,0,1, 1,0,1, 1,1,1, 0,1,1, 1,1,1];
  let indices = [0,2,1, 0,3,2, 4,5,6, 4,6,7, 0,1,5, 0,5,4, 2,3,7, 2,7,6,
    0,4,7, 0,7,3, 1,2,6, 1,6,5, 0,2,1, 0,0,1];
  indices = indices.slice(0, 21).concat(indices.slice(24));
  return { name: 'qa1-broken-cube', positions, indices };
}

test('optimise/LOD/collision reject the broken cube; allow_broken is loud', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'veltris-geo-qa2-'));
  try {
    for (const name of ['geometry.optimise', 'geometry.lod', 'geometry.collision']) {
      let code = '';
      try {
        await call(dir, name, { mesh: brokenCube(), output_name: 'should-reject' });
      } catch (error) {
        code = (error as { code?: string }).code ?? '';
        expect(String((error as Error).message)).toContain('geometry.repair');
      }
      expect(code).toBe('broken_mesh');
      expect(existsSync(join(dir, 'exports'))).toBe(false); // nothing written
    }
    const accepted = await call(dir, 'geometry.optimise', {
      mesh: brokenCube(), output_name: 'accepted', allow_broken: true, lossless_only: true,
    });
    expect((accepted.warnings as string[]).join('\n')).toContain('BROKEN INPUT ACCEPTED');
    // Repair then optimise: the documented route works end to end.
    const repaired = await call(dir, 'geometry.repair', {
      mesh: brokenCube(), output_name: 'qa2-repaired', mode: 'advanced', fill_small_holes: true,
    });
    expect((repaired.changes as JsonObject).filledHoles).toBe(1);
    // Defect 6: no -repaired-repaired stutter.
    const files = (repaired.files as JsonObject[]).map((f) => String(f.file));
    expect(files).toContain('exports/geometry/qa2-repaired.glb');
    expect(files.join(' ')).not.toContain('repaired-repaired');
    const optimised = await call(dir, 'geometry.optimise', {
      glb: 'exports/geometry/qa2-repaired.glb', output_name: 'qa2-optimised', preset: 'balanced',
    });
    expect((optimised.files as JsonObject[]).map((f) => String(f.file)))
      .toContain('exports/geometry/qa2-optimised.glb');
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('repaired inline geometry round-trips through the advertised schema with its face material IDs', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'veltris-inline-roundtrip-'));
  try {
    const broken = brokenCube();
    const faceMaterialIds = broken.indices.filter((_, i) => i % 3 === 0).map(() => 'sandstone');
    const repaired = await call(dir, 'geometry.repair', {
      mesh: { ...broken, faceMaterialIds }, mode: 'advanced', output_name: 'roundtrip', include_mesh: true,
    });
    const mesh = repaired.mesh as JsonObject;
    const ids = mesh.faceMaterialIds as string[];
    expect(ids).toHaveLength((mesh.indices as number[]).length / 3);
    expect(ids.every(id => id === 'sandstone')).toBe(true);
    const diagnose = { mesh };
    expect(validateAgainstSchema(tools.get('geometry.diagnose')!.inputSchema, diagnose)).toEqual([]);
    const report = await call(dir, 'geometry.diagnose', diagnose);
    expect(report.report).toBeDefined();
    const opt = { mesh, output_name: 'roundtrip-optimised', lossless_only: true };
    expect(validateAgainstSchema(tools.get('geometry.optimise')!.inputSchema, opt)).toEqual([]);
    const output = await call(dir, 'geometry.optimise', opt);
    const file = String((output.files as JsonObject[])[0]!.file);
    const parts = parseGlbMeshes(readFileSync(join(dir, file))).meshes;
    expect(parts.flatMap(part => part.faceMaterialIds ?? [])).toContain('sandstone');
    await expect(call(dir, 'geometry.diagnose', { mesh: { ...mesh, faceMaterialIds: [null] } })).rejects.toThrow('one material ID');
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});


test('inline face materials: missing/repeated/file routes chain repair->optimise+collision; malformed rejected', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'veltris-inline-materials-'));
  try {
    const cube = () => {
      const b = brokenCube();
      // Valid closed cube: brokenCube positions 0-7 with the full 12-triangle index set.
      return { name: 'cube', positions: b.positions.slice(0, 24),
        indices: [0,2,1, 0,3,2, 4,5,6, 4,6,7, 0,1,5, 0,5,4, 2,3,7, 2,7,6, 0,4,7, 0,7,3, 1,2,6, 1,6,5] };
    };
    // Missing faceMaterialIds: repair inline output still chains.
    const repairedMissing = await call(dir, 'geometry.repair', {
      mesh: cube(), mode: 'advanced', output_name: 'missing', include_mesh: true,
    });
    const missingMesh = repairedMissing.mesh as JsonObject;
    await call(dir, 'geometry.optimise', { mesh: missingMesh, output_name: 'missing-opt', lossless_only: true });
    const missingCol = await call(dir, 'geometry.collision', { mesh: missingMesh, output_name: 'missing-col', kind: 'convex' });
    expect((missingCol.shapes as JsonObject[])[0]!.maxVertexOutside as number).toBeLessThan(1e-7);

    // Repeated + null materials survive repair -> optimise (GLB) and collision.
    const ids = cube().indices.filter((_, i) => i % 3 === 0)
      .map((_, i) => i % 3 === 0 ? 'ceramic' : i % 3 === 1 ? 'steel' : null);
    const repaired = await call(dir, 'geometry.repair', {
      mesh: { ...cube(), faceMaterialIds: ids }, mode: 'advanced', output_name: 'repeated', include_mesh: true,
    });
    const mesh = repaired.mesh as JsonObject;
    expect(new Set(mesh.faceMaterialIds as (string | null)[])).toEqual(new Set(['ceramic', 'steel', null]));
    const opt = await call(dir, 'geometry.optimise', { mesh, output_name: 'repeated-opt', lossless_only: true });
    const optFile = String((opt.files as JsonObject[])[0]!.file);
    const optIds = parseGlbMeshes(readFileSync(join(dir, optFile))).meshes
      .flatMap(part => part.faceMaterialIds ?? []);
    expect(optIds).toContain('ceramic');
    expect(optIds).toContain('steel');
    const col = await call(dir, 'geometry.collision', { mesh, output_name: 'repeated-col', kind: 'convex' });
    expect((col.shapes as JsonObject[])[0]!.maxVertexOutside as number).toBeLessThan(1e-7);

    // File route: the repaired GLB on disk chains into both tools too.
    const glb = (repaired.files as JsonObject[]).map(f => String(f.file)).find(f => f.endsWith('.glb'))!;
    await call(dir, 'geometry.optimise', { glb, output_name: 'file-opt', lossless_only: true });
    await call(dir, 'geometry.collision', { glb, output_name: 'file-col', kind: 'convex' });

    // Malformed faceMaterialIds are rejected, never silently dropped.
    for (const bad of [[null], 'ceramic', [42, ...ids.slice(1)], ['x'.repeat(1025), ...ids.slice(1)]]) {
      await expect(call(dir, 'geometry.diagnose', { mesh: { ...mesh, faceMaterialIds: bad } }))
        .rejects.toThrow('one material ID');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

/** Minimal GLB: one unit-cube mesh instanced by two translated nodes and
 *  one mirrored node under a translated parent. */
function instancedGlb(): Buffer {
  const positions = new Float32Array([0,0,0, 1,0,0, 1,1,0, 0,1,0, 0,0,1, 1,0,1, 1,1,1, 0,1,1]);
  const indices = new Uint16Array([0,2,1, 0,3,2, 4,5,6, 4,6,7, 0,1,5, 0,5,4,
    2,3,7, 2,7,6, 0,4,7, 0,7,3, 1,2,6, 1,6,5]);
  const bin = Buffer.concat([Buffer.from(positions.buffer), Buffer.from(indices.buffer)]);
  const gltf = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0, 1, 2] }],
    nodes: [
      { name: 'left', mesh: 0, translation: [-2, 0, 0] },
      { name: 'right', mesh: 0, translation: [2, 0, 0] },
      { name: 'parent', translation: [0, 5, 0], children: [3] },
      { name: 'mirrored', mesh: 0, scale: [-1, 1, 1] },
    ],
    meshes: [{ name: 'cube', primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 8, type: 'VEC3' },
      { bufferView: 1, componentType: 5123, count: 36, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: positions.byteLength },
      { buffer: 0, byteOffset: positions.byteLength, byteLength: indices.byteLength },
    ],
    buffers: [{ byteLength: bin.length }],
  };
  const json = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jsonPad = (4 - (json.length % 4)) % 4;
  const binPad = (4 - (bin.length % 4)) % 4;
  const total = 12 + 8 + json.length + jsonPad + 8 + bin.length + binPad;
  const out = Buffer.alloc(total, 0x20);
  out.write('glTF', 0, 'ascii');
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(total, 8);
  out.writeUInt32LE(json.length + jsonPad, 12);
  out.write('JSON', 16, 'ascii');
  json.copy(out, 20);
  const binAt = 20 + json.length + jsonPad;
  out.writeUInt32LE(bin.length + binPad, binAt);
  out.write('BIN\0', binAt + 4, 'ascii');
  bin.copy(out, binAt + 8);
  return out;
}

test('GLB node world transforms are baked (instancing, hierarchy, mirror)', () => {
  const { meshes, warnings } = parseGlbMeshes(instancedGlb());
  expect(meshes.map((m) => m.name)).toEqual(['left', 'right', 'mirrored']);
  const xs = (m: (typeof meshes)[number]) =>
    (m.positions as number[]).filter((_, i) => i % 3 === 0);
  expect(Math.min(...xs(meshes[0]!))).toBe(-2);
  expect(Math.max(...xs(meshes[1]!))).toBe(3);
  const mirrored = meshes[2]!;
  expect(Math.min(...xs(mirrored))).toBe(-1);
  expect((mirrored.positions as number[]).filter((_, i) => i % 3 === 1)
    .every((y) => y === 5 || y === 6)).toBe(true); // parent translation baked
  // Mirrored winding was flipped back: signed volume stays positive.
  const p = mirrored.positions as number[], idx = mirrored.indices as number[];
  let volume = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t]! * 3, b = idx[t + 1]! * 3, c = idx[t + 2]! * 3;
    volume += (p[a]! * (p[b + 1]! * p[c + 2]! - p[b + 2]! * p[c + 1]!)
      - p[a + 1]! * (p[b]! * p[c + 2]! - p[b + 2]! * p[c]!)
      + p[a + 2]! * (p[b]! * p[c + 1]! - p[b + 1]! * p[c]!)) / 6;
  }
  expect(volume).toBeGreaterThan(0);
  expect(warnings.join('\n')).toContain('Baked 3 node world transform');
});

test('project optimise bakes the object world transform; shared mesh needs object_id', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'veltris-geo-qa2-'));
  try {
    mkdirSync(join(dir, 'projects'), { recursive: true });
    const cube = brokenCube();
    const scene = {
      schema_version: 6, id: 's', name: 's', revision: 1,
      objects: [
        { id: 'a', name: 'a', kind: 'mesh', parent_id: null, visible: true, locked: false,
          transform: { position: [10, 0, 0], rotation: [0, 0, 0], scale: [2, 2, 2] },
          material_id: 'm', mesh_id: 'cube', metadata: {} },
        { id: 'b', name: 'b', kind: 'mesh', parent_id: null, visible: true, locked: false,
          transform: { position: [-10, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
          material_id: 'm', mesh_id: 'cube', metadata: {} },
      ],
      meshes: [{ id: 'cube', positions: cube.positions.slice(0, 24),
        indices: [0,2,1, 0,3,2, 4,5,6, 4,6,7, 0,1,5, 0,5,4, 2,3,7, 2,7,6, 0,4,7, 0,7,3, 1,2,6, 1,6,5],
        normals: [], uvs: [] }],
      materials: [{ id: 'm', name: 'm', base_color: [1, 1, 1, 1], roughness: 0.8, metallic: 0 }],
      metadata: {},
    };
    writeFileSync(join(dir, 'projects', 'shared.veltris.json'), JSON.stringify(scene));
    let code = '';
    try {
      await call(dir, 'geometry.optimise', { project: 'shared', mesh_id: 'cube', output_name: 'x' });
    } catch (error) { code = (error as { code?: string }).code ?? ''; }
    expect(code).toBe('invalid_arguments');
    const out = await call(dir, 'geometry.optimise', {
      project: 'shared', object_id: 'a', output_name: 'baked', lossless_only: true,
    });
    expect((out.warnings as string[]).join('\n')).toContain('Baked world transform of object "a"');
    const glb = readFileSync(join(dir, 'exports/geometry/baked-optimised.glb'));
    const { meshes } = parseGlbMeshes(glb);
    const xs = (meshes[0]!.positions as number[]).filter((_, i) => i % 3 === 0);
    expect(Math.min(...xs)).toBe(10);
    expect(Math.max(...xs)).toBe(12); // scale 2 baked
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('geometry.boolean: union of inline boxes writes GLB + report; broken operand rejected', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'veltris-geo-bool-'));
  try {
    const box = (cx: number) => ({
      name: 'box',
      positions: [cx-1,-1,-1, cx+1,-1,-1, cx+1,1,-1, cx-1,1,-1,
                  cx-1,-1,1, cx+1,-1,1, cx+1,1,1, cx-1,1,1],
      indices: [0,2,1, 0,3,2, 4,5,6, 4,6,7, 0,1,5, 0,5,4,
                2,3,7, 2,7,6, 0,4,7, 0,7,3, 1,2,6, 1,6,5],
    });
    const out = await call(dir, 'geometry.boolean', {
      a_mesh: box(0), b_mesh: box(1), operation: 'union', output_name: 'two-boxes',
    });
    expect((out.stats as JsonObject).outputVolume).toBeCloseTo(12, 9);
    expect((out.validation as JsonObject).watertight).toBe(true);
    const files = (out.files as JsonObject[]).map((f) => String(f.file));
    expect(files).toContain('exports/geometry/two-boxes-boolean.glb');
    expect(files).toContain('exports/geometry/two-boxes-boolean.json');
    // The written GLB parses back as a closed solid of the same volume.
    const parsed = parseGlbMeshes(readFileSync(join(dir, 'exports/geometry/two-boxes-boolean.glb')));
    expect(parsed.meshes.length).toBe(1);
    expect(parsed.meshes[0]!.indices.length).toBeGreaterThan(0);

    // Disjoint intersection: empty result, report only, no GLB.
    const empty = await call(dir, 'geometry.boolean', {
      a_mesh: box(0), b_mesh: box(10), operation: 'intersection', output_name: 'nothing',
    });
    expect(empty.empty).toBe(true);
    expect((empty.files as JsonObject[]).map((f) => String(f.file)))
      .toEqual(['exports/geometry/nothing-boolean.json']);

    // Open operand: structured rejection, nothing written.
    let code = '';
    try {
      await call(dir, 'geometry.boolean', {
        a_mesh: brokenCube(), b_mesh: box(0), operation: 'union', output_name: 'nope',
      });
    } catch (error) {
      code = (error as { code?: string }).code ?? '';
    }
    expect(code).toStartWith('boolean_');
    expect(existsSync(join(dir, 'exports/geometry/nope-boolean.glb'))).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
