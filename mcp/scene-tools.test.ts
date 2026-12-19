import { describe, expect, test, beforeAll, afterAll } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SceneTools, validateGlb } from './scene-tools';
import { boxMesh, extrudePolygon, revolveProfile, hexToLinearRgba, linearToHex, applyTransform } from './geometry';
import { buildLanternIsle, LANTERN_ISLE_IDS } from '../examples/lantern-isle';

const suffix = Math.random().toString(36).slice(2, 8);
const root = join(import.meta.dir, '..');
type Any = Record<string, any>;

describe('pure geometry builders', () => {
  test('extrude: square profile is a closed box-volume', () => {
    const m = extrudePolygon([[0, 0], [2, 0], [2, 1], [0, 1]], 3);
    expect(m.vertices.length).toBe(8);
    expect(m.faces.length).toBe(8); // 2 caps x2 tris + 4 sides
  });
  test('extrude: reversed winding normalised, zero area rejected', () => {
    const a = extrudePolygon([[0, 0], [0, 1], [2, 1], [2, 0]], 1);
    expect(a.faces.length).toBe(8);
    expect(() => extrudePolygon([[0, 0], [1, 1], [2, 2]], 1)).toThrow();
  });
  test('revolve: pole profile closes, open profile stays open', () => {
    const closed = revolveProfile([[0, 0], [1, 0], [1, 2], [0, 2]], 16);
    expect(closed.vertices.length).toBe(2 + 32);
    const open = revolveProfile([[1, 0], [1, 2]], 8);
    expect(open.faces.length).toBe(8);
    expect(() => revolveProfile([[-1, 0], [1, 1]])).toThrow();
  });
  test('boxMesh + colour roundtrip + native transform convention', () => {
    expect(boxMesh([0, 0, 0], [2, 2, 2]).faces.length).toBe(6);
    expect(linearToHex(hexToLinearRgba('#4a6fa5'))).toBe('#4a6fa5');
    // Z rotation applied first (intrinsic XYZ): rotate [1,0,0] by z=90deg -> [0,1,0]
    const p = applyTransform([1, 0, 0], { position: [0, 0, 0], rotation: [0, 0, Math.PI / 2], scale: [1, 1, 1] });
    expect(p[0]).toBeCloseTo(0); expect(p[1]).toBeCloseTo(1);
  });
  test('validateGlb rejects garbage', () => {
    expect(validateGlb(Buffer.from('not a glb at all.....').toString('base64')).valid).toBe(false);
  });
});

