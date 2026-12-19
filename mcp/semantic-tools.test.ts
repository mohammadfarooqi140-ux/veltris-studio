/**
 * Alpha.5 semantic MCP tools: handlers against a real Workspace in a temp
 * dir (no native worker), schema validation, error-code passthrough and
 * never-overwrite output files.
 */
import { test, expect } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Workspace } from '../headless/mcp/workspace';
import { validateAgainstSchema } from '../headless/mcp/registry';
import type { JsonObject, McpToolContext } from '../headless/mcp/types';
import { createSemanticTools } from './semantic-tools';
import { architecturalWindow, mechanicalFlange } from '../semantic/index';

const tools = new Map(createSemanticTools().map((t) => [t.name, t]));
function ctxIn(dir: string): McpToolContext {
  return {
    workspace: new Workspace(dir),
    engine: { run: async () => { throw new Error('no engine in semantic tests'); }, revision: async () => 0 },
    signal: new AbortController().signal,
    requestId: 1, protocolVersion: '2025-11-25', clientCapabilities: {},
    progress: () => {}, log: () => {},
  } as McpToolContext;
}
async function call(dir: string, name: string, args: JsonObject): Promise<JsonObject> {
  const tool = tools.get(name)!;
  const problems = validateAgainstSchema(tool.inputSchema, args);
  expect(problems).toEqual([]);
  return await tool.handler(args, ctxIn(dir)) as JsonObject;
}
const asArgs = (v: unknown) => v as JsonObject;

test('eight semantic tools registered with schemas', () => {
  expect([...tools.keys()].sort()).toEqual([
    'semantic.align', 'semantic.clearance', 'semantic.constraints', 'semantic.fill_holes',
    'semantic.select', 'semantic.snap', 'semantic.thickness', 'semantic.uv',
  ]);
});

test('window workflow through MCP: select, constraints, thickness, clearance, snap, align', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'veltris-sem-'));
  try {
    const w = architecturalWindow();
    const objects = w.objects.map((o) => ({
      id: o.id, name: o.name,
      mesh: { name: o.mesh.name, positions: o.mesh.positions, indices: o.mesh.indices, faceMaterialIds: o.mesh.faceMaterials },
    }));
    const selected = await call(dir, 'semantic.select', asArgs({ objects, query: { materials: ['glass'] } }));
    expect((selected.totals as JsonObject).selectedFaces).toBe(12);
    const checked = await call(dir, 'semantic.constraints', asArgs({
      objects,
      constraints: [{ type: 'minClearance', a: 'glass', b: 'frame', distance: 0.003 }],
    }));
    expect(((checked.results as JsonObject[])[0]!).satisfied).toBe(true);
    const glass = objects.find((o) => o.id === 'glass')!;
    const frame = objects.find((o) => o.id === 'frame')!;
    const thickness = await call(dir, 'semantic.thickness', asArgs({ mesh: glass.mesh }));
    expect((thickness.thickness as JsonObject).min as number).toBeCloseTo(0.006, 9);
    const clearance = await call(dir, 'semantic.clearance', asArgs({ a: glass.mesh, b: frame.mesh, threshold: 0.01 }));
    expect(clearance.distance as number).toBeCloseTo(0.005, 6);
    const snapped = await call(dir, 'semantic.snap', asArgs({ point: [1.51, 1.49, 0.13], objects, options: { modes: ['grid'], gridSize: 0.1 } }));
    expect(snapped.snapped).toEqual([1.5, 1.5, 0.1]);
    const aligned = await call(dir, 'semantic.align', asArgs({ objects, axis: 'z', mode: 'min', reference: 'wall' }));
    expect((aligned.moves as JsonObject[]).length).toBe(5);
    // Read-only tools wrote nothing.
    expect(existsSync(join(dir, 'exports'))).toBe(false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('flange fill_holes + uv write new files, never overwrite, errors carry codes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'veltris-sem-'));
  try {
    const f = mechanicalFlange();
    const flange = f.objects[0]!.mesh;
    const damaged = {
      name: 'flange-damaged', positions: flange.positions,
      indices: flange.indices.slice(90), faceMaterialIds: flange.faceMaterials!.slice(30),
    };
    const filled = await call(dir, 'semantic.fill_holes', asArgs({ mesh: damaged, output_name: 'flange-fixed' }));
    expect(filled.watertightAfter).toBe(true);
    const files = filled.files as JsonObject[];
    expect(files.length).toBe(1);
    const written = JSON.parse(readFileSync(join(dir, 'exports/semantic/flange-fixed-filled.json'), 'utf8'));
    expect(written.watertightAfter).toBe(true);
    // Second write to the same name must fail, not overwrite.
    let code = '';
    try { await call(dir, 'semantic.fill_holes', asArgs({ mesh: damaged, output_name: 'flange-fixed' })); }
    catch (e) { code = (e as { code?: string }).code ?? ''; }
    expect(code).toBe('exists');

    const uv = await call(dir, 'semantic.uv', asArgs({
      mesh: { name: flange.name, positions: flange.positions, indices: flange.indices, faceMaterialIds: flange.faceMaterials },
      options: { projection: 'cylindrical' },
    }));
    expect((uv.seamReport as JsonObject).seamEdges as number).toBeGreaterThan(0);
    expect((uv.mesh as JsonObject).uvs).toBeDefined();

    // Malformed mesh: stable code, no file written.
    code = '';
    try {
      await call(dir, 'semantic.thickness', asArgs({
        mesh: { name: 'bad', positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 42] },
      }));
    } catch (e) { code = (e as { code?: string }).code ?? ''; }
    expect(code).toBe('invalid_mesh');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
