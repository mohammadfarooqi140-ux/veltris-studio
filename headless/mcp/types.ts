/**
 * Veltris Studio MCP (Model Context Protocol) wire types and the public
 * tool/resource registration contract.
 *
 * Zero runtime dependencies by design: the portable package already ships a
 * Bun runtime plus the native core, and the official TypeScript SDK
 * (@modelcontextprotocol/sdk v1, MIT; v2 packages Apache-2.0 since 2.3.0)
 * pulls 17 direct / ~97 resolved dependencies for transports (HTTP, OAuth,
 * Express/Hono adapters) this stdio-only server must never expose. The
 * protocol surface used here is small, stable and fully covered by the
 * protocol tests in mcp.test.ts. See docs/mcp-architecture.md.
 *
 * Dual-era support:
 *  - Modern 2026-07-28: stateless. No initialize handshake; every request
 *    carries params._meta["io.modelcontextprotocol/protocolVersion"] and
 *    ["io.modelcontextprotocol/clientCapabilities"]; server/discover lists
 *    supported versions, capabilities and identity.
 *  - Legacy handshake revisions 2025-11-25 / 2025-06-18 / 2025-03-26 /
 *    2024-11-05: initialize -> notifications/initialized -> operation.
 */
import type {Workspace} from './workspace';

export const MODERN_PROTOCOL_VERSION = '2026-07-28';
export const LEGACY_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'] as const;
export const SUPPORTED_PROTOCOL_VERSIONS: readonly string[] = [MODERN_PROTOCOL_VERSION, ...LEGACY_PROTOCOL_VERSIONS];
/** Latest handshake revision; counter-offered when initialize asks for anything else. */
export const LATEST_LEGACY_PROTOCOL_VERSION = LEGACY_PROTOCOL_VERSIONS[0];

export const META_PROTOCOL_VERSION = 'io.modelcontextprotocol/protocolVersion';
export const META_CLIENT_CAPABILITIES = 'io.modelcontextprotocol/clientCapabilities';
export const META_CLIENT_INFO = 'io.modelcontextprotocol/clientInfo';
export const META_SERVER_INFO = 'io.modelcontextprotocol/serverInfo';

/** JSON-RPC 2.0 + MCP error codes actually emitted by this server. */
export const ErrorCode = {
  ParseError: -32700,
  InvalidRequest: -32600,
  MethodNotFound: -32601,
  InvalidParams: -32602,
  InternalError: -32603,
  /** Legacy (<=2025-11-25) resources/read miss. Modern uses InvalidParams. */
  ResourceNotFound: -32002,
  /** Modern: request needs a client capability that was not declared. */
  MissingRequiredClientCapability: -32021,
  /** Modern: per-request protocol version is not supported. */
  UnsupportedProtocolVersion: -32022,
} as const;

export type JsonRpcId = string | number;
export type JsonObject = Record<string, unknown>;

export interface ImplementationInfo {
  name: string;
  title?: string;
  version: string;
}

export interface ServerCapabilities {
  tools: {listChanged: boolean};
  resources: {subscribe: boolean; listChanged: boolean};
  experimental?: Record<string, JsonObject>;
}

/** A protocol-level failure: answered as a JSON-RPC error object. */
export class McpProtocolError extends Error {
  constructor(readonly code: number, message: string, readonly data?: unknown) {
    super(message);
    this.name = 'McpProtocolError';
  }
}

/**
 * A tool-execution failure: answered inside a normal tools/call result with
 * isError:true so the calling model can read `code`/`message` and correct
 * itself. Handlers throw this (or any Error, which is wrapped as
 * code "tool_error"); they never throw McpProtocolError for bad input values.
 */
export class McpToolError extends Error {
  constructor(readonly code: string, message: string, readonly data?: unknown) {
    super(message);
    this.name = 'McpToolError';
  }
}

export type ContentBlock =
  | {type: 'text'; text: string}
  | {type: 'image'; data: string; mimeType: string}
  | {type: 'audio'; data: string; mimeType: string}
  | {type: 'resource_link'; uri: string; name: string; title?: string; description?: string; mimeType?: string}
  | {type: 'resource'; resource: ResourceContents};

export interface ResourceContents {
  uri: string;
  mimeType?: string;
  text?: string;
  blob?: string;
}

