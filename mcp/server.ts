/**
 * Veltris Studio MCP server entry point (alpha.3 + alpha.4 geometry).
 *
 *   veltris mcp [--workspace <directory>] [--profile auto|cpu]  (portable)
 *   bun --no-env-file run mcp -- --workspace <directory>        (source)
 *
 * tools/portable-first.ts dispatches `veltris mcp` here and expects a
 * callable `runMcpServer({workspace, profile, ...})` export. This module
 * wires the three tool layers onto ONE shared Engine in one process:
 *   headless/mcp core tools   8   engine/project lifecycle + resources
 *   mcp/scene-tools          71   scene editing (77 registry - 6 duplicates
 *                                 of core tools/protocol, see scene-adapter)
 *   mcp/geometry-tools        5   geometry.diagnose/repair/optimise/lod/collision
 * Total advertised: 84 tools. Stdout is protocol-only; logs go to stderr.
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

export const MCP_TOOL_COUNT = 84;
export { MCP_DEDUPED_SCENE_TOOLS };

const INSTRUCTIONS =
  'Veltris Studio: headless editable 3D. Start with project.create (one session per server process), ' +
  'build with create_* / material_* / camera_* / light_* tools (stable caller-chosen ids, dry_run previews, ' +
  'change summaries), check with render_preview and scene_overview, save with project.save (new name each time, ' +
  'never overwrites), export with export_glb. geometry.diagnose/repair/optimise/lod/collision process broken or ' +
  'delivery meshes from inline data, a saved project, or a workspace GLB and write new files under ' +
  'exports/geometry/. All paths are workspace-relative; outputs never overwrite existing files.';

export interface IntegratedMcpOptions {
  /** Portable dispatch shape (tools/portable-first.ts). */
  workspace?: string;
  profile?: string;
  /** Source CLI shape. */
  workspaceArg?: string;
  bundledDirs?: string[];
  verifyAgainstBundled?: boolean;
  rejectInside?: string;
}

function extraTools(engine: Engine, workspaceRoot: string): McpToolDefinition[] {
  const scene = new SceneTools(workspaceRoot, engine);
  return [...createSceneMcpTools(scene), ...createGeometryTools()];
}

/**
 * Build the integrated app in-process (tests, embedding). Caller owns the
 * Engine when supplied; otherwise one is created for workspaceRoot and
 * close() stops it.
 */
export function createIntegratedMcpServer(options: {
  workspaceRoot: string;
  engine?: Engine;
}): VeltrisMcpApp & { engine: Engine } {
  const engine = options.engine ?? new Engine(options.workspaceRoot);
  const app = createVeltrisMcpServer({
    workspaceRoot: options.workspaceRoot,
    engine,
    extraTools: extraTools(engine, options.workspaceRoot),
    instructions: INSTRUCTIONS,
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
    instructions: INSTRUCTIONS,
    createExtraTools: (engine, workspace) => extraTools(engine, workspace.root),
  });
}

export default runMcpServer;

if (import.meta.main) {
  try {
    const args = parseMcpArgs(process.argv.slice(2));
    if (args.help) {
      console.log(
        'Usage: veltris mcp [--workspace <directory>]\n' +
        'Runs the Veltris Studio MCP server over stdio (84 tools: core, scene, geometry).\n' +
        'The workspace (default: current directory) holds projects/, exports/ and session\n' +
        'journals; tools cannot access anything outside it.');
    } else if (args.version) {
      console.log(JSON.stringify({
        name: VELTRIS_SERVER_INFO.name, version: VELTRIS_SERVER_INFO.version,
        transport: 'stdio', tools: MCP_TOOL_COUNT,
      }));
    } else {
      await runMcpServer({ workspaceArg: args.workspace });
    }
  } catch (error) {
    process.stderr.write(`[veltris-mcp] error: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
