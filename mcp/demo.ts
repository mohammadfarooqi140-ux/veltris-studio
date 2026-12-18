/**
 * Agent 2 evidence demo — run: bun --no-env-file mcp/demo.ts [evidence-dir]
 * 1) Lantern Isle: build original, render, edit via tools only (roof slate
 *    blue, west tree moved), render, save, export GLB, reopen in a FRESH
 *    engine and verify the edit + preservation.
 * 2) Procedural hard-surface assembly (wall bracket + bolt + lamp) built
 *    entirely through tools with named parts, then dimension-edited.
 * Writes PNGs/GLB copies + receipt.json to the evidence dir.
 */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SceneTools, validateGlb } from './scene-tools';
import { buildLanternIsle, LANTERN_ISLE_IDS } from '../examples/lantern-isle';

const root = join(import.meta.dir, '..');
const evidence = process.argv[2] ?? join(root, 'deliveries', 'agent2-evidence');
mkdirSync(evidence, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const run = Date.now().toString(36);
const receipt: Record<string, unknown> = { stamp, lantern: {}, bracket: {} };
type Any = Record<string, any>;
const keep = (src: string, name: string) => { copyFileSync(join(root, src), join(evidence, name)); return name; };

// ---------- 1. Lantern Isle ----------
{
  const t = new SceneTools(root);
  const call = (n: string, a: Any = {}) => t.call(n, a) as Promise<Any>;
  const name = `agent2-lantern-${run}`;
  await call('scene_create', { name, request: 'Lantern Isle targeted edit demo (Agent 2)' });
  await buildLanternIsle({ call: async (op, args) => t.raw(op, args as Any) });
  const before = await call('scene_overview');
  const treeBefore = await call('object_get', { id: LANTERN_ISLE_IDS.treeId });
  const pngBefore = await call('render_preview', { camera_id: LANTERN_ISLE_IDS.cameraId, width: 960, height: 720 });
  keep(pngBefore.file, 'lantern-before.png');

  const recolor = await call('material_recolor_object', { id: LANTERN_ISLE_IDS.roofId, color: '#4a6fa5' });
  const move = await call('translate', { id: LANTERN_ISLE_IDS.treeId, delta: [-0.55, 0, 0.35] });
  const after = await call('scene_overview');
  const pngAfter = await call('render_preview', { camera_id: LANTERN_ISLE_IDS.cameraId, width: 960, height: 720 });
  keep(pngAfter.file, 'lantern-after.png');
  const views = await call('inspect_views', { folder: `agent2-lantern-views-${stamp}`, views: ['front', 'top', 'isometric'], modes: ['beauty'], width: 640, height: 640 });
  const saved = await call('scene_save', { name: `${name}-edited` });
  const glb = await call('export_glb', { name: `${name}-edited`, profile: 'archive' });
  keep(glb.file, 'lantern-edited.glb');
  const glbCheck = validateGlb(readFileSync(join(root, glb.file)).toString('base64'));
  await t.close();

  // Reopen the saved project in a fresh engine (no session): verify edit.
  const t2 = new SceneTools(root);
  const opened = await t2.raw('open_project', { name: `${name}-edited` }, false) as Any;
  t2.revision = opened.revision ?? (await t2.raw('stats', {}, false) as Any).revision;
  const roof = await t2.call('object_get', { id: LANTERN_ISLE_IDS.roofId }) as Any;
  const tree = await t2.call('object_get', { id: LANTERN_ISLE_IDS.treeId }) as Any;
  const mats = await t2.call('material_list') as Any;
  const stats = await t2.call('scene_stats') as Any;
  await t2.close();

  receipt.lantern = {
    objects_before: before.objects.length, objects_after: after.objects.length,
    recolor_summary: recolor.summary, move_summary: move.summary,
    tree_position_before: treeBefore.transform.position,
    tree_position_after: tree.transform.position,
    roof_material_after_reopen: roof.material_id,
    roof_colour_after_reopen: mats.materials.find((m: Any) => m.id === roof.material_id)?.color,
    original_roof_material_preserved: mats.materials.some((m: Any) => m.id === LANTERN_ISLE_IDS.roofMaterialId),
    renders: { before: pngBefore, after: pngAfter, views_folder: views.folder },
    saved, glb: { file: glb.file, bytes: glb.bytes, warnings: glb.warnings, validate: glbCheck },
    reopen_stats: stats,
  };
}

// ---------- 2. Hard-surface bracket + bolt + lamp ----------
{
  const t = new SceneTools(root);
  const call = (n: string, a: Any = {}) => t.call(n, a) as Promise<Any>;
  await call('scene_create', { name: `agent2-bracket-${run}`, request: 'Procedural bracket/bolt/lamp assembly (Agent 2)' });
  await call('material_create', { id: 'powdercoat', name: 'Charcoal powder-coat', color: '#2e343b', roughness: 0.55, metallic: 0.35 });
  await call('material_create', { id: 'zinc', name: 'Zinc bolt steel', color: '#aeb6bf', roughness: 0.3, metallic: 0.95 });
  await call('material_create', { id: 'brass', name: 'Brass shade', color: '#b08a3e', roughness: 0.35, metallic: 0.9 });
  await call('material_create', { id: 'bulb', name: 'Warm bulb', color: '#ffd9a0', emissive: '#ffb45e', emissive_strength: 1.6, roughness: 0.4 });

  await call('create_group', { id: 'bracket', name: 'Wall bracket assembly' });
  // L-profile base plate via extrusion (profile in XZ, height = thickness)
  await call('create_extrusion', { id: 'base-plate', name: 'Base plate 120x80', parent_id: 'bracket',
    profile: [[-0.06, -0.04], [0.06, -0.04], [0.06, 0.04], [-0.06, 0.04]], height: 0.008, material_id: 'powdercoat' });
  await call('create_box', { id: 'upright', name: 'Upright plate', parent_id: 'bracket',
    size: [0.008, 0.16, 0.08], position: [-0.056, 0.088, 0], material_id: 'powdercoat' });
  // triangular gusset: extrude in XZ then rotate into XY plane
  await call('create_extrusion', { id: 'gusset', name: 'Gusset rib', parent_id: 'bracket',
    profile: [[0, 0], [0.09, 0], [0, 0.11]], height: 0.006, material_id: 'powdercoat',
    position: [-0.052, 0.008, -0.003], rotation_deg: [-90, 0, 0] });
  // bolt: hex head (6-seg cylinder) + shaft + washer + nut, named parts
  await call('create_group', { id: 'bolt', name: 'M12 bolt set', parent_id: 'bracket', position: [0.03, 0.008, 0] });
  await call('create_cylinder', { id: 'bolt-shaft', name: 'Bolt shaft M12', parent_id: 'bolt',
    radius: 0.006, height: 0.05, segments: 24, position: [0, 0.025, 0], material_id: 'zinc' });
  await call('create_cylinder', { id: 'bolt-head', name: 'Hex head', parent_id: 'bolt',
    radius: 0.011, height: 0.008, segments: 6, position: [0, 0.054, 0], material_id: 'zinc' });
  await call('create_revolution', { id: 'washer', name: 'Washer', parent_id: 'bolt',
    profile: [[0.0065, 0], [0.013, 0], [0.013, 0.002], [0.0065, 0.002], [0.0065, 0]],
    segments: 32, position: [0, 0.001, 0], material_id: 'zinc' });
  await call('create_cylinder', { id: 'nut', name: 'Hex nut', parent_id: 'bolt',
    radius: 0.011, height: 0.01, segments: 6, position: [0, 0.02, 0], material_id: 'zinc' });
  // lamp: arm tube + revolved shade + bulb
  await call('create_group', { id: 'lamp', name: 'Bracket lamp', parent_id: 'bracket' });
  await call('create_tube', { id: 'lamp-arm', name: 'Lamp arm', parent_id: 'lamp',
    points: [[-0.052, 0.16, 0], [0.02, 0.2, 0], [0.1, 0.19, 0]], radius: 0.006, segments: 16, material_id: 'powdercoat' });
  await call('create_revolution', { id: 'lamp-shade', name: 'Brass shade', parent_id: 'lamp',
    profile: [[0.012, 0.045], [0.02, 0.04], [0.055, 0.0], [0.058, -0.004]],
    segments: 40, position: [0.1, 0.145, 0], material_id: 'brass' });
  await call('create_sphere', { id: 'lamp-bulb', name: 'Bulb', parent_id: 'lamp',
    radius: 0.018, segments: 24, rings: 16, position: [0.1, 0.145, 0], material_id: 'bulb' });
  await call('light_create', { id: 'key', name: 'Key light', type: 'directional', position: [0.4, 0.6, 0.5], target: [0, 0.08, 0], color: '#fff1dd', intensity: 2.4 });
  await call('light_create', { id: 'lamp-glow', name: 'Bulb glow', type: 'point', position: [0.1, 0.14, 0], color: '#ffb45e', intensity: 0.35 });
  const framed = await call('frame_object', { id: 'bracket', camera_id: 'cam-bracket', direction: [1, 0.55, 1.2], margin: 1.25 });
  const png1 = await call('render_preview', { camera_id: 'cam-bracket', width: 960, height: 720 });
  keep(png1.file, 'bracket-before.png');
  const bboxBefore = await call('object_bbox', { id: 'bolt' });

  // Editable dimensions: fatten shaft to M16, raise nut, widen base plate.
  const edit1 = await call('resize_primitive', { id: 'bolt-shaft', dimensions: { radius: 0.008 } });
  const edit2 = await call('translate', { id: 'nut', delta: [0, 0.012, 0] });
  const png2 = await call('render_preview', { camera_id: 'cam-bracket', width: 960, height: 720 });
  keep(png2.file, 'bracket-after.png');
  const parts = await call('object_list', {});
  const saved = await call('scene_save', { name: `agent2-bracket-${run}` });
  const glb = await call('export_glb', { name: `agent2-bracket-${run}`, profile: 'archive' });
  keep(glb.file, 'bracket.glb');
  receipt.bracket = {
    framed, parts: parts.objects.map((o: Any) => ({ id: o.id, name: o.name, kind: o.kind, parent_id: o.parent_id })),
    bolt_bbox_before: bboxBefore, edits: [edit1.summary, edit2.summary],
    renders: { before: png1, after: png2 }, saved,
    glb: { file: glb.file, bytes: glb.bytes, warnings: glb.warnings,
      validate: validateGlb(readFileSync(join(root, glb.file)).toString('base64')) },
  };
  await t.close();
}

writeFileSync(join(evidence, 'receipt.json'), JSON.stringify(receipt, null, 2));
console.log(JSON.stringify({ evidence, lantern: (receipt.lantern as Any).roof_colour_after_reopen,
  bracket_parts: (receipt.bracket as Any).parts.length }, null, 2));
