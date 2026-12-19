/**
 * QA B regressions: MCP interoperability / tool composition.
 *
 * The headline defect: a real saved project stores meshes in the native
 * vertices/faces source shape, but geometry tools read the file as if it
 * were the evaluated positions/indices snapshot — single-mesh project
 * tools crashed and whole-scene diagnose/repair silently reported
 * 0 vertices / 0 triangles. These tests use a project saved through the
 * tools themselves, never a hand-made fixture shape.
 */
import { test, expect } from 'bun:test';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strict as assert } from 'node:assert';
import { location } from '../headless/engine';
import type { JsonObject } from '../headless/mcp/types';
import { createIntegratedMcpServer } from './server';

function sandbox(): string {
  const dir = mkdtempSync(join(tmpdir(), 'veltris-mcp-composition-'));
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
  assert(response && !response.error, method + ': ' + JSON.stringify(response?.error));
  return response.result as JsonObject;
}
async function call(app: App, name: string, args: JsonObject = {}): Promise<JsonObject> {
  const result = await rpc(app, 'tools/call', { name, arguments: args });
  assert(!result.isError, name + ': ' + JSON.stringify(result.content).slice(0, 400));
  return result.structuredContent as JsonObject;
}
async function callErr(app: App, name: string, args: JsonObject = {}): Promise<JsonObject> {
  const result = await rpc(app, 'tools/call', { name, arguments: args });
  assert(result.isError, name + ' should fail: ' + JSON.stringify(result.content).slice(0, 300));
  return result;
}
async function initialize(app: App): Promise<void> {
  await rpc(app, 'initialize', {
    protocolVersion: '2025-11-25', capabilities: {},
    clientInfo: { name: 'composition-test', version: '1' },
  });
  await app.server.handle({ jsonrpc: '2.0', method: 'notifications/initialized' }, () => {});
}
async function listAllTools(app: App): Promise<JsonObject[]> {
  const tools: JsonObject[] = [];
  let cursor: string | undefined;
  do {
    const page = await rpc(app, 'tools/list', cursor ? { cursor } : {});
    tools.push(...(page.tools as JsonObject[]));
    cursor = page.nextCursor as string | undefined;
  } while (cursor);
  return tools;
}
const cube = {
  name: 'cube',
  positions: [-0.5, -0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, -0.5, -0.5, 0.5, -0.5,
    -0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5],
  indices: [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4,
    2, 3, 7, 2, 7, 6, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5],
};

