/**
 * Alpha.5 RC adversarial QA for the cont compact donor hunks (7aa56de):
 * isError batch dispatch, cancelled-before-start, discover validation,
 * query totals, 200-key summarize cap. Fake tools only.
 */
import { test, expect } from 'bun:test';
import { createCompactTools } from './compact';
import type { JsonObject, McpToolContext, McpToolDefinition } from '../headless/mcp/types';

const tool = (name: string, handler: McpToolDefinition['handler'], readOnly = false): McpToolDefinition => ({
  name, description: `${name} description`,
  inputSchema: { type: 'object', additionalProperties: true, properties: {} },
  annotations: { readOnlyHint: readOnly },
  handler,
});
const ctxWith = (signal: AbortSignal) => ({
  engine: { revision: async () => 1, run: async () => ({}) },
  workspace: {}, signal, requestId: 1, protocolVersion: 'test',
  clientCapabilities: {}, progress: () => {}, log: () => {},
} as unknown as McpToolContext);
const body = async (t: McpToolDefinition, args: JsonObject, ctx = ctxWith(new AbortController().signal)) => {
  const r = await t.handler(args, ctx) as { structuredContent?: JsonObject } & JsonObject;
  return r.structuredContent ?? r; // success handlers return plain bodies; errors wrap
};

test('batch: isError result is a failure and rolls back, not a commit', async () => {
  const state: string[] = [];
  const tools = [
    tool('add', (args) => { state.push(String(args.id)); return { ok: true }; }),
    tool('scene_undo', () => { state.pop(); return { ok: true }; }),
    tool('soft_fail', () => ({
      isError: true,
      content: [{ type: 'text', text: 'nope' }],
      structuredContent: { ok: false, error: { code: 'soft_nope', message: 'soft failure' } },
    })),
  ];
  const compact = createCompactTools(tools, {});
  const batch = compact.find((t) => t.name === 'veltris.batch')!;
  const r = await body(batch, { ops: [
    { tool: 'add', args: { id: 'a' } },
    { tool: 'soft_fail', args: {} },
  ] });
  expect(r.committed).toBe(false);
  expect((r.error as JsonObject).code).toBe('soft_nope');
  expect(state).toEqual([]); // rolled back
});

test('call: cancelled-before-start never runs the handler', async () => {
  let ran = false;
  const tools = [tool('add', () => { ran = true; return { ok: true }; })];
  const compact = createCompactTools(tools, {});
  const call = compact.find((t) => t.name === 'veltris.call')!;
  const ac = new AbortController(); ac.abort();
  const r = await body(call, { tool: 'add', args: {} }, ctxWith(ac.signal));
  expect(ran).toBe(false);
  expect((r.error as JsonObject).code).toBe('cancelled');
});

test('discover: conflicting / empty selectors rejected; query total is true total', async () => {
  const tools = Array.from({ length: 30 }, (_, i) =>
    tool(`match_tool_${i}`, () => ({ ok: true }), true));
  const compact = createCompactTools(tools, {});
  const discover = compact.find((t) => t.name === 'veltris.discover')!;
  const conflict = await body(discover, { category: 'other', tool: 'match_tool_1' });
  expect((conflict.error as JsonObject).code).toBe('invalid_arguments');
  const empty = await body(discover, { query: '   ' });
  expect((empty.error as JsonObject).code).toBe('invalid_arguments');
  const q = await body(discover, { query: 'match_tool' });
  expect(q.total).toBe(30);
  expect(q.returned).toBe(20);
});

test('summarize: >200-key object truncated with marker, not unbounded', async () => {
  const big: JsonObject = {};
  for (let i = 0; i < 500; i++) big[`k${i}`] = i;
  const tools = [tool('big', () => big, true)];
  const compact = createCompactTools(tools, {});
  const call = compact.find((t) => t.name === 'veltris.call')!;
  const r = await body(call, { tool: 'big', args: {} });
  const result = (r.result ?? r) as JsonObject;
  expect(Object.keys(result).length).toBeLessThanOrEqual(202) // 200 keys + _compact_keys + _compact;
  expect(String(result._compact_keys)).toContain('500');
});
