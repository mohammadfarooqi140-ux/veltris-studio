import { describe, expect, test, beforeAll, afterAll } from 'bun:test';
import { join } from 'node:path';
import { SceneTools } from './scene-tools';
import { extrudePolygon } from './geometry';

const suffix = Math.random().toString(36).slice(2, 8);
const root = join(import.meta.dir, '..');
type Any = Record<string, any>;

describe('alpha.5 modelling tools', () => {
  const t = new SceneTools(root);
  const call = (n: string, a: Any = {}) => t.call(n, a) as Promise<Any>;
  beforeAll(async () => {
    await call('scene_create', { name: `alpha5-test-${suffix}`, request: 'modelling tests' });
  });
  afterAll(async () => { await t.close(); });

  test('concave extrusion caps ear-clip in the pure builder', () => {
    // L profile: 6 points, cap = 4 triangles each, 6 side quads.
    const m = extrudePolygon([[0, 0], [2, 0], [2, 1], [1, 1], [1, 2], [0, 2]], 1);
    expect(m.faces.length).toBe(4 + 4 + 6);
    expect(() => extrudePolygon([[0, 0], [2, 2], [2, 0], [0, 2]], 1)).toThrow();
  });

  test('gear, bolt, nut and holed extrusion are closed and editable', async () => {
    await call('create_gear', { id: 'gear', module: 0.002, teeth: 18, thickness: 0.01, bore_diameter: 0.01 });
    await call('create_bolt', { id: 'bolt', diameter: 0.008, pitch: 0.00125, length: 0.024, position: [0.05, 0, 0] });
    await call('create_nut', { id: 'nut', diameter: 0.008, pitch: 0.00125, position: [0.08, 0, 0] });
    await call('create_extrusion', {
      id: 'plate', profile: [[0, 0], [0.04, 0], [0.04, 0.04], [0, 0.04]],
      holes: [[[0.015, 0.015], [0.025, 0.015], [0.025, 0.025], [0.015, 0.025]]],
      height: 0.004, position: [0, 0, 0.08],
    });
    for (const id of ['gear', 'bolt', 'nut', 'plate']) {
      const stats = (await call('mesh_inspect', { id })).geometry;
      expect(stats.closed_oriented_manifold).toBe(true);
      expect(stats.signed_volume).toBeGreaterThan(0);
    }
    const bb = await call('object_bbox', { id: 'gear' });
    expect(bb.size[0]).toBeCloseTo(0.04, 9);
    // Generator parameters edit in place.
    await call('resize_primitive', { id: 'gear', dimensions: { teeth: 24 } });
    const bb2 = await call('object_bbox', { id: 'gear' });
    expect(bb2.size[0]).toBeCloseTo(0.052, 9);
  });

  test('rounded enclosure via mesh_edit bevel + shell stack', async () => {
    await call('create_box', { id: 'enclosure', size: [0.12, 0.12, 0.12], position: [0.2, 0.06, 0] });
    await call('mesh_edit', {
      id: 'enclosure', operator: 'bevel_edges',
      args: { width: 0.012, segments: 4, profile: 'round' },
    });
    await call('mesh_edit', {
      id: 'enclosure', operator: 'shell_mesh',
      args: { thickness: 0.003, open_faces: [1] },
    });
    const stats = (await call('mesh_inspect', { id: 'enclosure' })).geometry;
    expect(stats.closed_oriented_manifold).toBe(true);
    expect(stats.signed_volume).toBeGreaterThan(0);
    expect(stats.signed_volume).toBeLessThan(0.12 ** 3 * 0.35);
    // Chamfer, inset with depth, radial array and creased subdivision
    // are reachable through the same operator tool.
    await call('create_box', { id: 'block', size: [0.05, 0.05, 0.05], position: [0.35, 0.025, 0] });
    await call('mesh_edit', { id: 'block', operator: 'chamfer_edges', args: { width: 0.005, angle_deg: 30 } });
    await call('mesh_edit', { id: 'block', operator: 'inset_faces', args: { faces: [1], distance: 0.01, depth: 0.005 } });
    await call('mesh_edit', { id: 'block', operator: 'array_mesh', args: { mode: 'radial', count: 6, axis: 'y', radius: 0.08 } });
    const blockStats = (await call('mesh_inspect', { id: 'block' })).geometry;
    expect(blockStats.closed_oriented_manifold).toBe(true);
  });

  test('malformed modelling calls reject', async () => {
    await expect(call('create_gear', { id: 'bad-gear', teeth: 2 })).rejects.toThrow();
    await expect(call('create_bolt', { id: 'bad-bolt', diameter: 0.008, pitch: 0.01, length: 0.02 })).rejects.toThrow();
    await expect(call('mesh_edit', { id: 'enclosure', operator: 'shell_mesh', args: { thickness: 1 } })).rejects.toThrow();
    await expect(call('mesh_edit', { id: 'enclosure', operator: 'explode', args: {} })).rejects.toThrow();
  });
});
