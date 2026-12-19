/**
 * Compact MCP interface (alpha.5 RC, the DEFAULT surface): the same 101
 * underlying tools behind 4 advertised tools, so the initial schema a
 * client must load (initialize result + every tools/list page) is
 * 2,058 bytes / 485 o200k tokens (measured) vs 111,471 bytes / 26,510
 * o200k for the full registry. --full advertises the 101 unchanged;
 * compact mode only wraps the registry (see mcp/server.ts).
 *
 *   veltris.discover  lazy discovery: categories -> tools -> full schema
 *   veltris.call      dispatch one underlying tool by name
 *   veltris.batch     transactional batch: all ops commit or all roll back
 *   veltris.scene     compact scene summary, or diff since a prior token
 *
 * Batch atomicity: ops are pre-validated (existence, argument schema,
 * batch eligibility) before anything runs. File-writing and session
 * lifecycle ops cannot be rolled back, so they are rejected up front and
 * must go through veltris.call individually. Scene mutations run
 * sequentially; on failure the batch restores a pre-batch checkpoint
 * (scene_checkpoint/scene_rollback), falling back to one scene_undo per
 * committed mutating op if checkpointing was unavailable. Rollback is a
 * new revision (history is kept), never a history rewrite.
 *
 * Errors are structured: {ok:false, error:{code, message, recovery:
 * {action, hint, retryable}}} with isError:true, so a calling model can
 * correct itself without re-reading the full tool catalogue.
 *
 * Reduced context: call/batch results truncate long arrays/strings
 * (marked, with totals) unless full:true; scene summaries use tuples.
 */
import { createHash } from 'node:crypto';
import { validateAgainstSchema } from '../headless/mcp/registry';
import {
  isRecord,
  McpToolError,
  type JsonObject,
  type McpToolContext,
  type McpToolDefinition,
  type ToolResult,
} from '../headless/mcp/types';

export const COMPACT_TOOL_COUNT = 4;

export const COMPACT_INSTRUCTIONS =
  'Veltris compact MCP (101 tools behind 4). veltris.discover first: no args lists categories, ' +
  'category lists tools, tool returns its full schema. Start with project.create via veltris.call. ' +
  'Scene edits: veltris.batch (atomic, rolls back on failure). veltris.scene: summary/diff token.';

/** Token estimate used for the schema budget: ceil(utf8 bytes / 4). */
export function estimateTokens(text: string): number {
  return Math.ceil(Buffer.byteLength(text, 'utf8') / 4);
}

/** Second, pessimistic count: word runs + single punctuation characters. */
export function regexTokenCount(text: string): number {
  return (text.match(/[A-Za-z0-9_]+|[^\sA-Za-z0-9_]/g) ?? []).length;
}

/** Structural slice of SceneTools the compact layer needs for snapshots. */
export interface SceneSnapshotProvider {
  revision: number | null;
  catalog(): Promise<Array<Record<string, unknown>>>;
}

export interface CompactOptions {
  scene?: SceneSnapshotProvider;
}

/** Category of an underlying tool: scene tools carry "[category]" in their
 *  description (scene-adapter); core/geometry tools derive from the name. */
export function categorizeTool(tool: McpToolDefinition): string {
  const tagged = /^\[([a-z-]+)\]/.exec(tool.description);
  if (tagged) return tagged[1]!;
  if (tool.name.startsWith('geometry.')) return 'geometry-repair';
  if (tool.name.startsWith('semantic.')) return 'semantic';
  if (tool.name.startsWith('cad.')) return 'cad';
  if (tool.name.startsWith('project.') || tool.name.startsWith('engine.')) return 'project';
  return 'other';
}

function briefDescription(tool: McpToolDefinition): string {
  const text = tool.description.replace(/^\[[a-z-]+\]\s*/, '');
  const sentence = text.split(/(?<=\.)\s/)[0] ?? text;
  return sentence.length > 90 ? sentence.slice(0, 87) + '...' : sentence;
}

