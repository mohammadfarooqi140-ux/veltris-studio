/**
 * Compact MCP tests (alpha.6): protocol init/discovery, transactional
 * batch rollback, malformed input, structured recovery, scene diffs,
 * initial-schema token budget, and full-interface regression.
 * Protocol-level (app.server.handle), real native worker.
 */
import { test, expect } from 'bun:test';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strict as assert } from 'node:assert';
import { location } from '../headless/engine';
import type { JsonObject } from '../headless/mcp/types';
import { createIntegratedMcpServer, MCP_TOOL_COUNT, COMPACT_TOOL_COUNT } from './server';
import { estimateTokens, regexTokenCount } from './compact';
import { parseMcpArgs } from '../headless/mcp/main';

function sandbox(): string {
  const dir = mkdtempSync(join(tmpdir(), 'veltris-mcp-compact-'));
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
async function initialize(app: App): Promise<JsonObject> {
  const init = await rpc(app, 'initialize', {
    protocolVersion: '2025-11-25', capabilities: {},
    clientInfo: { name: 'compact-test', version: '1' },
  });
  await app.server.handle({ jsonrpc: '2.0', method: 'notifications/initialized' }, () => {});
  return init;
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
/** Call a compact tool; returns the full tools/call result (may be isError). */
async function callRaw(app: App, name: string, args: JsonObject = {}): Promise<JsonObject> {
  return rpc(app, 'tools/call', { name, arguments: args });
}
async function call(app: App, name: string, args: JsonObject = {}): Promise<JsonObject> {
  const result = await callRaw(app, name, args);
  assert(!result.isError, name + ': ' + JSON.stringify(result.content));
  return result.structuredContent as JsonObject;
}

test('compact init advertises 4 tools; initial schema under 900 tokens', async () => {
  const dir = sandbox();
  const app = createIntegratedMcpServer({ workspaceRoot: dir, compact: true });
  try {
    const init = await initialize(app);
    expect(String(init.instructions)).toContain('veltris.discover');
    const tools = await listAll(app);
    expect(tools.map((t) => t.name)).toEqual(
      ['veltris.discover', 'veltris.call', 'veltris.batch', 'veltris.scene']);
    expect(tools.length).toBe(COMPACT_TOOL_COUNT);
    // Initial schema = initialize result + all tools/list pages, compact JSON.
    // Count method: estimateTokens = ceil(utf8 bytes / 4); regexTokenCount
    // (word runs + punctuation) is the pessimistic cross-check.
    const payload = JSON.stringify({ initialize: init, tools });
    expect(estimateTokens(payload)).toBeLessThan(900);
    expect(regexTokenCount(payload)).toBeLessThan(900);
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}, 60_000);

test('full interface (--full/compact:false): 101 tools, direct call still works', async () => {
  const dir = sandbox();
  const app = createIntegratedMcpServer({ workspaceRoot: dir, compact: false });
  try {
    await initialize(app);
    const tools = await listAll(app);
    expect(tools.length).toBe(MCP_TOOL_COUNT);
    expect(tools.map((t) => t.name)).not.toContain('veltris.discover');
    const created = await call(app, 'project.create', { name: 'full-regression', brief: 'box' });
    expect(created.mode).toBe('session');
    const box = await call(app, 'create_box', { id: 'plinth', size: [1, 1, 1] });
    expect((box.summary as JsonObject).added).toContain('plinth');
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}, 60_000);

test('lazy discovery: categories -> tools -> full schema, search, unknown', async () => {
  const dir = sandbox();
  const app = createIntegratedMcpServer({ workspaceRoot: dir, compact: true });
  try {
    await initialize(app);
    const root = await call(app, 'veltris.discover', {});
    expect(root.totalTools).toBe(101);
    const categories = root.categories as JsonObject[];
    expect(categories.reduce((n, c) => n + (c.tools as number), 0)).toBe(101);
    expect(categories.map((c) => c.name)).toContain('geometry-repair');
    expect(categories.map((c) => c.name)).toContain('semantic');

    const geometry = await call(app, 'veltris.discover', { category: 'geometry' });
    const names = (geometry.tools as JsonObject[]).map((t) => t.name);
    expect(names).toContain('create_box');
    expect(names.length).toBe(15); // + create_gear/bolt/nut (alpha.5)

    const schema = await call(app, 'veltris.discover', { tool: 'create_box' });
    expect(schema.category).toBe('geometry');
    expect(schema.batchable).toBe(true);
    expect((schema.inputSchema as JsonObject).required).toContain('id');

    const save = await call(app, 'veltris.discover', { tool: 'project.save' });
    expect(save.batchable).toBe(false);

    const semantic = await call(app, 'veltris.discover', { category: 'semantic' });
    expect((semantic.tools as JsonObject[]).length).toBe(8);
    const boolean = await call(app, 'veltris.discover', { tool: 'geometry.boolean' });
    expect(boolean.category).toBe('geometry-repair');
    expect(boolean.batchable).toBe(false); // writes files, cannot roll back

    const search = await call(app, 'veltris.discover', { query: 'collision' });
    expect((search.tools as JsonObject[]).map((t) => t.name)).toContain('geometry.collision');

    const unknown = await callRaw(app, 'veltris.discover', { tool: 'create_bx' });
    expect(unknown.isError).toBe(true);
    const body = unknown.structuredContent as JsonObject;
    expect((body.error as JsonObject).code).toBe('unknown_tool');
    expect(((body.error as JsonObject).recovery as JsonObject).action).toBe('discover');

    const badCategory = await callRaw(app, 'veltris.discover', { category: 'nope' });
    expect(badCategory.isError).toBe(true);
    expect((badCategory.structuredContent as JsonObject).categories).toBeDefined();
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}, 60_000);

test('batch commits atomically; failure rolls back via checkpoint', async () => {
  const dir = sandbox();
  const app = createIntegratedMcpServer({ workspaceRoot: dir, compact: true });
  try {
    await initialize(app);
    // No scene yet: structured recovery, not a crash.
    const noScene = await callRaw(app, 'veltris.scene', {});
    expect(noScene.isError).toBe(true);
    expect(((noScene.structuredContent as JsonObject).error as JsonObject).code).toBe('no_scene');

    await call(app, 'veltris.call', {
      tool: 'project.create', args: { name: 'compact-batch', brief: 'plinth and orb' },
    });
    const empty = await call(app, 'veltris.scene', {});
    expect(empty.objects_total).toBe(0);
    const token0 = String(empty.token);

    const committed = await call(app, 'veltris.batch', {
      ops: [
        { tool: 'material_create', args: { id: 'slate', color: '#4a6fa5' } },
        { tool: 'create_box', args: { id: 'plinth', size: [2, 0.4, 2], material_id: 'slate' } },
        { tool: 'create_sphere', args: { id: 'orb', radius: 0.5, position: [0, 1, 0] } },
      ],
    });
    expect(committed.ok).toBe(true);
    expect(committed.committed).toBe(true);
    expect((committed.results as JsonObject[]).length).toBe(3);
    expect(((committed.scene as JsonObject).added as string[]).sort()).toEqual(['orb', 'plinth']);

    // Incremental diff since the pre-batch token.
    const diffed = await call(app, 'veltris.scene', { since: token0 });
    expect(((diffed.diff as JsonObject).added as string[]).sort()).toEqual(['orb', 'plinth']);
    const token1 = String(diffed.token);
    const unchanged = await call(app, 'veltris.scene', { since: token1 });
    expect((unchanged.diff as JsonObject).added).toEqual([]);

    // Failing batch: second op duplicates an id; first op must roll back.
    const failed = await callRaw(app, 'veltris.batch', {
      ops: [
        { tool: 'create_box', args: { id: 'temp-box', size: [1, 1, 1] } },
        { tool: 'create_box', args: { id: 'plinth', size: [1, 1, 1] } },
      ],
    });
    expect(failed.isError).toBe(true);
    const failure = failed.structuredContent as JsonObject;
    expect(failure.committed).toBe(false);
    expect(failure.rolled_back).toBe(true);
    expect(failure.rollback).toBe('checkpoint');
    expect(failure.failed_index).toBe(1);
    expect(((failure.error as JsonObject).recovery as JsonObject).action).toBe('rename');
    expect((failure.scene as JsonObject).added).toEqual([]);

    const after = await call(app, 'veltris.scene', {});
    const ids = (after.objects as unknown[][]).map((o) => o[0]);
    expect(ids.sort()).toEqual(['orb', 'plinth']); // temp-box rolled back

    // geometry.diagnose (no output_name) is batchable and non-mutating.
    const diagnosed = await call(app, 'veltris.batch', {
      ops: [
        { tool: 'geometry.diagnose', args: { mesh: {
          name: 'tri', positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2] } } },
        { tool: 'translate', args: { id: 'orb', delta: [0, 0.1, 0] } },
      ],
    });
    expect(diagnosed.committed).toBe(true);

    // Dry-run batch previews without committing.
    const dry = await call(app, 'veltris.batch', {
      dry_run: true,
      ops: [{ tool: 'create_box', args: { id: 'ghost', size: [1, 1, 1] } }],
    });
    expect(dry.committed).toBe(false);
    const afterDry = await call(app, 'veltris.scene', {});
    expect((afterDry.objects as unknown[][]).map((o) => o[0])).not.toContain('ghost');
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}, 120_000);

test('malformed batch/call rejected pre-flight with structured recovery', async () => {
  const dir = sandbox();
  const app = createIntegratedMcpServer({ workspaceRoot: dir, compact: true });
  try {
    await initialize(app);
    await call(app, 'veltris.call', {
      tool: 'project.create', args: { name: 'compact-malformed', brief: 'x' },
    });

    // Valid first op + malformed second op: nothing may execute.
    const malformed = await callRaw(app, 'veltris.batch', {
      ops: [
        { tool: 'create_box', args: { id: 'never-made', size: [1, 1, 1] } },
        { args: {} },
      ],
    });
    expect(malformed.isError).toBe(true);
    let body = malformed.structuredContent as JsonObject;
    expect(body.phase).toBe('validate');
    expect((body.problems as JsonObject[])[0]!.code).toBe('malformed_op');

    // Unknown tool, bad args, and batch-excluded op are all pre-flight.
    const unknown = await callRaw(app, 'veltris.batch', { ops: [{ tool: 'nope_tool' }] });
    expect(((unknown.structuredContent as JsonObject).problems as JsonObject[])[0]!.code)
      .toBe('unknown_tool');
    const badArgs = await callRaw(app, 'veltris.batch', {
      ops: [{ tool: 'create_box', args: { size: 'big' } }],
    });
    body = badArgs.structuredContent as JsonObject;
    expect((body.problems as JsonObject[])[0]!.code).toBe('invalid_arguments');
    expect(((body.error as JsonObject).recovery as JsonObject).action).toBe('discover_tool_schema');
    const excluded = await callRaw(app, 'veltris.batch', {
      ops: [{ tool: 'project.save', args: { name: 'Nope' } }],
    });
    expect(((excluded.structuredContent as JsonObject).problems as JsonObject[])[0]!.code)
      .toBe('batch_excluded');

    // Top-level schema violations still fail at the protocol layer.
    const noOps = await callRaw(app, 'veltris.batch', {});
    expect(noOps.isError).toBe(true);
    const emptyOps = await callRaw(app, 'veltris.batch', { ops: [] });
    expect(emptyOps.isError).toBe(true);

    const scene = await call(app, 'veltris.scene', {});
    expect(scene.objects_total).toBe(0); // never-made was never made

    // veltris.call malformed paths.
    const badCall = await callRaw(app, 'veltris.call', { tool: 'create_box', args: { size: [1, 1] } });
    expect(badCall.isError).toBe(true);
    body = badCall.structuredContent as JsonObject;
    expect((body.error as JsonObject).code).toBe('invalid_arguments');
    const unknownCall = await callRaw(app, 'veltris.call', { tool: 'wat' });
    expect(((unknownCall.structuredContent as JsonObject).error as JsonObject).code)
      .toBe('unknown_tool');
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}, 120_000);

test('CLI flag parsing: compact default, --full opts out', () => {
  expect(parseMcpArgs([]).compact).toBeUndefined(); // default (compact) decided in server
  expect(parseMcpArgs(['--compact']).compact).toBe(true);
  expect(parseMcpArgs(['--full']).compact).toBe(false);
  expect(() => parseMcpArgs(['--compact', '--full'])).toThrow();
  expect(parseMcpArgs(['--workspace', '/tmp/x', '--compact']).workspace).toBe('/tmp/x');
  expect(() => parseMcpArgs(['--bogus'])).toThrow();
});