export interface ToolResult {
  content: ContentBlock[];
  structuredContent?: JsonObject;
  isError?: boolean;
}

/**
 * What a tool handler may return:
 *  - a plain JSON object -> becomes structuredContent plus a JSON text block;
 *  - a full ToolResult (content blocks, e.g. a rendered PNG image block).
 */
export type ToolHandlerResult = JsonObject | ToolResult;

export interface ProgressUpdate {
  progress: number;
  total?: number;
  message?: string;
}

/**
 * The narrow engine surface tools may use. Implementations serialize calls;
 * a failed engine operation throws McpToolError carrying the engine's own
 * error code (e.g. "revision_conflict", "exists", "invalid_path").
 */
export interface EngineGateway {
  run(op: string, args?: JsonObject, expectedRevision?: number): Promise<unknown>;
  /** Current scene revision, read fresh from the native worker. */
  revision(): Promise<number>;
}

export interface McpToolContext {
  /** Workspace-restricted file access. Never build paths by hand. */
  workspace: Workspace;
  engine: EngineGateway;
  /** Aborted on notifications/cancelled, tool timeout, or server shutdown. */
  signal: AbortSignal;
  requestId: JsonRpcId;
  protocolVersion: string;
  clientCapabilities: JsonObject;
  /** Emit notifications/progress. No-op when the client sent no progressToken. */
  progress(update: ProgressUpdate): void;
  /** Log to stderr only. Stdout carries protocol messages exclusively. */
  log(level: 'debug' | 'info' | 'warning' | 'error', message: string): void;
}

export interface ToolAnnotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

/** Minimal JSON Schema (2020-12 subset) accepted for tool input/output. */
export interface JsonSchema {
  type?: 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean' | 'null';
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean;
  items?: JsonSchema;
  enum?: unknown[];
  const?: unknown;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
  default?: unknown;
}

export interface McpToolDefinition {
  /** 1-128 chars of [A-Za-z0-9_.-]; namespaced like "project.create". */
  name: string;
  title?: string;
  description: string;
  inputSchema: JsonSchema;
  /** When set, handlers must return structuredContent conforming to it. */
  outputSchema?: JsonSchema;
  annotations?: ToolAnnotations;
  /** Per-tool execution ceiling; clamped to the server maximum. */
  timeoutMs?: number;
  handler(args: JsonObject, ctx: McpToolContext): Promise<ToolHandlerResult> | ToolHandlerResult;
}

export interface ResourceDescriptor {
  uri: string;
  name: string;
  title?: string;
  description?: string;
  mimeType?: string;
  size?: number;
}

export interface ResourceTemplateDescriptor {
  uriTemplate: string;
  name: string;
  title?: string;
  description?: string;
  mimeType?: string;
}

/**
 * A pluggable resource source. `read` returns null for URIs it does not own
 * so several providers can be chained; the server answers the era-correct
 * not-found error when every provider declines.
 */
export interface McpResourceProvider {
  list(ctx: McpToolContext): Promise<ResourceDescriptor[]> | ResourceDescriptor[];
  templates?(): ResourceTemplateDescriptor[];
  read(uri: string, ctx: McpToolContext): Promise<ResourceContents[] | null> | ResourceContents[] | null;
}

export interface McpLimits {
  /** Largest single newline-delimited message accepted on stdin. */
  maxMessageBytes: number;
  /** Largest single response written to stdout; bigger results are refused. */
  maxResponseBytes: number;
  /** Default per-tool timeout when the tool declares none. */
  defaultToolTimeoutMs: number;
  /** Hard ceiling for any tool timeout. */
  maxToolTimeoutMs: number;
  /** tools/call requests allowed to wait behind the running one. */
  maxQueuedToolCalls: number;
  /** After cancel/timeout, how long a signal-ignoring handler may hold the tool queue. */
  cancelGraceMs: number;
}

export const DEFAULT_LIMITS: McpLimits = {
  maxMessageBytes: 8 * 1024 * 1024,
  maxResponseBytes: 16 * 1024 * 1024,
  defaultToolTimeoutMs: 300_000,
  maxToolTimeoutMs: 1_800_000,
  maxQueuedToolCalls: 16,
  cancelGraceMs: 30_000,
};

export function isRecord(value: unknown): value is JsonObject {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
