/**
 * Cold-start lazy loading (alpha.5 profiling): geometry/semantic/cad
 * implementations load on first tool call, not at registry creation.
 * The schema enums that used to derive from those implementations are
 * now literals; this suite pins them against the real keys and proves
 * each lazy layer still executes through its handler.
 */
import { test, expect } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Workspace } from '../headless/mcp/workspace';
import type { JsonObject, McpToolContext, McpToolDefinition } from '../headless/mcp/types';
import { createGeometryTools } from './geometry-tools';
import { createSemanticTools } from './semantic-tools';
import { createCadTools } from '../cad09/cad-tools';
import { PRESETS } from '../optimise/index';
import { PRINT_MATERIALS } from '../cad09/index';

function ctxIn(dir: string): McpToolContext {
  return {
    workspace: new Workspace(dir),
    engine: { run: async () => { throw new Error('no engine in cold-start tests'); }, revision: async () => 0 },
    signal: new AbortController().signal,
    requestId: 1, protocolVersion: '2025-11-25', clientCapabilities: {},
    progress: () => {}, log: () => {},
  } as McpToolContext;
}
const byName = (tools: McpToolDefinition[]) => new Map(tools.map((t) => [t.name, t]));
const enumOf = (tool: McpToolDefinition, prop: string) =>
  (tool.inputSchema.properties?.[prop] as JsonObject).enum as string[];

// Unit cube, 12 triangles.
const cube = {
  positions: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1],
  indices: [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4,
            2, 3, 7, 2, 7, 6, 1, 2, 6, 1, 6, 5, 0, 4, 7, 0, 7, 3],
};

test('literal schema enums match implementation keys', () => {
  const geometry = byName(createGeometryTools());
  expect(enumOf(geometry.get('geometry.optimise')!, 'preset')).toEqual(Object.keys(PRESETS));
  expect(enumOf(geometry.get('geometry.lod')!, 'preset')).toEqual(Object.keys(PRESETS));
  const cad = byName(createCadTools());
  expect(enumOf(cad.get('cad.analyze')!, 'material')).toEqual(Object.keys(PRINT_MATERIALS));
});

test('first call loads each lazy layer and executes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'veltris-cold-'));
  try {
    const ctx = ctxIn(dir);
    const diagnose = byName(createGeometryTools()).get('geometry.diagnose')!;
    const report = await diagnose.handler({ mesh: cube } as JsonObject, ctx) as JsonObject;
    expect(report.tool).toBe('geometry.diagnose');

    const select = byName(createSemanticTools()).get('semantic.select')!;
    const selected = await select.handler(
      { objects: [{ id: 'cube', mesh: cube }], query: {} } as unknown as JsonObject, ctx) as JsonObject;
    expect(selected.tool).toBe('semantic.select');

    const analyze = byName(createCadTools()).get('cad.analyze')!;
    const cadReport = await analyze.handler(
      { mesh: cube, unit: 'meter' } as JsonObject, ctx) as JsonObject;
    expect(cadReport.tool).toBe('cad.analyze');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
