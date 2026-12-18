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
