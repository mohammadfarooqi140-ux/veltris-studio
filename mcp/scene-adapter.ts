/**
 * Adapter: Agent 2 scene tools (mcp/scene-tools.ts, 77-tool registry) onto
 * the Agent 1 MCP server contract (headless/mcp, extraTools).
 *
 * One Engine is shared by the core tools, the scene tools and the geometry
 * tools: the caller constructs SceneTools with the same Engine instance the
 * MCP server owns, so a session started with project.create is the session
 * create_box edits, and project.save saves exactly that scene.
 *
 * Dedupe (MCP surface only; the SceneTools registry keeps all 77 for direct
 * library use): tools that exactly duplicate a core tool or the protocol
 * itself are not advertised over MCP, because two names for one operation
 * desynchronise the core project state (mode/session) the server reports.
 *   list_tools    -> tools/list (protocol)
 *   scene_create  -> project.create
 *   scene_save    -> project.save
 *   scene_validate-> project.validate
 *   scene_stats   -> project.inspect (returns the same stats payload)
 *   render_stats  -> project.inspect (same stats payload)
 * 77 - 6 = 71 scene tools are advertised. See docs/mcp.md for the count.
 */
import {
  McpToolError,
  type JsonObject,
  type JsonSchema,
  type McpToolDefinition,
} from '../headless/mcp/types';
import type { SceneTools, ToolDef } from './scene-tools';

export const MCP_DEDUPED_SCENE_TOOLS: Readonly<Record<string, string>> = {
  list_tools: 'tools/list',
  scene_create: 'project.create',
  scene_save: 'project.save',
  scene_validate: 'project.validate',
  scene_stats: 'project.inspect',
  render_stats: 'project.inspect',
};

/** Scene tools that write new workspace files without mutating the scene. */
const FILE_WRITING_TOOLS = new Set([
  'render_preview', 'render_final', 'inspect_views', 'animation_preview',
  'export_glb', 'export_exchange',
]);

/** Scene tools whose native work can legitimately run for minutes. */
const LONG_TOOLS = new Set([
  'render_final', 'inspect_views', 'export_exchange', 'import_glb',
  'material_craft', 'animation_preview',
]);

function adaptSchema(tool: ToolDef): JsonSchema {
  const properties: Record<string, JsonSchema> = {};
  for (const [key, prop] of Object.entries(tool.inputSchema.properties)) {
    properties[key] = {
      // type omitted for union/nullable inputs (scale, parent_id,
      // material_id): the schema subset has no anyOf, so the handler
      // validates those itself (QA B).
      ...(prop.type ? { type: prop.type as JsonSchema['type'] } : {}),
      ...(prop.description ? { description: prop.description } : {}),
      ...(prop.enum ? { enum: prop.enum } : {}),
      ...(prop.items ? { items: { type: prop.items.type as JsonSchema['type'] } } : {}),
      ...(prop.minItems !== undefined ? { minItems: prop.minItems } : {}),
      ...(prop.maxItems !== undefined ? { maxItems: prop.maxItems } : {}),
      ...(prop.minimum !== undefined ? { minimum: prop.minimum } : {}),
      ...(prop.maximum !== undefined ? { maximum: prop.maximum } : {}),
      ...(prop.minLength !== undefined ? { minLength: prop.minLength } : {}),
      ...(prop.maxLength !== undefined ? { maxLength: prop.maxLength } : {}),
      ...(prop.pattern ? { pattern: prop.pattern } : {}),
    };
  }
  return {
    type: 'object',
    additionalProperties: false,
    required: [...(tool.inputSchema.required ?? [])],
    properties,
  };
}

/**
 * Results must never leak absolute host paths: native receipts sometimes
 * carry them. Workspace paths become workspace-relative; any other absolute
 * path is reduced to its basename.
 */
