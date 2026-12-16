/**
 * Make a small fluted ceramic paperweight, change its profile, save, reopen, export.
 * Run: bun --no-env-file examples/first-scene.ts
 * Uses local files only. No server, images, model account or validator required.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import type { Args } from "../app/contracts";
import { Engine, location } from "../headless/engine";

const name = "drop-" + randomUUID().slice(0, 8);
let id = 0;
async function call(engine: Engine, op: string, args: Args = {}, expected_revision?: number) {
  const r = await engine.run({ id: ++id, op, args, expected_revision });
  if (!r.ok) throw new Error(name + " / " + op + ": " + r.error?.code + " " + r.error?.message);
  return r.result as Args;
}

function profile(height: number) {
  return {
    shape: "loft",
    sections: [[0, 0.032], [0.012, 0.05], [0.03, 0.043], [height, 0.011]]
      .map(([y, radius]) => ({ center: [0, y, 0], radius })),
    options: { sides: 48, steps: 3 },
    modifiers: [{ op: "ripple", waves: 8, amplitude: 0.065 }],
  };
}

const author = new Engine();
try {
  await call(author, "session_create", { name, brief: { request: "Make a fluted paperweight with a flat foot." } });
  let revision = Number((await call(author, "stats")).revision);
  await call(author, "create_material", {
    id: "jade", name: "Jade glaze", base_color: [0.04, 0.36, 0.27, 1], roughness: 0.28, metallic: 0.05,
  }, revision);

  for (const [step, height] of [0.06, 0.075].entries()) {
    revision = Number((await call(author, "stats")).revision);
    const recipe = profile(height);
    const { token } = step === 0
      ? await call(author, "model_compile", { id: "drop", name: "Paperweight", placement: { material_id: "jade" }, recipe })
      : await call(author, "model_rebuild", { id: "drop", recipe });
    const plan = await call(author, "candidate_preview", { token }, revision);
    assert.equal(plan.objects, 1);
    assert.equal(plan.meshes, 1);
    await call(author, "candidate_apply", { token, name: "Height " + height }, revision);
  }

  await call(author, "validate_scene");
  revision = Number((await call(author, "stats")).revision);
  const saved = await call(author, "save_project", { name }, revision);
  console.log(JSON.stringify({ session: name, project: saved.file, revision, sha256: saved.sha256 }));
} finally {
  author.close();
}

// New native process: exercise the saved project, not just in-memory state.
const reader = new Engine();
try {
  await call(reader, "open_project", { name });
  await call(reader, "validate_scene");
  const stats = await call(reader, "stats");
  const asset = await call(reader, "export_living_glb", { name, profile: "archive" }, Number(stats.revision));
  const data = readFileSync(join(location, String(asset.file)));
  assert.equal(data.toString("ascii", 0, 4), "glTF");
  assert.equal(data.readUInt32LE(4), 2);
  assert.equal(data.readUInt32LE(8), data.length);
  console.log(JSON.stringify({ glb: asset.file, bytes: data.length, sha256: asset.sha256 }));
} finally {
  reader.close();
}
