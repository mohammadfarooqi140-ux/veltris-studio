/**
 * Dual-era MCP protocol dispatch (transport-agnostic).
 *
 * Modern 2026-07-28 requests are stateless and self-describing via
 * params._meta; legacy revisions (2025-11-25 and earlier) use the
 * initialize handshake. One connection speaks one era: the first
 * server/discover / modern _meta request locks modern, initialize locks
 * legacy, and mixing eras is an Invalid Request error.
 *
 * Concurrency: requests dispatch concurrently so notifications/cancelled
 * and ping are never stuck behind a long tool call, but tools/call
 * executions are serialized through a FIFO queue because tools share one
 * engine scene and revision counter. A cancelled request gets no response,
 * per spec. Logs go to stderr only; stdout is protocol-only (stdio.ts).
 */
import {ResourceRegistry, ToolRegistry, validateAgainstSchema} from './registry';
import type {Workspace} from './workspace';
import {
  DEFAULT_LIMITS,
  ErrorCode,
  isRecord,
  LATEST_LEGACY_PROTOCOL_VERSION,
  LEGACY_PROTOCOL_VERSIONS,
  McpProtocolError,
  McpToolError,
  META_CLIENT_CAPABILITIES,
  META_CLIENT_INFO,
  META_PROTOCOL_VERSION,
  META_SERVER_INFO,
  MODERN_PROTOCOL_VERSION,
  SUPPORTED_PROTOCOL_VERSIONS,
  type ContentBlock,
  type EngineGateway,
  type ImplementationInfo,
  type JsonObject,
  type JsonRpcId,
  type McpLimits,
  type McpToolContext,
  type McpToolDefinition,
  type ProgressUpdate,
  type ServerCapabilities,
  type ToolResult,
} from './types';

export interface McpServerOptions {
  workspace: Workspace;
  engine: EngineGateway;
  tools: ToolRegistry;
  resources: ResourceRegistry;
  serverInfo: ImplementationInfo;
  instructions?: string;
  limits?: Partial<McpLimits>;
  logger?: (level: 'debug' | 'info' | 'warning' | 'error', message: string) => void;
}

export type Notify = (message: JsonObject) => void;

const DEFAULT_INSTRUCTIONS =
  'Veltris Studio headless 3D engine. Start with engine.capabilities. ' +
  'project.create starts a durable authoring session (one per server process); ' +
  'project.open loads a saved project read-only; project.save writes a new file and never overwrites. ' +
  'All file access is restricted to the server workspace; project names are basenames, never paths.';

const PAGE_SIZE = 50;

interface InFlight {
  controller: AbortController;
  cancelled: boolean;
}

function idKey(id: JsonRpcId): string {
  return typeof id + ':' + String(id);
}

function encodeCursor(offset: number): string {
  return Buffer.from(String(offset), 'utf8').toString('base64url');
}

function decodeCursor(cursor: unknown, total: number): number {
  if (cursor === undefined) return 0;
  if (typeof cursor !== 'string' || !cursor || cursor.length > 64) {
    throw new McpProtocolError(ErrorCode.InvalidParams, 'Invalid pagination cursor.');
  }
  const decoded = Buffer.from(cursor, 'base64url').toString('utf8');
  if (!/^\d+$/.test(decoded)) throw new McpProtocolError(ErrorCode.InvalidParams, 'Invalid pagination cursor.');
  const offset = Number(decoded);
  if (!Number.isSafeInteger(offset) || offset > total) {
    throw new McpProtocolError(ErrorCode.InvalidParams, 'Pagination cursor is out of range.');
  }
  return offset;
}

/** Index into SUPPORTED_PROTOCOL_VERSIONS; lower is newer. */
function versionRank(version: string): number {
  const rank = SUPPORTED_PROTOCOL_VERSIONS.indexOf(version);
  return rank === -1 ? SUPPORTED_PROTOCOL_VERSIONS.length : rank;
}

