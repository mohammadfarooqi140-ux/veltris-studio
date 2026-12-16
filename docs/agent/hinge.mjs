// A small mechanical case in metres. Generate two native revisions, then verify an animated GLB.
// No render unless --preview is passed and a single inexpensive inspection still is admitted.
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Engine, location } from '../../headless/engine.ts';

const flags = process.argv.slice(2);
assert(!flags.length || (flags.length === 1 && flags[0] === '--preview'), 'Usage: hinge.mjs [--preview]');
const name = 'case-' + randomUUID().slice(0, 8);
const hash = data => createHash('sha256').update(data).digest('hex');
function verifyFile(file, expectedHash) {
  const data = readFileSync(resolve(location, file));
  assert.equal(hash(data), expectedHash, file);
  return data;
}
function client() {
  const engine = new Engine();
  let id = 0;
  async function call(op, args = {}, revision) {
    const command = {id: ++id, op, args};
    if (revision !== undefined) command.expected_revision = revision;
    const reply = await engine.run(command);
    if (!reply.ok) throw Error(op + ': ' + JSON.stringify(reply.error));
    assert.equal(reply.id, command.id);
    assert(!reply.result.paged, 'Example grew beyond an inline reply. See discovery.md.');
    return reply.result;
  }
  return {call, close: () => engine.close()};
}
const parts = [];
const add = (op, args) => parts.push({op, args});
const color = (id, rgb, metallic, roughness) => add('create_material', {
  id, name:id, base_color:[...rgb, 1], metallic, roughness
});
const box = (id, parent_id, material_id, position, size) => add('create_primitive', {
  id, parent_id, material_id, position, primitive:'box', size
});
color('enamel', [0.018, 0.17, 0.19], 0.15, 0.36);
color('brass', [0.91, 0.59, 0.2], 0.76, 0.27);
color('felt', [0.12, 0.032, 0.06], 0, 0.94);
add('create_object', {id:'case', name:'Hinged case'});
box('foot', 'case', 'brass', [0, 0.002, 0], [0.19, 0.004, 0.12]);
box('base', 'case', 'enamel', [0, 0.008, 0], [0.20, 0.008, 0.13]);
box('liner', 'case', 'felt', [0, 0.014, 0], [0.188, 0.004, 0.118]);
for (const s of [-1, 1]) {
  const side = s < 0 ? 'a' : 'b';
  box('rail-' + side, 'case', 'enamel', [0, 0.026, 0.062*s], [0.20, 0.028, 0.006]);
  box('end-' + side, 'case', 'enamel', [0.097*s, 0.026, 0], [0.006, 0.028, 0.118]);
}
// Stationary axle. The lid assembly rotates around its local Z; never rotate the entire case.
const pivot = [-0.10, 0.045, 0];
add('create_primitive', {id:'axle', primitive:'cylinder', parent_id:'case', position:pivot,
  material_id:'brass', radius:0.005, height:0.14, segments:32, rotation:[Math.PI/2, 0, 0]});
add('create_object', {id:'hinge', parent_id:'case', position:pivot});
box('lid', 'hinge', 'enamel', [0.1025, 0, 0], [0.195, 0.01, 0.13]);
box('panel', 'hinge', 'brass', [0.10, 0.006, 0], [0.178, 0.002, 0.114]);
box('inset', 'hinge', 'enamel', [0.10, 0.008, 0], [0.168, 0.002, 0.104]);
box('catch', 'hinge', 'brass', [0.202, -0.005, 0], [0.004, 0.020, 0.026]);

