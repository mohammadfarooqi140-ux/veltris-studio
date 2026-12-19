/**
 * Veltris Studio MCP server entry point (alpha.3 + alpha.4 geometry).
 *
 *   veltris mcp [--workspace <directory>] [--profile auto|cpu]  (portable)
 *   bun --no-env-file run mcp -- --workspace <directory>        (source)
 *
 * Compact 4-tool interface is the DEFAULT (alpha.5 RC ruling);
 * --full / compact:false / VELTRIS_MCP_COMPACT=0 advertises all 101.
 * tools/portable-first.ts dispatches `veltris mcp` here and expects a
 * callable `runMcpServer({workspace, profile, ...})` export. This module
 * wires the three tool layers onto ONE shared Engine in one process:
 *   headless/mcp core tools   8   engine/project lifecycle + resources
 *   mcp/scene-tools          74   scene editing (80 registry - 6 duplicates
 *                                 of core tools/protocol, see scene-adapter)
 *   mcp/geometry-tools        6   geometry.diagnose/repair/optimise/lod/collision/boolean
 *   mcp/semantic-tools        8   semantic.select/align/snap/constraints/thickness/clearance/fill_holes/uv
 *   cad09/cad-tools           5   cad.analyze/export/import/orient/drawing
 * Total advertised: 101 tools. Stdout is protocol-only; logs go to stderr.
 * The workspace is the only tree tools may touch.
 */
import { resolve } from 'node:path';
import { Engine, location } from '../headless/engine';
import {
  createVeltrisMcpServer,
  VELTRIS_SERVER_INFO,
  type McpToolDefinition,
  type VeltrisMcpApp,
} from '../headless/mcp/index';
import { parseMcpArgs, runMcpServer as runCoreServer } from '../headless/mcp/main';
import { SceneTools } from './scene-tools';
import { createSceneMcpTools, MCP_DEDUPED_SCENE_TOOLS } from './scene-adapter';
import { createGeometryTools } from './geometry-tools';
import { createSemanticTools } from './semantic-tools';
import { createCadTools } from '../cad09/cad-tools';
import { COMPACT_INSTRUCTIONS, COMPACT_TOOL_COUNT, createCompactTools } from './compact';

export const MCP_TOOL_COUNT = 101;
/** Advertised tools in compact mode (the default): discover/call/batch/scene. */
export { COMPACT_TOOL_COUNT };
export { MCP_DEDUPED_SCENE_TOOLS };

const INSTRUCTIONS =
  'Veltris Studio: headless editable 3D. Start with project.create (one session per server process), ' +
  'build with create_* / material_* / camera_* / light_* tools (stable caller-chosen ids, dry_run previews, ' +
  'change summaries), check with render_preview and scene_overview, save with project.save (new name each time, ' +
  'never overwrites), export with export_glb. geometry.diagnose/repair/optimise/lod/collision/boolean process broken or ' +
  'delivery meshes from inline data, a saved project, or a workspace GLB and write new files under ' +
  'exports/geometry/. semantic.* tools select/align/snap/constrain named inline objects and analyse ' +
  'thickness/clearance, reconstruct holes and generate projection UVs. ' +
  'cad.analyze/export/import/orient/drawing handle STL/3MF/STEP/SVG print interchange in millimetres, ' +
  'writing exports/cad/. All paths are workspace-relative; outputs never overwrite existing files.';

export interface IntegratedMcpOptions {
  /** Portable dispatch shape (tools/portable-first.ts). */
  workspace?: string;
  profile?: string;
  /** Source CLI shape. */
  workspaceArg?: string;
  /** Compact interface (4 advertised tools over the same 101).
   *  Default TRUE (alpha.5 RC): --full / compact:false /
   *  VELTRIS_MCP_COMPACT=0 advertises the full 101-tool registry
   *  unchanged (superset of the alpha.3 84-tool surface). */
  compact?: boolean;
  bundledDirs?: string[];
  verifyAgainstBundled?: boolean;
  rejectInside?: string;
}

function buildExtraTools(engine: Engine, workspaceRoot: string)
  : { tools: McpToolDefinition[]; scene: SceneTools } {
  const scene = new SceneTools(workspaceRoot, engine);
  return { tools: [...createSceneMcpTools(scene), ...createGeometryTools(), ...createSemanticTools(), ...createCadTools()], scene };
}

