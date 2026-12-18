/**
 * Minimal genuine MCP client harness over stdio, for protocol tests and
 * coordinator smoke checks. It spawns the real server process and speaks
 * newline-delimited JSON-RPC exactly as an MCP host would: legacy
 * initialize handshake or modern 2026-07-28 per-request _meta.
 *
 * Zero dependencies; not part of the server's advertised surface.
 */
import {records} from '../jsonl';
import {
  isRecord,
  META_CLIENT_CAPABILITIES,
  META_CLIENT_INFO,
  META_PROTOCOL_VERSION,
  MODERN_PROTOCOL_VERSION,
  type JsonObject,
  type JsonRpcId,
} from './types';

export interface HarnessOptions {
  cwd?: string;
  env?: Record<string, string>;
  timeoutMs?: number;
}

export class McpClientError extends Error {
  constructor(readonly code: number, message: string, readonly data?: unknown) {
    super(message);
    this.name = 'McpClientError';
  }
}

export class McpStdioClient {
  readonly notifications: JsonObject[] = [];
  stderrText = '';
  private proc: ReturnType<typeof Bun.spawn>;
  private seq = 0;
  private pending = new Map<string, {resolve: (v: JsonObject) => void; reject: (e: unknown) => void; timer: ReturnType<typeof setTimeout>}>();
  private inbox: JsonObject[] = [];
  private inboxWaiters: {resolve: (v: JsonObject) => void; timer: ReturnType<typeof setTimeout>}[] = [];
  private readonly timeoutMs: number;

  private constructor(command: string[], options: HarnessOptions) {
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.proc = Bun.spawn(command, {
      cwd: options.cwd,
      env: {...process.env, ...options.env},
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: 'pipe',
      windowsHide: true,
    });
    void this.pumpStdout();
    void this.pumpStderr();
  }

  static connect(command: string[], options: HarnessOptions = {}): McpStdioClient {
    return new McpStdioClient(command, options);
  }

  private async pumpStdout(): Promise<void> {
    const stdout = this.proc.stdout as ReadableStream<Uint8Array>;
    for await (const {raw, problem} of records(stdout, 64 * 1024 * 1024)) {
      if (problem || !raw.trim()) continue;
      let message: unknown;
      try { message = JSON.parse(raw); } catch { continue; }
      if (!isRecord(message)) continue;
      if (typeof message.method === 'string' && !('id' in message)) {
        this.notifications.push(message);
        continue;
      }
      const key = typeof message.id + ':' + String(message.id);
      const waiter = this.pending.get(key);
      if (waiter) {
        this.pending.delete(key);
        clearTimeout(waiter.timer);
        waiter.resolve(message);
      } else {
        const inboxWaiter = this.inboxWaiters.shift();
        if (inboxWaiter) {
          clearTimeout(inboxWaiter.timer);
          inboxWaiter.resolve(message);
        } else {
          this.inbox.push(message);
        }
      }
    }
    for (const waiter of this.pending.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error('MCP server closed stdout. Stderr: ' + this.stderrText.slice(-2000)));
    }
    this.pending.clear();
  }

  private async pumpStderr(): Promise<void> {
    const stderr = this.proc.stderr as ReadableStream<Uint8Array>;
    const decoder = new TextDecoder();
    for await (const chunk of stderr) {
      this.stderrText = (this.stderrText + decoder.decode(chunk, {stream: true})).slice(-65_536);
    }
  }

  sendRaw(line: string): void {
    (this.proc.stdin as {write(data: string): void}).write(line.endsWith('\n') ? line : line + '\n');
  }

  notify(method: string, params: JsonObject = {}): void {
    this.sendRaw(JSON.stringify({jsonrpc: '2.0', method, params}));
  }

  /** Next unsolicited response (e.g. a parse error with id null). */
  nextMessage(timeoutMs = this.timeoutMs): Promise<JsonObject> {
    const queued = this.inbox.shift();
    if (queued) return Promise.resolve(queued);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for an MCP message.')), timeoutMs);
      this.inboxWaiters.push({resolve, timer});
    });
  }

  async request(method: string, params: JsonObject = {}, options: {modern?: boolean; id?: JsonRpcId} = {}): Promise<JsonObject> {
    const id = options.id ?? ++this.seq;
    const fullParams = options.modern
      ? {
          ...params,
          _meta: {
            ...(isRecord(params._meta) ? params._meta : {}),
            [META_PROTOCOL_VERSION]: MODERN_PROTOCOL_VERSION,
            [META_CLIENT_CAPABILITIES]: {},
            [META_CLIENT_INFO]: {name: 'veltris-mcp-harness', version: '1.0.0'},
          },
        }
      : params;
    const response = new Promise<JsonObject>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`Timed out waiting for ${method} response. Stderr: ${this.stderrText.slice(-2000)}`)),
        this.timeoutMs,
      );
      this.pending.set(typeof id + ':' + String(id), {resolve, reject, timer});
    });
    this.sendRaw(JSON.stringify({jsonrpc: '2.0', id, method, params: fullParams}));
    const message = await response;
    if (isRecord(message.error)) {
      throw new McpClientError(
        Number(message.error.code),
        String(message.error.message),
        message.error.data,
      );
    }
    if (!isRecord(message.result)) throw new Error(`Malformed MCP response to ${method}: ${JSON.stringify(message).slice(0, 500)}`);
    return message.result;
  }

  /** Legacy handshake: initialize + notifications/initialized. */
  async initialize(protocolVersion = '2025-11-25'): Promise<JsonObject> {
    const result = await this.request('initialize', {
      protocolVersion,
      capabilities: {},
      clientInfo: {name: 'veltris-mcp-harness', version: '1.0.0'},
    });
    this.notify('notifications/initialized');
    return result;
  }

  /** Modern discovery (2026-07-28). */
  async discover(): Promise<JsonObject> {
    return this.request('server/discover', {}, {modern: true});
  }

  async listTools(modern = false): Promise<JsonObject[]> {
    const tools: JsonObject[] = [];
    let cursor: string | undefined;
    do {
      const result = await this.request('tools/list', cursor ? {cursor} : {}, {modern});
      if (Array.isArray(result.tools)) tools.push(...(result.tools as JsonObject[]));
      cursor = typeof result.nextCursor === 'string' ? result.nextCursor : undefined;
    } while (cursor);
    return tools;
  }

  async callTool(name: string, args: JsonObject = {}, modern = false): Promise<JsonObject> {
    return this.request('tools/call', {name, arguments: args}, {modern});
  }

  /** Close stdin (the stdio shutdown signal) and wait for exit. */
  async close(timeoutMs = 10_000): Promise<number> {
    try { (this.proc.stdin as {end(): void}).end(); } catch { /* already closed */ }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<'timeout'>(resolve => { timer = setTimeout(() => resolve('timeout'), timeoutMs); });
    const outcome = await Promise.race([this.proc.exited.then(code => ({code})), timedOut]);
    clearTimeout(timer);
    if (outcome === 'timeout') {
      this.proc.kill('SIGKILL');
      throw new Error('MCP server did not exit after stdin closed. Stderr: ' + this.stderrText.slice(-2000));
    }
    return outcome.code;
  }
}