export class McpServer {
  private readonly limits: McpLimits;
  private readonly logger: NonNullable<McpServerOptions['logger']>;
  private era: 'undecided' | 'legacy' | 'modern' = 'undecided';
  private legacyVersion: string | undefined;
  private legacyInitialized = false;
  private clientInfo: ImplementationInfo | undefined;
  private inFlight = new Map<string, InFlight>();
  private toolQueue: Promise<void> = Promise.resolve();
  private queuedToolCalls = 0;
  private closed = false;

  constructor(private readonly options: McpServerOptions) {
    this.limits = {...DEFAULT_LIMITS, ...options.limits};
    this.logger = options.logger ?? ((level, message) => {
      process.stderr.write(`[veltris-mcp] ${level}: ${String(message).slice(0, 2000)}\n`);
    });
  }

  get capabilities(): ServerCapabilities {
    return {
      tools: {listChanged: false},
      resources: {subscribe: false, listChanged: false},
    };
  }

  /** Negotiated legacy version, modern version once locked, else undefined. */
  get protocolVersion(): string | undefined {
    return this.era === 'modern' ? MODERN_PROTOCOL_VERSION : this.legacyVersion;
  }

  close(): void {
    this.closed = true;
    for (const flight of this.inFlight.values()) flight.controller.abort(new Error('MCP server shutting down'));
  }

