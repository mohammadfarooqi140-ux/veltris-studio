import {test, expect} from 'bun:test';
import {copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {strict as assert} from 'node:assert';
import {location} from '../engine';
import {McpStdioClient} from './client-harness';
import {
  createVeltrisMcpServer,
  META_CLIENT_CAPABILITIES,
  META_PROTOCOL_VERSION,
  MODERN_PROTOCOL_VERSION,
  ToolRegistry,
  validateAgainstSchema,
  Workspace,
  type JsonObject,
  type VeltrisMcpApp,
} from './index';

function sandbox(): string {
  const dir = mkdtempSync(join(tmpdir(), 'veltris-mcp-test-'));
  mkdirSync(join(dir, 'bin'));
  const name = process.platform === 'win32' ? 'veltris-core.exe' : 'veltris-core';
  const staged = join(location, '.build', 'p3-native', 'release', name);
  const built = join(location, 'core', 'target', 'release', name);
  assert(existsSync(staged) || existsSync(built), 'Build the native core first (cargo build --release --manifest-path core/Cargo.toml)');
  copyFileSync(existsSync(staged) ? staged : built, join(dir, 'bin', name));
  return dir;
}

async function withApp<T>(fn: (app: VeltrisMcpApp, dir: string) => Promise<T>, options: Parameters<typeof createVeltrisMcpServer>[0] extends never ? never : object = {}): Promise<T> {
  const dir = sandbox();
  const app = createVeltrisMcpServer({workspaceRoot: dir, logger: () => {}, ...options});
  try {
    return await fn(app, dir);
  } finally {
    await app.close();
    rmSync(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 100});
  }
}

let seq = 0;
async function rpc(app: VeltrisMcpApp, method: string, params: JsonObject = {}, notifications: JsonObject[] = []): Promise<JsonObject> {
  const response = await app.server.handle(
    {jsonrpc: '2.0', id: ++seq, method, params},
    message => notifications.push(message),
  );
  assert(response, method + ' should respond');
  return response;
}
async function result(app: VeltrisMcpApp, method: string, params: JsonObject = {}, notifications: JsonObject[] = []): Promise<JsonObject> {
  const response = await rpc(app, method, params, notifications);
  assert(!response.error, method + ': ' + JSON.stringify(response.error));
  return response.result as JsonObject;
}
async function initialize(app: VeltrisMcpApp, protocolVersion = '2025-11-25'): Promise<JsonObject> {
  const init = await result(app, 'initialize', {
    protocolVersion,
    capabilities: {},
    clientInfo: {name: 'mcp-test', version: '1.0.0'},
  });
  await app.server.handle({jsonrpc: '2.0', method: 'notifications/initialized'}, () => {});
  return init;
}
function modernParams(params: JsonObject = {}): JsonObject {
  return {
    ...params,
    _meta: {
      [META_PROTOCOL_VERSION]: MODERN_PROTOCOL_VERSION,
      [META_CLIENT_CAPABILITIES]: {},
    },
  };
}
function structured(toolResult: JsonObject): JsonObject {
  assert(!toolResult.isError, JSON.stringify(toolResult.content));
  return toolResult.structuredContent as JsonObject;
}

test('registry is fail-fast and schema validation reports every problem', () => {
  const registry = new ToolRegistry();
  const tool = {
    name: 'demo.tool', description: 'demo',
    inputSchema: {type: 'object' as const, additionalProperties: false, required: ['name'], properties: {name: {type: 'string' as const, pattern: '^[a-z]+$'}}},
    handler: () => ({}),
  };
  registry.register(tool);
  expect(() => registry.register(tool)).toThrow(/Duplicate/);
  expect(() => registry.register({...tool, name: 'bad name!'})).toThrow(/Invalid MCP tool name/);
  expect(() => registry.register({...tool, name: 'demo.other', inputSchema: {type: 'string' as const}})).toThrow(/object schema/);
  const problems = validateAgainstSchema(tool.inputSchema, {name: 'ABC', extra: 1});
  expect(problems.length).toBe(2);
  // Prototype-chain keys are unexpected properties, not schema matches.
  for (const hostile of ['__proto__', 'constructor', 'toString']) {
    const value = JSON.parse(`{"name":"abc","${hostile}":{"polluted":true}}`);
    expect(validateAgainstSchema(tool.inputSchema, value).join(' ')).toContain('unexpected property');
  }
  expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  expect(validateAgainstSchema(tool.inputSchema, {name: 'abc'})).toEqual([]);
});

