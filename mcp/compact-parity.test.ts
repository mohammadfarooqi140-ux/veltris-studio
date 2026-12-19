/**
 * Compact-vs-full parity (Lane A, alpha.5 RC): the compact 4-tool default
 * must reach exactly the same registry as --full, with identical schemas
 * and behaviour. Drop into mcp/ and run: bun test mcp/compact-parity.test.ts
 * Ported at alpha.5 RC integration; run in CI with the mcp suite.
 */
import { test, expect } from 'bun:test';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strict as assert } from 'node:assert';
import { location } from '../headless/engine';
import type { JsonObject } from '../headless/mcp/types';
import { createIntegratedMcpServer, MCP_TOOL_COUNT, parseCompactEnv } from './server';
import { parseMcpArgs } from '../headless/mcp/main';

function sandbox(): string {
  const dir = mkdtempSync(join(tmpdir(), 'veltris-mcp-parity-'));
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
async function open(compact?: boolean) {
  const dir = sandbox();
  const app = createIntegratedMcpServer({ workspaceRoot: dir, compact });
  await rpc(app, 'initialize', {
    protocolVersion: '2025-11-25', capabilities: {},
    clientInfo: { name: 'parity-test', version: '1' },
  });
  await app.server.handle({ jsonrpc: '2.0', method: 'notifications/initialized' }, () => {});
  const close = async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  };
  return { app, close };
}
async function listAll(app: App): Promise<JsonObject[]> {
  const tools: JsonObject[] = [];
  let cursor: string | undefined;
  do {
    const page = await rpc(app, 'tools/list', cursor ? { cursor } : {});
    tools.push(...(page.tools as JsonObject[]));
    cursor = page.nextCursor as string | undefined;
  } while (cursor);
  return tools;
}
async function call(app: App, name: string, args: JsonObject = {}): Promise<JsonObject> {
  const result = await rpc(app, 'tools/call', { name, arguments: args });
  assert(!result.isError, name + ': ' + JSON.stringify(result.content));
  return result.structuredContent as JsonObject;
}

test('default is compact (4); --full/full registry is 101', async () => {
  const def = await open(undefined);
  try {
    expect((await listAll(def.app)).map((t) => t.name)).toEqual(
      ['veltris.discover', 'veltris.call', 'veltris.batch', 'veltris.scene']);
  } finally { await def.close(); }
  const full = await open(false);
  try {
    expect((await listAll(full.app)).length).toBe(MCP_TOOL_COUNT);
  } finally { await full.close(); }
  expect(parseMcpArgs([]).compact).toBeUndefined(); // default decided in server
  expect(parseMcpArgs(['--full']).compact).toBe(false);
  expect(parseMcpArgs(['--compact']).compact).toBe(true);
  expect(() => parseMcpArgs(['--compact', '--full'])).toThrow();
  // VELTRIS_MCP_COMPACT: only 1/true and 0/false are meaningful; '=false'
  // must mean full (alpha.3 surface), garbage must throw, never silently
  // select compact (independent QA).
  expect(parseCompactEnv(undefined)).toBeUndefined();
  expect(parseCompactEnv('')).toBeUndefined();
  expect(parseCompactEnv('1')).toBe(true);
  expect(parseCompactEnv('true')).toBe(true);
  expect(parseCompactEnv('0')).toBe(false);
  expect(parseCompactEnv('false')).toBe(false);
  expect(() => parseCompactEnv('banana')).toThrow(/VELTRIS_MCP_COMPACT/);
  expect(() => parseCompactEnv('yes')).toThrow(/VELTRIS_MCP_COMPACT/);
}, 60_000);

test('registry + schema parity: discover reaches every full tool identically', async () => {
  const full = await open(false);
  const compact = await open(true);
  try {
    const fullTools = await listAll(full.app);
    const root = await call(compact.app, 'veltris.discover', {});
    expect(root.totalTools).toBe(fullTools.length);
    const discovered = new Set<string>();
    for (const cat of root.categories as JsonObject[]) {
      const page = await call(compact.app, 'veltris.discover', { category: cat.name });
      for (const t of page.tools as JsonObject[]) discovered.add(String(t.name));
    }
    expect([...discovered].sort()).toEqual(fullTools.map((t) => String(t.name)).sort());
    for (const tool of fullTools) {
      const schema = await call(compact.app, 'veltris.discover', { tool: tool.name });
      expect(schema.inputSchema).toEqual(tool.inputSchema);
    }
    // Alpha.3 84-tool compat: every baseline name remains in the registry.
    // (101 = 84 baseline + create_gear/bolt/nut + geometry.boolean +
    // 8 semantic.* + 5 cad.*; list pinned at alpha.5 RC integration.)
    const ALPHA3_84 = ["engine.capabilities", "project.create", "project.open", "project.save", "project.inspect", "project.list-objects", "project.validate", "project.list", "scene_status", "scene_history", "scene_checkpoint", "scene_rollback", "scene_undo", "scene_redo", "scene_overview", "object_list", "object_get", "object_find", "object_links", "object_bbox", "mesh_inspect", "create_box", "create_sphere", "create_cylinder", "create_cone", "create_plane", "create_torus", "create_group", "create_custom_mesh", "create_extrusion", "create_revolution", "create_tube", "resize_primitive", "transform_set", "translate", "rotate", "scale_set", "rename", "set_visible", "duplicate", "instance", "delete_object", "reparent", "group_objects", "align", "array_linear", "array_radial", "mirror_object", "boolean_box", "mesh_edit", "material_create", "material_update", "material_assign", "material_recolor_object", "material_list", "material_inspect", "material_craft", "uv_inspect", "uv_project", "uv_transform", "camera_create", "camera_update", "light_create", "light_update", "frame_object", "render_preview", "render_final", "inspect_views", "animation_create_clip", "animation_set_key", "animation_list", "animation_preview", "animation_clear", "export_glb", "export_exchange", "import_obj", "import_glb", "validate_glb", "validate_export", "geometry.diagnose", "geometry.repair", "geometry.optimise", "geometry.lod", "geometry.collision"];
    expect(ALPHA3_84.length).toBe(84);
    for (const name of ALPHA3_84) expect(discovered.has(name)).toBe(true);
  } finally { await full.close(); await compact.close(); }
}, 120_000);

test('behaviour parity: same call, same structured result, both surfaces', async () => {
  const full = await open(false);
  const compact = await open(true);
  try {
    await call(full.app, 'project.create', { name: 'parity-full', brief: 'box' });
    await call(compact.app, 'veltris.call', {
      tool: 'project.create', args: { name: 'parity-compact', brief: 'box' } });
    const direct = await call(full.app, 'create_box', { id: 'plinth', size: [1, 1, 1] });
    const viaCompact = await call(compact.app, 'veltris.call', {
      tool: 'create_box', args: { id: 'plinth', size: [1, 1, 1] }, full: true });
    expect((viaCompact.summary as JsonObject).added)
      .toEqual((direct.summary as JsonObject).added);
    const mesh = { name: 'tri', positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2] };
    const diagDirect = await call(full.app, 'geometry.diagnose', { mesh });
    const diagCompact = await call(compact.app, 'veltris.call', {
      tool: 'geometry.diagnose', args: { mesh }, full: true });
    expect(diagCompact).toEqual(diagDirect);
  } finally { await full.close(); await compact.close(); }
}, 120_000);