const axis = degrees => [0, 0, degrees * Math.PI / 180];
async function author() {
  const {call, close} = client();
  try {
    await call('session_create', {name, brief:{
      request:'Build a 20 cm hinged case. Tilt only its lid and animate it opening in one second.'
    }});
    const start = (await call('stats')).revision;
    const preview = await call('preview_transaction', {commands:parts}, start);
    assert.equal(preview.preview_only, true);
    assert.equal(preview.objects, 14);
    assert.equal((await call('stats')).revision, start);
    await call('transaction', {name:'Case at rest', commands:parts}, start);
    const rest = (await call('stats')).revision;
    const before = await call('save_project', {name:name+'-rest'}, rest);
    verifyFile(before.file, before.sha256);
    const anchor = await call('query_object', {id:'base'}, rest);
    const links = await call('object_links', {id:'hinge', relation:'child'}, rest);
    assert.equal(links.total, 4);
    await call('transform_object', {id:'hinge', rotation:axis(55)}, rest);
    const aimed = (await call('stats')).revision;
    assert.deepEqual(await call('query_object', {id:'base'}, aimed), anchor);
    const clip = {id:'open', name:'Lift the lid', duration:1, loop:false, tracks:[{
      target:'hinge', channel:'rotation', interpolation:'linear',
      keys:[{time:0, value:axis(0)}, {time:1, value:axis(55)}]
    }]};
    await call('set_animation', {animation:{version:1, active:'open', rigs:[], clips:[clip]}}, aimed);
    const end = await call('validate_scene');
    assert(end.valid && end.objects === preview.objects);
    const after = await call('save_project', {name:name+'-open'}, end.revision);
    verifyFile(after.file, after.sha256);
    return {before, after, end, anchor};
  } finally { close(); }
}
async function inspect({before, after, end, anchor}) {
  const {call, close} = client();
  try {
    await call('open_project', {name:after.name});
    const reopened = await call('validate_scene');
    assert(reopened.valid && reopened.revision === end.revision);
    const rev = reopened.revision;
    assert.deepEqual(await call('query_object', {id:'base'}, rev), anchor);
    const hinge = await call('query_object', {id:'hinge'}, rev);
    assert(Math.abs(hinge.transform.rotation[2] - axis(55)[2]) < 1e-6);
    const glb = await call('export_living_glb', {name:after.name, profile:'archive'}, rev);
    const bytes = verifyFile(glb.file, glb.sha256);
    assert.equal(bytes.toString('ascii', 0, 4), 'glTF');
    assert.equal(bytes.readUInt32LE(4), 2);
    assert.equal(bytes.readUInt32LE(8), bytes.length);
    assert.equal(bytes.toString('ascii', 16, 20), 'JSON');
    const doc = JSON.parse(bytes.toString('utf8', 20, 20+bytes.readUInt32LE(12)));
    assert.equal(doc.animations.length, 1);
    assert(doc.animations[0].channels.some(c => c.target.path === 'rotation' && doc.nodes[c.target.node].name === 'hinge'));
    const still = {backend:'raster', purpose:'inspection', format:'jpg', jpegQuality:93,
      width:160, height:120, view:'isometric', lighting:'studio'};
    const {plan} = await call('project06_estimate', still, rev);
    const receipt = {name, revision:rev, objects:reopened.objects, rest:before.file, edited:after.file,
      nativeSha256:after.sha256, export:glb.file, exportSha256:glb.sha256, warnings:glb.warnings,
      clips:doc.animations.length, decision:plan.decision, expectedMs:plan.expectedMs,
      highMs:plan.highMs, still:'not requested'};
    if (flags.includes('--preview')) {
      if (plan.decision !== 'automatic' || !(plan.highMs > 0 && plan.highMs <= 10000)) {
        receipt.still = 'skipped: estimate outside the small automatic example budget';
      } else {
        const image = await call('project06_image', {folder:name, ...still}, rev);
        receipt.still = image.folder + '/' + image.image.file;
        const jpeg = verifyFile(receipt.still, image.image.sha256);
        assert.equal(jpeg.readUInt16BE(0), 0xffd8);
        receipt.imageIssues = image.render.issueCount;
        receipt.timing = image.timing;
      }
    }
    console.log(JSON.stringify(receipt, null, 2));
  } finally { close(); }
}
try { await inspect(await author()); }
catch (e) { console.error('Inspect the retained session before retrying: ' + name); throw e; }