test('registry rejects schema keywords the validator does not enforce (independent QA)', () => {
  const registry = new ToolRegistry();
  const base = {
    name: 'demo.kw', description: 'demo',
    handler: () => ({}),
  };
  for (const keyword of ['exclusiveMinimum', 'multipleOf', 'anyOf', 'oneOf', 'not',
    'minProperties', 'uniqueItems', 'contains', 'format', 'patternProperties']) {
    const inputSchema = {
      type: 'object' as const,
      properties: { n: { type: 'number' as const, [keyword]: 1 } },
    };
    expect(() => registry.register({ ...base, inputSchema: inputSchema as never }))
      .toThrow(/Unsupported schema keyword/);
  }
  // Deep hand-built schema/value pairs report a problem, not a RangeError.
  let schema: Record<string, unknown> = { type: 'number' };
  let value: unknown = 1;
  for (let i = 0; i < 100_000; i++) { schema = { type: 'array', items: schema }; value = [value]; }
  expect(validateAgainstSchema(schema as never, value).join(' ')).toContain('nested too deep');
});

test('workspace rejects traversal, absolute paths and symlinks', () => {
  const dir = mkdtempSync(join(tmpdir(), 'veltris-mcp-ws-'));
  const outside = mkdtempSync(join(tmpdir(), 'veltris-mcp-outside-'));
  try {
    writeFileSync(join(outside, 'secret.txt'), 'secret');
    mkdirSync(join(dir, 'projects'));
    writeFileSync(join(dir, 'projects', 'ok.txt'), 'ok');
    symlinkSync(join(outside, 'secret.txt'), join(dir, 'projects', 'link.txt'));
    symlinkSync(outside, join(dir, 'linked-dir'));
    const workspace = new Workspace(dir);
    expect(workspace.readFile('projects/ok.txt').toString()).toBe('ok');
    for (const bad of ['../secret.txt', 'projects/../../secret.txt', '/etc/passwd', 'C:\\Windows\\win.ini', 'projects/link.txt', 'linked-dir/secret.txt']) {
      expect(() => workspace.readFile(bad)).toThrow();
    }
    expect(workspace.list('projects').map(e => e.name)).toEqual(['link.txt', 'ok.txt']);
  } finally {
    rmSync(dir, {recursive: true, force: true});
    rmSync(outside, {recursive: true, force: true});
  }
});