function isReadOnly(tool: McpToolDefinition): boolean {
  return tool.annotations?.readOnlyHint === true;
}

/** Scene-mutating for batch accounting. geometry.diagnose is annotated
 *  non-read-only only because output_name writes a report; without it
 *  (the only batchable form) it mutates nothing and must not count
 *  toward rollback/undo steps. */
function isMutating(tool: McpToolDefinition): boolean {
  // cad.import/orient likewise only write with output_name (batch-excluded
  // in that form below); without it they mutate nothing.
  return !isReadOnly(tool) && tool.name !== 'geometry.diagnose'
    && tool.name !== 'cad.import' && tool.name !== 'cad.orient';
}

/** Ops a batch must never contain: they write files or change session
 *  lifecycle, so checkpoint rollback could not undo them. */
const BATCH_EXCLUDED = new Set([
  'project.create', 'project.open', 'project.save',
  'scene_checkpoint', 'scene_rollback', 'scene_undo', 'scene_redo',
  'render_preview', 'render_final', 'inspect_views', 'animation_preview',
  'export_glb', 'export_exchange',
  'geometry.repair', 'geometry.optimise', 'geometry.lod', 'geometry.collision', 'geometry.boolean',
  'cad.export', 'cad.drawing',
]);

function batchExclusion(tool: McpToolDefinition, args: JsonObject): string | null {
  if (BATCH_EXCLUDED.has(tool.name)) {
    return `${tool.name} writes files or changes session state and cannot roll back; call it individually via veltris.call`;
  }
  if (tool.name === 'geometry.diagnose' && args.output_name !== undefined) {
    return 'geometry.diagnose with output_name writes a report file and cannot roll back; drop output_name or call it individually';
  }
  if ((tool.name === 'cad.import' || tool.name === 'cad.orient')
      && args.output_name !== undefined) {
    return `${tool.name} with output_name writes a file and cannot roll back; drop output_name or call it individually`;
  }
  if ((tool.name === 'semantic.fill_holes' || tool.name === 'semantic.uv')
      && args.output_name !== undefined) {
    return `${tool.name} with output_name writes a report file and cannot roll back; drop output_name or call it individually`;
  }
  return null;
}

export interface Recovery {
  action: string;
  hint: string;
  retryable: boolean;
}

/** Map an underlying error code to a concrete next step for the caller. */
export function recoveryFor(code: string, tool?: string): Recovery {
  if (code === 'unknown_tool') return {
    action: 'discover', retryable: false,
    hint: 'Run veltris.discover (no args for categories, then category) and use an exact tool name.',
  };
  if (code === 'invalid_arguments' || code === 'invalid_params') return {
    action: 'discover_tool_schema', retryable: false,
    hint: `Run veltris.discover {tool:"${tool ?? '<name>'}"} for the exact schema, fix the listed problems, retry.`,
  };
  if (code.includes('revision')) return {
    action: 'refresh_scene', retryable: true,
    hint: 'Scene revision moved. Run veltris.scene for the current revision/diff, then retry against it.',
  };
  if (code.includes('session') || code.includes('working_copy') || code === 'no_scene') return {
    action: 'create_project', retryable: false,
    hint: 'No editable session. Call project.create via veltris.call first (one session per server process).',
  };
  if (code === 'exists' || code.includes('already') || code.includes('duplicate')) return {
    action: 'rename', retryable: false,
    hint: 'That id/name is taken and outputs never overwrite. Pick a fresh id/name and retry.',
  };
  if (code.includes('not_found') || code.includes('not found')) return {
    action: 'refresh_scene', retryable: false,
    hint: 'Run veltris.scene to see current object ids, then retry with an existing id.',
  };
  if (code === 'timeout' || code === 'busy' || code === 'cancelled') return {
    action: 'retry', retryable: true,
    hint: 'Transient. Check veltris.scene before retrying a write (it may have landed), then retry once.',
  };
  if (code === 'batch_excluded') return {
    action: 'call_individually', retryable: false,
    hint: 'Remove the excluded op from the batch and run it via veltris.call after the batch commits.',
  };
  return {
    action: 'inspect', retryable: false,
    hint: 'Run veltris.scene and veltris.discover for the failing tool schema; fix the cause before retrying.',
  };
}