/** VELTRIS_MCP_COMPACT accepts 1/true (compact) and 0/false (full).
 *  Anything else throws instead of silently meaning "compact" -- a user
 *  setting =false to get the alpha.3 full surface must not get the
 *  opposite with no signal (independent QA). Unset/empty = default. */
export function parseCompactEnv(value: string | undefined): boolean | undefined {
  if (value === undefined || value === '') return undefined;
  if (value === '1' || value === 'true') return true;
  if (value === '0' || value === 'false') return false;
  throw new Error(
    `VELTRIS_MCP_COMPACT must be 1/true (compact) or 0/false (full), got ${JSON.stringify(value)}.`);
}

function compactEnabled(options: IntegratedMcpOptions): boolean {
  return options.compact ?? parseCompactEnv(process.env.VELTRIS_MCP_COMPACT) ?? true;
}

/**
 * Build the integrated app in-process (tests, embedding). Caller owns the
 * Engine when supplied; otherwise one is created for workspaceRoot and
 * close() stops it.
 */
export function createIntegratedMcpServer(options: {
  workspaceRoot: string;
  engine?: Engine;
  compact?: boolean;
}): VeltrisMcpApp & { engine: Engine } {
  const compact = compactEnabled(options);
  const engine = options.engine ?? new Engine(options.workspaceRoot);
  const extra = buildExtraTools(engine, options.workspaceRoot);
  const app = createVeltrisMcpServer({
    workspaceRoot: options.workspaceRoot,
    engine,
    extraTools: extra.tools,
    ...(compact
      ? { wrapTools: (tools: McpToolDefinition[]) => createCompactTools(tools, { scene: extra.scene }) }
      : {}),
    instructions: compact ? COMPACT_INSTRUCTIONS : INSTRUCTIONS,
  });
  const close = app.close.bind(app);
  return {
    ...app,
    engine,
    async close() {
      await close();
      if (!options.engine) await engine.closeAndWait();
    },
  };
}

/** Serve MCP over stdio until stdin closes. Portable + source entry. */
export async function runMcpServer(options: IntegratedMcpOptions = {}): Promise<void> {
  const workspaceArg = options.workspace ?? options.workspaceArg;
  // Set by createExtraTools below, read by wrapTools (compact snapshots).
  let sceneTools: SceneTools | undefined;
  const installRoot = resolve(import.meta.dir, '..');
  await runCoreServer({
    workspaceArg,
    bundledDirs: options.bundledDirs ?? [installRoot, location],
    // Portable dispatch passes verify/reject explicitly; a bare
    // {workspace, profile} call is the portable shape, so default to the
    // strict portable checks there and stay permissive for source runs.
    verifyAgainstBundled: options.verifyAgainstBundled ?? options.profile !== undefined,
    rejectInside: options.rejectInside
      ?? (options.profile !== undefined ? installRoot : undefined),
    instructions: compactEnabled(options) ? COMPACT_INSTRUCTIONS : INSTRUCTIONS,
    ...(compactEnabled(options)
      ? { wrapTools: (tools: McpToolDefinition[]) => createCompactTools(tools, { scene: sceneTools }) }
      : {}),
    createExtraTools: (engine, workspace) => {
      const extra = buildExtraTools(engine, workspace.root);
      sceneTools = extra.scene;
      return extra.tools;
    },
  });
}

export default runMcpServer;

if (import.meta.main) {
  try {
    const args = parseMcpArgs(process.argv.slice(2));
    if (args.help) {
      console.log(
        'Usage: veltris mcp [--workspace <directory>] [--compact | --full]\n' +
        'Runs the Veltris Studio MCP server over stdio. Default: compact 4-tool interface\n' +
        '(discover/call/batch/scene) over the same 101 tools (core, scene, geometry, semantic, cad)\n' +
        'for a 485-token (o200k) initial schema; --full advertises all 101 tools directly.\n' +
        'The workspace (default: current directory) holds projects/, exports/ and session\n' +
        'journals; tools cannot access anything outside it.');
    } else if (args.version) {
      console.log(JSON.stringify({
        name: VELTRIS_SERVER_INFO.name, version: VELTRIS_SERVER_INFO.version,
        transport: 'stdio',
        tools: compactEnabled({ compact: args.compact }) ? COMPACT_TOOL_COUNT : MCP_TOOL_COUNT,
        mode: compactEnabled({ compact: args.compact }) ? 'compact' : 'full',
      }));
    } else {
      await runMcpServer({ workspaceArg: args.workspace, compact: args.compact });
    }
  } catch (error) {
    process.stderr.write(`[veltris-mcp] error: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
