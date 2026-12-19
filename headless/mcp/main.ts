/**
 * Source-checkout MCP entry point.
 *
 *   bun --no-env-file --no-install headless/mcp/main.ts [--workspace <dir>]
 *
 * Speaks MCP over stdio (newline-delimited JSON-RPC). Stdout is protocol
 * only; diagnostics go to stderr. The workspace defaults to the current
 * directory and is the only tree tools may touch. In a portable install,
 * `veltris mcp [--workspace <dir>]` is the same server (tools/portable-first.ts).
 */
import {existsSync, mkdirSync} from 'node:fs';
import {isAbsolute, relative, resolve, sep} from 'node:path';
import {Engine, location} from '../engine';
import {createVeltrisMcpServer, ensureNativeWorker, serveStdio, VELTRIS_SERVER_INFO, Workspace} from './index';
import type {McpToolDefinition} from './types';

const usage = 'Usage: veltris mcp [--workspace <directory>] [--compact | --full]\n' +
  'Runs the Veltris Studio MCP server over stdio. The workspace (default: current directory)\n' +
  'holds projects/, exports/ and session journals; tools cannot access anything outside it.\n' +
  'Compact 4-tool interface (discover/call/batch/scene over the full registry) is the\n' +
  'default; --full advertises every tool directly (alpha.3-compatible surface).';

export function parseMcpArgs(argv: string[]): {workspace?: string; help?: boolean; version?: boolean; compact?: boolean} {
  const out: {workspace?: string; help?: boolean; version?: boolean; compact?: boolean} = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--help' || arg === '-h') out.help = true;
    else if (arg === '--version') out.version = true;
    else if (arg === '--compact' || arg === '--full') {
      const value = arg === '--compact';
      if (out.compact !== undefined && out.compact !== value) {
        throw new Error('--compact and --full are mutually exclusive.');
      }
      out.compact = value;
    }
    else if (arg === '--workspace') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new Error('--workspace requires a directory argument.');
      if (out.workspace) throw new Error('--workspace may be given once.');
      out.workspace = value;
    } else {
      throw new Error(`Unknown argument: ${arg}\n${usage}`);
    }
  }
  return out;
}

/**
 * Resolve/create the workspace, stage the native worker into it when the
 * Engine could not otherwise find one, and serve until stdin closes.
 * `bundledDirs` are trusted install/checkout roots to copy the worker from;
 * `verifyAgainstBundled` is set on the portable route.
 */
export interface RunMcpServerOptions {
  workspaceArg?: string;
  bundledDirs: string[];
  verifyAgainstBundled?: boolean;
  rejectInside?: string;
  /**
   * Extra tools bound to the SAME Engine the core tools use (scene and
   * geometry tools in mcp/server.ts). Called once, before serving.
   */
  createExtraTools?: (engine: Engine, workspace: Workspace) => McpToolDefinition[];
  /** Wrap the full tool list before registration (compact mode). */
  wrapTools?: (tools: McpToolDefinition[]) => McpToolDefinition[];
  instructions?: string;
}

export async function runMcpServer(options: RunMcpServerOptions): Promise<void> {
  const requested = options.workspaceArg ? resolve(options.workspaceArg) : process.cwd();
  const rejectInside = (candidate: string) => {
    if (!options.rejectInside) return;
    const rel = relative(options.rejectInside, candidate);
    if (rel === '' || (!isAbsolute(rel) && rel.split(sep)[0] !== '..')) {
      throw new Error('Choose an MCP workspace outside the installed application, e.g. veltris mcp --workspace <project-directory>.');
    }
  };
  rejectInside(requested); // before creating anything
  if (options.workspaceArg && !existsSync(requested)) mkdirSync(requested, {recursive: true});
  const workspace = new Workspace(requested);
  rejectInside(workspace.root); // canonical path, in case of symlinked parents
  ensureNativeWorker(workspace, options.bundledDirs, {verifyAgainstBundled: options.verifyAgainstBundled});
  const engine = new Engine(workspace.root);
  let app;
  try {
    app = createVeltrisMcpServer({
      workspaceRoot: workspace.root,
      engine,
      extraTools: options.createExtraTools?.(engine, workspace),
      wrapTools: options.wrapTools,
      instructions: options.instructions,
    });
  } catch (error) {
    await engine.closeAndWait();
    throw error;
  }
  // Serve immediately: initialize/tools/list must not wait on spawning the
  // native worker. The version check runs concurrently and logs; a broken
  // worker still surfaces as an error on the first tool call that needs it
  // (ensureNativeWorker above already proved a worker file exists).
  // Trade-off: a broken install fails at first call, not at startup.
  process.stderr.write(
    `[veltris-mcp] Veltris Studio ${VELTRIS_SERVER_INFO.version} MCP server ready ` +
    `(${app.tools.size} tools, workspace restricted).\n`);
  void app.gateway.run('version')
    .then((version) => {
      const release = (version as {release?: unknown}).release;
      if (release) process.stderr.write(`[veltris-mcp] native worker release ${String(release)}.\n`);
    })
    .catch((error) => {
      process.stderr.write(
        `[veltris-mcp] warning: native worker version check failed: ` +
        `${error instanceof Error ? error.message : String(error)}\n`);
    });
  const onSignal = (signal: NodeJS.Signals) => {
    process.stderr.write(`[veltris-mcp] ${signal} received; shutting down.\n`);
    app.server.close();
    void app.close()
      .then(() => engine.closeAndWait())
      .finally(() => process.exit(signal === 'SIGINT' ? 130 : 143));
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
  try {
    await serveStdio(app.server);
  } finally {
    process.removeListener('SIGINT', onSignal);
    process.removeListener('SIGTERM', onSignal);
    await app.close();
    await engine.closeAndWait();
  }
}

if (import.meta.main) {
  try {
    const args = parseMcpArgs(process.argv.slice(2));
    if (args.help) {
      console.log(usage);
    } else if (args.version) {
      console.log(JSON.stringify({name: VELTRIS_SERVER_INFO.name, version: VELTRIS_SERVER_INFO.version, transport: 'stdio'}));
    } else {
      // The integrated server (core + scene + geometry tools) lives in
      // mcp/server.ts; this module is the protocol/core layer it builds on.
      // Dynamic import avoids a static cycle (mcp/server.ts imports the
      // runner above).
      const integrated = await import('../../mcp/server');
      await integrated.runMcpServer({workspaceArg: args.workspace, bundledDirs: [location], compact: args.compact});
    }
  } catch (error) {
    process.stderr.write(`[veltris-mcp] error: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