export function relativizePaths(value: unknown, workspaceRoot: string): unknown {
  if (typeof value === 'string') {
    const root = workspaceRoot.replace(/\\/g, '/');
    const normalized = value.replace(/\\/g, '/');
    if (normalized === root) return '.';
    if (normalized.startsWith(root + '/')) return normalized.slice(root.length + 1);
    if (/^([a-zA-Z]:)?\//.test(normalized) && normalized.includes('/')) {
      return normalized.split('/').filter(Boolean).pop() ?? normalized;
    }
    return value;
  }
  if (Array.isArray(value)) return value.map((item) => relativizePaths(item, workspaceRoot));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .map(([key, item]) => [key, relativizePaths(item, workspaceRoot)]),
    );
  }
  return value;
}

function asJsonObject(value: unknown, tool: string): JsonObject {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as JsonObject;
  }
  return { tool, result: value ?? null };
}

/** Wrap every non-duplicated scene tool as an MCP tool definition. */
export function createSceneMcpTools(scene: SceneTools): McpToolDefinition[] {
  return scene.tools
    .filter((tool) => !(tool.name in MCP_DEDUPED_SCENE_TOOLS))
    .map((tool) => ({
      name: tool.name,
      title: tool.name.replace(/_/g, ' '),
      description: `[${tool.category}] ${tool.description}`,
      inputSchema: adaptSchema(tool),
      annotations: {
        // File-writing tools are not read-only even though they do not
        // mutate the scene: hosts may auto-approve readOnlyHint tools, and
        // a render/export writes new files (and fails if they exist, so it
        // is not idempotent either) (QA B).
        readOnlyHint: !tool.mutating && !FILE_WRITING_TOOLS.has(tool.name),
        destructiveHint: tool.name === 'delete_object' || tool.name === 'animation_clear'
          || tool.name === 'scene_rollback',
        idempotentHint: !tool.mutating && !FILE_WRITING_TOOLS.has(tool.name),
        openWorldHint: false,
      },
      ...(LONG_TOOLS.has(tool.name) ? { timeoutMs: 900_000 } : {}),
      async handler(args, ctx) {
        if (ctx.signal.aborted) throw new McpToolError('cancelled', `${tool.name} cancelled before it started.`);
        // The core tools may have created/opened/saved the scene since the
        // last scene tool ran; pin scene edits to the live revision, never
        // a stale one remembered by this layer.
        try {
          scene.revision = await ctx.engine.revision();
        } catch {
          // No scene loaded yet (or worker still starting): let the tool
          // itself produce the honest engine error.
          scene.revision = null;
        }
        let result: unknown;
        try {
          result = await scene.call(tool.name, args as Record<string, unknown>);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          const code = /^[a-z_]+: ([a-z_]+)\b/.exec(message)?.[1]
            ?? (/working_copy_required|session_active|revision_conflict|revision_required/.exec(message)?.[0])
            ?? 'scene_tool_error';
          throw new McpToolError(code, relativizePaths(message, ctx.workspace.root) as string, { tool: tool.name });
        }
        const clean = relativizePaths(result, ctx.workspace.root);
        // Render tools: attach the PNG as an image block when the native
        // receipt names a workspace file, so vision-capable hosts can see it.
        if ((tool.name === 'render_preview' || tool.name === 'animation_preview')
          && clean && typeof clean === 'object') {
          const record = clean as Record<string, unknown>;
          const file = [record.file, record.path, record.png, record.image]
            .find((v): v is string => typeof v === 'string' && v.toLowerCase().endsWith('.png'));
          if (file) {
            try {
              const bytes = ctx.workspace.readFile(file, 16 * 1024 * 1024);
              return {
                content: [
                  { type: 'text' as const, text: JSON.stringify(clean, null, 2) },
                  { type: 'image' as const, data: bytes.toString('base64'), mimeType: 'image/png' },
                ],
                structuredContent: asJsonObject(clean, tool.name),
              };
            } catch {
              // Receipt stands on its own if the file cannot be attached.
            }
          }
        }
        return asJsonObject(clean, tool.name);
      },
    }));
}