test('legacy handshake: tools, project lifecycle, resources, structured errors', async () => {
  await withApp(async app => {
    // Requests before initialize are refused (ping excepted).
    const early = await rpc(app, 'tools/list');
    expect((early.error as JsonObject).code).toBe(-32600);

    const init = await initialize(app);
    expect(init.protocolVersion).toBe('2025-11-25');
    expect((init.capabilities as JsonObject).tools).toEqual({listChanged: false});
    expect((init.serverInfo as JsonObject).name).toBe('veltris-studio');

    const listed = await result(app, 'tools/list');
    const tools = listed.tools as JsonObject[];
    expect(tools.map(t => t.name)).toEqual([
      'engine.capabilities', 'project.create', 'project.open', 'project.save',
      'project.inspect', 'project.list-objects', 'project.validate', 'project.list',
    ]);
    for (const tool of tools) {
      expect(tool.inputSchema).toBeTruthy();
      expect(tool.outputSchema).toBeTruthy();
      expect(tool.annotations).toBeTruthy();
    }

    const capabilities = structured(await result(app, 'tools/call', {
      name: 'engine.capabilities', arguments: {limit: 2},
    }));
    expect(capabilities.product).toBe('Veltris Studio');
    expect(capabilities.operationCount as number).toBeGreaterThan(100);
    expect((capabilities.mcp as JsonObject).protocolVersions).toContain(MODERN_PROTOCOL_VERSION);

    // Invalid argument values are tool errors the model can correct.
    const badArgs = await result(app, 'tools/call', {
      name: 'project.create', arguments: {name: '../escape', brief: 'x'},
    });
    expect(badArgs.isError).toBe(true);
    expect(JSON.stringify(badArgs.content)).toContain('invalid_arguments');

    // Unknown tool is a protocol error.
    const unknown = await rpc(app, 'tools/call', {name: 'project.explode', arguments: {}});
    expect((unknown.error as JsonObject).code).toBe(-32602);
    const unknownMethod = await rpc(app, 'prompts/list');
    expect((unknownMethod.error as JsonObject).code).toBe(-32601);

    const created = structured(await result(app, 'tools/call', {
      name: 'project.create', arguments: {name: 'mcp-probe', brief: 'A probe scene for MCP tests.'},
    }));
    expect(created.revision).toBe(1);

    const objects = structured(await result(app, 'tools/call', {name: 'project.list-objects', arguments: {}}));
    expect(objects.total).toBe(0);
    const validated = structured(await result(app, 'tools/call', {name: 'project.validate', arguments: {}}));
    expect(validated.valid).toBe(true);

    const notifications: JsonObject[] = [];
    const saved = structured(await result(app, 'tools/call', {
      name: 'project.save', arguments: {name: 'MCP Probe'}, _meta: {progressToken: 'save-1'},
    }, notifications));
    expect(saved.file).toBe('projects/MCP Probe.veltris.json');
    expect(String(saved.sha256)).toMatch(/^[0-9a-f]{64}$/);
    const progress = notifications.filter(n => n.method === 'notifications/progress');
    expect(progress.length).toBe(2);
    expect((progress[1]!.params as JsonObject).progress).toBe(1);

    // Saving again under the same name must fail, never overwrite.
    const again = await result(app, 'tools/call', {name: 'project.save', arguments: {name: 'MCP Probe'}});
    expect(again.isError).toBe(true);
    expect(JSON.stringify(again.content)).toContain('exists');

    const projects = structured(await result(app, 'tools/call', {name: 'project.list', arguments: {}}));
    expect(projects.total).toBe(1);
    const inspected = structured(await result(app, 'tools/call', {
      name: 'project.inspect', arguments: {name: 'MCP Probe'},
    }));
    expect(inspected.mode).toBe('file');
    expect(inspected.sha256).toBe(saved.sha256);

    const resources = await result(app, 'resources/list');
    const uris = (resources.resources as JsonObject[]).map(r => r.uri);
    expect(uris).toContain('veltris://engine/capabilities');
    expect(uris).toContain('veltris://projects/MCP%20Probe');
    const read = await result(app, 'resources/read', {uri: 'veltris://projects/MCP%20Probe'});
    expect(String((read.contents as JsonObject[])[0]!.text)).toContain('objects');
    const caps = await result(app, 'resources/read', {uri: 'veltris://engine/capabilities'});
    expect(JSON.parse(String((caps.contents as JsonObject[])[0]!.text)).operationCount).toBeGreaterThan(100);

    const missing = await rpc(app, 'resources/read', {uri: 'veltris://projects/Nope'});
    expect((missing.error as JsonObject).code).toBe(-32002);
    const traversal = await rpc(app, 'resources/read', {uri: 'veltris://projects/..%2F..%2Fsecret'});
    expect((traversal.error as JsonObject).code).toBe(-32602);
  });
}, 60_000);

test('legacy 2024-11-05 gating and version counter-offer', async () => {
  await withApp(async app => {
    const init = await initialize(app, '2024-11-05');
    expect(init.protocolVersion).toBe('2024-11-05');
    expect((init.serverInfo as JsonObject).title).toBeUndefined();
    const listed = await result(app, 'tools/list');
    const first = (listed.tools as JsonObject[])[0]!;
    expect(first.outputSchema).toBeUndefined();
    expect(first.annotations).toBeUndefined();
    expect(first.title).toBeUndefined();
    const call = await result(app, 'tools/call', {name: 'project.validate', arguments: {}});
    expect(call.structuredContent).toBeUndefined();
    expect(JSON.stringify(call.content)).toContain('valid');
  });
  await withApp(async app => {
    // Asking initialize for the modern revision counter-offers the latest legacy one.
    const init = await initialize(app, MODERN_PROTOCOL_VERSION);
    expect(init.protocolVersion).toBe('2025-11-25');
  });
}, 60_000);

