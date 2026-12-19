/**
 * Agent scene-control tools for Veltris Studio (alpha.3 work, Agent 2).
 *
 * A clean, MCP-shaped tool registry over the existing headless Engine
 * (headless/engine.ts, protocol veltris.headless/1, 135 native ops).
 * This layer adds what an AI agent needs on top of the raw op vocabulary:
 *  - stable, caller-chosen IDs and names on every created thing;
 *  - one atomic native transaction per mutating tool call, so a tool either
 *    lands completely or not at all, and `scene_undo` reverses exactly it;
 *  - a change summary on every mutation (added / removed / changed object IDs
 *    with the fields that moved, revision before/after), computed by diffing
 *    the object catalog, so unrelated objects are provably untouched;
 *  - dry-run via the native `preview_transaction` (no commit, no revision);
 *  - rollback via native undo/redo and session checkpoints
 *    (`scene_checkpoint` / `scene_rollback` -> session_restore);
 *  - friendly units at the boundary: degrees for rotation deltas, #RRGGBB
 *    sRGB for colours, metres everywhere (native is linear RGBA + radians).
 *
 * It does NOT reimplement the engine: geometry, materials, rendering,
 * animation and interchange all execute through native ops. See README.md
 * for the registry contract and the honest PARTIAL list.
 */
import { Engine } from '../headless/engine';
import type { Args } from '../app/contracts';
import {
  applyTransform, assertVec3, boundsCenter, boundsOf, boundsSize, boxMesh,
  hexToLinearRgba, linearToHex, mergeBounds, revolveProfile,
  validateMeshData, type Bounds, type V3,
} from './geometry';

export type ToolCategory =
  | 'scene' | 'query' | 'geometry' | 'manipulate' | 'material'
  | 'camera-light' | 'render' | 'animation' | 'io';

export interface ToolDef {
  name: string;
  category: ToolCategory;
  description: string;
  /** True when the tool changes scene state (supports dry_run + summary). */
  mutating: boolean;
  /** JSON-Schema-shaped input description (subset: type/required/properties/enum/items). */
  inputSchema: {
    type: 'object';
    required?: string[];
    properties: Record<string, {
      // type omitted = union/nullable input the handler validates itself
      // (e.g. scale: number | [x,y,z], parent_id: string | null); the MCP
      // schema subset has no anyOf, and a single type would make the
      // documented form unreachable over the wire (QA B).
      type?: string; description?: string; enum?: unknown[];
      items?: { type: string };
      minItems?: number; maxItems?: number;
      minimum?: number; maximum?: number;
      minLength?: number; maxLength?: number; pattern?: string;
    }>;
  };
  handler: (tools: SceneTools, args: Args) => Promise<unknown>;
}

export interface ChangeSummary {
  tool: string;
  dry_run: boolean;
  revision_before: number | null;
  revision_after: number | null;
  added: string[];
  removed: string[];
  changed: { id: string; fields: string[] }[];
  native?: { affected_objects?: string[]; changed_materials?: string[]; changed_meshes?: string[]; warnings?: string[] };
  note?: string;
}

type Row = {
  id: string; name: string; kind: string; parent_id: string | null;
  visible: boolean; locked: boolean; material_id: string | null; mesh_id: string | null;
  transform: { position: V3; rotation: V3; scale: V3 };
};
type Cmd = { op: string; args: Args };

const deg = (d: number) => (d * Math.PI) / 180;
const rad2deg = (r: number) => (r * 180) / Math.PI;
const isRec = (v: unknown): v is Args => typeof v === 'object' && v !== null && !Array.isArray(v);

function need(args: Args, key: string): unknown {
  if (args[key] === undefined) throw new Error(`missing required argument: ${key}`);
  return args[key];
}
function str(args: Args, key: string): string {
  const v = need(args, key);
  if (typeof v !== 'string' || !v.trim()) throw new Error(`${key} must be a non-empty string`);
  return v;
}
function optStr(args: Args, key: string): string | undefined {
  return args[key] === undefined ? undefined : str(args, key);
}
function num(args: Args, key: string): number {
  const v = need(args, key);
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`${key} must be a finite number`);
  return v;
}
function vec3(args: Args, key: string): V3 { return assertVec3(need(args, key), key); }
function optVec3(args: Args, key: string): V3 | undefined {
  return args[key] === undefined ? undefined : vec3(args, key);
}
function slugId(args: Args, key = 'id'): string {
  const v = str(args, key);
  if (!/^[a-z0-9][a-z0-9._-]{0,79}$/i.test(v))
    throw new Error(`${key} must be a stable slug: letters/digits/._- , max 80 chars`);
  return v;
}

export class SceneTools {
  readonly engine: Engine;
  readonly root: string;
  private seq = 0;
  revision: number | null = null;
  /** Animation registry rehydrated from the native record
   * (scene.metadata.animation via query_scene) before every animation
   * read/write. Never trust a stale/empty local registry to decide the
   * install route: after reopen/undo/rollback the native record may hold
   * rigs+clips this layer never authored, and a fresh set_animation with
   * rigs: [] would silently wipe them (Alpha.5 HIGH defect). */
  private clips = new Map<string, Args>();
  private rigs: Args[] = [];
  private animationActive: string | null = null;
  private animationInstalled = false;

  private readonly ownsEngine: boolean;
  /**
   * @param root workspace root (Engine root when no engine is supplied)
   * @param engine shared Engine (MCP integration: core + scene + geometry
   *   tools must edit one scene in one process). When supplied, the caller
   *   keeps ownership and close() does not stop it.
   */
  constructor(root?: string, engine?: Engine) {
    this.engine = engine ?? new Engine(root);
    this.ownsEngine = !engine;
    this.root = root ?? process.cwd();
  }
  async close() { if (this.ownsEngine) await this.engine.closeAndWait(); }

  /** Raw native op passthrough with revision tracking. Escape hatch only;
   * prefer the named tools (they add summaries, dry-run and validation). */
  async raw<T = Args>(op: string, args: Args = {}, pin = true): Promise<T> {
    const reply = await this.engine.run({
      id: ++this.seq, op, args,
      ...(pin && this.revision !== null ? { expected_revision: this.revision } : {}),
    });
    if (!reply.ok) throw new Error(`${op}: ${reply.error?.code ?? 'failed'} ${reply.error?.message ?? ''}`.trim());
    const result = reply.result as Args;
    if (result && typeof result.revision === 'number') this.revision = result.revision;
    return result as T;
  }