function errorResult(body: JsonObject): ToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(body) }],
    structuredContent: body,
    isError: true,
  };
}

function structuredError(code: string, message: string, tool?: string, extra: JsonObject = {}): ToolResult {
  return errorResult({
    ok: false, ...extra,
    error: { code, message, ...(tool ? { tool } : {}), recovery: recoveryFor(code, tool) },
  });
}

/** Truncate long arrays/strings for reduced context. Returns the value and
 *  whether anything was cut. Small results pass through untouched. */
export function summarizeValue(value: unknown, depth = 0): { value: unknown; truncated: boolean } {
  if (typeof value === 'string') {
    return value.length > 4000
      ? { value: value.slice(0, 4000) + `...[truncated ${value.length - 4000} chars]`, truncated: true }
      : { value, truncated: false };
  }
  if (Array.isArray(value)) {
    // Depth cap applies to arrays too: a deeply nested array result
    // ([[[...]]]] x100k) otherwise recurses to a RangeError instead of a
    // truncated summary (independent QA).
    if (depth > 8) return { value: '[truncated: nested too deep]', truncated: true };
    let truncated = value.length > 40;
    const items = value.slice(0, 40).map((item) => {
      const r = summarizeValue(item, depth + 1);
      truncated = truncated || r.truncated;
      return r.value;
    });
    return truncated && value.length > 40
      ? { value: { truncated: true, total: value.length, items }, truncated: true }
      : { value: items, truncated };
  }
  if (isRecord(value)) {
    if (depth > 8) return { value: '[truncated: nested too deep]', truncated: true };
    let truncated = false;
    const out: JsonObject = {};
    const entries = Object.entries(value);
    if (entries.length > 200) truncated = true;
    for (const [key, item] of entries.slice(0, 200)) {
      const r = summarizeValue(item, depth + 1);
      truncated = truncated || r.truncated;
      out[key] = r.value;
    }
    if (entries.length > 200) out._compact_keys = `truncated: ${entries.length} keys total`;
    return { value: out, truncated };
  }
  return { value, truncated: false };
}

interface Snapshot {
  token: string;
  revision: number | null;
  rows: Map<string, JsonObject>;
}

const ROW_FIELDS = ['id', 'name', 'kind', 'parent_id', 'material_id', 'mesh_id', 'visible', 'locked'] as const;

