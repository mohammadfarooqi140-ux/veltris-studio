/**
 * Veltris Studio MCP server: public entry point.
 *
 *   const app = createVeltrisMcpServer({workspaceRoot, extraTools});
 *   await serveStdio(app.server);
 *   await app.close();
 *
 * Other agents add tools/resources through extraTools/extraResources (or by
 * registering on app.tools / app.resources before serving). Registration is
 * fail-fast and every advertised tool must really work; see
 * docs/mcp-architecture.md for the contract.
 */
import metadata from '../../package.json' with {type: 'json'};
import {Engine} from '../engine';
import {createCoreResources, createCoreTools, createEngineGateway, type CoreProjectState} from './core-tools';
import {ResourceRegistry, ToolRegistry} from './registry';
import {McpServer} from './server';
import {Workspace} from './workspace';
import type {
  EngineGateway,
  ImplementationInfo,
  McpLimits,
  McpResourceProvider,
  McpToolDefinition,
} from './types';

export * from './types';
export {ToolRegistry, ResourceRegistry, validateAgainstSchema} from './registry';
export {Workspace, MAX_RESOURCE_BYTES} from './workspace';
export {McpServer, type McpServerOptions, type Notify} from './server';
export {serveStdio, type StdioOptions, type StdioStats} from './stdio';
export {
  createCoreTools,
  createCoreResources,
  createEngineGateway,
  CAPABILITIES_URI,
  PROJECT_URI_PREFIX,
  projectResourceUri,
  type CoreProjectState,
} from './core-tools';
export {ensureNativeWorker, nativeWorkerName} from './prepare-workspace';

export interface VeltrisMcpOptions {
  /** Existing directory the server is restricted to. */
  workspaceRoot: string;
  /** Reuse an existing Engine (caller keeps ownership) instead of creating one. */
  engine?: Engine;
  /** Fully custom gateway (tests, embedding); overrides engine. */
  gateway?: EngineGateway;
  extraTools?: McpToolDefinition[];
  /**
   * Transform the full core+extra tool list before registration (compact
   * mode wraps all tools behind a small advertised surface). Default:
   * identity, the full interface is advertised unchanged.
   */
  wrapTools?: (tools: McpToolDefinition[]) => McpToolDefinition[];
  extraResources?: McpResourceProvider[];
  /** Skip the built-in core tools/resources (protocol-only embedding). */
  coreTools?: boolean;
  limits?: Partial<McpLimits>;
  instructions?: string;
  serverInfo?: ImplementationInfo;
  logger?: (level: 'debug' | 'info' | 'warning' | 'error', message: string) => void;
}

export interface VeltrisMcpApp {
  server: McpServer;
  tools: ToolRegistry;
  resources: ResourceRegistry;
  workspace: Workspace;
  gateway: EngineGateway;
  /** Shared project state core tools maintain; extra tools may read it. */
  state: CoreProjectState;
  close(): Promise<void>;
}

export const VELTRIS_SERVER_INFO: ImplementationInfo = {
  name: 'veltris-studio',
  title: 'Veltris Studio',
  version: metadata.version,
};

export function createVeltrisMcpServer(options: VeltrisMcpOptions): VeltrisMcpApp {
  const workspace = new Workspace(options.workspaceRoot);
  const ownedEngine = options.gateway || options.engine ? undefined : new Engine(workspace.root);
  const gateway = options.gateway ?? createEngineGateway(options.engine ?? ownedEngine!);
  const state: CoreProjectState = {mode: 'none'};
  const tools = new ToolRegistry();
  const resources = new ResourceRegistry();
  const allTools: McpToolDefinition[] = [];
  if (options.coreTools !== false) {
    allTools.push(...createCoreTools(state));
    resources.register(createCoreResources());
  }
  if (options.extraTools) allTools.push(...options.extraTools);
  tools.registerAll(options.wrapTools ? options.wrapTools(allTools) : allTools);
  if (options.extraResources) resources.registerAll(options.extraResources);
  const server = new McpServer({
    workspace,
    engine: gateway,
    tools,
    resources,
    serverInfo: options.serverInfo ?? VELTRIS_SERVER_INFO,
    instructions: options.instructions,
    limits: options.limits,
    logger: options.logger,
  });
  return {
    server,
    tools,
    resources,
    workspace,
    gateway,
    state,
    async close() {
      server.close();
      if (ownedEngine) await ownedEngine.closeAndWait();
    },
  };
}
