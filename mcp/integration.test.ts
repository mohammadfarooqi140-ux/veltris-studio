/**
 * Integrated MCP server tests: core + scene + geometry tools on one Engine.
 * Protocol-level (app.server.handle), real native worker, real files.
 */
import { test, expect } from 'bun:test';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strict as assert } from 'node:assert';
import { location } from '../headless/engine';
import type { JsonObject } from '../headless/mcp/types';
import { createIntegratedMcpServer, MCP_TOOL_COUNT } from './server';
import { MCP_DEDUPED_SCENE_TOOLS } from './scene-adapter';

function sandbox(): string {
  const dir = mkdtempSync(join(tmpdir(), 'veltris-mcp-integration-'));
  mkdirSync(join(dir, 'bin'));
  const name = process.platform === 'win32' ? 'veltris-core.exe' : 'veltris-core';
  const staged = join(location, '.build', 'p3-native', 'release', name);
  const built = join(location, 'core', 'target', 'release', name);
  assert(existsSync(staged) || existsSync(built), 'Build the native core first');
  copyFileSync(existsSync(staged) ? staged : built, join(dir, 'bin', name));
  return dir;
}

let seq = 0;
type App = ReturnType<typeof createIntegratedMcpServer>;
async function rpc(app: App, method: string, params: JsonObject = {}): Promise<JsonObject> {
  const response = await app.server.handle({ jsonrpc: '2.0', id: ++seq, method, params }, () => {});
  assert(response, method + ' should respond');
  assert(!response.error, method + ': ' + JSON.stringify(response.error));
  return response.result as JsonObject;
}
async function call(app: App, name: string, args: JsonObject = {}): Promise<JsonObject> {
  const result = await rpc(app, 'tools/call', { name, arguments: args });
  assert(!result.isError, name + ': ' + JSON.stringify(result.content));
  return result.structuredContent as JsonObject;
}
async function initialize(app: App): Promise<JsonObject> {
  const init = await rpc(app, 'initialize', {
    protocolVersion: '2025-11-25', capabilities: {},
    clientInfo: { name: 'integration-test', version: '1' },
  });
  await app.server.handle({ jsonrpc: '2.0', method: 'notifications/initialized' }, () => {});
  return init;
}

/** Lat/long sphere, then deliberately broken: hole, flip, duplicate,
 *  degenerate and invalid-index faces. */
function brokenSphere() {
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
  for (let r = 0; r < rings; r++) for (let s = 0; s < segments; s++) {
    indices.push(at(r, s), at(r + 1, s), at(r + 1, s + 1), at(r, s), at(r + 1, s + 1), at(r, s + 1));
  }
  const broken = [...indices];
  broken.splice(60, 12); // hole: drop 4 faces
  [broken[0], broken[1]] = [broken[1]!, broken[0]!]; // flipped face
  broken.push(indices[30]!, indices[31]!, indices[32]!); // duplicate face
  broken.push(0, 0, 1); // degenerate
  broken.push(0, 1, 99999); // invalid index
  return { name: 'broken-sphere', positions, indices: broken };
}

test('integrated server advertises 101 unique tools, duplicates removed', async () => {
  const dir = sandbox();
  const app = createIntegratedMcpServer({ workspaceRoot: dir, compact: false });
  try {
    const init = await initialize(app);
    expect((init.serverInfo as JsonObject).name).toBe('veltris-studio');
    expect((init.serverInfo as JsonObject).version).toBe('0.1.0-alpha.5');
    const names: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await rpc(app, 'tools/list', cursor ? { cursor } : {});
      names.push(...(page.tools as JsonObject[]).map((t) => String(t.name)));
      cursor = page.nextCursor as string | undefined;
    } while (cursor);
    expect(names.length).toBe(MCP_TOOL_COUNT);
    expect(new Set(names).size).toBe(names.length);
    for (const dup of Object.keys(MCP_DEDUPED_SCENE_TOOLS)) expect(names).not.toContain(dup);
    for (const name of ['engine.capabilities', 'project.create', 'create_box', 'render_preview',
      'export_glb', 'geometry.diagnose', 'geometry.repair', 'geometry.optimise',
      'geometry.lod', 'geometry.collision']) expect(names).toContain(name);
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}, 60_000);