export function createCompactTools(
  fullTools: McpToolDefinition[],
  options: CompactOptions = {},
): McpToolDefinition[] {
  const byName = new Map(fullTools.map((t) => [t.name, t]));
  const categories = new Map<string, McpToolDefinition[]>();
  for (const tool of fullTools) {
    const cat = categorizeTool(tool);
    categories.set(cat, [...(categories.get(cat) ?? []), tool]);
  }
  const snapshots = new Map<string, Snapshot>();
  let batchSeq = 0;

  async function snapshot(ctx: McpToolContext): Promise<Snapshot | null> {
    if (!options.scene) return null;
    try {
      options.scene.revision = await ctx.engine.revision();
    } catch { /* no scene yet; catalog below decides */ }
    let rows: Array<Record<string, unknown>>;
    try {
      rows = await options.scene.catalog();
    } catch {
      return null;
    }
    const map = new Map<string, JsonObject>();
    for (const row of rows) {
      const slim: JsonObject = {};
      for (const field of ROW_FIELDS) slim[field] = row[field] ?? null;
      const transform = isRecord(row.transform) ? row.transform : {};
      slim.position = transform.position ?? null;
      slim.rotation = transform.rotation ?? null;
      slim.scale = transform.scale ?? null;
      map.set(String(row.id), slim);
    }
    const revision = options.scene.revision;
    const hash = createHash('sha256')
      .update(JSON.stringify([...map.values()])).digest('hex').slice(0, 8);
    const snap: Snapshot = { token: `r${revision ?? 'x'}.${hash}`, revision, rows: map };
    snapshots.delete(snap.token);
    snapshots.set(snap.token, snap);
    while (snapshots.size > 8) snapshots.delete(snapshots.keys().next().value!);
    return snap;
  }

  function diff(before: Snapshot, after: Snapshot, limit = 100): JsonObject {
    const added: string[] = [], removed: string[] = [];
    const changed: Array<{ id: string; fields: string[] }> = [];
    for (const [id, row] of after.rows) {
      const old = before.rows.get(id);
      if (!old) { added.push(id); continue; }
      const fields = [...ROW_FIELDS, 'position', 'rotation', 'scale'].filter(
        (f) => JSON.stringify(old[f]) !== JSON.stringify(row[f]));
      if (fields.length) changed.push({ id, fields });
    }
    for (const id of before.rows.keys()) if (!after.rows.has(id)) removed.push(id);
    const cap = <T,>(list: T[]) => list.slice(0, limit);
    return {
      ...(before.revision !== after.revision
        ? { revision_from: before.revision, revision_to: after.revision } : {}),
      added: cap(added), removed: cap(removed), changed: cap(changed),
      ...(added.length > limit || removed.length > limit || changed.length > limit
        ? { truncated: true, totals: { added: added.length, removed: removed.length, changed: changed.length } }
        : {}),
    };
  }

  /** Run one underlying tool, converting throws to structured recovery. */
  async function dispatch(
    tool: McpToolDefinition, args: JsonObject, ctx: McpToolContext,
  ): Promise<{ ok: true; result: unknown } | { ok: false; code: string; message: string }> {
    const problems = validateAgainstSchema(tool.inputSchema, args);
    if (problems.length) {
      return { ok: false, code: 'invalid_arguments', message: `Invalid arguments for ${tool.name}: ${problems.join('; ')}` };
    }
    if (ctx.signal?.aborted) {
      return { ok: false, code: 'cancelled', message: `${tool.name} cancelled before it started.` };
    }
    try {
      const result = await tool.handler(args, ctx);
      // A handler may return an isError ToolResult instead of throwing;
      // that is a failure, never a committed batch op.
      if (isRecord(result) && result.isError === true) {
        const structured = isRecord(result.structuredContent) ? result.structuredContent : {};
        const err = isRecord(structured.error) ? structured.error : {};
        return {
          ok: false,
          code: typeof err.code === 'string' ? err.code : 'tool_error',
          message: typeof err.message === 'string' ? err.message : `${tool.name} returned an error result.`,
        };
      }
      return { ok: true, result };
    } catch (error) {
      if (error instanceof McpToolError) return { ok: false, code: error.code, message: error.message };
      return {
        ok: false, code: 'tool_error',
        message: error instanceof Error ? error.message.slice(0, 1000) : 'unknown error',
      };
    }
  }

  /** Shape an underlying result for compact return (truncate unless full). */
  function shapeResult(result: unknown, full: boolean): ToolResult | JsonObject {
    if (isRecord(result) && Array.isArray(result.content)) {
      // Full ToolResult (e.g. render PNG image block): keep blocks, slim meta.
      const structured = isRecord(result.structuredContent) ? result.structuredContent : undefined;
      if (!full && structured) {
        const slim = summarizeValue(structured);
        if (slim.truncated) {
          return {
            content: result.content as ToolResult['content'],
            structuredContent: { ...(slim.value as JsonObject), _compact: 'truncated; pass full:true for everything' },
            ...(result.isError === true ? { isError: true } : {}),
          };
        }
      }
      return result as unknown as ToolResult;
    }
    if (isRecord(result)) {
      if (full) return result;
      const slim = summarizeValue(result);
      return slim.truncated
        ? { ...(slim.value as JsonObject), _compact: 'truncated; pass full:true for everything' }
        : result;
    }
    return { result: result ?? null };
  }

  const discover: McpToolDefinition = {
    name: 'veltris.discover',
    description: 'Lazy discovery: no args=categories; category=its tools; tool=full schema; query=search.',
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: {
        category: { type: 'string', maxLength: 64 },
        tool: { type: 'string', maxLength: 128 },
        query: { type: 'string', maxLength: 128 },
      },
    },
    annotations: { readOnlyHint: true },
    handler(args) {
      const given = ['category', 'tool', 'query'].filter((k) => args[k] !== undefined);
      if (given.length > 1) {
        return structuredError('invalid_arguments',
          `Pass only one of category/tool/query, got: ${given.join(', ')}.`);
      }
      if (given.length === 1 && (typeof args[given[0]!] !== 'string' || !(args[given[0]!] as string).trim())) {
        return structuredError('invalid_arguments', `${given[0]} must be a non-empty string.`);
      }
      if (typeof args.tool === 'string') {
        const tool = byName.get(args.tool);
        if (!tool) {
          const near = [...byName.keys()].filter((n) => n.includes(args.tool as string)).slice(0, 8);
          return structuredError('unknown_tool', `Unknown tool: ${args.tool}`, args.tool,
            near.length ? { suggestions: near } : {});
        }
        return {
          name: tool.name, category: categorizeTool(tool), readOnly: isReadOnly(tool),
          description: tool.description.replace(/^\[[a-z-]+\]\s*/, ''),
          inputSchema: tool.inputSchema,
          ...(tool.outputSchema ? { outputSchema: tool.outputSchema } : {}),
          batchable: !BATCH_EXCLUDED.has(tool.name),
        } as unknown as JsonObject;
      }
      if (typeof args.category === 'string') {
        const tools = categories.get(args.category);
        if (!tools) {
          return structuredError('unknown_category', `Unknown category: ${args.category}`, undefined,
            { categories: [...categories.keys()] });
        }
        return {
          category: args.category,
          tools: tools.map((t) => ({
            name: t.name, readOnly: isReadOnly(t), batchable: !BATCH_EXCLUDED.has(t.name),
            description: briefDescription(t),
          })),
        } as unknown as JsonObject;
      }
      if (typeof args.query === 'string' && args.query.trim()) {
        const q = args.query.toLowerCase();
        const all = fullTools
          .filter((t) => t.name.toLowerCase().includes(q) || t.description.toLowerCase().includes(q));
        const hits = all.slice(0, 20);
        return {
          query: args.query, total: all.length, returned: hits.length,
          tools: hits.map((t) => ({
            name: t.name, category: categorizeTool(t), readOnly: isReadOnly(t),
            description: briefDescription(t),
          })),
        } as unknown as JsonObject;
      }
      return {
        totalTools: fullTools.length,
        categories: [...categories.entries()].map(([name, tools]) => ({ name, tools: tools.length })),
        next: 'veltris.discover {category} for tools, then {tool} for its full schema.',
      } as unknown as JsonObject;
    },
  };

  const call: McpToolDefinition = {
    name: 'veltris.call',
    description: 'Call one discovered tool: {tool, args}. full=true disables result truncation.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['tool'],
      properties: {
        tool: { type: 'string', maxLength: 128 },
        args: { type: 'object', additionalProperties: true },
        full: { type: 'boolean' },
      },
    },
    timeoutMs: 900_000,
    async handler(args, ctx) {
      const name = String(args.tool);
      const tool = byName.get(name);
      if (!tool) {
        const near = [...byName.keys()].filter((n) => n.includes(name)).slice(0, 8);
        return structuredError('unknown_tool', `Unknown tool: ${name}`, name,
          near.length ? { suggestions: near } : {});
      }
      if (args.args !== undefined && !isRecord(args.args)) {
        return structuredError('invalid_arguments', 'args must be an object.', name);
      }
      if (args.full !== undefined && typeof args.full !== 'boolean') {
        return structuredError('invalid_arguments', 'full must be a boolean when given.', name);
      }
      const outcome = await dispatch(tool, (args.args as JsonObject) ?? {}, ctx);
      if (!outcome.ok) return structuredError(outcome.code, outcome.message, name);
      return shapeResult(outcome.result, args.full === true);
    },
  };

  const batch: McpToolDefinition = {
    name: 'veltris.batch',
    description: 'Transactional batch of {tool,args} ops: all commit or roll back. File/session ops excluded.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['ops'],
      properties: {
        ops: {
          type: 'array', minItems: 1, maxItems: 64,
          items: {
            // Shape validated by the handler (structured recovery), not
            // the protocol schema, so malformed ops report per-index.
            type: 'object',
            properties: {
              tool: { type: 'string', maxLength: 128 },
              args: { type: 'object', additionalProperties: true },
            },
          },
        },
        dry_run: { type: 'boolean' },
        full: { type: 'boolean' },
      },
    },
    timeoutMs: 900_000,
    async handler(args, ctx) {
      // Handler-level guards mirror the advertised schema. The protocol
      // layer validates first, but in-process embedders calling the
      // handler directly must get the same structured refusal -- never a
      // TypeError on ops:'x', a 65-op batch, or dry_run:'yes' silently
      // committing writes (independent QA).
      if (!Array.isArray(args.ops) || args.ops.length < 1 || args.ops.length > 64) {
        return structuredError('invalid_arguments',
          'ops must be an array of 1..64 {tool,args} operations.');
      }
      if ((args.dry_run !== undefined && typeof args.dry_run !== 'boolean')
        || (args.full !== undefined && typeof args.full !== 'boolean')) {
        return structuredError('invalid_arguments', 'dry_run and full must be booleans when given.');
      }
      const dryRun = args.dry_run === true;
      const rawOps = args.ops as unknown[];
      // ---- pre-validate everything before running anything ----
      interface Planned { tool: McpToolDefinition; args: JsonObject }
      const planned: Planned[] = [];
      const problems: JsonObject[] = [];
      rawOps.forEach((raw, index) => {
        if (!isRecord(raw) || typeof raw.tool !== 'string' || !raw.tool
          || Object.keys(raw).some((k) => k !== 'tool' && k !== 'args')) {
          problems.push({ index, code: 'malformed_op', message: 'Each op must be {tool: string, args?: object}.' });
          return;
        }
        const tool = byName.get(raw.tool);
        if (!tool) {
          problems.push({ index, tool: raw.tool, code: 'unknown_tool', message: `Unknown tool: ${raw.tool}` });
          return;
        }
        if (raw.args !== undefined && !isRecord(raw.args)) {
          problems.push({ index, tool: raw.tool, code: 'invalid_arguments', message: 'args must be an object.' });
          return;
        }
        const opArgs = { ...((raw.args as JsonObject) ?? {}) };
        const excluded = batchExclusion(tool, opArgs);
        if (excluded) {
          problems.push({ index, tool: raw.tool, code: 'batch_excluded', message: excluded });
          return;
        }
        if (dryRun && isMutating(tool)) {
          if (!('dry_run' in (tool.inputSchema.properties ?? {}))) {
            problems.push({
              index, tool: raw.tool, code: 'dry_run_unsupported',
              message: `${tool.name} has no dry_run preview; a dry-run batch cannot include it.`,
            });
            return;
          }
          opArgs.dry_run = true;
        }
        const schemaProblems = validateAgainstSchema(tool.inputSchema, opArgs);
        if (schemaProblems.length) {
          problems.push({
            index, tool: raw.tool, code: 'invalid_arguments',
            message: `Invalid arguments for ${raw.tool}: ${schemaProblems.join('; ')}`,
          });
          return;
        }
        planned.push({ tool, args: opArgs });
      });
      if (problems.length) {
        const first = problems[0]!;
        return errorResult({
          ok: false, committed: false, phase: 'validate', problems,
          error: {
            code: String(first.code), message: String(first.message),
            recovery: recoveryFor(String(first.code), first.tool as string | undefined),
          },
        });
      }

      const mutating = planned.filter((p) => isMutating(p.tool));
      const before = dryRun ? null : await snapshot(ctx);

      // ---- checkpoint for rollback (mutating, non-dry-run only) ----
      let checkpointVersion: number | undefined;
      if (!dryRun && mutating.length && byName.has('scene_checkpoint')) {
        const label = `compact-batch-${++batchSeq}-${Date.now()}`;
        const made = await dispatch(byName.get('scene_checkpoint')!, { label }, ctx);
        if (made.ok && byName.has('scene_history')) {
          const history = await dispatch(byName.get('scene_history')!, { limit: 40 }, ctx);
          const items = history.ok && isRecord(history.result) && Array.isArray(history.result.items)
            ? history.result.items as JsonObject[] : [];
          const entry = items.find((i) => i.label === label);
          if (entry && typeof entry.version === 'number') checkpointVersion = entry.version;
        }
      }

      // ---- execute sequentially ----
      const results: JsonObject[] = [];
      let committedMutations = 0;
      for (let index = 0; index < planned.length; index++) {
        const { tool, args: opArgs } = planned[index]!;
        const outcome = await dispatch(tool, opArgs, ctx);
        if (!outcome.ok) {
          // ---- rollback ----
          // The failing op itself may have mutated the scene before
          // erroring, so it counts as a potential mutation: rolling back
          // only the previously committed ops would leave its residue.
          const failingMayMutate = !dryRun && isMutating(tool);
          const potentialMutations = committedMutations + (failingMayMutate ? 1 : 0);
          let rolledBack = potentialMutations === 0;
          let rollback = potentialMutations === 0 ? 'none-needed' : 'failed';
          // Rollback runs on a fresh signal: the abort/timeout that may
          // have failed the batch must not also block undoing it.
          const rollbackCtx = { ...ctx, signal: new AbortController().signal };
          if (potentialMutations > 0 && checkpointVersion !== undefined && byName.has('scene_rollback')) {
            const restored = await dispatch(
              byName.get('scene_rollback')!, { version: checkpointVersion }, rollbackCtx);
            if (restored.ok) { rolledBack = true; rollback = 'checkpoint'; }
          }
          if (!rolledBack && potentialMutations > 0 && byName.has('scene_undo')) {
            // Undo exactly the mutations that landed. Revision delta (when
            // known) distinguishes a failing op that mutated before
            // erroring from one that failed cleanly; without it, assume
            // the failing mutating op landed (checkpoint is the primary
            // path; this fallback must not under-undo).
            let undoTarget = potentialMutations;
            const mid = await snapshot(ctx);
            if (before?.revision != null && mid?.revision != null) {
              const delta = mid.revision - before.revision;
              if (delta >= 0 && delta < potentialMutations) undoTarget = delta;
            }
            let undone = 0;
            for (let i = 0; i < undoTarget; i++) {
              const undo = await dispatch(byName.get('scene_undo')!, {}, rollbackCtx);
              if (!undo.ok) break;
              undone++;
            }
            if (undone === undoTarget) { rolledBack = true; rollback = 'undo'; }
          }
          const after = await snapshot(ctx);
          // Verify, don't just trust the mechanism: rolled_back is only
          // claimed when the post-rollback scene diffs clean against the
          // pre-batch snapshot. Unverifiable (no snapshot) is reported as
          // rollback_verified:false rather than silently assumed.
          let rollbackVerified = false;
          if (before && after) {
            const d = diff(before, after);
            rollbackVerified = (d.added as string[]).length === 0
              && (d.removed as string[]).length === 0
              && (d.changed as unknown[]).length === 0;
            if (!rollbackVerified) rolledBack = false;
          }
          return errorResult({
            ok: false, committed: false, dry_run: dryRun,
            failed_index: index, failed_tool: tool.name,
            completed: results.map((r) => r.tool),
            rolled_back: rolledBack, rollback, rollback_verified: rollbackVerified,
            ...(before && after ? { scene: { token: after.token, ...diff(before, after) } } : {}),
            error: {
              code: outcome.code, message: outcome.message, tool: tool.name,
              recovery: recoveryFor(outcome.code, tool.name),
            },
          });
        }
        if (!dryRun && isMutating(tool)) committedMutations++;
        const shaped = shapeResult(outcome.result, args.full === true);
        results.push({
          tool: tool.name,
          result: isRecord(shaped) && Array.isArray(shaped.content)
            ? (shaped.structuredContent ?? { note: 'media result; use veltris.call for content blocks' })
            : shaped,
        });
      }

      const after = dryRun ? null : await snapshot(ctx);
      return {
        ok: true, committed: !dryRun, dry_run: dryRun, results,
        ...(before && after
          ? { scene: { token: after.token, revision: after.revision, ...diff(before, after) } }
          : {}),
      } as unknown as JsonObject;
    },
  };

  const scene: McpToolDefinition = {
    name: 'veltris.scene',
    description: 'Compact scene summary; since=<prior token> returns diff only. Objects are [id,kind,parent].',
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: {
        since: { type: 'string', maxLength: 64 },
        limit: { type: 'integer', minimum: 1, maximum: 500 },
      },
    },
    annotations: { readOnlyHint: true },
    async handler(args, ctx) {
      const limit = typeof args.limit === 'number' ? args.limit : 100;
      const current = await snapshot(ctx);
      // A fresh worker reports an empty catalog at revision 0 before any
      // session exists; that is "no scene", not an empty scene.
      if (current && current.rows.size === 0 && (current.revision ?? 0) === 0) {
        try { await ctx.engine.run('session_status'); }
        catch {
          return structuredError('no_scene',
            'No scene is loaded yet. Start one with project.create via veltris.call.', 'project.create');
        }
      }
      if (!current) {
        return structuredError('no_scene',
          'No scene is loaded (or the native worker has no session yet).', 'project.create');
      }
      if (typeof args.since === 'string' && args.since) {
        const prior = snapshots.get(args.since);
        if (prior && prior.token !== current.token) {
          return {
            ok: true, token: current.token, revision: current.revision,
            objects: current.rows.size, diff: diff(prior, current, limit),
          } as unknown as JsonObject;
        }
        if (prior) {
          return {
            ok: true, token: current.token, revision: current.revision,
            objects: current.rows.size, diff: { added: [], removed: [], changed: [] },
            note: 'unchanged since token',
          } as unknown as JsonObject;
        }
        // Unknown/stale token: fall through to a full summary, labelled.
        const full = summary(current, limit);
        return { ...full, note: 'since token unknown or expired; full summary returned' } as JsonObject;
      }
      return summary(current, limit);
    },
  };

  function summary(snap: Snapshot, limit: number): JsonObject {
    const byKind: Record<string, number> = {};
    const objects: unknown[] = [];
    for (const row of snap.rows.values()) {
      byKind[String(row.kind)] = (byKind[String(row.kind)] ?? 0) + 1;
      if (objects.length < limit) objects.push([row.id, row.kind, row.parent_id]);
    }
    return {
      ok: true, token: snap.token, revision: snap.revision,
      objects_total: snap.rows.size, by_kind: byKind, objects,
      ...(snap.rows.size > limit ? { truncated: true, limit } : {}),
    } as unknown as JsonObject;
  }

  return [discover, call, batch, scene];
}
