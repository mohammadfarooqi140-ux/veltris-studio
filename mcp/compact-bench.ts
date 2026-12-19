/**
 * Compact MCP benchmark (alpha.6): initial-schema tokens before/after,
 * server startup, and tool-call dispatch overhead.
 *
 *   bun --no-env-file run bench:mcp-compact
 *
 * Initial schema = initialize result + every tools/list page, compact
 * JSON. Token count method: estimateTokens = ceil(utf8 bytes / 4) (the
 * usual rule of thumb; no tokenizer dependency in this zero-dep server),
 * cross-checked with regexTokenCount (word runs + punctuation, a
 * pessimistic over-count for JSON). Bytes are reported so any real
 * tokenizer can be applied to the same payload.
 *
 * Startup = createIntegratedMcpServer + initialize + tools/list (all
 * pages), median of 5, fresh workspace with staged native worker each.
 * Dispatch overhead = in-process handler call, direct underlying tool vs
 * the same tool through veltris.call (stub tools, no engine), mean of
 * 2000 after warmup; plus protocol-level tools/call veltris.discover.
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { location } from '../headless/engine';
import type { JsonObject, McpToolContext, McpToolDefinition } from '../headless/mcp/types';
import { createIntegratedMcpServer } from './server';
import { createCompactTools, estimateTokens, regexTokenCount } from './compact';

function sandbox(): string {
  const dir = mkdtempSync(join(tmpdir(), 'veltris-mcp-bench-'));
  mkdirSync(join(dir, 'bin'));
  const name = process.platform === 'win32' ? 'veltris-core.exe' : 'veltris-core';
  const staged = join(location, '.build', 'p3-native', 'release', name);
  const built = join(location, 'core', 'target', 'release', name);
  if (!existsSync(staged) && !existsSync(built)) throw new Error('Build the native core first');
  copyFileSync(existsSync(staged) ? staged : built, join(dir, 'bin', name));
  return dir;
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const round = (x: number, digits = 2) => Math.round(x * 10 ** digits) / 10 ** digits;

async function measureMode(compact: boolean) {
  const startups: number[] = [];
  let payload = '';
  let toolCount = 0;
  let discoverMs = 0;
  for (let run = 0; run < 5; run++) {
    const dir = sandbox();
    const started = performance.now();
    const app = createIntegratedMcpServer({ workspaceRoot: dir, compact });
    let seq = 0;
    const rpc = async (method: string, params: JsonObject = {}) => {
      const response = await app.server.handle(
        { jsonrpc: '2.0', id: ++seq, method, params }, () => {});
      if (!response || response.error) throw new Error(method + ': ' + JSON.stringify(response?.error));
      return response.result as JsonObject;
    };
    const init = await rpc('initialize', {
      protocolVersion: '2025-11-25', capabilities: {},
      clientInfo: { name: 'compact-bench', version: '1' },
    });
    await app.server.handle({ jsonrpc: '2.0', method: 'notifications/initialized' }, () => {});
    const tools: JsonObject[] = [];
    let cursor: string | undefined;
    do {
      const page = await rpc('tools/list', cursor ? { cursor } : {});
      tools.push(...(page.tools as JsonObject[]));
      cursor = page.nextCursor as string | undefined;
    } while (cursor);
    startups.push(performance.now() - started);
    payload = JSON.stringify({ initialize: init, tools });
    toolCount = tools.length;
    if (compact && run === 4) {
      const t0 = performance.now();
      for (let i = 0; i < 200; i++) {
        await rpc('tools/call', { name: 'veltris.discover', arguments: {} });
      }
      discoverMs = (performance.now() - t0) / 200;
    }
    await app.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
  return {
    mode: compact ? 'compact' : 'full',
    tools: toolCount,
    initialSchemaBytes: Buffer.byteLength(payload, 'utf8'),
    initialSchemaEstTokens: estimateTokens(payload),
    initialSchemaRegexTokens: regexTokenCount(payload),
    startupMedianMs: round(median(startups)),
    ...(compact ? { discoverCallMeanMs: round(discoverMs, 3) } : {}),
  };
}

async function dispatchOverhead() {
  const stub: McpToolDefinition = {
    name: 'stub.echo',
    description: '[query] Echo args.',
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: { value: { type: 'string' } },
    },
    annotations: { readOnlyHint: true },
    handler: (args) => ({ value: args.value ?? null }),
  };
  const compact = createCompactTools([stub]);
  const callTool = compact.find((t) => t.name === 'veltris.call')!;
  const ctx = {
    signal: new AbortController().signal,
    progress: () => {}, log: () => {},
  } as unknown as McpToolContext;
  const iterations = 2000;
  for (let i = 0; i < 200; i++) { // warmup
    await stub.handler({ value: 'x' }, ctx);
    await callTool.handler({ tool: 'stub.echo', args: { value: 'x' } }, ctx);
  }
  let t0 = performance.now();
  for (let i = 0; i < iterations; i++) await stub.handler({ value: 'x' }, ctx);
  const directMs = (performance.now() - t0) / iterations;
  t0 = performance.now();
  for (let i = 0; i < iterations; i++) {
    await callTool.handler({ tool: 'stub.echo', args: { value: 'x' } }, ctx);
  }
  const viaCompactMs = (performance.now() - t0) / iterations;
  return {
    iterations,
    directMeanMs: round(directMs, 4),
    viaCompactCallMeanMs: round(viaCompactMs, 4),
    overheadMeanMs: round(viaCompactMs - directMs, 4),
  };
}

const full = await measureMode(false);
const compact = await measureMode(true);
const overhead = await dispatchOverhead();
console.log(JSON.stringify({
  tokenCountMethod: 'ceil(utf8 bytes / 4); regex = word runs + punctuation (pessimistic)',
  full, compact,
  schemaTokenReductionPct: round(
    (1 - compact.initialSchemaEstTokens / full.initialSchemaEstTokens) * 100, 1),
  dispatchOverhead: overhead,
}, null, 2));