test('geometry tools read a real saved project (vertices/faces) and repair writes a reopenable file', async () => {
  const dir = sandbox();
  const app = createIntegratedMcpServer({ workspaceRoot: dir, compact: false });
  try {
    await initialize(app);
    await call(app, 'project.create', { name: 'comp-scene', brief: 'composition' });
    await call(app, 'material_create', { id: 'red', color: '#ff0000' });
    await call(app, 'create_box', { id: 'hero', size: [1, 2, 1], position: [0, 1, 0], material_id: 'red' });
    await call(app, 'create_sphere', { id: 'ball', radius: 0.5, position: [2, 0.5, 0], segments: 16, rings: 12 });
    await call(app, 'project.save', { name: 'Comp Scene' });
    const saved = JSON.parse(readFileSync(join(dir, 'projects', 'Comp Scene.veltris.json'), 'utf8'));
    // Guard the premise: the on-disk shape really is vertices/faces.
    expect(Array.isArray(saved.meshes[0].vertices)).toBe(true);
    expect(saved.meshes[0].positions).toBeUndefined();

    const whole = await call(app, 'geometry.diagnose', { project: 'Comp Scene' });
    expect((whole.totals as JsonObject).vertices as number).toBeGreaterThan(0);
    expect((whole.totals as JsonObject).triangles as number).toBeGreaterThan(0);

    const single = await call(app, 'geometry.diagnose', { project: 'Comp Scene', object_id: 'hero' });
    expect((single.report as JsonObject).healthy).toBe(true);
    expect(((single.report as JsonObject).stats as JsonObject).triangles).toBe(12);

    const repaired = await call(app, 'geometry.repair', {
      project: 'Comp Scene', object_id: 'hero', output_name: 'hero-rep', include_mesh: true,
    });
    // Verbatim inline chaining: no id/materialId/transform leaking through.
    expect(Object.keys(repaired.mesh as JsonObject).sort()).toEqual(['indices', 'name', 'normals', 'positions']);
    await call(app, 'geometry.optimise', { mesh: repaired.mesh as JsonObject, output_name: 'hero-opt' });
    await call(app, 'geometry.collision', { mesh: repaired.mesh as JsonObject, output_name: 'hero-col' });

    const sceneRepair = await call(app, 'geometry.repair', {
      project: 'Comp Scene', output_name: 'Comp-Repaired', mode: 'advanced',
    });
    expect((sceneRepair.before as JsonObject).totals).toMatchObject({ meshes: 2 });
    const repairedFile = JSON.parse(readFileSync(join(dir, 'projects', 'Comp-Repaired.veltris.json'), 'utf8'));
    expect(Array.isArray(repairedFile.meshes[0].vertices)).toBe(true);
    expect(Array.isArray(repairedFile.meshes[0].faces)).toBe(true);
  } finally {
    await app.close();
  }
  // Fresh process: the repaired project must actually reopen.
  const app2 = createIntegratedMcpServer({ workspaceRoot: dir, compact: false });
  try {
    await initialize(app2);
    const opened = await call(app2, 'project.open', { name: 'Comp-Repaired' });
    expect(opened.mode).toBe('open');
    const validated = await call(app2, 'project.validate', {});
    expect(validated.valid).toBe(true);
  } finally {
    await app2.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}, 120_000);

test('schemas advertise reachable inputs: unions, nulls, enums, integers, vec lengths, annotations', async () => {
  const dir = sandbox();
  const app = createIntegratedMcpServer({ workspaceRoot: dir, compact: false });
  try {
    await initialize(app);
    const tools = await listAllTools(app);
    const byName = new Map(tools.map((t) => [String(t.name), t]));
    const prop = (tool: string, key: string) =>
      ((byName.get(tool)!.inputSchema as JsonObject).properties as JsonObject)[key] as JsonObject;
    // Union/nullable inputs must not be pinned to one JSON type.
    expect(prop('scale_set', 'scale').type).toBeUndefined();
    expect(prop('reparent', 'parent_id').type).toBeUndefined();
    expect(prop('material_assign', 'material_id').type).toBeUndefined();
    expect(prop('align', 'axis').enum).toEqual(['x', 'y', 'z']);
    expect(prop('mesh_edit', 'operator').enum).toContain('triangulate');
    expect(prop('array_linear', 'count').type).toBe('integer');
    expect(prop('create_sphere', 'segments').type).toBe('integer');
    expect(prop('translate', 'delta')).toMatchObject({ minItems: 3, maxItems: 3 });
    // Per-primitive schemas: a box has no radius to silently ignore.
    expect(prop('create_box', 'radius')).toBeUndefined();
    // File-writing tools must not claim read-only/idempotent.
    for (const name of ['render_preview', 'export_glb', 'geometry.diagnose']) {
      const ann = byName.get(name)!.annotations as JsonObject;
      expect(ann.readOnlyHint).toBe(false);
    }

    await call(app, 'project.create', { name: 'schema-scene', brief: 'schemas' });
    await call(app, 'material_create', { id: 'red', color: '#ff0000' });
    await call(app, 'create_box', { id: 'box', size: [1, 1, 1], material_id: 'red' });
    await call(app, 'create_group', { id: 'grp' });
    await call(app, 'scale_set', { id: 'box', scale: 1.5 });
    await call(app, 'reparent', { id: 'box', parent_id: 'grp' });
    await call(app, 'reparent', { id: 'box', parent_id: null });
    await call(app, 'material_assign', { id: 'box', material_id: null });
    await callErr(app, 'reparent', { id: 'box', parent_id: 42 });
    await callErr(app, 'material_assign', { id: 'box', material_id: 42 });
    await callErr(app, 'create_box', { id: 'irr', size: [1, 1, 1], radius: 99 });
    await callErr(app, 'translate', { id: 'box', delta: [1, 2] });
    await callErr(app, 'object_list', { limit: -1 });
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}, 120_000);

test('uv_project -> uv_inspect and checkpoint label -> history -> rollback chains', async () => {
  const dir = sandbox();
  const app = createIntegratedMcpServer({ workspaceRoot: dir, compact: false });
  try {
    await initialize(app);
    await call(app, 'project.create', { name: 'chain-scene', brief: 'chains' });
    await call(app, 'create_box', { id: 'box', size: [1, 1, 1], position: [0, 0.5, 0] });
    await call(app, 'uv_project', { id: 'box', projection: 'xy', scale: [1, 1] });
    const uv = await call(app, 'uv_inspect', { id: 'box' });
    expect(uv.has_uvs).toBe(true);
    expect(uv.uv_count as number).toBeGreaterThan(0);

    await call(app, 'scene_checkpoint', { label: 'before-move' });
    const hist = await call(app, 'scene_history', { limit: 20 });
    const labelled = (hist.items as JsonObject[]).find((i) => i.label === 'before-move');
    expect(labelled).toBeDefined();
    expect(typeof labelled!.version).toBe('number');
    await call(app, 'translate', { id: 'box', delta: [5, 0, 0] });
    await call(app, 'scene_rollback', { version: labelled!.version as number });
    const box = await call(app, 'object_get', { id: 'box' });
    expect((box.transform as JsonObject).position).toEqual([0, 0.5, 0]);
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}, 120_000);

test('geometry selector/combo guards and optimise -> collision chaining', async () => {
  const dir = sandbox();
  const app = createIntegratedMcpServer({ workspaceRoot: dir, compact: false });
  try {
    await initialize(app);
    await callErr(app, 'geometry.diagnose', { mesh: cube, mesh_id: 'x' });
    await callErr(app, 'geometry.diagnose', { glb: 'exports/x.glb', object_id: 'y' });
    await callErr(app, 'geometry.lod', { mesh: cube, output_name: 'lod-bad', ratios: [0.9, 0.95, 0.99] });
    await callErr(app, 'geometry.optimise', { mesh: cube, output_name: 'amb', lossless_only: true, target_ratio: 0.5 });
    await callErr(app, 'geometry.collision', { mesh: cube, output_name: 'amb2', kind: 'aabb', max_parts: 4 });
    await callErr(app, 'geometry.repair', { mesh: cube, output_name: 'amb3', force_merge_seams: true });
    await callErr(app, 'geometry.repair', { mesh: { positions: [0, 0], indices: [0, 1, 2] }, output_name: 'bad' });
    // Diagnose still reports malformed content instead of throwing.
    const diag = await call(app, 'geometry.diagnose', { mesh: { positions: [0, 0, 0, 1], indices: [0, 1, 2] } });
    expect((diag.report as JsonObject).healthy).toBe(false);

    const opt = await call(app, 'geometry.optimise', { mesh: cube, output_name: 'chain', preset: 'balanced' });
    const optFile = String((opt.files as JsonObject[])[0]!.file);
    await call(app, 'geometry.collision', { glb: optFile, output_name: 'chain-col' });
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}, 120_000);

test('stdio EOF drains received requests instead of cancelling queued tools', async () => {
  const { serveStdio } = await import('../headless/mcp/stdio');
  const dir = sandbox();
  const app = createIntegratedMcpServer({ workspaceRoot: dir, compact: false });
  try {
    const lines = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'stdio-qa', version: '1' } } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'project.create', arguments: { name: 'stdio-scene', brief: 'stdio' } } },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'create_box', arguments: { id: 'b1', size: [1, 1, 1] } } },
      { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'project.save', arguments: { name: 'Stdio Scene' } } },
    ].map((m) => JSON.stringify(m)).join('\n') + '\n';
    async function* input() { yield new TextEncoder().encode(lines); }
    const out: string[] = [];
    await serveStdio(app.server, { input: input(), write: (line) => out.push(line), logger: () => {} });
    const responses = out.map((line) => JSON.parse(line));
    const create = responses.find((r) => r.id === 3);
    expect(create.result.isError).toBeFalsy();
    const saved = JSON.parse(readFileSync(join(dir, 'projects', 'Stdio Scene.veltris.json'), 'utf8'));
    expect(saved.objects.map((o: JsonObject) => o.id)).toContain('b1');
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}, 120_000);