describe('scene tools over native engine', () => {
  const t = new SceneTools(root);
  const call = (n: string, a: Any = {}) => t.call(n, a) as Promise<Any>;
  beforeAll(async () => {
    await call('scene_create', { name: `agent2-test-${suffix}`, request: 'tool tests' });
  });
  afterAll(async () => { await t.close(); });

  test('registry is complete and self-describing', async () => {
    const list = await call('list_tools');
    expect(list.count).toBeGreaterThanOrEqual(55);
    const names = list.tools.map((x: Any) => x.name);
    for (const n of ['create_box', 'create_torus', 'create_extrusion', 'create_revolution',
      'translate', 'duplicate', 'group_objects', 'align', 'boolean_box', 'material_recolor_object',
      'frame_object', 'render_preview', 'animation_create_clip', 'export_glb', 'import_glb', 'scene_rollback'])
      expect(names).toContain(n);
    expect(new Set(names).size).toBe(names.length);
  });

  test('create + summary + dry-run + undo', async () => {
    await call('material_create', { id: 'steel', color: '#8a929c', roughness: 0.35, metallic: 0.9 });
    const dry = await call('create_box', { id: 'ghost', size: [1, 1, 1], dry_run: true });
    expect(dry.summary.dry_run).toBe(true);
    expect((await call('object_list', { filter: 'ghost' })).total).toBe(0);
    const r = await call('create_box', { id: 'block', name: 'Block', size: [2, 1, 1], position: [0, 0.5, 0], material_id: 'steel' });
    expect(r.summary.added).toContain('block');
    expect(r.summary.revision_after).toBeGreaterThan(r.summary.revision_before);
    const bb = await call('object_bbox', { id: 'block' });
    expect(bb.size).toEqual([2, 1, 1]);
    expect(bb.center).toEqual([0, 0.5, 0]);
    const mv = await call('translate', { id: 'block', delta: [1, 0, 0] });
    expect(mv.to).toEqual([1, 0.5, 0]);
    expect(mv.summary.changed).toEqual([{ id: 'block', fields: ['transform.position'] }]);
    await call('scene_undo');
    expect((await call('object_get', { id: 'block' })).transform.position).toEqual([0, 0.5, 0]);
    await call('scene_redo');
    expect((await call('object_get', { id: 'block' })).transform.position).toEqual([1, 0.5, 0]);
  });

  test('primitives, extrusion, revolution, boolean, array, mirror, align', async () => {
    for (const [tool, args] of [
      ['create_sphere', { id: 'ball', radius: 0.5, position: [3, 0.5, 0] }],
      ['create_cylinder', { id: 'post', radius: 0.1, height: 2, position: [-2, 1, 0] }],
      ['create_cone', { id: 'tip', radius: 0.4, height: 1, position: [-3, 0.5, 0] }],
      ['create_plane', { id: 'floor', size: [10, 0.01, 10], position: [0, 0, 0] }],
      ['create_torus', { id: 'ring', radius: 0.6, minor_radius: 0.15, position: [0, 2, 0] }],
      ['create_extrusion', { id: 'plate', profile: [[0, 0], [1, 0], [1, 0.4], [0.4, 0.4], [0.4, 1], [0, 1]], height: 0.1, position: [2, 0, 2] }],
      ['create_revolution', { id: 'knob', profile: [[0, 0], [0.3, 0], [0.3, 0.2], [0.15, 0.35], [0, 0.4]], segments: 24, position: [-1, 0, 2] }],
    ] as const) {
      const r = await call(tool, { ...args, material_id: 'steel' });
      expect(r.summary.added).toContain(args.id);
    }
    // boolean difference: drill a slot through block (local space)
    const before = (await call('mesh_inspect', { id: 'block' })).geometry;
    await call('boolean_box', { id: 'block', operation: 'difference', center: [0, 0, 0], size: [0.5, 2, 0.5] });
    const after = (await call('mesh_inspect', { id: 'block' })).geometry;
    expect(after.signed_volume).toBeLessThan(before.signed_volume);
    expect(after.closed_oriented_manifold).toBe(true);
    // arrays + mirror + align + group
    const arr = await call('array_linear', { id: 'post', count: 3, offset: [0.5, 0, 0] });
    expect(arr.summary.added).toEqual(['post-copy-1', 'post-copy-2']);
    const mir = await call('mirror_object', { id: 'plate', new_id: 'plate-mirror', axis: 'x' });
    expect(mir.summary.added).toContain('plate-mirror');
    await call('align', { id: 'ball', target_id: 'block', axis: 'y', mode: 'max' });
    const ballBb = await call('object_bbox', { id: 'ball' });
    const blockBb = await call('object_bbox', { id: 'block' });
    expect(ballBb.bounds.max[1]).toBeCloseTo(blockBb.bounds.max[1], 6);
    const grp = await call('group_objects', { id: 'assembly', name: 'Assembly', object_ids: ['post', 'tip'] });
    expect(grp.summary.added).toContain('assembly');
    expect((await call('object_get', { id: 'post' })).parent_id).toBe('assembly');
  });

  test('materials: recolor one object preserves shared original', async () => {
    await call('create_box', { id: 'twin-a', size: [0.5, 0.5, 0.5], position: [5, 0.25, 0], material_id: 'steel' });
    await call('create_box', { id: 'twin-b', size: [0.5, 0.5, 0.5], position: [6, 0.25, 0], material_id: 'steel' });
    const r = await call('material_recolor_object', { id: 'twin-a', color: '#b03030' });
    expect(r.previous_material_id).toBe('steel');
    expect((await call('object_get', { id: 'twin-b' })).material_id).toBe('steel');
    const mats = await call('material_list');
    expect(mats.materials.find((m: Any) => m.id === 'steel').color).toBe('#8a929c');
    expect(mats.materials.find((m: Any) => m.id === r.material_id).color).toBe('#b03030');
    const uv = await call('uv_inspect', { id: 'twin-a' });
    expect(typeof uv.has_uvs).toBe('boolean');
  });

  test('camera, light, frame, render, animation, export/import roundtrip', async () => {
    await call('light_create', { id: 'sun', type: 'directional', position: [5, 8, 4], target: [0, 0, 0], color: '#fff2dd', intensity: 2.2 });
    const framed = await call('frame_object', { id: 'block', camera_id: 'cam-main' });
    expect(framed.distance).toBeGreaterThan(0);
    const png = await call('render_preview', { camera_id: 'cam-main', width: 320, height: 240 });
    expect(png.mime).toBe('image/png');
    expect(png.bytes).toBeGreaterThan(1000);
    await call('animation_create_clip', {
      id: 'bob', duration: 2, loop: true,
      tracks: [{ target: 'ball', channel: 'position', keys: [
        { time: 0, value: [3, 0.5, 0] }, { time: 1, value: [3, 1.5, 0] }, { time: 2, value: [3, 0.5, 0] }] }],
    });
    await call('animation_set_key', { clip_id: 'bob', target: 'ball', channel: 'position', time: 0.5, value: [3, 1.2, 0] });
    expect((await call('animation_list')).clips[0].tracks[0].keys).toBe(4); // rehydrated native count incl. set_key
    const frame = await call('animation_preview', { clip_id: 'bob', time: 1, camera_id: 'cam-main', width: 256, height: 192 });
    expect(frame.mime).toBe('image/png');
    const glb = await call('export_glb', { name: `agent2-test-${suffix}` });
    expect(glb.warnings).toBeDefined();
    const bytes = readFileSync(join(root, glb.file));
    const check = validateGlb(bytes.toString('base64'));
    expect(check.valid).toBe(true);
    expect(check.counts.animations).toBeGreaterThanOrEqual(1);
    expect(check.node_names).toContain('Block');
    // animated GLB import is a native limit — must fail loudly, not silently
    const t2 = new SceneTools(root);
    try {
      await t2.call('scene_create', { name: `agent2-imp-${suffix}`, request: 'import check' });
      await expect(t2.call('import_glb', { bytes_base64: bytes.toString('base64'), namespace: 'imp' }))
        .rejects.toThrow(/animations/);
      // static GLB roundtrip: build, export, import into a third session
      await t2.call('material_create', { id: 'm', color: '#336699' });
      await t2.call('create_box', { id: 'crate', name: 'Crate', size: [1, 1, 1], material_id: 'm' });
      await t2.call('create_sphere', { id: 'orb', radius: 0.4, position: [0, 1, 0], material_id: 'm' });
      const stat = await t2.call('export_glb', { name: `agent2-static-${suffix}` }) as Any;
      const statBytes = readFileSync(join(root, stat.file));
      const t3 = new SceneTools(root);
      try {
        await t3.call('scene_create', { name: `agent2-imp2-${suffix}`, request: 'static import' });
        const imp = await t3.call('import_glb', { bytes_base64: statBytes.toString('base64'), namespace: 'imp' }) as Any;
        expect(imp.preview.objects).toBeGreaterThanOrEqual(2);
        const stats = await t3.call('scene_stats') as Any;
        expect(stats.objects).toBeGreaterThanOrEqual(2);
      } finally { await t3.close(); }
    } finally { await t2.close(); }
    const obj = await call('import_obj', { id: 'tri', name: 'Tri', source: 'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n' });
    expect(obj.summary.added).toContain('tri');
  }, 60000);

  test('checkpoint + rollback restores earlier state as new revision', async () => {
    await call('scene_checkpoint', { label: 'before-delete' });
    const hist = await call('scene_history', { limit: 5 });
    const version = hist.items[0].version;
    await call('delete_object', { id: 'tri' });
    expect((await call('object_list', { filter: 'tri' })).objects.find((o: Any) => o.id === 'tri')).toBeUndefined();
    // restore the newest snapshot taken before the delete (history head pre-delete)
    const hist2 = await call('scene_history', { limit: 10 });
    const versions = hist2.items.map((i: Any) => i.version).filter((v: Any) => typeof v === 'number');
    await call('scene_rollback', { version: Math.max(...versions.filter((v: number) => v !== Math.max(...versions))) });
    expect((await call('object_list', { filter: 'tri' })).objects.find((o: Any) => o.id === 'tri')).toBeDefined();
    expect(version).toBeDefined();
  });
});

