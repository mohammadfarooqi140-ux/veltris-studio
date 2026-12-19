/** QA regressions: compact batch rollback of a failing op that mutated
 * before erroring, honest rollback verification, rotation/scale diffs.
 * Fake tools only — no native worker. */
import { test, expect } from 'bun:test';
import { createCompactTools } from './compact';
import type { JsonObject, McpToolContext, McpToolDefinition } from '../headless/mcp/types';

interface Row { id: string; transform: { position: number[]; rotation: number[]; scale: number[] } }
const row = (id: string): Row => ({ id, transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] } });

function harness(opts: { checkpoint: boolean; rollbackWorks?: boolean }) {
  const state = {
    rev: 1,
    objects: new Map<string, Row>([['keep', row('keep')]]),
    undoStack: [] as string[][],
    checkpoints: new Map<string, string[]>(),
    checkpointVersion: 0,
    labels: new Map<number, string>(),
  };
  const snapshotIds = () => [...state.objects.keys()];
  const restoreIds = (ids: string[]) => {
    for (const id of [...state.objects.keys()]) if (!ids.includes(id)) state.objects.delete(id);
    for (const id of ids) if (!state.objects.has(id)) state.objects.set(id, row(id));
    state.rev++;
  };
  const tool = (name: string, handler: McpToolDefinition['handler'], readOnly = false): McpToolDefinition => ({
    name, description: name,
    inputSchema: { type: 'object', additionalProperties: true, properties: {} },
    annotations: { readOnlyHint: readOnly },
    handler,
  });
  const tools: McpToolDefinition[] = [
    tool('add_then_fail', (args) => {
      state.undoStack.push(snapshotIds());
      state.objects.set(String(args.id), row(String(args.id)));
      state.rev++;
      throw new Error('boom after mutating');
    }),
    tool('add', (args) => {
      state.undoStack.push(snapshotIds());
      state.objects.set(String(args.id), row(String(args.id)));
      state.rev++;
      return { ok: true };
    }),
    tool('fail_clean', () => { throw new Error('boom, no mutation'); }),
    tool('scene_undo', () => {
      const prev = state.undoStack.pop();
      if (!prev) throw new Error('nothing to undo');
      restoreIds(prev);
      return { ok: true };
    }),
  ];
  if (opts.checkpoint) {
    tools.push(
      tool('scene_checkpoint', (args) => {
        const version = ++state.checkpointVersion;
        state.checkpoints.set(String(args.label), snapshotIds());
        state.labels.set(version, String(args.label));
        return { ok: true, version };
      }),
      tool('scene_history', () => ({
        items: [...state.labels.entries()].map(([version, label]) => ({ version, label })),
      }), true),
      tool('scene_rollback', (args) => {
        if (opts.rollbackWorks === false) return { ok: true }; // lies: restores nothing
        const label = state.labels.get(Number(args.version))!;
        restoreIds(state.checkpoints.get(label)!);
        return { ok: true };
      }),
    );
  }
  const scene = {
    revision: null as number | null,
    catalog: async () => [...state.objects.values()].map((r) => ({
      id: r.id, name: r.id, kind: 'mesh', parent_id: null, material_id: null,
      mesh_id: r.id, visible: true, locked: false, transform: r.transform,
    })) as unknown as Array<Record<string, unknown>>,
  };
  const compact = createCompactTools(tools, { scene });
  const ctx = {
    engine: { revision: async () => state.rev, run: async () => ({}) },
    workspace: {}, signal: new AbortController().signal, requestId: 1,
    protocolVersion: 'test', clientCapabilities: {}, progress: () => {}, log: () => {},
  } as unknown as McpToolContext;
  const batch = compact.find((t) => t.name === 'veltris.batch')!;
  const sceneTool = compact.find((t) => t.name === 'veltris.scene')!;
  const runBatch = async (ops: JsonObject[]) => {
    const result = await batch.handler({ ops }, ctx) as { structuredContent: JsonObject };
    return result.structuredContent;
  };
  return { state, runBatch, sceneTool, ctx };
}