test('modern 2026-07-28: discover, stateless calls, era-correct errors', async () => {
  await withApp(async app => {
    const discover = await result(app, 'server/discover', modernParams());
    expect(discover.resultType).toBe('complete');
    expect(discover.supportedVersions).toContain(MODERN_PROTOCOL_VERSION);
    expect(discover.supportedVersions).toContain('2025-11-25');
    expect(discover.ttlMs).toBe(60_000);
    expect(discover.cacheScope).toBe('private');
    expect(((discover._meta as JsonObject)['io.modelcontextprotocol/serverInfo'] as JsonObject).name).toBe('veltris-studio');

    const listed = await result(app, 'tools/list', modernParams());
    expect((listed.tools as JsonObject[]).length).toBe(8);
    expect(listed.resultType).toBe('complete');

    const created = structured(await result(app, 'tools/call', modernParams({
      name: 'project.create', arguments: {name: 'modern-probe', brief: 'Modern era probe.'},
    })));
    expect(created.revision).toBe(1);

    // Missing _meta is malformed in the modern era.
    const missingMeta = await rpc(app, 'tools/list', {});
    expect((missingMeta.error as JsonObject).code).toBe(-32602);
    // Unsupported version names what is supported.
    const badVersion = await rpc(app, 'tools/list', {
      _meta: {[META_PROTOCOL_VERSION]: '2099-01-01', [META_CLIENT_CAPABILITIES]: {}},
    });
    expect((badVersion.error as JsonObject).code).toBe(-32022);
    expect(((badVersion.error as JsonObject).data as JsonObject).supported).toContain(MODERN_PROTOCOL_VERSION);
    // Modern resource misses are -32602, never the legacy -32002.
    const missing = await rpc(app, 'resources/read', modernParams({uri: 'veltris://projects/Nope'}));
    expect((missing.error as JsonObject).code).toBe(-32602);
    // initialize is not part of the modern lifecycle.
    const init = await rpc(app, 'initialize', {
      protocolVersion: '2025-11-25', capabilities: {}, clientInfo: {name: 'x', version: '1'},
    });
    expect((init.error as JsonObject).code).toBe(-32600);
  });
}, 60_000);