  /**
   * Handle one parsed JSON-RPC message. Returns the response object to
   * write, or null for notifications and cancelled requests.
   */
  async handle(message: unknown, notify: Notify): Promise<JsonObject | null> {
    if (Array.isArray(message)) {
      return this.errorResponse(null, ErrorCode.InvalidRequest, 'JSON-RPC batches are not supported by MCP.');
    }
    if (!isRecord(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string' || !message.method) {
      const id = isRecord(message) && this.validId(message.id) ? message.id : null;
      return this.errorResponse(id, ErrorCode.InvalidRequest, 'Expected a JSON-RPC 2.0 request or notification object.');
    }
    const method = message.method;
    if (!('id' in message) || message.id === undefined) {
      this.handleNotification(method, isRecord(message.params) ? message.params : {});
      return null;
    }
    if (!this.validId(message.id)) {
      return this.errorResponse(null, ErrorCode.InvalidRequest, 'Request id must be a string or integer.');
    }
    const id = message.id;
    if (message.params !== undefined && !isRecord(message.params)) {
      return this.errorResponse(id, ErrorCode.InvalidParams, 'Request params must be an object.');
    }
    const params = (message.params ?? {}) as JsonObject;
    const flight: InFlight = {controller: new AbortController(), cancelled: false};
    this.inFlight.set(idKey(id), flight);
    try {
      const result = await this.dispatch(id, method, params, flight, notify);
      if (flight.cancelled) return null;
      if (result === null) return null;
      const response = {jsonrpc: '2.0', id, result};
      if (Buffer.byteLength(JSON.stringify(response)) > this.limits.maxResponseBytes) {
        if (method === 'tools/call') {
          return {jsonrpc: '2.0', id, result: this.toolErrorResult(new McpToolError(
            'result_limit', `Tool result exceeds the ${this.limits.maxResponseBytes}-byte response limit. Page or narrow the request.`))};
        }
        return this.errorResponse(id, ErrorCode.InternalError, 'Response exceeds the server size limit.', {code: 'result_limit'});
      }
      return response;
    } catch (error) {
      if (flight.cancelled) return null;
      if (error instanceof McpProtocolError) {
        return this.errorResponse(id, error.code, error.message, error.data);
      }
      this.logger('error', `${method} failed: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
      return this.errorResponse(id, ErrorCode.InternalError, 'Internal server error.', {code: 'internal_error'});
    } finally {
      this.inFlight.delete(idKey(id));
    }
  }

  private validId(id: unknown): id is JsonRpcId {
    return typeof id === 'string' && id.length > 0 && id.length <= 256 ||
      typeof id === 'number' && Number.isSafeInteger(id);
  }

  private errorResponse(id: JsonRpcId | null, code: number, message: string, data?: unknown): JsonObject {
    return {jsonrpc: '2.0', id, error: {code, message, ...(data !== undefined ? {data} : {})}};
  }

  private handleNotification(method: string, params: JsonObject): void {
    switch (method) {
      case 'notifications/initialized':
        if (this.era === 'legacy') this.legacyInitialized = true;
        break;
      case 'notifications/cancelled': {
        const requestId = params.requestId;
        if (!this.validId(requestId)) break;
        const flight = this.inFlight.get(idKey(requestId));
        if (flight) {
          flight.cancelled = true;
          flight.controller.abort(new Error(
            typeof params.reason === 'string' ? `Cancelled by client: ${params.reason.slice(0, 500)}` : 'Cancelled by client'));
          this.logger('info', `Request ${String(requestId)} cancelled by client.`);
        }
        break;
      }
      default:
        this.logger('debug', `Ignoring notification ${method}.`);
    }
  }

  /** Resolve era/version for a request, enforcing handshake rules. */
  private negotiate(method: string, params: JsonObject): {version: string; modern: boolean; clientCapabilities: JsonObject} {
    const meta = isRecord(params._meta) ? params._meta : undefined;
    const metaVersion = meta?.[META_PROTOCOL_VERSION];
    if (method === 'server/discover' || metaVersion !== undefined) {
      if (this.era === 'legacy') {
        throw new McpProtocolError(ErrorCode.InvalidRequest,
          'This connection already negotiated a legacy handshake revision; modern per-request metadata cannot be mixed in.');
      }
      if (!meta || typeof metaVersion !== 'string' || !isRecord(meta[META_CLIENT_CAPABILITIES])) {
        throw new McpProtocolError(ErrorCode.InvalidParams,
          `Modern MCP requests must carry params._meta["${META_PROTOCOL_VERSION}"] and params._meta["${META_CLIENT_CAPABILITIES}"].`);
      }
      if (metaVersion !== MODERN_PROTOCOL_VERSION) {
        throw new McpProtocolError(ErrorCode.UnsupportedProtocolVersion,
          `Unsupported protocol version: ${metaVersion}`,
          {supported: [...SUPPORTED_PROTOCOL_VERSIONS], requested: metaVersion});
      }
      this.era = 'modern';
      const info = meta[META_CLIENT_INFO];
      if (isRecord(info) && typeof info.name === 'string' && typeof info.version === 'string') {
        this.clientInfo = {name: info.name, version: info.version};
      }
      return {version: MODERN_PROTOCOL_VERSION, modern: true, clientCapabilities: meta[META_CLIENT_CAPABILITIES] as JsonObject};
    }
    if (method === 'initialize') {
      return {version: LATEST_LEGACY_PROTOCOL_VERSION, modern: false, clientCapabilities: {}};
    }
    if (this.era === 'modern') {
      throw new McpProtocolError(ErrorCode.InvalidParams,
        `Modern MCP requests must carry params._meta["${META_PROTOCOL_VERSION}"] and params._meta["${META_CLIENT_CAPABILITIES}"].`);
    }
    if (this.era !== 'legacy' && method !== 'ping') {
      throw new McpProtocolError(ErrorCode.InvalidRequest,
        'Send initialize (legacy revisions) or a modern request with params._meta before other requests.');
    }
    return {
      version: this.legacyVersion ?? LATEST_LEGACY_PROTOCOL_VERSION,
      modern: false,
      clientCapabilities: {},
    };
  }

  private finish(result: object, modern: boolean, cache?: {ttlMs: number}): JsonObject {
    if (!modern) return result as JsonObject;
    return {
      resultType: 'complete',
      ...(result as JsonObject),
      ...(cache ? {ttlMs: cache.ttlMs, cacheScope: 'private'} : {}),
      _meta: {[META_SERVER_INFO]: this.options.serverInfo},
    };
  }

  private context(
    id: JsonRpcId,
    version: string,
    clientCapabilities: JsonObject,
    flight: InFlight,
    notify: Notify,
    progressToken: unknown,
  ): McpToolContext {
    let lastProgress = -Infinity;
    return {
      workspace: this.options.workspace,
      engine: this.options.engine,
      signal: flight.controller.signal,
      requestId: id,
      protocolVersion: version,
      clientCapabilities,
      progress: (update: ProgressUpdate) => {
        if (typeof progressToken !== 'string' && typeof progressToken !== 'number') return;
        if (!Number.isFinite(update.progress) || update.progress <= lastProgress) return;
        lastProgress = update.progress;
        notify({
          jsonrpc: '2.0',
          method: 'notifications/progress',
          params: {
            progressToken,
            progress: update.progress,
            ...(update.total !== undefined ? {total: update.total} : {}),
            ...(update.message !== undefined ? {message: String(update.message).slice(0, 500)} : {}),
          },
        });
      },
      log: (level, message) => this.logger(level, message),
    };
  }

  private async dispatch(
    id: JsonRpcId,
    method: string,
    params: JsonObject,
    flight: InFlight,
    notify: Notify,
  ): Promise<JsonObject | null> {
    if (this.closed) throw new McpProtocolError(ErrorCode.InvalidRequest, 'MCP server is shutting down.');
    const {version, modern, clientCapabilities} = this.negotiate(method, params);
    const meta = isRecord(params._meta) ? params._meta : {};
    const ctx = this.context(id, version, clientCapabilities, flight, notify, meta.progressToken);

    switch (method) {
      case 'server/discover':
        return this.finish({
          supportedVersions: [...SUPPORTED_PROTOCOL_VERSIONS],
          capabilities: this.capabilities,
          instructions: this.options.instructions ?? DEFAULT_INSTRUCTIONS,
        }, modern, {ttlMs: 60_000});

      case 'initialize': {
        if (this.era === 'modern') {
          throw new McpProtocolError(ErrorCode.InvalidRequest,
            'This connection is speaking modern stateless MCP; initialize is not part of that lifecycle.');
        }
        if (this.era === 'legacy') {
          throw new McpProtocolError(ErrorCode.InvalidRequest, 'initialize was already completed on this connection.');
        }
        const requested = params.protocolVersion;
        const clientCaps = params.capabilities;
        const info = params.clientInfo;
        if (typeof requested !== 'string' || !isRecord(clientCaps) ||
            !isRecord(info) || typeof info.name !== 'string' || typeof info.version !== 'string') {
          throw new McpProtocolError(ErrorCode.InvalidParams,
            'initialize requires protocolVersion (string), capabilities (object) and clientInfo {name, version}.');
        }
        const negotiated = (LEGACY_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
          ? requested
          : LATEST_LEGACY_PROTOCOL_VERSION;
        this.era = 'legacy';
        this.legacyVersion = negotiated;
        this.clientInfo = {name: info.name, version: info.version};
        this.logger('info', `Legacy MCP client ${info.name} ${info.version} negotiated ${negotiated} (requested ${requested}).`);
        const serverInfo = versionRank(negotiated) <= versionRank('2025-06-18')
          ? this.options.serverInfo
          : {name: this.options.serverInfo.name, version: this.options.serverInfo.version};
        return {
          protocolVersion: negotiated,
          capabilities: this.capabilities,
          serverInfo,
          instructions: this.options.instructions ?? DEFAULT_INSTRUCTIONS,
        };
      }

      case 'ping':
        return this.finish({}, modern);

      case 'tools/list': {
        const tools = this.options.tools.list();
        const offset = decodeCursor(params.cursor, tools.length);
        const page = tools.slice(offset, offset + PAGE_SIZE);
        return this.finish({
          tools: page.map(tool => this.describeTool(tool, version)),
          ...(offset + page.length < tools.length ? {nextCursor: encodeCursor(offset + page.length)} : {}),
        }, modern, {ttlMs: 60_000});
      }

      case 'tools/call':
        return this.finish(await this.callTool(params, ctx, flight, version), modern);

      case 'resources/list': {
        const resources = await this.options.resources.list(ctx);
        const offset = decodeCursor(params.cursor, resources.length);
        const page = resources.slice(offset, offset + PAGE_SIZE);
        return this.finish({
          resources: page.map(resource => this.describeResource(resource, version)),
          ...(offset + page.length < resources.length ? {nextCursor: encodeCursor(offset + page.length)} : {}),
        }, modern, {ttlMs: 0});
      }

      case 'resources/templates/list': {
        const templates = this.options.resources.templates();
        const offset = decodeCursor(params.cursor, templates.length);
        const page = templates.slice(offset, offset + PAGE_SIZE);
        return this.finish({
          resourceTemplates: page,
          ...(offset + page.length < templates.length ? {nextCursor: encodeCursor(offset + page.length)} : {}),
        }, modern, {ttlMs: 60_000});
      }

      case 'resources/read': {
        const uri = params.uri;
        if (typeof uri !== 'string' || !uri || uri.length > 2048) {
          throw new McpProtocolError(ErrorCode.InvalidParams, 'resources/read requires a uri string.');
        }
        let contents;
        try {
          contents = await this.options.resources.read(uri, ctx);
        } catch (error) {
          if (error instanceof McpToolError && error.code === 'not_found') contents = null;
          else if (error instanceof McpToolError) {
            throw new McpProtocolError(ErrorCode.InvalidParams, error.message, {code: error.code, uri});
          } else throw error;
        }
        if (!contents) {
          throw new McpProtocolError(
            modern ? ErrorCode.InvalidParams : ErrorCode.ResourceNotFound,
            `Resource not found: ${uri}`,
            {uri},
          );
        }
        return this.finish({contents}, modern);
      }

      default:
        throw new McpProtocolError(ErrorCode.MethodNotFound, `Method not found: ${method}`);
    }
  }

  private describeTool(tool: McpToolDefinition, version: string): JsonObject {
    const rank = versionRank(version);
    return {
      name: tool.name,
      ...(rank <= versionRank('2025-06-18') && tool.title ? {title: tool.title} : {}),
      description: tool.description,
      inputSchema: tool.inputSchema,
      ...(rank <= versionRank('2025-06-18') && tool.outputSchema ? {outputSchema: tool.outputSchema} : {}),
      ...(rank <= versionRank('2025-03-26') && tool.annotations ? {annotations: tool.annotations} : {}),
    };
  }

  private describeResource(resource: object, version: string): JsonObject {
    const record = resource as JsonObject;
    if (versionRank(version) <= versionRank('2025-06-18')) return record;
    const {title: _title, ...rest} = record;
    return rest;
  }

  private toolErrorResult(error: McpToolError): ToolResult {
    const body = {error: {code: error.code, message: error.message, ...(error.data !== undefined ? {data: error.data} : {})}};
    return {content: [{type: 'text', text: JSON.stringify(body, null, 2)}], isError: true};
  }

  private normalizeToolResult(tool: McpToolDefinition, value: unknown, version: string): ToolResult {
    let result: ToolResult;
    if (isRecord(value) && Array.isArray(value.content)) {
      const blocks = value.content as unknown[];
      for (const block of blocks) {
        if (!isRecord(block) || !['text', 'image', 'audio', 'resource_link', 'resource'].includes(String(block.type))) {
          throw new McpToolError('tool_error', `Tool ${tool.name} returned an invalid content block.`);
        }
        if (block.type === 'text' && typeof block.text !== 'string') {
          throw new McpToolError('tool_error', `Tool ${tool.name} returned a text block without text.`);
        }
        if ((block.type === 'image' || block.type === 'audio') &&
            (typeof block.data !== 'string' || typeof block.mimeType !== 'string')) {
          throw new McpToolError('tool_error', `Tool ${tool.name} returned a media block without data/mimeType.`);
        }
      }
      result = {
        content: blocks as ContentBlock[],
        ...(isRecord(value.structuredContent) ? {structuredContent: value.structuredContent} : {}),
        ...(value.isError === true ? {isError: true} : {}),
      };
    } else if (isRecord(value)) {
      result = {
        content: [{type: 'text', text: JSON.stringify(value, null, 2)}],
        structuredContent: value,
      };
    } else {
      throw new McpToolError('tool_error', `Tool ${tool.name} must return an object or a ToolResult.`);
    }
    if (tool.outputSchema && !result.isError) {
      if (!result.structuredContent) {
        throw new McpToolError('tool_error', `Tool ${tool.name} declares an outputSchema but returned no structuredContent.`);
      }
      const problems = validateAgainstSchema(tool.outputSchema, result.structuredContent, 'structuredContent');
      if (problems.length) {
        this.logger('error', `Tool ${tool.name} output schema violation: ${problems.join('; ')}`);
        throw new McpToolError('tool_error', `Tool ${tool.name} returned structuredContent that violates its outputSchema.`);
      }
    }
    // structuredContent / outputSchema arrived in 2025-06-18.
    if (versionRank(version) > versionRank('2025-06-18')) {
      const {structuredContent: _dropped, ...rest} = result;
      return rest;
    }
    return result;
  }

  private async callTool(
    params: JsonObject,
    ctx: McpToolContext,
    flight: InFlight,
    version: string,
  ): Promise<ToolResult> {
    const name = params.name;
    if (typeof name !== 'string' || !name) {
      throw new McpProtocolError(ErrorCode.InvalidParams, 'tools/call requires a tool name.');
    }
    const tool = this.options.tools.get(name);
    if (!tool) {
      throw new McpProtocolError(ErrorCode.InvalidParams, `Unknown tool: ${name}`, {tool: name});
    }
    const args = params.arguments === undefined ? {} : params.arguments;
    if (!isRecord(args)) {
      return this.toolErrorResult(new McpToolError('invalid_arguments', 'Tool arguments must be an object.'));
    }
    const problems = validateAgainstSchema(tool.inputSchema, args);
    if (problems.length) {
      return this.toolErrorResult(new McpToolError(
        'invalid_arguments',
        `Invalid arguments for ${name}: ${problems.join('; ')}`,
        {problems},
      ));
    }
    if (this.queuedToolCalls >= this.limits.maxQueuedToolCalls) {
      return this.toolErrorResult(new McpToolError(
        'busy', `Too many queued tool calls (limit ${this.limits.maxQueuedToolCalls}); wait for earlier calls to finish.`));
    }

    const timeoutMs = Math.min(tool.timeoutMs ?? this.limits.defaultToolTimeoutMs, this.limits.maxToolTimeoutMs);
    this.queuedToolCalls++;
    let counted = true;
    let release!: () => void;
    const turn = new Promise<void>(resolve => { release = resolve; });
    const waitForTurn = this.toolQueue;
    this.toolQueue = waitForTurn.then(() => turn);
    let handlerStarted = false;
    try {
      await waitForTurn;
      this.queuedToolCalls--;
      counted = false;
      if (flight.cancelled) return this.toolErrorResult(new McpToolError('cancelled', 'Tool call cancelled before it started.'));

      handlerStarted = true;
      const handlerPromise = (async () => tool.handler(args, ctx))();
      // The queue is held until the handler settles (or the cancel grace
      // expires), even when the response below is a timeout: a late engine
      // completion must not race the next tool's revision reads.
      const settled = handlerPromise.then(() => undefined, () => undefined);
      void settled.then(() => {
        setTimeout(release, 0).unref?.();
      });
      const grace = new Promise<void>(resolve => {
        const timer = setTimeout(resolve, timeoutMs + this.limits.cancelGraceMs);
        timer.unref?.();
      });
      void grace.then(release);

      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          flight.controller.abort(new Error(`Tool ${name} timed out after ${timeoutMs} ms`));
          reject(new McpToolError('timeout',
            `Tool ${name} timed out after ${timeoutMs} ms. The underlying engine operation may still complete; ` +
            'check project.inspect before retrying a write.'));
        }, timeoutMs);
        timer.unref?.();
      });
      try {
        const value = await Promise.race([handlerPromise, timeout]);
        return this.normalizeToolResult(tool, value, version);
      } catch (error) {
        if (error instanceof McpToolError) return this.toolErrorResult(error);
        this.logger('error', `Tool ${name} threw: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
        return this.toolErrorResult(new McpToolError(
          'tool_error',
          `Tool ${name} failed: ${error instanceof Error ? error.message.slice(0, 1000) : 'unknown error'}`,
        ));
      } finally {
        clearTimeout(timer);
      }
    } catch (error) {
      if (counted) this.queuedToolCalls = Math.max(0, this.queuedToolCalls - 1);
      release();
      throw error;
    } finally {
      // Cancelled-before-start (and any pre-handler return) must release
      // the queue; once the handler starts, settled/grace owns release so
      // a timeout response cannot race the next tool.
      if (!handlerStarted) release();
    }
  }
}