  /** Read a potentially large native result, assembling result_page chunks
   * when the engine returns a token instead of inline JSON (e.g. query_scene
   * on a big scene). */
  async bigRead<T = Args>(op: string, args: Args = {}): Promise<T> {
    const first = await this.raw<Args>(op, args);
    if (!first || typeof first.token !== 'string' || first.read !== 'result_page') return first as T;
    const chunks: Buffer[] = [];
    let offset: number | null = 0;
    while (offset !== null) {
      const page: Args = await this.raw('result_page', { token: first.token, offset, limit: 32768 }, false);
      chunks.push(Buffer.from(String(page.data), 'base64'));
      offset = page.next_offset as number | null;
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as T;
  }

  async catalog(): Promise<Row[]> {
    const rows: Row[] = [];
    let offset = 0;
    for (;;) {
      const page = await this.raw<{ objects: Row[]; next_offset: number | null }>(
        'query_catalog', { offset, limit: 256 });
      rows.push(...page.objects);
      if (page.next_offset === null) return rows;
      offset = page.next_offset;
    }
  }

  private static diff(before: Row[], after: Row[]) {
    const b = new Map(before.map((r) => [r.id, r])), a = new Map(after.map((r) => [r.id, r]));
    const added = [...a.keys()].filter((id) => !b.has(id));
    const removed = [...b.keys()].filter((id) => !a.has(id));
    const changed: { id: string; fields: string[] }[] = [];
    for (const [id, row] of a) {
      const old = b.get(id);
      if (!old) continue;
      const fields: string[] = [];
      for (const k of ['name', 'kind', 'parent_id', 'visible', 'locked', 'material_id', 'mesh_id'] as const)
        if (old[k] !== row[k]) fields.push(k);
      for (const k of ['position', 'rotation', 'scale'] as const)
        if (JSON.stringify(old.transform[k]) !== JSON.stringify(row.transform[k])) fields.push(`transform.${k}`);
      if (fields.length) changed.push({ id, fields });
    }
    return { added, removed, changed };
  }

  /**
   * Run native edit commands as ONE transaction with a change summary.
   * dry_run routes to preview_transaction: validated by the native engine,
   * nothing committed, revision unchanged.
   */
  async mutate(tool: string, commands: Cmd[], opts: { dryRun?: boolean; note?: string } = {})
    : Promise<{ summary: ChangeSummary; result: Args }> {
    if (!commands.length) throw new Error(`${tool}: no commands to run`);
    const revisionBefore = this.revision;
    if (opts.dryRun) {
      if (commands.some((c) => c.op === 'import_obj'))
        throw new Error(`${tool}: dry_run not supported (native preview_transaction rejects import_obj)`);
      const preview = await this.raw('preview_transaction', { commands });
      return {
        result: preview,
        summary: {
          tool, dry_run: true, revision_before: revisionBefore, revision_after: this.revision,
          added: [], removed: [], changed: [],
          note: `dry run only — native preview validated ${commands.length} command(s), nothing committed. ` +
            `Preview scene would hold ${preview.objects} objects / ${preview.unique_triangles} unique triangles.`,
        },
      };
    }
    const before = await this.catalog();
    // Some native edits are not permitted inside a transaction (verified:
    // import_obj). Run those as a single direct op, same summary diff.
    const NON_TRANSACTIONAL = new Set(['import_obj']);
    const result = commands.length === 1 && NON_TRANSACTIONAL.has(commands[0]!.op)
      ? await this.raw(commands[0]!.op, commands[0]!.args)
      : await this.raw('transaction', { name: tool, commands });
    const after = await this.catalog();
    return {
      result,
      summary: {
        tool, dry_run: false, revision_before: revisionBefore, revision_after: this.revision,
        ...SceneTools.diff(before, after),
        native: {
          affected_objects: result.affected_objects as string[] | undefined,
          changed_materials: result.changed_materials as string[] | undefined,
          changed_meshes: result.changed_meshes as string[] | undefined,
          warnings: result.warnings as string[] | undefined,
        },
        ...(opts.note ? { note: opts.note } : {}),
      },
    };
  }

  /** World-space bounds of an object (optionally incl. descendants).
   * Local bounds come from native inspect_geometry; ancestor transforms are
   * composed with the exact native convention (geometry.ts applyTransform). */
  async worldBounds(id: string, descendants = true): Promise<{ bounds: Bounds; center: V3; size: V3; objects: string[] }> {
    const rows = await this.catalog();
    const byId = new Map(rows.map((r) => [r.id, r]));
    if (!byId.has(id)) throw new Error(`object not found: ${id}`);
    const wanted = new Set<string>([id]);
    if (descendants) {
      let grew = true;
      while (grew) {
        grew = false;
        for (const r of rows) if (r.parent_id && wanted.has(r.parent_id) && !wanted.has(r.id)) { wanted.add(r.id); grew = true; }
      }
    }
    const chain = (row: Row): Row[] => {
      const out: Row[] = [];
      let cur: Row | undefined = row;
      while (cur) { out.unshift(cur); cur = cur.parent_id ? byId.get(cur.parent_id) : undefined; }
      return out;
    };
    const boxes: Bounds[] = [], used: string[] = [];
    for (const oid of wanted) {
      const row = byId.get(oid)!;
      if (!row.mesh_id) continue;
      const geo = await this.raw<{ bounds: Bounds }>('inspect_geometry', { id: oid });
      const { min, max } = geo.bounds;
      const corners: V3[] = [];
      for (const x of [min[0], max[0]]) for (const y of [min[1], max[1]]) for (const z of [min[2], max[2]])
        corners.push([x, y, z]);
      let pts = corners;
      for (const anc of chain(row)) pts = pts.map((p) => applyTransform(p, anc.transform));
      boxes.push(boundsOf(pts));
      used.push(oid);
    }
    const bounds = mergeBounds(boxes);
    if (!bounds) throw new Error(`${id} has no mesh geometry to bound (group/camera/light only)`);
    return { bounds, center: boundsCenter(bounds), size: boundsSize(bounds), objects: used };
  }

  // ---- registry -----------------------------------------------------------
  readonly tools: ToolDef[] = buildTools();
  listTools() {
    return this.tools.map(({ name, category, description, mutating, inputSchema }) =>
      ({ name, category, description, mutating, inputSchema }));
  }
  describeTool(name: string) {
    const t = this.tools.find((x) => x.name === name);
    if (!t) throw new Error(`unknown tool: ${name}. Use list_tools.`);
    const { handler, ...rest } = t;
    return rest;
  }
  async call(name: string, args: Args = {}): Promise<unknown> {
    const t = this.tools.find((x) => x.name === name);
    if (!t) throw new Error(`unknown tool: ${name}. Use list_tools.`);
    if (!isRec(args)) throw new Error(`${name}: args must be an object`);
    for (const req of t.inputSchema.required ?? [])
      if (args[req] === undefined) throw new Error(`${name}: missing required argument ${req}`);
    return t.handler(this, args);
  }
  // internal accessors for tool handlers
  get clipRegistry() { return this.clips; }
  get rigRegistry() { return this.rigs; }
  get activeClip() { return this.animationActive; }
  get hasAnimation() { return this.animationInstalled; }
  markAnimation(installed: boolean) { this.animationInstalled = installed; }
  clearAnimationRegistry() {
    this.clips.clear(); this.rigs = []; this.animationActive = null;
    this.animationInstalled = false;
  }

  /**
   * Rehydrate the animation registry from the authoritative native record.
   * Call before any animation read/write so reopen, undo/redo, rollback and
   * raw-op edits are all reflected. A present-but-malformed record fails
   * closed (throw) rather than being treated as "no animation", which would
   * route the next clip creation through a destructive set_animation.
   */
  async rehydrateAnimation(): Promise<{ installed: boolean; clips: string[]; rigs: string[] }> {
    const scene = await this.bigRead<Args>('query_scene');
    // A non-record metadata value is malformed, not "no animation": treating
    // it as absent would route the next clip through destructive set_animation.
    if (scene?.metadata !== undefined && scene?.metadata !== null && !isRec(scene.metadata))
      throw new Error('animation: native scene metadata is malformed; refusing to overwrite it');
    const metadata = isRec(scene?.metadata) ? scene.metadata : {};
    const animation = metadata.animation;
    if (animation === undefined || animation === null) {
      this.clearAnimationRegistry();
      return { installed: false, clips: [], rigs: [] };
    }
    const clipBad = (c: unknown) => !isRec(c) || typeof c.id !== 'string' || !c.id
      || !Array.isArray(c.tracks)
      || c.tracks.some((tr) => !isRec(tr) || !Array.isArray(tr.keys));
    const rigBad = (r: unknown) => !isRec(r) || typeof r.id !== 'string' || !r.id
      || (r.bones !== undefined && !Array.isArray(r.bones))
      || (r.skins !== undefined && !Array.isArray(r.skins));
    if (!isRec(animation) || animation.version !== 1
      || !Array.isArray(animation.clips) || !Array.isArray(animation.rigs)
      || animation.clips.some(clipBad) || animation.rigs.some(rigBad)
      // Duplicate ids would silently collapse in the registry Map and hide
      // a clip/rig from preserved_* reporting; fail closed instead.
      || new Set(animation.clips.map((c) => (c as Args).id)).size !== animation.clips.length
      || new Set(animation.rigs.map((r) => (r as Args).id)).size !== animation.rigs.length
      || (animation.active !== undefined && animation.active !== null
        && typeof animation.active !== 'string'))
      throw new Error('animation: native animation record is malformed; refusing to overwrite it');
    this.clips = new Map((animation.clips as Args[]).map((c) => [String(c.id), structuredClone(c)]));
    this.rigs = structuredClone(animation.rigs as Args[]);
    this.animationActive = typeof animation.active === 'string' ? animation.active : null;
    this.animationInstalled = true;
    return {
      installed: true,
      clips: [...this.clips.keys()],
      rigs: this.rigs.map((r) => String(r.id)),
    };
  }
}

// ---------------------------------------------------------------------------
// Tool definitions. Every mutating handler funnels through tools.mutate()
// (atomic transaction + summary + dry-run) unless it is a session/file op.
// ---------------------------------------------------------------------------
type P = ToolDef['inputSchema']['properties'];
const S = (description: string) => ({ type: 'string', description });
const E = (description: string, values: string[]) => ({ type: 'string', description, enum: values });
const N = (description: string) => ({ type: 'number', description });
const I = (description: string) => ({ type: 'integer', description });
const B = (description: string) => ({ type: 'boolean', description });
const V = (description: string) => ({ type: 'array', description, items: { type: 'number' }, minItems: 3, maxItems: 3 });
const V2 = (description: string) => ({ type: 'array', description, items: { type: 'number' }, minItems: 2, maxItems: 2 });
/** Union/nullable property: no single JSON type; handler validates. */
const U = (description: string) => ({ description });
const dry: P = { dry_run: B('Validate via native preview_transaction, commit nothing') };
const place: P = {
  parent_id: S('Parent object id (omit for scene root)'),
  position: V('Local position [x,y,z] metres'),
  rotation_deg: V('Local rotation [x,y,z] degrees (XYZ)'),
  scale: V('Local scale [x,y,z]'),
  material_id: S('Material id to assign'),
  visible: B('Visibility (default true)'),
};
function placement(args: Args): Args {
  const out: Args = {};
  if (args.parent_id !== undefined) out.parent_id = args.parent_id;
  if (args.position !== undefined) out.position = vec3(args, 'position');
  if (args.rotation_deg !== undefined) out.rotation = vec3(args, 'rotation_deg').map(deg);
  if (args.scale !== undefined) out.scale = vec3(args, 'scale');
  if (args.material_id !== undefined) out.material_id = args.material_id;
  if (args.visible !== undefined) out.visible = args.visible;
  return out;
}
const mut = (t: SceneTools, name: string, args: Args, commands: Cmd[], note?: string) =>
  t.mutate(name, commands, { dryRun: args.dry_run === true, note });

function buildTools(): ToolDef[] {
  const tools: ToolDef[] = [];
  const add = (name: string, category: ToolCategory, mutating: boolean,
    description: string, required: string[], properties: P,
    handler: ToolDef['handler']) =>
    tools.push({ name, category, mutating, description, inputSchema: { type: 'object', required, properties }, handler });

  // ---- scene / session ----------------------------------------------------
  add('list_tools', 'scene', false, 'List every agent scene tool with category and schema.', [], {},
    async (t) => ({ count: t.tools.length, tools: t.listTools() }));
  add('scene_create', 'scene', true,
    'Start a new editable working copy (blank, or forked from a saved project basename via source). Originals are never edited in place.',
    ['name', 'request'], { name: S('Lowercase slug 1..48'), request: S('What is being built (session brief)'), source: S('Existing project basename to fork') },
    async (t, a) => {
      const r = await t.raw('session_create',
        { name: str(a, 'name'), brief: { request: str(a, 'request') }, ...(a.source ? { source: a.source } : {}) }, false);
      t.clearAnimationRegistry();
      return { session: r, revision: t.revision };
    });
  add('scene_status', 'scene', false, 'Session head, revision, checkpoint SHA and limits.', [], {},
    async (t) => t.raw('session_status'));
  add('scene_stats', 'scene', false, 'Object/mesh/material counts, unique triangles, validity, revision.', [], {},
    async (t) => t.raw('stats'));
  add('scene_validate', 'scene', false, 'Native scene validation (same payload as stats, valid flag authoritative).', [], {},
    async (t) => t.raw('validate_scene'));
  add('scene_save', 'scene', true, 'Save the working copy as a NEW editable project file (never overwrites).',
    ['name'], { name: S('New project basename') },
    async (t, a) => t.raw('save_project', { name: str(a, 'name') }));
  add('scene_history', 'scene', false, 'Checkpoint/journal history, newest first (versions feed scene_rollback).',
    [], { limit: I('1..40, default 10'), versions_only: B('Only restorable snapshots (default true); checkpoint labels are attached to their version') },
    async (t, a) => {
      // Fetch unfiltered: a checkpoint label lives on its own journal entry
      // (top-level `label`, no snapshot), so versions_only filtering in the
      // native layer would drop the label before we can attach it to the
      // version it names (QA B: label was read from i.detail and lost).
      const h = await t.raw<{ items: Args[]; total: number }>('session_history',
        { limit: 40, versions_only: false });
      const items: Args[] = [];
      let pendingLabel: { label: string; revision: unknown } | undefined;
      for (const i of h.items) { // newest first
        const version = (i.checkpoint as Args | undefined)?.version;
        if (typeof i.label === 'string' && version === undefined) {
          pendingLabel = { label: i.label, revision: i.revision };
          if (a.versions_only === false)
            items.push({ step: i.step, op: i.op, revision: i.revision, at: i.at, label: i.label });
          continue;
        }
        const label = typeof i.label === 'string' ? i.label
          : pendingLabel && pendingLabel.revision === i.revision ? pendingLabel.label : undefined;
        if (label !== undefined) pendingLabel = undefined;
        if (a.versions_only !== false && version === undefined) continue;
        items.push({ version, step: i.step, op: i.op, revision: i.revision, at: i.at,
          ...(label !== undefined ? { label } : {}) });
      }
      const limit = typeof a.limit === 'number' ? a.limit : 10;
      return { items: items.slice(0, limit), total: items.length };
    });
  add('scene_checkpoint', 'scene', true, 'Label the current revision as a named rollback point.',
    ['label'], { label: S('1..120 chars') },
    async (t, a) => t.raw('session_checkpoint', { label: str(a, 'label') }));
  add('scene_rollback', 'scene', true, 'Restore an earlier checkpoint version as a new revision (history is kept).',
    ['version'], { version: I('Snapshot index from scene_history') },
    async (t, a) => t.raw('session_restore', { version: num(a, 'version') }));
  add('scene_undo', 'scene', true, 'Undo the last committed transaction/tool call.', [], {},
    async (t) => t.raw('undo'));
  add('scene_redo', 'scene', true, 'Redo an undone transaction.', [], {},
    async (t) => t.raw('redo'));

  // ---- query --------------------------------------------------------------
  add('scene_overview', 'query', false,
    'Compact scene map: counts plus every object id/name/kind/parent/material (paged internally, returned whole).', [], {},
    async (t) => {
      const [stats, rows] = [await t.raw('stats'), await t.catalog()];
      return { stats, objects: rows.map((r) => ({ id: r.id, name: r.name, kind: r.kind, parent_id: r.parent_id, material_id: r.material_id, visible: r.visible })) };
    });
  add('object_list', 'query', false, 'List objects, optionally filtered by kind, parent or name substring.',
    [], { kind: E('Object kind', ['mesh', 'group', 'camera', 'light']), parent_id: S('Parent id, or "null" for roots'), filter: S('Substring of id/name'), limit: I('Max rows 1..10000 (default 256)') },
    async (t, a) => {
      if (a.limit !== undefined && (!Number.isInteger(a.limit) || (a.limit as number) < 1 || (a.limit as number) > 10000))
        throw new Error('limit must be an integer 1..10000');
      let rows = await t.catalog();
      if (a.kind) rows = rows.filter((r) => r.kind === a.kind);
      if (a.parent_id !== undefined) rows = rows.filter((r) => r.parent_id === (a.parent_id === 'null' ? null : a.parent_id));
      if (a.filter) rows = rows.filter((r) => (r.id + ' ' + r.name).toLowerCase().includes(String(a.filter).toLowerCase()));
      return { total: rows.length, objects: rows.slice(0, typeof a.limit === 'number' ? a.limit : 256) };
    });
  add('object_get', 'query', false, 'One object: kind, parent, material/mesh links, local transform (rotation also in degrees).',
    ['id'], { id: S('Object id') },
    async (t, a) => {
      const o = await t.raw<Args & { transform: { rotation: V3 } }>('query_object', { id: str(a, 'id') });
      return { ...o, rotation_deg: o.transform.rotation.map(rad2deg) };
    });
  add('object_find', 'query', false, 'Semantic search across object/ancestor names and asset ids (native find_objects).',
    ['query'], { query: S('Words, all must match'), limit: I('1..40') },
    async (t, a) => t.raw('find_objects', { query: str(a, 'query'), limit: a.limit ?? 16 }));
  add('object_links', 'query', false, 'Parent/ancestors/children and shared mesh/material users of an object.',
    ['id'], { id: S('Object id'), relation: E('Relation filter', ['parent', 'ancestor', 'child', 'same_mesh', 'same_material']) },
    async (t, a) => t.raw('object_links', { id: str(a, 'id'), limit: 40, ...(a.relation ? { relation: a.relation } : {}) }));
  add('object_bbox', 'query', false,
    'World-space bounding box (min/max/center/size) incl. descendants by default. Exact native transform convention.',
    ['id'], { id: S('Object id'), descendants: B('Include children (default true)') },
    async (t, a) => ({ id: a.id, ...(await t.worldBounds(str(a, 'id'), a.descendants !== false)) }));
  add('mesh_inspect', 'query', false,
    'Topology report for one object mesh: manifold, volume, area, bounds, counts (native inspect_geometry + diagnose).',
    ['id'], { id: S('Object id') },
    async (t, a) => ({ id: a.id, geometry: await t.raw('inspect_geometry', { id: str(a, 'id') }) }));

  // ---- geometry creation --------------------------------------------------
  const primDims: Record<string, P> = {
    box: { size: V('Box size [x,y,z] metres') },
    sphere: { radius: N('Sphere radius metres'), segments: I('Radial segments'), rings: I('Sphere rings') },
    cylinder: { radius: N('Cylinder radius metres'), height: N('Cylinder height metres'), segments: I('Radial segments') },
    cone: { radius: N('Cone base radius metres'), height: N('Cone height metres'), segments: I('Radial segments') },
    plane: { size: { type: 'array', description: 'Plane size [x,z] or [x,y,z] metres', items: { type: 'number' }, minItems: 2, maxItems: 3 } },
    torus: { radius: N('Torus major radius metres'), minor_radius: N('Torus tube radius metres'), segments: I('Radial segments'), rings: I('Tube rings') },
  };
  for (const prim of ['box', 'sphere', 'cylinder', 'cone', 'plane', 'torus'] as const) {
    add(`create_${prim}`, 'geometry', true,
      `Create an editable parametric ${prim} with a stable id. Dimensions stay editable via resize_primitive.`,
      ['id'], { id: S('Stable object id (slug)'), name: S('Display name'), ...place, ...dry, ...primDims[prim] },
      async (t, a) => {
        const args: Args = { id: slugId(a), primitive: prim, ...placement(a) };
        if (a.name) args.name = a.name;
        for (const k of ['size', 'radius', 'height', 'minor_radius', 'segments', 'rings'])
          if (a[k] !== undefined) args[k] = a[k];
        return mut(t, `create_${prim}`, a, [{ op: 'create_primitive', args }]);
      });
  }
  add('create_group', 'geometry', true, 'Create an empty group (assembly node) with stable id.',
    ['id'], { id: S('Stable id'), name: S('Display name'), ...place, ...dry },
    async (t, a) => mut(t, 'create_group', a,
      [{ op: 'create_object', args: { id: slugId(a), kind: 'group', ...(a.name ? { name: a.name } : {}), ...placement(a) } }]));
  add('create_custom_mesh', 'geometry', true,
    'Create a mesh from explicit vertices + polygon faces (validated here first).',
    ['id', 'vertices', 'faces'],
    { id: S('Stable id'), name: S('Display name'), vertices: { type: 'array', description: '[[x,y,z],...]' }, faces: { type: 'array', description: '[[i,j,k,...],...]' }, ...place, ...dry },
    async (t, a) => {
      const mesh = validateMeshData(a.vertices, a.faces);
      return mut(t, 'create_custom_mesh', a,
        [{ op: 'create_mesh', args: { id: slugId(a), ...(a.name ? { name: a.name } : {}), ...mesh, ...placement(a) } }]);
    });
  add('create_extrusion', 'geometry', true,
    'Extrude a 2D [x,z] profile polygon vertically (brackets, plates, footprints). Ear-clipped caps: concave profiles and holes cap correctly. Parameters stay editable via set_generator.',
    ['id', 'profile', 'height'],
    { id: S('Stable id'), name: S('Display name'), profile: { type: 'array', description: '[[x,z],...] simple polygon' }, holes: { type: 'array', description: '[[[x,z],...],...] hole profiles inside the outer profile' }, height: N('Extrusion height metres (sign = direction)'), base_y: N('Base Y (default 0)'), top_scale: N('Taper: top profile scale (default 1)'), twist_deg: N('Twist over the height, degrees'), steps: I('Interpolation rings'), ...place, ...dry },
    async (t, a) => {
      const args: Args = { id: slugId(a), profile: a.profile, height: num(a, 'height'), ...placement(a) };
      if (a.name) args.name = a.name;
      for (const k of ['holes', 'base_y', 'top_scale', 'twist_deg', 'steps'])
        if (a[k] !== undefined) args[k] = a[k];
      return mut(t, 'create_extrusion', a, [{ op: 'create_extrusion', args }]);
    });
  const modellingCreate = (
    toolName: string, op: string, description: string,
    dims: Record<string, P[string]>, keys: string[],
  ) => add(toolName, 'geometry', true, description,
    ['id'], { id: S('Stable id'), name: S('Display name'), ...dims, ...place, ...dry },
    async (t, a) => {
      const args: Args = { id: slugId(a), ...placement(a) };
      if (a.name) args.name = a.name;
      for (const k of keys) if (a[k] !== undefined) args[k] = a[k];
      return mut(t, toolName, a, [{ op, args }]);
    });
  modellingCreate('create_gear', 'create_gear',
    'Parametric involute gear, axis Y, centred at origin. module/teeth/thickness/bore stay editable via set_generator.',
    { module: N('Module metres (pitch diameter = module x teeth)'), teeth: I('Tooth count 6..64'), thickness: N('Face width metres'), bore_diameter: N('Centre bore diameter metres'), pressure_angle_deg: N('Pressure angle, default 20'), backlash: N('Tooth thinning fraction 0..<0.5'), helix_angle_deg: N('Helix angle, default 0 (spur)') },
    ['module', 'teeth', 'thickness', 'bore_diameter', 'pressure_angle_deg', 'backlash', 'helix_angle_deg']);
  modellingCreate('create_bolt', 'create_bolt',
    'Hex-head bolt with helical thread, axis Y, tip at origin. diameter/pitch/length stay editable via set_generator.',
    { diameter: N('Major diameter metres (M8 = 0.008)'), pitch: N('Thread pitch metres (M8 coarse = 0.00125)'), length: N('Shaft length metres'), thread_length: N('Threaded portion metres (default full length)'), head_height: N('Hex head height metres'), across_flats: N('Hex across-flats metres'), segments: I('Around-axis segments, multiple of 6'), handedness: E('Thread hand', ['right', 'left']) },
    ['diameter', 'pitch', 'length', 'thread_length', 'head_height', 'across_flats', 'segments', 'handedness']);
  modellingCreate('create_nut', 'create_nut',
    'Hex nut with helical internal thread, axis Y, base at origin. Parameters stay editable via set_generator.',
    { diameter: N('Nominal diameter metres (M8 = 0.008)'), pitch: N('Thread pitch metres'), height: N('Nut height metres'), across_flats: N('Hex across-flats metres'), clearance: N('Radial thread clearance metres'), segments: I('Around-axis segments, multiple of 6'), handedness: E('Thread hand', ['right', 'left']) },
    ['diameter', 'pitch', 'height', 'across_flats', 'clearance', 'segments', 'handedness']);
  add('create_revolution', 'geometry', true,
    'Revolve a [radius,y] profile around Y (bolts, knobs, vases, lamp shades). Radius 0 = pole; open unless profile closes.',
    ['id', 'profile'],
    { id: S('Stable id'), name: S('Display name'), profile: { type: 'array', description: '[[radius,y],...]' }, segments: I('Around-axis segments (default 32)'), ...place, ...dry },
    async (t, a) => {
      const mesh = revolveProfile(a.profile as [number, number][], typeof a.segments === 'number' ? a.segments : 32);
      return mut(t, 'create_revolution', a,
        [{ op: 'create_mesh', args: { id: slugId(a), ...(a.name ? { name: a.name } : {}), ...mesh, ...placement(a) } }]);
    });
  add('create_tube', 'geometry', true, 'Swept capped tube along a 3D path (native create_curve): rails, handles, cables.',
    ['id', 'points'], { id: S('Stable id'), name: S('Display name'), points: { type: 'array', description: '[[x,y,z],...] path' }, radius: N('Tube radius'), segments: I('Radial segments'), ...place, ...dry },
    async (t, a) => {
      const pts = (a.points as unknown[]).map((p, i) => assertVec3(p, `points[${i}]`));
      if (pts.length < 2) throw new Error('points needs >= 2 path points');
      return mut(t, 'create_tube', a, [{ op: 'create_curve', args: {
        id: slugId(a), ...(a.name ? { name: a.name } : {}), points: pts,
        ...(a.radius !== undefined ? { radius: a.radius } : {}),
        ...(a.segments !== undefined ? { segments: a.segments } : {}), ...placement(a) } }]);
    });
  add('resize_primitive', 'geometry', true,
    'Change a parametric generator\'s dimensions in place (primitive, extrusion, gear, bolt, nut; id, material, transform preserved).',
    ['id', 'dimensions'], { id: S('Object id'), dimensions: { type: 'object', description: 'Generator fields to change, e.g. {teeth:24} or {diameter:0.01,pitch:0.0015}' }, ...dry },
    async (t, a) => {
      if (!isRec(a.dimensions)) throw new Error('dimensions must be an object');
      return mut(t, 'resize_primitive', a,
        [{ op: 'set_generator', args: { id: str(a, 'id'), args: a.dimensions } }]);
    });

  // ---- manipulation -------------------------------------------------------
  add('transform_set', 'manipulate', true, 'Set local position / rotation_deg / scale fields (absolute, not deltas).',
    ['id'], { id: S('Object id'), position: V('[x,y,z]'), rotation_deg: V('[x,y,z] degrees'), scale: V('[x,y,z]'), ...dry },
    async (t, a) => {
      const args: Args = { id: str(a, 'id') };
      if (a.position !== undefined) args.position = vec3(a, 'position');
      if (a.rotation_deg !== undefined) args.rotation = vec3(a, 'rotation_deg').map(deg);
      if (a.scale !== undefined) args.scale = vec3(a, 'scale');
      if (Object.keys(args).length === 1) throw new Error('nothing to set: pass position, rotation_deg or scale');
      return mut(t, 'transform_set', a, [{ op: 'transform_object', args }]);
    });
  add('translate', 'manipulate', true, 'Move an object by a local-space delta [dx,dy,dz] metres.',
    ['id', 'delta'], { id: S('Object id'), delta: V('[dx,dy,dz]'), ...dry },
    async (t, a) => {
      const o = await t.raw<{ transform: { position: V3 } }>('query_object', { id: str(a, 'id') });
      const d = vec3(a, 'delta');
      const position = o.transform.position.map((v, i) => v + d[i]!) as V3;
      const r = await mut(t, 'translate', a, [{ op: 'transform_object', args: { id: a.id, position } }]);
      return { ...r, from: o.transform.position, to: position };
    });
  add('rotate', 'manipulate', true, 'Rotate by delta degrees [dx,dy,dz] added to current XYZ euler.',
    ['id', 'delta_deg'], { id: S('Object id'), delta_deg: V('[dx,dy,dz] degrees'), ...dry },
    async (t, a) => {
      const o = await t.raw<{ transform: { rotation: V3 } }>('query_object', { id: str(a, 'id') });
      const d = vec3(a, 'delta_deg');
      const rotation = o.transform.rotation.map((v, i) => v + deg(d[i]!)) as V3;
      const r = await mut(t, 'rotate', a, [{ op: 'transform_object', args: { id: a.id, rotation } }]);
      return { ...r, rotation_deg: rotation.map(rad2deg) };
    });
  add('scale_set', 'manipulate', true, 'Set local scale (uniform number or [x,y,z]).',
    ['id', 'scale'], { id: S('Object id'), scale: U('Uniform number or [x,y,z]'), ...dry },
    async (t, a) => {
      if (typeof a.scale === 'number' && !Number.isFinite(a.scale)) throw new Error('scale must be a finite number or [x,y,z]');
      const s = typeof a.scale === 'number' ? [a.scale, a.scale, a.scale] : vec3(a, 'scale');
      return mut(t, 'scale_set', a, [{ op: 'transform_object', args: { id: str(a, 'id'), scale: s } }]);
    });
  add('rename', 'manipulate', true, 'Rename an object (id unchanged).',
    ['id', 'name'], { id: S('Object id'), name: S('New display name'), ...dry },
    async (t, a) => mut(t, 'rename', a, [{ op: 'update_object', args: { id: str(a, 'id'), name: str(a, 'name') } }]));
  add('set_visible', 'manipulate', true, 'Show/hide an object.',
    ['id', 'visible'], { id: S('Object id'), visible: B('Visible'), ...dry },
    async (t, a) => mut(t, 'set_visible', a, [{ op: 'update_object', args: { id: str(a, 'id'), visible: a.visible === true } }]));
  add('duplicate', 'manipulate', true, 'Copy an object with independent mesh under a new stable id (optional offset).',
    ['id', 'new_id'], { id: S('Source id'), new_id: S('New stable id'), name: S('New name'), position: V('New local position'), offset: V('Delta from source position'), ...dry },
    async (t, a) => {
      const args: Args = { id: str(a, 'id'), new_id: slugId(a, 'new_id') };
      if (a.name) args.name = a.name;
      if (a.position !== undefined) args.position = vec3(a, 'position');
      else if (a.offset !== undefined) {
        const o = await t.raw<{ transform: { position: V3 } }>('query_object', { id: String(a.id) });
        const d = vec3(a, 'offset');
        args.position = o.transform.position.map((v, i) => v + d[i]!);
      }
      return mut(t, 'duplicate', a, [{ op: 'duplicate_object', args }]);
    });
  add('instance', 'manipulate', true, 'Create a shared-geometry instance of an object under a new id (cheap copies).',
    ['id', 'new_id'], { id: S('Source id'), new_id: S('New stable id'), name: S('New name'), position: V('Local position'), rotation_deg: V('Degrees'), scale: V('[x,y,z]'), ...dry },
    async (t, a) => mut(t, 'instance', a, [{ op: 'create_instance', args: {
      id: str(a, 'id'), new_id: slugId(a, 'new_id'), ...(a.name ? { name: a.name } : {}), ...placement(a) } }]));
  add('delete_object', 'manipulate', true, 'Delete an object. Descendants require cascade:true (explicit).',
    ['id'], { id: S('Object id'), cascade: B('Also delete descendants'), ...dry },
    async (t, a) => mut(t, 'delete_object', a,
      [{ op: 'delete_object', args: { id: str(a, 'id'), ...(a.cascade ? { cascade: true } : {}) } }]));
  add('reparent', 'manipulate', true, 'Move an object under a new parent (parent_id null = scene root). Local transform kept.',
    ['id', 'parent_id'], { id: S('Object id'), parent_id: U('New parent id (string), or null for scene root'), ...dry },
    async (t, a) => {
      if (a.parent_id !== null && typeof a.parent_id !== 'string')
        throw new Error('parent_id must be a parent object id string or null');
      return mut(t, 'reparent', a,
        [{ op: 'update_object', args: { id: str(a, 'id'), parent_id: a.parent_id } }]);
    });
  add('group_objects', 'manipulate', true, 'Create a group and reparent the listed objects into it, atomically.',
    ['id', 'object_ids'], { id: S('Group stable id'), name: S('Group name'), object_ids: { type: 'array', description: 'Object ids', items: { type: 'string' } }, position: V('Group position'), ...dry },
    async (t, a) => {
      const ids = a.object_ids as string[];
      if (!Array.isArray(ids) || !ids.length) throw new Error('object_ids must be a non-empty array');
      const gid = slugId(a);
      const commands: Cmd[] = [{ op: 'create_object', args: { id: gid, kind: 'group', ...(a.name ? { name: a.name } : {}), ...(a.position ? { position: vec3(a, 'position') } : {}) } },
        ...ids.map((id) => ({ op: 'update_object', args: { id, parent_id: gid } }))];
      return mut(t, 'group_objects', a, commands);
    });
  add('align', 'manipulate', true,
    'Align an object\'s world bbox to a target object\'s bbox on one axis (min/center/max). Adjusts local position; assumes unrotated ancestors (verified, errors otherwise).',
    ['id', 'target_id', 'axis', 'mode'],
    { id: S('Object to move'), target_id: S('Reference object'), axis: E('Axis', ['x', 'y', 'z']), mode: E('Align mode', ['min', 'center', 'max']), ...dry },
    async (t, a) => {
      const axis = ['x', 'y', 'z'].indexOf(str(a, 'axis'));
      if (axis < 0) throw new Error('axis must be x, y or z');
      const mode = str(a, 'mode');
      if (!['min', 'center', 'max'].includes(mode)) throw new Error('mode must be min, center or max');
      const rows = await t.catalog();
      const byId = new Map(rows.map((r) => [r.id, r]));
      let cur = byId.get(str(a, 'id'));
      if (!cur) throw new Error(`object not found: ${a.id}`);
      const localPos = cur.transform.position;
      while (cur.parent_id) {
        cur = byId.get(cur.parent_id);
        if (!cur) break;
        if (cur.transform.rotation.some((r) => Math.abs(r) > 1e-9) || cur.transform.scale.some((s) => Math.abs(s - 1) > 1e-9))
          throw new Error('align: rotated/scaled ancestor — use transform_set with object_bbox numbers instead');
      }
      const mine = await t.worldBounds(str(a, 'id'));
      const theirs = await t.worldBounds(str(a, 'target_id'));
      const pick = (b: Bounds) => mode === 'min' ? b.min[axis]! : mode === 'max' ? b.max[axis]! : (b.min[axis]! + b.max[axis]!) / 2;
      const delta = pick(theirs.bounds) - pick(mine.bounds);
      const position = [...localPos] as V3;
      position[axis] = position[axis]! + delta;
      const r = await mut(t, 'align', a, [{ op: 'transform_object', args: { id: a.id, position } }]);
      return { ...r, axis: a.axis, mode, delta, position };
    });
  add('array_linear', 'manipulate', true,
    'Linear array of shared-geometry instances: count copies (incl. original position) stepping by offset, ids <prefix>-1..n-1.',
    ['id', 'count', 'offset'], { id: S('Source id'), count: I('Total incl. original, 2..256'), offset: V('Step [dx,dy,dz]'), prefix: S('Id prefix (default <id>-copy)'), ...dry },
    async (t, a) => {
      const count = num(a, 'count');
      if (!Number.isInteger(count) || count < 2 || count > 256) throw new Error('count must be an integer 2..256');
      const src = await t.raw<{ transform: { position: V3 }; parent_id: string | null }>('query_object', { id: str(a, 'id') });
      const step = vec3(a, 'offset'), prefix = optStr(a, 'prefix') ?? `${a.id}-copy`;
      const commands: Cmd[] = [];
      for (let i = 1; i < count; i++)
        commands.push({ op: 'create_instance', args: { id: a.id, new_id: `${prefix}-${i}`,
          position: src.transform.position.map((v, k) => v + step[k]! * i),
          ...(src.parent_id ? { parent_id: src.parent_id } : {}) } });
      return mut(t, 'array_linear', a, commands);
    });
  add('array_radial', 'manipulate', true,
    'Radial array of instances around a centre on the XZ plane, each rotated to face outward. Ids <prefix>-1..n-1.',
    ['id', 'count', 'radius'], { id: S('Source id'), count: I('Total incl. original slot, 2..256'), radius: N('Ring radius metres'), center: V('Ring centre [x,y,z] (default origin)'), prefix: S('Id prefix'), start_deg: N('Start angle degrees'), ...dry },
    async (t, a) => {
      const count = num(a, 'count');
      if (!Number.isInteger(count) || count < 2 || count > 256) throw new Error('count must be an integer 2..256');
      const radius = num(a, 'radius'), center = optVec3(a, 'center') ?? [0, 0, 0] as V3;
      const prefix = optStr(a, 'prefix') ?? `${a.id}-ring`, start = typeof a.start_deg === 'number' ? a.start_deg : 0;
      const commands: Cmd[] = [];
      for (let i = 1; i < count; i++) {
        const ang = deg(start + (360 * i) / count);
        commands.push({ op: 'create_instance', args: { id: a.id, new_id: `${prefix}-${i}`,
          position: [center[0] + radius * Math.cos(ang), center[1], center[2] + radius * Math.sin(ang)],
          rotation: [0, -ang, 0] } });
      }
      return mut(t, 'array_radial', a, commands,
        'Original object is left where it is; place it at the start_deg slot yourself if a full ring is wanted.');
    });
  add('mirror_object', 'manipulate', true,
    'Mirror-copy an object\'s geometry across a local axis plane (native mirror_mesh duplicate). New object keeps source transform/material.',
    ['id', 'new_id', 'axis'], { id: S('Source id'), new_id: S('New stable id'), axis: E('Mirror axis', ['x', 'y', 'z']), offset: N('Plane offset along axis (default 0)'), ...dry },
    async (t, a) => {
      if (!['x', 'y', 'z'].includes(str(a, 'axis'))) throw new Error('axis must be x, y or z');
      // duplicate first (independent mesh), then mirror that mesh in place.
      return mut(t, 'mirror_object', a, [
        { op: 'duplicate_object', args: { id: str(a, 'id'), new_id: slugId(a, 'new_id') } },
        { op: 'mirror_mesh', args: { id: a.new_id, axis: a.axis, duplicate: false, ...(a.offset !== undefined ? { offset: a.offset } : {}) } },
      ]);
    });
  add('boolean_box', 'manipulate', true,
    'Native box CSG: union/intersection/difference of an object with an axis-aligned box cutter in the object\'s LOCAL space. Not arbitrary mesh CSG.',
    ['id', 'operation', 'center', 'size'],
    { id: S('Target object id'), operation: E('Boolean operation', ['union', 'intersection', 'difference']), center: V('Cutter centre, local [x,y,z]'), size: V('Cutter size [x,y,z]'), ...dry },
    async (t, a) => {
      if (!['union', 'intersection', 'difference'].includes(str(a, 'operation')))
        throw new Error('operation must be union, intersection or difference');
      const cutter = boxMesh(vec3(a, 'center'), vec3(a, 'size'));
      return mut(t, 'boolean_box', a,
        [{ op: 'apply_boolean', args: { id: str(a, 'id'), operation: a.operation, cutter } }]);
    });
  add('mesh_edit', 'manipulate', true,
    'Native mesh operators on one object, stored in the editable modifier stack: extrude_faces, inset_faces (distance/depth), bevel_edges (segments/profile/edges/angle_deg), chamfer_edges, shell_mesh (thickness/open_faces), subdivide_surface (crease_edges), array_mesh (linear/radial), triangulate, repair_mesh, bake_modifiers. Pass operator args through.',
    ['id', 'operator'], { id: S('Object id'), operator: E('Operator name', ['extrude_faces', 'inset_faces', 'bevel_edges', 'chamfer_edges', 'shell_mesh', 'subdivide_surface', 'array_mesh', 'triangulate', 'repair_mesh', 'bake_modifiers', 'loop_cut', 'move_vertices']), args: { type: 'object', description: 'Operator arguments (faces/distance/width/segments/thickness/levels/...)' }, ...dry },
    async (t, a) => {
      const allowed = ['extrude_faces', 'inset_faces', 'bevel_edges', 'chamfer_edges', 'shell_mesh', 'subdivide_surface', 'array_mesh', 'triangulate', 'repair_mesh', 'bake_modifiers', 'loop_cut', 'move_vertices'];
      if (!allowed.includes(str(a, 'operator'))) throw new Error(`operator must be one of ${allowed.join(', ')}`);
      return mut(t, 'mesh_edit', a, [{ op: String(a.operator), args: { id: str(a, 'id'), ...(isRec(a.args) ? a.args : {}) } }]);
    });

  // ---- materials / UV -----------------------------------------------------
  const matProps: P = {
    id: S('Material stable id'), name: S('Display name'), color: S('#RRGGBB sRGB base colour'),
    roughness: N('0..1'), metallic: N('0..1'), alpha: N('0..1 (default 1)'), emissive: S('#RRGGBB emissive colour'), emissive_strength: N('Emissive multiplier (default 1)'),
  };
  const matArgs = (a: Args): Args => {
    const out: Args = {};
    if (a.name) out.name = a.name;
    if (a.color !== undefined) out.base_color = hexToLinearRgba(str(a, 'color'), typeof a.alpha === 'number' ? a.alpha : 1);
    if (a.roughness !== undefined) out.roughness = a.roughness;
    if (a.metallic !== undefined) out.metallic = a.metallic;
    if (a.emissive !== undefined) {
      const k = typeof a.emissive_strength === 'number' ? a.emissive_strength : 1;
      out.emissive = hexToLinearRgba(str(a, 'emissive')).slice(0, 3).map((c) => c * k);
    }
    return out;
  };
  add('material_create', 'material', true, 'Create a PBR material from an sRGB hex colour.',
    ['id', 'color'], { ...matProps, ...dry },
    async (t, a) => mut(t, 'material_create', a,
      [{ op: 'create_material', args: { id: slugId(a), ...matArgs(a) } }]));
  add('material_update', 'material', true,
    'Update a material in place — every object using it changes. Use material_assign with a fresh material to change one object only.',
    ['id'], { ...matProps, ...dry },
    async (t, a) => {
      const fields = matArgs(a);
      if (!Object.keys(fields).length) throw new Error('nothing to update: pass color, roughness, metallic or name');
      return mut(t, 'material_update', a, [{ op: 'modify_material', args: { id: str(a, 'id'), ...fields } }]);
    });
  add('material_assign', 'material', true, 'Assign a material to one object (material_id null clears).',
    ['id', 'material_id'], { id: S('Object id'), material_id: U('Material id (string), or null to clear'), ...dry },
    async (t, a) => {
      if (a.material_id !== null && typeof a.material_id !== 'string')
        throw new Error('material_id must be a material id string or null');
      return mut(t, 'material_assign', a,
        [{ op: 'assign_material', args: { id: str(a, 'id'), material_id: a.material_id } }]);
    });
  add('material_recolor_object', 'material', true,
    'Recolour ONE object without touching others: clones its current material under <id>-mat (or given material_id), applies the new colour, assigns it. The shared original is preserved.',
    ['id', 'color'], { id: S('Object id'), color: S('#RRGGBB'), material_id: S('New material id (default <object>-mat)'), roughness: N('0..1'), metallic: N('0..1'), ...dry },
    async (t, a) => {
      const obj = await t.raw<{ material_id: string | null }>('query_object', { id: str(a, 'id') });
      const scene = await t.bigRead<{ materials: Args[] }>('query_scene').catch(() => null);
      const current = scene?.materials.find((m) => m.id === obj.material_id);
      let newId = optStr(a, 'material_id') ?? `${a.id}-mat`;
      // Never overwrite the object's current (possibly shared) material, nor
      // any material other objects use: pick a fresh id instead.
      const rows = await t.catalog();
      const usersOf = (mid: string) => rows.filter((r) => r.material_id === mid && r.id !== a.id).length;
      if (newId === obj.material_id || usersOf(newId) > 0) {
        let candidate = `${newId}-recolor`, n = 2;
        while (candidate === obj.material_id || usersOf(candidate) > 0) candidate = `${newId}-recolor-${n++}`;
        newId = candidate;
      }
      const base: Args = current
        ? { name: `${current.name ?? obj.material_id} (recoloured)`, base_color: current.base_color, roughness: current.roughness, metallic: current.metallic }
        : { name: `${a.id} material` };
      const commands: Cmd[] = [
        { op: 'upsert_material', args: { id: newId, ...base, ...matArgs(a) } },
        { op: 'assign_material', args: { id: a.id, material_id: newId } },
      ];
      const r = await mut(t, 'material_recolor_object', a, commands,
        `Original material ${obj.material_id ?? '(none)'} left untouched; ${newId} now on ${a.id}.`);
      return { ...r, material_id: newId, previous_material_id: obj.material_id };
    });
  add('material_list', 'material', false, 'All materials with sRGB hex, roughness, metallic and user-object counts.', [], {},
    async (t) => {
      const rows = await t.catalog();
      const users = new Map<string, string[]>();
      for (const r of rows) if (r.material_id) users.set(r.material_id, [...(users.get(r.material_id) ?? []), r.id]);
      const scene = await t.bigRead<{ materials: (Args & { base_color: number[] })[] }>('query_scene');
      return { materials: scene.materials.map((m) => ({
        id: m.id, name: m.name, color: linearToHex(m.base_color), base_color_linear: m.base_color,
        roughness: m.roughness, metallic: m.metallic,
        textured: Boolean(m.embedded_base || m.master_base),
        users: users.get(String(m.id)) ?? [],
      })) };
    });
  add('material_inspect', 'material', false, 'One material plus every object using it.',
    ['id'], { id: S('Material id') },
    async (t, a) => {
      const list = await t.call('material_list') as { materials: Args[] };
      const m = list.materials.find((x) => x.id === a.id);
      if (!m) throw new Error(`material not found: ${a.id}`);
      return m;
    });
  add('material_craft', 'material', true,
    'Procedural textured material (native craft_material candidate, previewed then applied atomically): wood/brass/copper/iron/fabric/stone/paint with wear/dirt/grain.',
    ['id', 'kind'], { id: S('Material id'), kind: E('Material kind', ['brass', 'copper', 'iron', 'wood', 'fabric', 'stone', 'paint']), name: S('Display name'), color: S('#RRGGBB'), size: { type: 'integer', description: 'Texture size', enum: [128, 256, 512, 1024] }, seed: I('Procedural seed'), wear: N('0..1'), dirt: N('0..1'), scratches: N('0..1'), grain: N('0..1'), patina: N('0..1'), relief: N('0..1'), repeat: N('Texture repeat'), roughness: N('0..1'), metallic: N('0..1'), replace: B('Replace existing id'), ...dry },
    async (t, a) => {
      const args: Args = { id: slugId(a), kind: str(a, 'kind') };
      for (const k of ['color', 'size', 'wear', 'dirt', 'roughness', 'metallic', 'replace', 'name', 'seed', 'scratches', 'grain', 'patina', 'relief', 'repeat'])
        if (a[k] !== undefined) args[k] = a[k];
      const cand = await t.raw<{ token: string; report?: Args }>('craft_material', args);
      const preview = await t.raw('candidate_preview', { token: cand.token });
      if (a.dry_run === true) return { dry_run: true, preview, report: cand.report, note: 'candidate staged, not applied' };
      const applied = await t.raw('candidate_apply', { token: cand.token, name: 'material_craft' });
      return { material_id: a.id, preview, applied, report: cand.report };
    });
  add('uv_inspect', 'material', false, 'UV presence/range for one object mesh (evaluated UVs, so uv_project results are visible).',
    ['id'], { id: S('Object id') },
    async (t, a) => {
      // Evaluated UVs, not source UVs: uv_project/uv_transform are modifier
      // operators, so the source buffer stays empty and a source read
      // reported has_uvs:false right after a successful uv_project (QA B).
      // query_scene is the evaluated snapshot material_list already uses.
      const rows = await t.catalog();
      const row = rows.find((r) => r.id === a.id);
      if (!row) throw new Error(`object not found: ${a.id}`);
      if (!row.mesh_id) return { id: a.id, uv_count: 0, has_uvs: false, sample_range: null, note: 'object has no mesh' };
      const scene = await t.bigRead<{ meshes: { id: string; uvs?: number[] }[] }>('query_scene');
      const uvs = scene.meshes.find((m) => m.id === row.mesh_id)?.uvs ?? [];
      const sample = uvs.slice(0, 400);
      return { id: a.id, uv_count: Math.floor(uvs.length / 2), has_uvs: uvs.length > 0,
        sample_range: sample.length ? { min: Math.min(...sample), max: Math.max(...sample) } : null };
    });
  add('uv_project', 'material', true, 'Generate per-vertex UVs by projection (xy|xz|yz|spherical|cylindrical).',
    ['id', 'projection'], { id: S('Object id'), projection: E('Projection', ['xy', 'xz', 'yz', 'spherical', 'cylindrical']), scale: V2('UV scale [u,v]'), ...dry },
    async (t, a) => mut(t, 'uv_project', a, [{ op: 'project_uv', args: {
      id: str(a, 'id'), projection: str(a, 'projection'), ...(a.scale ? { scale: a.scale } : {}) } }]));
  add('uv_transform', 'material', true, 'Offset/scale/rotate the whole UV map of an object.',
    ['id'], { id: S('Object id'), offset: V2('[u,v]'), scale: V2('[u,v]'), rotation_deg: N('Degrees'), ...dry },
    async (t, a) => mut(t, 'uv_transform', a, [{ op: 'transform_uv', args: {
      id: str(a, 'id'),
      ...(a.offset ? { offset: a.offset } : {}), ...(a.scale ? { scale: a.scale } : {}),
      ...(a.rotation_deg !== undefined ? { rotation: deg(num(a, 'rotation_deg')) } : {}) } }]));

  // ---- camera / light -----------------------------------------------------
  add('camera_create', 'camera-light', true, 'Create a camera with stable id, position, target and fov.',
    ['id', 'position', 'target'], { id: S('Stable id'), name: S('Name'), position: V('[x,y,z]'), target: V('[x,y,z]'), fov: N('Degrees (default 45)'), ...dry },
    async (t, a) => mut(t, 'camera_create', a, [{ op: 'create_camera', args: {
      id: slugId(a), ...(a.name ? { name: a.name } : {}), position: vec3(a, 'position'),
      target: vec3(a, 'target'), ...(a.fov !== undefined ? { fov: a.fov } : {}) } }]));
  add('camera_update', 'camera-light', true, 'Move/retarget an existing camera.',
    ['id'], { id: S('Camera id'), position: V('[x,y,z]'), target: V('[x,y,z]'), fov: N('Degrees'), ...dry },
    async (t, a) => {
      const args: Args = { id: str(a, 'id') };
      if (a.position !== undefined) args.position = vec3(a, 'position');
      if (a.target !== undefined) args.target = vec3(a, 'target');
      if (a.fov !== undefined) args.fov = a.fov;
      return mut(t, 'camera_update', a, [{ op: 'update_object', args }]);
    });
  add('light_create', 'camera-light', true, 'Create a directional/point/spot light with hex colour.',
    ['id', 'type', 'position'], { id: S('Stable id'), name: S('Name'), type: E('Light type', ['directional', 'point', 'spot']), position: V('[x,y,z]'), target: V('[x,y,z]'), color: S('#RRGGBB'), intensity: N('Intensity'), ...dry },
    async (t, a) => mut(t, 'light_create', a, [{ op: 'create_light', args: {
      id: slugId(a), ...(a.name ? { name: a.name } : {}), type: str(a, 'type'), position: vec3(a, 'position'),
      ...(a.target ? { target: vec3(a, 'target') } : {}),
      ...(a.color ? { color: hexToLinearRgba(str(a, 'color')).slice(0, 3) } : {}),
      ...(a.intensity !== undefined ? { intensity: a.intensity } : {}) } }]));
  add('light_update', 'camera-light', true, 'Change light position/target/colour/intensity.',
    ['id'], { id: S('Light id'), position: V('[x,y,z]'), target: V('[x,y,z]'), color: S('#RRGGBB'), intensity: N('Intensity'), ...dry },
    async (t, a) => {
      const args: Args = { id: str(a, 'id') };
      if (a.position !== undefined) args.position = vec3(a, 'position');
      if (a.target !== undefined) args.target = vec3(a, 'target');
      if (a.color) args.color = hexToLinearRgba(str(a, 'color')).slice(0, 3);
      if (a.intensity !== undefined) args.intensity = a.intensity;
      return mut(t, 'light_update', a, [{ op: 'update_object', args }]);
    });
  add('frame_object', 'camera-light', true,
    'Position a camera (created if missing) to frame an object\'s world bbox from a direction, with margin.',
    ['id', 'camera_id'], { id: S('Object to frame'), camera_id: S('Camera id (created if absent)'), direction: V('View direction from object [x,y,z] (default [1,0.6,1])'), margin: N('Distance multiplier (default 1.4)'), fov: N('Degrees (default 42)'), ...dry },
    async (t, a) => {
      const { center, size } = await t.worldBounds(str(a, 'id'));
      const dir = optVec3(a, 'direction') ?? [1, 0.6, 1] as V3;
      const len = Math.hypot(...dir);
      if (!(len > 0)) throw new Error('direction must be a non-zero vector');
      const fov = typeof a.fov === 'number' ? a.fov : 42;
      if (!(fov > 0 && fov < 180)) throw new Error('fov must be in (0, 180) degrees');
      if (a.margin !== undefined && !(typeof a.margin === 'number' && a.margin > 0))
        throw new Error('margin must be a positive number');
      const radius = Math.max(Math.hypot(...size) / 2, 0.01);
      const dist = (radius / Math.tan(deg(fov) / 2)) * (typeof a.margin === 'number' ? a.margin : 1.4);
      const position = center.map((c, i) => c + (dir[i]! / len) * dist) as V3;
      const rows = await t.catalog();
      const exists = rows.some((r) => r.id === a.camera_id);
      const cmd: Cmd = exists
        ? { op: 'update_object', args: { id: a.camera_id, position, target: center, fov } }
        : { op: 'create_camera', args: { id: slugId(a, 'camera_id'), name: `Frame ${a.id}`, position, target: center, fov } };
      const r = await mut(t, 'frame_object', a, [cmd]);
      return { ...r, camera_id: a.camera_id, position, target: center, distance: dist };
    });

  // ---- render / inspection ------------------------------------------------
  add('render_preview', 'render', false,
    'Fast CPU preview PNG (native render_view). Returns file path + sha256 + size; optional animation time/clip.',
    [], { camera_id: S('Camera id'), view: E('View', ['front', 'top', 'right', 'perspective']), width: I('64..2048 (default 640)'), height: I('64..2048 (default 480)'), mode: E('Render mode', ['material', 'solid', 'wireframe']), time: N('Animation seconds'), clip_id: S('Clip id with time') },
    async (t, a) => t.raw('render_view', {
      width: a.width ?? 640, height: a.height ?? 480,
      ...(a.camera_id ? { camera_id: a.camera_id } : { view: a.view ?? 'perspective' }),
      ...(a.mode ? { mode: a.mode } : {}),
      ...(a.time !== undefined ? { time: a.time } : {}),
      ...(a.clip_id ? { clip_id: a.clip_id } : {}),
    }));
  add('render_final', 'render', false,
    'Delivery-quality still via native project06_image (raster/ray, budget-checked; fails closed if over budget).',
    ['folder'], { folder: S('New deliveries folder basename'), camera_id: S('Camera id'), width: I('Pixels (default 1280)'), height: I('Pixels (default 960)'), backend: E('Backend', ['auto', 'raster', 'ray']), preset: E('Preset', ['draft', 'balanced', 'studio']), format: E('Format', ['jpg', 'png', 'hdr']) },
    async (t, a) => t.raw('project06_image', {
      folder: str(a, 'folder'), width: a.width ?? 1280, height: a.height ?? 960,
      purpose: 'master', ...(a.camera_id ? { cameraId: a.camera_id } : {}),
      ...(a.backend ? { backend: a.backend } : {}), ...(a.preset ? { preset: a.preset } : {}),
      ...(a.format ? { format: a.format } : {}),
    }));
  add('inspect_views', 'render', false,
    'Multi-view inspection packet (front/top/isometric/... x beauty/silhouette/wireframe/normals/uv/...) written to deliveries/<folder>.',
    ['folder'], { folder: S('New folder basename'), views: { type: 'array', description: 'View names', items: { type: 'string' } }, modes: { type: 'array', description: 'Layer modes', items: { type: 'string' } }, width: I('Pixels'), height: I('Pixels'), focus_ids: { type: 'array', description: 'Frame these ids', items: { type: 'string' } }, quality: E('Quality', ['draft', 'final']) },
    async (t, a) => t.raw('inspect_views', {
      folder: str(a, 'folder'), views: a.views ?? ['front', 'top', 'isometric'],
      modes: a.modes ?? ['beauty'], width: a.width ?? 640, height: a.height ?? 640,
      ...(a.focus_ids ? { focusIds: a.focus_ids } : {}), ...(a.quality ? { quality: a.quality } : {}),
    }));
  add('render_stats', 'render', false, 'Scene render cost snapshot: counts, triangles, validity, revision.', [], {},
    async (t) => ({ stats: await t.raw('stats'), revision: t.revision }));

  // ---- animation ----------------------------------------------------------
  add('animation_create_clip', 'animation', true,
    'Create/replace a clip of position/rotation_deg/scale keyframe tracks. Registry is rehydrated from the native record first; an existing record (rigs/clips, incl. after reopen) is merged via set_animation_clip, never replaced.',
    ['id', 'duration', 'tracks'],
    { id: S('Clip stable id'), name: S('Clip name'), duration: N('Seconds'), loop: B('Loop (default false)'),
      tracks: { type: 'array', description: '[{target, channel: position|rotation_deg|scale, keys: [{time, value:[x,y,z]}]}]' }, ...dry },
    async (t, a) => {
      const tracksIn = a.tracks as Args[];
      if (!Array.isArray(tracksIn) || !tracksIn.length) throw new Error('tracks must be a non-empty array');
      const tracks = tracksIn.map((tr) => {
        const channel = String(tr.channel);
        if (!['position', 'rotation_deg', 'scale'].includes(channel))
          throw new Error(`channel must be position|rotation_deg|scale, got ${channel}`);
        const keys = (tr.keys as Args[]).map((k) => ({
          time: k.time as number,
          value: channel === 'rotation_deg' ? assertVec3(k.value, 'key value').map(deg) : assertVec3(k.value, 'key value'),
        })).sort((x, y) => x.time - y.time);
        if (!keys.length) throw new Error('each track needs >= 1 key');
        return { target: String(tr.target), channel: channel === 'rotation_deg' ? 'rotation' : channel, interpolation: 'linear', keys };
      });
      const clip: Args = { id: slugId(a), name: optStr(a, 'name') ?? a.id, duration: num(a, 'duration'), loop: a.loop === true, tracks };
      // Authoritative check before choosing the route: a reopened/undone/
      // rolled-back scene may already hold rigs+clips this layer never saw.
      const existing = await t.rehydrateAnimation();
      const commands: Cmd[] = existing.installed
        ? [{ op: 'set_animation_clip', args: { clip } }]
        : [{ op: 'set_animation', args: { animation: { version: 1, active: clip.id, rigs: [], clips: [clip] } } }];
      const r = await mut(t, 'animation_create_clip', a, commands);
      if (a.dry_run !== true) await t.rehydrateAnimation();
      return { ...r, clip_id: clip.id, tracks: tracks.length,
        preserved_rigs: existing.rigs, preserved_clips: existing.clips.filter((id) => id !== clip.id) };
    });
  add('animation_set_key', 'animation', true, 'Insert/replace one key on an existing clip track.',
    ['clip_id', 'target', 'channel', 'time', 'value'],
    { clip_id: S('Clip id'), target: S('Object id'), channel: E('Channel', ['position', 'rotation_deg', 'scale']), time: N('Seconds'), value: V('[x,y,z] (degrees for rotation_deg)'), ...dry },
    async (t, a) => {
      const channel = str(a, 'channel');
      if (!['position', 'rotation_deg', 'scale'].includes(channel)) throw new Error('channel must be position|rotation_deg|scale');
      const value = channel === 'rotation_deg' ? vec3(a, 'value').map(deg) : vec3(a, 'value');
      await t.rehydrateAnimation();
      const r = await mut(t, 'animation_set_key', a, [{ op: 'set_animation_key', args: {
        clip_id: str(a, 'clip_id'), target: str(a, 'target'),
        channel: channel === 'rotation_deg' ? 'rotation' : channel, time: num(a, 'time'), value } }]);
      if (a.dry_run !== true) await t.rehydrateAnimation();
      return r;
    });
  add('animation_list', 'animation', false,
    'Native animation record (rehydrated from query_scene): installed flag, active clip, rig ids and clips with track/key counts.', [], {},
    async (t) => {
      await t.rehydrateAnimation();
      return { installed: t.hasAnimation, active: t.activeClip,
        rigs: t.rigRegistry.map((r) => ({ id: r.id, root: r.root,
          bones: Array.isArray(r.bones) ? r.bones.length : 0,
          skins: Array.isArray(r.skins) ? r.skins.length : 0 })),
        clips: [...t.clipRegistry.values()].map((c) => ({
          id: c.id, name: c.name, duration: c.duration, loop: c.loop,
          tracks: (c.tracks as Args[]).map((tr) => ({ target: tr.target, channel: tr.channel, keys: (tr.keys as Args[]).length })),
        })) };
    });
  add('animation_preview', 'animation', false, 'Render one frame of a clip at a time (seconds) for visual check.',
    ['clip_id', 'time'], { clip_id: S('Clip id'), time: N('Seconds'), camera_id: S('Camera id'), width: I('Pixels'), height: I('Pixels') },
    async (t, a) => t.call('render_preview', { clip_id: a.clip_id, time: a.time, camera_id: a.camera_id, width: a.width ?? 640, height: a.height ?? 480 }));
  add('animation_clear', 'animation', true, 'Remove the native animation record entirely.', [], { ...dry },
    async (t, a) => {
      const r = await mut(t, 'animation_clear', a, [{ op: 'clear_animation', args: {} }]);
      if (a.dry_run !== true) { t.clearAnimationRegistry(); }
      return r;
    });

  // ---- import / export ----------------------------------------------------
  add('export_glb', 'io', false,
    'Export living GLB (hierarchy, materials, animation) to exports/<name>.glb with stats + warnings.',
    ['name'], { name: S('New export basename'), profile: E('Export profile', ['game', 'archive']) },
    async (t, a) => t.raw('export_living_glb', { name: str(a, 'name'), profile: a.profile ?? 'archive' }));
  add('export_exchange', 'io', false,
    'Budgeted interchange export (glb|gltf|obj) to deliveries/<folder> with capability warnings (native project06_exchange).',
    ['folder'], { folder: S('New folder basename'), format: E('Format (default glb)', ['glb', 'gltf', 'obj']), target: E('Target profile (GLB only)', ['interchange', 'godot', 'unity', 'web', 'mobile', 'desktop']) },
    async (t, a) => t.raw('project06_exchange', {
      folder: str(a, 'folder'), format: a.format ?? 'glb',
      ...(a.target ? { options: { target: a.target } } : {}),
    }));
  add('import_obj', 'io', true, 'Import inline OBJ polygon text as one object (no materials/external files).',
    ['source'], { source: S('OBJ text'), id: S('Stable object id'), name: S('Display name'), ...dry },
    async (t, a) => mut(t, 'import_obj', a, [{ op: 'import_obj', args: {
      source: str(a, 'source'), ...(a.id ? { id: slugId(a) } : {}), ...(a.name ? { name: a.name } : {}) } }]));
  add('import_glb', 'io', true,
    'Import STATIC GLB bytes (base64, <=8MiB, no external resources; animated/rigged GLB is rejected by the native importer) under a namespace prefix; candidate previewed then applied.',
    ['bytes_base64', 'namespace'], { bytes_base64: S('Canonical base64 GLB'), namespace: S('Short alphanumeric id prefix'), ...dry },
    async (t, a) => {
      // Reject animated/rigged GLB in TS before the native importer:
      // on Windows the native path can hang instead of failing loudly
      // (hosted CI run 50326407167), and the limit is structural anyway.
      const check = validateGlb(str(a, 'bytes_base64'));
      if (!check.valid) throw new Error(`import_glb: invalid GLB (${check.errors.join('; ')})`);
      if (check.counts.animations > 0) {
        throw new Error(`import_glb: animated GLB not supported (${check.counts.animations} animations); export a static GLB`);
      }
      const cand = await t.raw<{ token: string }>('project04_import_static_glb',
        { bytesBase64: str(a, 'bytes_base64'), namespace: str(a, 'namespace') });
      const preview = await t.raw('candidate_preview', { token: cand.token });
      if (a.dry_run === true) return { dry_run: true, preview, note: 'candidate staged, not applied' };
      const applied = await t.raw('candidate_apply', { token: cand.token, name: 'import_glb' });
      return { preview, applied };
    });
  add('validate_glb', 'io', false,
    'Structural GLB validation of base64 bytes: magic, version, length, JSON chunk, node/mesh/material/animation counts. Not a full glTF validator.',
    ['bytes_base64'], { bytes_base64: S('Canonical base64 GLB') },
    async (_t, a) => validateGlb(str(a, 'bytes_base64')));
  add('validate_export', 'io', false,
    'Re-export check: stats + validate_scene + object/material counts in one receipt (pair with export_glb warnings).', [], {},
    async (t) => {
      const [stats, rows] = [await t.raw('validate_scene'), await t.catalog()];
      return { valid: (stats as Args).valid, stats, objects: rows.length,
        kinds: Object.fromEntries([...new Set(rows.map((r) => r.kind))].map((k) => [k, rows.filter((r) => r.kind === k).length])) };
    });

  return tools;
}

/** Structural GLB check (header + JSON chunk). Exported for tests/reuse. */
export function validateGlb(base64: string) {
  const bytes = Buffer.from(base64, 'base64');
  const errors: string[] = [];
  if (bytes.length < 20) errors.push('too short for GLB header');
  const magic = bytes.subarray(0, 4).toString('ascii');
  if (magic !== 'glTF') errors.push(`bad magic ${JSON.stringify(magic)}`);
  const version = bytes.length >= 8 ? bytes.readUInt32LE(4) : null;
  if (version !== 2) errors.push(`unsupported GLB version ${version}`);
  const declared = bytes.length >= 12 ? bytes.readUInt32LE(8) : null;
  if (declared !== bytes.length) errors.push(`declared length ${declared} != actual ${bytes.length}`);
  let json: Args | null = null;
  if (bytes.length >= 20) {
    const chunkLen = bytes.readUInt32LE(12);
    const chunkType = bytes.subarray(16, 20).toString('ascii');
    if (chunkType !== 'JSON') errors.push(`first chunk is ${chunkType}, expected JSON`);
    else {
      try { json = JSON.parse(bytes.subarray(20, 20 + chunkLen).toString('utf8')); }
      catch (e) { errors.push(`JSON chunk unparsable: ${e}`); }
    }
  }
  const count = (k: string) => (Array.isArray(json?.[k]) ? (json![k] as unknown[]).length : 0);
  return {
    valid: errors.length === 0, errors, bytes: bytes.length, version,
    asset: json?.asset ?? null,
    counts: { nodes: count('nodes'), meshes: count('meshes'), materials: count('materials'),
      animations: count('animations'), cameras: count('cameras'), images: count('images') },
    node_names: Array.isArray(json?.nodes)
      ? (json!.nodes as Args[]).map((n) => n.name).filter(Boolean) : [],
  };
}