test('geometry tools diagnose, repair, optimise, LOD and collide a broken mesh', async () => {
  const dir = sandbox();
  const app = createIntegratedMcpServer({ workspaceRoot: dir, compact: false });
  try {
    await initialize(app);
    const mesh = brokenSphere();
    const diagnosed = await call(app, 'geometry.diagnose', { mesh });
    const report = diagnosed.report as JsonObject;
    expect(report.healthy).toBe(false);
    const categories = (report.issues as JsonObject[]).map((i) => i.category);
    expect(categories).toContain('invalid-indices');
    expect(categories).toContain('duplicate-faces');

    const repaired = await call(app, 'geometry.repair', {
      mesh, output_name: 'sphere', mode: 'advanced', include_mesh: true,
    });
    const changes = repaired.changes as JsonObject;
    expect(changes.removedInvalidFaces as number).toBeGreaterThan(0);
    expect((repaired.files as JsonObject[]).length).toBe(2);
    const glbFile = (repaired.files as JsonObject[])[0]!;
    expect(String(glbFile.file)).toBe('exports/geometry/sphere-repaired.glb');
    expect(existsSync(join(dir, String(glbFile.file)))).toBe(true);
    const repairedMesh = repaired.mesh as JsonObject;

    const optimised = await call(app, 'geometry.optimise', {
      mesh: repairedMesh, output_name: 'sphere', preset: 'game-ready', target_ratio: 0.4,
    });
    expect(existsSync(join(dir, 'exports/geometry/sphere-optimised.glb'))).toBe(true);
    expect(optimised.preset).toBe('game-ready');

    const lod = await call(app, 'geometry.lod', {
      mesh: repairedMesh, output_name: 'sphere', preset: 'balanced',
    });
    const levels = lod.levels as JsonObject[];
    expect(levels.length).toBe(4);
    expect(levels[3]!.triangles as number).toBeLessThan(levels[0]!.triangles as number);

    const collision = await call(app, 'geometry.collision', {
      mesh: repairedMesh, output_name: 'sphere', usage: 'dynamic',
    });
    const shapes = collision.shapes as JsonObject[];
    expect(shapes.length).toBe(1);
    expect(shapes[0]!.kind).toBe('convex');
    expect(String(shapes[0]!.name)).toContain('-convcolonly');

    // Outputs never overwrite.
    const again = await rpc(app, 'tools/call', {
      name: 'geometry.repair', arguments: { mesh, output_name: 'sphere' },
    });
    expect(again.isError).toBe(true);
    // Traversal is rejected, nothing written outside.
    const escape = await rpc(app, 'tools/call', {
      name: 'geometry.diagnose', arguments: { glb: '../outside.glb' },
    });
    expect(escape.isError).toBe(true);
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}, 120_000);

test('core and scene tools share one scene: create, build, render, save, export', async () => {
  const dir = sandbox();
  const app = createIntegratedMcpServer({ workspaceRoot: dir, compact: false });
  try {
    await initialize(app);
    await call(app, 'project.create', { name: 'integration-scene', brief: 'a box on a plinth' });
    await call(app, 'material_create', { id: 'slate', color: '#4a6fa5', roughness: 0.7 });
    const box = await call(app, 'create_box', {
      id: 'plinth', size: [2, 0.4, 2], position: [0, 0.2, 0], material_id: 'slate',
    });
    expect((box.summary as JsonObject).added).toContain('plinth');
    await call(app, 'create_sphere', { id: 'orb', radius: 0.5, position: [0, 1.1, 0], segments: 24, rings: 16 });
    await call(app, 'camera_create', { id: 'cam', position: [3, 2.4, 4], target: [0, 0.7, 0] });
    await call(app, 'light_create', { id: 'sun', type: 'directional', position: [4, 6, 2], target: [0, 0, 0] });
    const preview = await rpc(app, 'tools/call', {
      name: 'render_preview', arguments: { camera_id: 'cam', width: 320, height: 240 },
    });
    expect(preview.isError).toBeFalsy();
    const inspected = await call(app, 'project.inspect', {});
    expect(inspected.mode).toBe('session');
    const saved = await call(app, 'project.save', { name: 'Integration Scene' });
    expect(String(saved.file)).toContain('Integration Scene');
    expect(existsSync(join(dir, 'projects', 'Integration Scene.veltris.json'))).toBe(true);
    const exported = await call(app, 'export_glb', { name: 'integration-scene' });
    expect(JSON.stringify(exported)).not.toContain(dir);
    // Geometry diagnose over the saved project, then whole-scene repair.
    const diagnosed = await call(app, 'geometry.diagnose', { project: 'Integration Scene' });
    expect((diagnosed.totals as JsonObject).meshes as number).toBeGreaterThan(0);
    const repaired = await call(app, 'geometry.repair', {
      project: 'Integration Scene', output_name: 'Integration-Repaired', mode: 'conservative',
    });
    expect(existsSync(join(dir, 'projects', 'Integration-Repaired.veltris.json'))).toBe(true);
    const reopened = JSON.parse(readFileSync(join(dir, 'projects', 'Integration-Repaired.veltris.json'), 'utf8'));
    expect(Array.isArray(reopened.objects)).toBe(true);
    expect(repaired.note as string).toContain('project.open');
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}, 120_000);
