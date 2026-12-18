/**
 * MCP stdio transport: newline-delimited JSON-RPC 2.0.
 *
 *  - One JSON object per line on stdin/stdout; messages never contain
 *    embedded newlines (JSON.stringify guarantees this).
 *  - Stdout carries protocol messages exclusively. All logging, including
 *    the native worker's stderr, goes to stderr.
 *  - Requests dispatch concurrently so notifications/cancelled is read
 *    while a long tool call runs; pending requests are capped and reading
 *    pauses at the cap instead of buffering unboundedly.
 *  - Oversized or non-UTF8 lines get a JSON-RPC parse/invalid error and do
 *    not kill the connection or consume the following valid message.
 *  - Clean shutdown: stdin EOF first drains requests already received
 *    (bounded by a short grace period), then aborts whatever is left.
 *    Aborting immediately cancelled queued tool calls while later core
 *    calls still ran, so a piped batch could save a scene missing the
 *    edit it had just requested (QA B).
 */
import {records} from '../jsonl';
import type {McpServer} from './server';
import {ErrorCode, type JsonObject} from './types';

export interface StdioOptions {
  input?: AsyncIterable<Uint8Array>;
  write?: (line: string) => void;
  maxMessageBytes?: number;
  maxPendingRequests?: number;
  shutdownGraceMs?: number;
  logger?: (level: 'debug' | 'info' | 'warning' | 'error', message: string) => void;
}

export interface StdioStats {
  messages: number;
  responses: number;
  parseErrors: number;
}

export async function serveStdio(server: McpServer, options: StdioOptions = {}): Promise<StdioStats> {
  const maxMessageBytes = options.maxMessageBytes ?? 8 * 1024 * 1024;
  const maxPending = options.maxPendingRequests ?? 64;
  const shutdownGraceMs = options.shutdownGraceMs ?? 2_000;
  const write = options.write ?? ((line: string) => { process.stdout.write(line); });
  const log = options.logger ?? ((level, message) => {
    process.stderr.write(`[veltris-mcp] ${level}: ${String(message).slice(0, 2000)}\n`);
  });
  const stats: StdioStats = {messages: 0, responses: 0, parseErrors: 0};
  const pending = new Set<Promise<void>>();

  let stdoutBroken = false;
  const send = (message: JsonObject) => {
    if (stdoutBroken) return;
    stats.responses++;
    try {
      write(JSON.stringify(message) + '\n');
    } catch (error) {
      // Client vanished mid-write (EPIPE): stop sending, shut down cleanly.
      stdoutBroken = true;
      log('warning', `Stdout closed by client: ${error instanceof Error ? error.message : String(error)}`);
      server.close();
    }
  };
  const sendError = (code: number, message: string) => {
    send({jsonrpc: '2.0', id: null, error: {code, message}});
  };

  const input = options.input ?? Bun.stdin.stream();
  try {
    for await (const {raw, problem} of records(input, maxMessageBytes)) {
      if (!problem && !raw.trim()) continue;
      stats.messages++;
      if (problem === 'request_too_large') {
        stats.parseErrors++;
        sendError(ErrorCode.InvalidRequest, `Message exceeds the ${maxMessageBytes}-byte limit.`);
        continue;
      }
      let parsed: unknown;
      if (problem === 'invalid_json') {
        stats.parseErrors++;
        sendError(ErrorCode.ParseError, 'Message is not valid UTF-8 JSON.');
        continue;
      }
      try {
        parsed = JSON.parse(raw.replace(/^\uFEFF/, ''));
      } catch {
        stats.parseErrors++;
        sendError(ErrorCode.ParseError, 'Message is not valid JSON.');
        continue;
      }
      const task = (async () => {
        try {
          const response = await server.handle(parsed, send);
          if (response) send(response);
        } catch (error) {
          log('error', `Unhandled dispatch failure: ${error instanceof Error ? error.message : String(error)}`);
          sendError(ErrorCode.InternalError, 'Internal server error.');
        }
      })();
      pending.add(task);
      void task.finally(() => pending.delete(task));
      if (pending.size >= maxPending) {
        // Backpressure: stop reading until some request settles. The
        // client, not this process, owns further buffering.
        await Promise.race(pending);
      }
    }
  } finally {
    if (pending.size) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const grace = new Promise<void>(resolve => { timer = setTimeout(resolve, shutdownGraceMs); });
      await Promise.race([Promise.allSettled([...pending]).then(() => undefined), grace]);
      clearTimeout(timer);
    }
    server.close();
    if (pending.size) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const grace = new Promise<void>(resolve => { timer = setTimeout(resolve, shutdownGraceMs); });
      await Promise.race([Promise.allSettled([...pending]).then(() => undefined), grace]);
      clearTimeout(timer);
      if (pending.size) log('warning', `Shutdown grace expired with ${pending.size} request(s) still pending.`);
    }
  }
  return stats;
}