describe('Lantern Isle targeted edit via tools', () => {
  const t = new SceneTools(root);
  const call = (n: string, a: Any = {}) => t.call(n, a) as Promise<Any>;
  afterAll(async () => { await t.close(); });

  test('roof slate-blue + move west tree, everything else preserved', async () => {
    await call('scene_create', { name: `agent2-lantern-${suffix}`, request: 'Lantern Isle edit demo' });
    await buildLanternIsle({ call: async (op, args) => {
      const r = await t.raw(op, args as Any);
      return r;
    } });
    const before = await call('scene_overview');
    const treeBefore = await call('object_get', { id: LANTERN_ISLE_IDS.treeId });
    const roofBefore = await call('object_get', { id: LANTERN_ISLE_IDS.roofId });
    expect(roofBefore.material_id).toBe(LANTERN_ISLE_IDS.roofMaterialId);

    const recolor = await call('material_recolor_object', { id: LANTERN_ISLE_IDS.roofId, color: '#4a6fa5' });
    expect(recolor.summary.changed.map((c: Any) => c.id)).toEqual([LANTERN_ISLE_IDS.roofId]);
    const move = await call('translate', { id: LANTERN_ISLE_IDS.treeId, delta: [-0.55, 0, 0.35] });
    expect(move.summary.changed.map((c: Any) => c.id)).toEqual([LANTERN_ISLE_IDS.treeId]);

    const after = await call('scene_overview');
    expect(after.objects.length).toBe(before.objects.length);
    const changedIds = new Set([...recolor.summary.changed, ...move.summary.changed].map((c: Any) => c.id));
    for (const o of before.objects) {
      if (changedIds.has(o.id)) continue;
      const now = after.objects.find((x: Any) => x.id === o.id);
      expect(now).toEqual(o);
    }
    const treeAfter = await call('object_get', { id: LANTERN_ISLE_IDS.treeId });
    expect(treeAfter.transform.position[0]).toBeCloseTo(treeBefore.transform.position[0] - 0.55, 6);
    // original roof material still exists untouched for any other user
    const mats = await call('material_list');
    expect(mats.materials.find((m: Any) => m.id === LANTERN_ISLE_IDS.roofMaterialId)).toBeDefined();
    expect(mats.materials.find((m: Any) => m.id === recolor.material_id).color).toBe('#4a6fa5');
    const png = await call('render_preview', { camera_id: LANTERN_ISLE_IDS.cameraId, width: 640, height: 480 });
    expect(png.bytes).toBeGreaterThan(5000);
  }, 60_000);
});