test('failing first op that mutated rolls back via checkpoint and verifies', async () => {
  const h = harness({ checkpoint: true });
  const body = await h.runBatch([{ tool: 'add_then_fail', args: { id: 'temp' } }]);
  expect(body.rolled_back).toBe(true);
  expect(body.rollback).toBe('checkpoint');
  expect(body.rollback_verified).toBe(true);
  expect([...h.state.objects.keys()]).toEqual(['keep']);
});

test('failing op that mutated rolls back via undo fallback (no checkpoint)', async () => {
  const h = harness({ checkpoint: false });
  const body = await h.runBatch([
    { tool: 'add', args: { id: 'a' } },
    { tool: 'add_then_fail', args: { id: 'temp' } },
  ]);
  expect(body.rolled_back).toBe(true);
  expect(body.rollback).toBe('undo');
  expect(body.rollback_verified).toBe(true);
  expect([...h.state.objects.keys()]).toEqual(['keep']);
});

test('clean failure does not over-undo pre-batch history', async () => {
  const h = harness({ checkpoint: false });
  const body = await h.runBatch([
    { tool: 'add', args: { id: 'a' } },
    { tool: 'fail_clean', args: {} },
  ]);
  expect(body.rolled_back).toBe(true);
  expect(body.rollback_verified).toBe(true);
  expect([...h.state.objects.keys()]).toEqual(['keep']);
});

test('rollback that does not restore state is reported honestly', async () => {
  const h = harness({ checkpoint: true, rollbackWorks: false });
  const body = await h.runBatch([{ tool: 'add_then_fail', args: { id: 'temp' } }]);
  expect(body.rolled_back).toBe(false);
  expect(body.rollback_verified).toBe(false);
  expect((body.scene as JsonObject).added).toEqual(['temp']);
});

test('scene diff reports rotation and scale changes', async () => {
  const h = harness({ checkpoint: true });
  const before = await h.sceneTool.handler({}, h.ctx) as JsonObject;
  const keep = h.state.objects.get('keep')!;
  keep.transform.rotation = [0, 1.57, 0];
  keep.transform.scale = [2, 2, 2];
  h.state.rev++;
  const after = await h.sceneTool.handler({ since: before.token }, h.ctx) as JsonObject;
  const changed = (after.diff as JsonObject).changed as Array<{ id: string; fields: string[] }>;
  expect(changed).toEqual([{ id: 'keep', fields: ['rotation', 'scale'] }]);
});

// ---- independent QA: malformed handler inputs + summarize depth ----
test('batch handler refuses malformed ops/dry_run without running anything', async () => {
  let calls = 0;
  const tools: McpToolDefinition[] = [{
    name: 'write', description: 'write',
    inputSchema: { type: 'object', additionalProperties: true, properties: {} },
    handler: () => { calls++; return { ok: true }; },
  }];
  const compact = createCompactTools(tools);
  const batch = compact.find((t) => t.name === 'veltris.batch')!;
  const call = compact.find((t) => t.name === 'veltris.call')!;
  const ctx = {
    signal: new AbortController().signal,
    engine: { revision: async () => 0, run: async () => ({}) },
  } as unknown as McpToolContext;
  for (const args of [
    { ops: 'x' }, { ops: null }, { ops: [] },
    { ops: Array.from({ length: 65 }, () => ({ tool: 'write' })) },
    { ops: [{ tool: 'write' }], dry_run: 'yes' },
    { ops: [{ tool: 'write' }], full: 'yes' },
  ]) {
    const r = await batch.handler(args as JsonObject, ctx) as JsonObject;
    expect(r.isError).toBe(true);
  }
  const badFull = await call.handler(
    { tool: 'write', full: 'yes' } as JsonObject, ctx) as JsonObject;
  expect(badFull.isError).toBe(true);
  expect(calls).toBe(0);
});

test('summarizeValue caps deeply nested arrays instead of overflowing', async () => {
  const { summarizeValue } = await import('./compact');
  let deep: unknown = 1;
  for (let i = 0; i < 100_000; i++) deep = [deep];
  const r = summarizeValue(deep);
  expect(r.truncated).toBe(true);
  expect(JSON.stringify(r.value)).toContain('nested too deep');
});