test('cancellation suppresses the response; timeout is a tool error', async () => {
  let sawAbort = false;
  const dir = mkdtempSync(join(tmpdir(), 'veltris-mcp-cancel-'));
  const app = createVeltrisMcpServer({
    workspaceRoot: dir,
    coreTools: false,
    logger: () => {},
    limits: {cancelGraceMs: 50},
    gateway: {run: async () => ({}), revision: async () => 0},
    extraTools: [
      {
        name: 'test.slow', description: 'Waits until aborted.',
        inputSchema: {type: 'object', additionalProperties: false, properties: {}},
        handler: (_args, ctx) => new Promise((_resolve, reject) => {
          ctx.signal.addEventListener('abort', () => {
            sawAbort = true;
            reject(new Error('aborted'));
          }, {once: true});
        }),
      },
      {
        name: 'test.fast', description: 'Returns immediately.',
        inputSchema: {type: 'object', additionalProperties: false, properties: {}},
        handler: () => ({ok: true}),
      },
      {
        name: 'test.timeout', description: 'Exceeds its timeout.', timeoutMs: 50,
        inputSchema: {type: 'object', additionalProperties: false, properties: {}},
        handler: (_args, ctx) => new Promise((_resolve, reject) => {
          ctx.signal.addEventListener('abort', () => reject(new Error('aborted')), {once: true});
        }),
      },
    ],
  });
  try {
    await initialize(app);
    const slowId = 9001;
    const slow = app.server.handle(
      {jsonrpc: '2.0', id: slowId, method: 'tools/call', params: {name: 'test.slow', arguments: {}}},
      () => {},
    );
    await new Promise(resolve => setTimeout(resolve, 30));
    await app.server.handle(
      {jsonrpc: '2.0', method: 'notifications/cancelled', params: {requestId: slowId, reason: 'test'}},
      () => {},
    );
    expect(await slow).toBeNull();
    expect(sawAbort).toBe(true);

    // Cancel-before-start must release the tool queue (QA2: it wedged
    // every later call). Cancel synchronously after dispatch begins.
    const queuedId = 9002;
    const queued = app.server.handle(
      {jsonrpc: '2.0', id: queuedId, method: 'tools/call', params: {name: 'test.fast', arguments: {}}},
      () => {},
    );
    await app.server.handle(
      {jsonrpc: '2.0', method: 'notifications/cancelled', params: {requestId: queuedId, reason: 'test'}},
      () => {},
    );
    expect(await queued).toBeNull();
    const afterCancel = await Promise.race([
      result(app, 'tools/call', {name: 'test.fast', arguments: {}}),
      new Promise<never>((_resolve, reject) =>
        setTimeout(() => reject(new Error('tool queue wedged after cancel-before-start')), 3_000)),
    ]);
    expect(structured(afterCancel).ok).toBe(true);

    const started = performance.now();
    const timedOut = await result(app, 'tools/call', {name: 'test.timeout', arguments: {}});
    expect(timedOut.isError).toBe(true);
    expect(JSON.stringify(timedOut.content)).toContain('timeout');
    expect(performance.now() - started).toBeLessThan(2_000);
  } finally {
    await app.close();
    rmSync(dir, {recursive: true, force: true});
  }
}, 60_000);

test('subprocess stdio: legacy create/save, malformed line, modern reopen, clean exit', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'veltris-mcp-e2e-'));
  // --full: this e2e exercises the full 101-tool surface directly;
  // compact is the default surface (covered by mcp/compact-parity.test.ts).
  const command = [process.execPath, '--no-env-file', '--no-install', join(location, 'headless', 'mcp', 'main.ts'), '--workspace', dir, '--full'];
  try {
    const legacy = McpStdioClient.connect(command, {cwd: location});
    const init = await legacy.initialize('2025-11-25');
    expect(init.protocolVersion).toBe('2025-11-25');
    expect((await legacy.listTools()).length).toBe(101); // integrated: 8 core + 74 scene + 6 geometry + 8 semantic + 5 cad
    const created = await legacy.callTool('project.create', {name: 'e2e-probe', brief: 'End to end MCP probe.'});
    expect((created.structuredContent as JsonObject).revision).toBe(1);
    const saved = await legacy.request('tools/call', {
      name: 'project.save', arguments: {name: 'E2E Probe'}, _meta: {progressToken: 'e2e-save'},
    });
    expect((saved.structuredContent as JsonObject).file).toBe('projects/E2E Probe.veltris.json');
    expect(legacy.notifications.some(n => n.method === 'notifications/progress')).toBe(true);

    legacy.sendRaw('this is not json');
    const parseError = await legacy.nextMessage();
    expect((parseError.error as JsonObject).code).toBe(-32700);
    expect(parseError.id).toBeNull();
    // Connection survives a malformed line.
    expect(await legacy.request('ping')).toEqual({});
    expect(await legacy.close()).toBe(0);
    expect(legacy.stderrText).not.toContain('"jsonrpc"');

    const modern = McpStdioClient.connect(command, {cwd: location});
    const discover = await modern.discover();
    expect(discover.supportedVersions).toContain(MODERN_PROTOCOL_VERSION);
    expect((await modern.listTools(true)).length).toBe(101);
    const opened = await modern.callTool('project.open', {name: 'E2E Probe'}, true);
    expect((opened.structuredContent as JsonObject).name).toBe('E2E Probe');
    const objects = await modern.callTool('project.list-objects', {}, true);
    expect((objects.structuredContent as JsonObject).total).toBe(0);
    expect(await modern.close()).toBe(0);
    expect(modern.stderrText).not.toContain('"jsonrpc"');
  } finally {
    rmSync(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 100});
  }
}, 120_000);