describe('animation registry rehydration (Alpha.5 HIGH wipe regression)', () => {
  test('clip creation after reopen preserves existing rigs and clips', async () => {
    const seed = new SceneTools(root);
    const sc = (n: string, a: Any = {}) => seed.call(n, a) as Promise<Any>;
    try {
      await sc('scene_create', { name: `anim-seed-${suffix}`, request: 'seed rig+clip' });
      await sc('material_create', { id: 'm', color: '#336699' });
      await sc('create_box', { id: 'block', size: [1, 1, 1], material_id: 'm' });
      await sc('create_group', { id: 'rig-root' });
      await sc('create_group', { id: 'bone1', parent_id: 'rig-root' });
      await seed.raw('transaction', { name: 'seed-animation', commands: [{ op: 'set_animation', args: { animation: {
        version: 1, active: 'old',
        rigs: [{ id: 'rig1', root: 'rig-root', bones: [{ id: 'bone1' }], skins: [] }],
        clips: [{ id: 'old', name: 'Old', duration: 1, loop: false, tracks: [
          { target: 'block', channel: 'position', interpolation: 'linear',
            keys: [{ time: 0, value: [0, 0, 0] }, { time: 1, value: [0, 1, 0] }] }] }],
      } } }] });
      await sc('scene_save', { name: `anim-save-${suffix}` });
    } finally { await seed.close(); }

    // Fresh layer = empty local registry, exactly the wipe condition.
    const t = new SceneTools(root);
    const call = (n: string, a: Any = {}) => t.call(n, a) as Promise<Any>;
    try {
      await call('scene_create', { name: `anim-reopen-${suffix}`, request: 'reopen', source: `anim-save-${suffix}` });
      const listed = await call('animation_list');
      expect(listed.installed).toBe(true);
      expect(listed.active).toBe('old');
      expect(listed.rigs.map((r: Any) => r.id)).toEqual(['rig1']);
      expect(listed.clips.map((c: Any) => c.id)).toEqual(['old']);

      const dry = await call('animation_create_clip', { id: 'ghost', duration: 1, dry_run: true,
        tracks: [{ target: 'block', channel: 'position', keys: [{ time: 0, value: [0, 0, 0] }] }] });
      expect(dry.preserved_rigs).toEqual(['rig1']);
      expect((await call('animation_list')).clips.map((c: Any) => c.id)).toEqual(['old']);

      const created = await call('animation_create_clip', { id: 'new', duration: 1,
        tracks: [{ target: 'block', channel: 'position',
          keys: [{ time: 0, value: [0, 0, 0] }, { time: 1, value: [1, 0, 0] }] }] });
      expect(created.preserved_rigs).toEqual(['rig1']);
      expect(created.preserved_clips).toEqual(['old']);

      const after = await call('animation_list');
      expect(after.rigs.map((r: Any) => r.id)).toEqual(['rig1']);
      expect(after.clips.map((c: Any) => c.id).sort()).toEqual(['new', 'old']);
      expect(after.active).toBe('new');
      // Native record itself, not just the registry view:
      const scene = await t.bigRead('query_scene') as Any;
      expect(scene.metadata.animation.rigs).toHaveLength(1);
      expect(scene.metadata.animation.rigs[0].bones).toEqual([{ id: 'bone1' }]);
      expect(scene.metadata.animation.clips.map((c: Any) => c.id).sort()).toEqual(['new', 'old']);
    } finally { await t.close(); }
  }, 60_000);

  test('malformed native record fails closed (QA round 2)', async () => {
    const t = new SceneTools(root);
    const clip = { id: 'a', tracks: [{ target: 'x', channel: 'position', keys: [] }] };
    const cases: Any[] = [
      { metadata: 'corrupt' },
      { metadata: { animation: { version: 1, active: 'a', rigs: [], clips: [{ id: 'a' }] } } },
      { metadata: { animation: { version: 1, active: 'a', rigs: [], clips: [clip, clip] } } },
      { metadata: { animation: { version: 1, active: 7, rigs: [{ id: 'r', bones: 'x' }], clips: [clip] } } },
    ];
    try {
      for (const scene of cases) {
        (t as Any).bigRead = async () => scene;
        await expect(t.rehydrateAnimation()).rejects.toThrow(/malformed; refusing to overwrite/);
      }
      (t as Any).bigRead = async () => ({ metadata: { animation: {
        version: 1, active: 'a', rigs: [{ id: 'r', bones: [], skins: [] }], clips: [clip] } } });
      expect(await t.rehydrateAnimation()).toEqual({ installed: true, clips: ['a'], rigs: ['r'] });
    } finally { await t.close(); }
  });
});
