/**
 * Core MCP tools backed by the real headless Engine, plus the engine
 * gateway adapter and the built-in resource provider.
 *
 * Every advertised tool executes a genuine engine operation; nothing here
 * is a placeholder. Editing/render/export tools belong to the agents that
 * own those surfaces and plug into the same registry (docs/mcp-architecture.md).
 *
 * Project model (inherited from the engine, surfaced honestly):
 *  - project.create starts a durable authoring session (blank, or a fork of
 *    a saved project via `source`). One session per server process.
 *  - project.open loads a saved project read-only for inspection. It cannot
 *    run while a session is active; fork with project.create instead.
 *  - project.save writes a NEW projects/<name>.veltris.json and never
 *    overwrites. Names are basenames, never paths.
 */
import {createHash} from 'node:crypto';
import type {Engine} from '../engine';
import {
  isRecord,
  McpToolError,
  SUPPORTED_PROTOCOL_VERSIONS,
  type EngineGateway,
  type JsonObject,
  type JsonSchema,
  type McpResourceProvider,
  type McpToolContext,
  type McpToolDefinition,
} from './types';

export function createEngineGateway(engine: Engine): EngineGateway {
  let seq = 0;
  const gateway: EngineGateway = {
    async run(op, args = {}, expectedRevision) {
      const reply = await engine.run({id: ++seq, op, args, expected_revision: expectedRevision});
      if (!reply.ok) {
        throw new McpToolError(
          String(reply.error?.code ?? 'engine_error').slice(0, 100),
          String(reply.error?.message ?? `Engine operation ${op} failed`).slice(0, 2000),
          {op},
        );
      }
      return reply.result;
    },
    async revision() {
      const ping = await gateway.run('ping');
      const revision = isRecord(ping) ? ping.revision : undefined;
      if (typeof revision !== 'number') throw new McpToolError('engine_error', 'Native worker did not report a scene revision.');
      return revision;
    },
  };
  return gateway;
}

/** Server-process project state, shared with tools registered later. */
export interface CoreProjectState {
  mode: 'none' | 'session' | 'open';
  /** Session slug when mode is "session". */
  sessionName?: string;
  /** Saved project basename when mode is "open" or forked from one. */
  projectName?: string;
}

const slug: JsonSchema = {
  type: 'string', minLength: 1, maxLength: 48,
  pattern: '^[a-z0-9][a-z0-9_-]{0,47}$',
  description: 'Lowercase session slug: letters, digits, underscores or dashes.',
};
const basename: JsonSchema = {
  type: 'string', minLength: 1, maxLength: 80,
  pattern: '^[A-Za-z0-9][A-Za-z0-9 _-]{0,79}$',
  description: 'Project basename without extension or path separators, e.g. "Lantern Isle".',
};
const pageProps: Record<string, JsonSchema> = {
  offset: {type: 'integer', minimum: 0, maximum: 1_000_000, description: 'Zero-based page offset.'},
  limit: {type: 'integer', minimum: 1, maximum: 40, description: 'Page size, 1-40 (default 16).'},
};
const looseObject = (properties: Record<string, JsonSchema>, required: string[] = []): JsonSchema => ({
  type: 'object', properties, required, additionalProperties: true,
});

function asObject(value: unknown, what: string): JsonObject {
  if (!isRecord(value)) throw new McpToolError('engine_error', `Engine returned a malformed ${what}.`);
  return value;
}

export function createCoreTools(state: CoreProjectState = {mode: 'none'}): McpToolDefinition[] {
  return [
    {
      name: 'engine.capabilities',
      title: 'Engine capabilities',
      description:
        'Report the Veltris Studio release, native core, MCP protocol versions and a page of the ' +
        'headless engine operations available in this build. Use filter/kind to page the operation registry.',
      inputSchema: {
        type: 'object', additionalProperties: false,
        properties: {
          filter: {type: 'string', maxLength: 180, description: 'Substring matched against operation name and description.'},
          kind: {type: 'string', enum: ['read', 'edit', 'file', 'job', 'session'], description: 'Operation access class.'},
          ...pageProps,
        },
      },
      outputSchema: looseObject({
        product: {type: 'string'}, release: {type: 'string'}, protocol: {type: 'string'},
        operationCount: {type: 'integer'}, operations: {type: 'object'}, mcp: {type: 'object'},
      }, ['product', 'release', 'protocol', 'operationCount', 'operations', 'mcp']),
      annotations: {readOnlyHint: true, idempotentHint: true, openWorldHint: false},
      async handler(args, ctx) {
        const version = asObject(await ctx.engine.run('version'), 'version result');
        const operations = asObject(await ctx.engine.run('capabilities', {
          ...(args.filter !== undefined ? {filter: args.filter} : {}),
          ...(args.kind !== undefined ? {kind: args.kind} : {}),
          offset: args.offset ?? 0,
          limit: args.limit ?? 16,
        }), 'capabilities result');
        return {
          product: version.product,
          release: version.release,
          tag: version.tag,
          protocol: version.protocol,
          projectCompatibility: version.project,
          native: version.native,
          platform: version.platform,
          profile: version.profile,
          operationCount: version.operation_count,
          operations: {
            total: operations.total,
            offset: operations.offset,
            nextOffset: operations.next_offset,
            items: operations.items,
          },
          mcp: {
            protocolVersions: [...SUPPORTED_PROTOCOL_VERSIONS],
            transport: 'stdio',
            workspaceRestricted: true,
            projectState: state.mode,
          },
        };
      },
    },
    {
      name: 'project.create',
      title: 'Create project session',
      description:
        'Start a durable authoring session for a new project, or fork a saved project with source. ' +
        'One session per server process; the session journal survives restarts and can be resumed ' +
        'by the headless CLI. Returns the session revision to pin later edits to.',
      inputSchema: {
        type: 'object', additionalProperties: false, required: ['name', 'brief'],
        properties: {
          name: slug,
          brief: {type: 'string', minLength: 1, maxLength: 1800, description: 'What this project should become, in plain words.'},
          source: {...basename, description: 'Existing saved project basename to fork as a working copy.'},
        },
      },
      outputSchema: looseObject({name: {type: 'string'}, revision: {type: 'integer'}}, ['name', 'revision']),
      annotations: {readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false},
      async handler(args, ctx) {
        if (state.mode === 'session') {
          throw new McpToolError('session_active',
            `Session "${state.sessionName}" is already active in this server process. Save it, then restart the MCP server to start another session.`);
        }
        ctx.progress({progress: 0, total: 1, message: 'Starting authoring session'});
        const result = asObject(await ctx.engine.run('session_create', {
          name: args.name,
          brief: {request: args.brief},
          ...(args.source !== undefined ? {source: args.source} : {}),
        }), 'session_create result');
        state.mode = 'session';
        state.sessionName = String(args.name);
        state.projectName = args.source !== undefined ? String(args.source) : undefined;
        ctx.progress({progress: 1, total: 1, message: 'Session ready'});
        return {...result, mode: state.mode};
      },
    },
    {
      name: 'project.open',
      title: 'Open saved project',
      description:
        'Load a saved project (projects/<name>.veltris.json) into the engine for inspection. ' +
        'Read-only: edits require project.create with source to fork a working copy. ' +
        'Cannot run while an authoring session is active.',
      inputSchema: {
        type: 'object', additionalProperties: false, required: ['name'],
        properties: {name: basename},
      },
      outputSchema: looseObject({name: {type: 'string'}, revision: {type: 'integer'}, stats: {type: 'object'}}, ['name', 'revision', 'stats']),
      annotations: {readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false},
      async handler(args, ctx) {
        if (state.mode === 'session') {
          throw new McpToolError('session_active',
            `Session "${state.sessionName}" is active; project.open is unavailable. Use project.create with source in a fresh server process to fork another project.`);
        }
        const opened = asObject(await ctx.engine.run('open_project', {name: args.name}), 'open_project result');
        const stats = asObject(await ctx.engine.run('stats'), 'stats result');
        state.mode = 'open';
        state.projectName = String(args.name);
        state.sessionName = undefined;
        return {name: args.name, id: opened.id, revision: opened.revision, stats, mode: state.mode};
      },
    },
    {
      name: 'project.save',
      title: 'Save project',
      description:
        'Save the current scene as a NEW projects/<name>.veltris.json inside the workspace. ' +
        'Never overwrites an existing file; choose a fresh name for each save. ' +
        'expectedRevision defaults to the current scene revision.',
      inputSchema: {
        type: 'object', additionalProperties: false, required: ['name'],
        properties: {
          name: basename,
          expectedRevision: {type: 'integer', minimum: 0, description: 'Scene revision this save is pinned to.'},
        },
      },
      outputSchema: looseObject({
        name: {type: 'string'}, file: {type: 'string'}, bytes: {type: 'integer'},
        sha256: {type: 'string'}, revision: {type: 'integer'},
      }, ['name', 'file', 'bytes', 'sha256', 'revision']),
      annotations: {readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false},
      async handler(args, ctx) {
        ctx.progress({progress: 0, total: 1, message: 'Saving project'});
        const revision = typeof args.expectedRevision === 'number' ? args.expectedRevision : await ctx.engine.revision();
        const saved = asObject(await ctx.engine.run('save_project', {name: args.name}, revision), 'save_project result');
        ctx.progress({progress: 1, total: 1, message: 'Saved'});
        return saved;
      },
    },
    {
      name: 'project.inspect',
      title: 'Inspect project',
      description:
        'Inspect the loaded scene (counts, revision, validity, session state), or, when name is given, ' +
        'summarize a saved project file on disk without loading it.',
      inputSchema: {
        type: 'object', additionalProperties: false,
        properties: {name: {...basename, description: 'Saved project basename to summarize from disk instead of the loaded scene.'}},
      },
      outputSchema: looseObject({mode: {type: 'string'}}, ['mode']),
      annotations: {readOnlyHint: true, idempotentHint: true, openWorldHint: false},
      async handler(args, ctx) {
        if (args.name !== undefined) {
          const file = `projects/${String(args.name)}.veltris.json`;
          const bytes = ctx.workspace.readFile(file);
          let parsed: unknown;
          try { parsed = JSON.parse(bytes.toString('utf8')); }
          catch { throw new McpToolError('invalid_project', `${file} is not valid JSON.`); }
          const scene = isRecord(parsed) && isRecord(parsed.scene) ? parsed.scene : parsed;
          if (!isRecord(scene) || !Array.isArray(scene.objects) || !Array.isArray(scene.meshes) || !Array.isArray(scene.materials)) {
            throw new McpToolError('invalid_project', `${file} is not an editable Veltris scene.`);
          }
          return {
            mode: 'file',
            name: args.name,
            file,
            bytes: bytes.byteLength,
            sha256: createHash('sha256').update(bytes).digest('hex'),
            sceneId: scene.id ?? null,
            sceneName: scene.name ?? null,
            objects: scene.objects.length,
            meshes: scene.meshes.length,
            materials: scene.materials.length,
          };
        }
        const stats = asObject(await ctx.engine.run('stats'), 'stats result');
        const out: JsonObject = {mode: state.mode, stats};
        if (state.mode === 'session') out.session = await ctx.engine.run('session_status');
        if (state.projectName) out.projectName = state.projectName;
        if (state.sessionName) out.sessionName = state.sessionName;
        return out;
      },
    },
    {
      name: 'project.list-objects',
      title: 'List scene objects',
      description:
        'Page through objects in the loaded scene with hierarchy, kind, mesh/material links and local ' +
        'transforms. Filter by substring, kind, parent (null for roots) or a semantic query.',
      inputSchema: {
        type: 'object', additionalProperties: false,
        properties: {
          filter: {type: 'string', maxLength: 180, description: 'Substring matched against object id and name.'},
          kind: {type: 'string', maxLength: 180, description: 'Object kind, e.g. mesh, camera, light, group.'},
          parentId: {description: 'Parent object id, or null for root objects.'},
          query: {type: 'string', maxLength: 180, description: 'Words matched across object, ancestor names and asset ids.'},
          visible: {type: 'boolean'},
          ...pageProps,
        },
      },
      outputSchema: looseObject({
        revision: {type: 'integer'}, total: {type: 'integer'}, items: {type: 'array'},
      }, ['revision', 'total', 'items']),
      annotations: {readOnlyHint: true, idempotentHint: true, openWorldHint: false},
      async handler(args, ctx) {
        const engineArgs: JsonObject = {offset: args.offset ?? 0, limit: args.limit ?? 16};
        if (args.filter !== undefined) engineArgs.filter = args.filter;
        if (args.kind !== undefined) engineArgs.kind = args.kind;
        if (args.query !== undefined) engineArgs.query = args.query;
        if (args.visible !== undefined) engineArgs.visible = args.visible;
        if ('parentId' in args) {
          if (args.parentId !== null && typeof args.parentId !== 'string') {
            throw new McpToolError('invalid_arguments', 'parentId must be an object id string or null.');
          }
          engineArgs.parent_id = args.parentId;
        }
        const page = asObject(await ctx.engine.run('find_objects', engineArgs), 'find_objects result');
        return {
          revision: page.revision,
          sceneId: page.scene_id,
          total: page.total,
          offset: page.offset,
          nextOffset: page.next_offset,
          items: page.items,
        };
      },
    },
    {
      name: 'project.validate',
      title: 'Validate scene',
      description: 'Run the native scene validation and report counts, unique triangles, history and validity.',
      inputSchema: {type: 'object', additionalProperties: false, properties: {}},
      outputSchema: looseObject({valid: {type: 'boolean'}, revision: {type: 'integer'}}, ['valid', 'revision']),
      annotations: {readOnlyHint: true, idempotentHint: true, openWorldHint: false},
      async handler(_args, ctx) {
        return asObject(await ctx.engine.run('validate_scene'), 'validate_scene result');
      },
    },
    {
      name: 'project.list',
      title: 'List saved projects',
      description: 'Page through saved projects in the workspace projects/ folder, newest first.',
      inputSchema: {
        type: 'object', additionalProperties: false,
        properties: {
          filter: {type: 'string', maxLength: 180, description: 'Substring matched against project names.'},
          ...pageProps,
        },
      },
      outputSchema: looseObject({total: {type: 'integer'}, items: {type: 'array'}}, ['total', 'items']),
      annotations: {readOnlyHint: true, idempotentHint: true, openWorldHint: false},
      async handler(args, ctx) {
        const page = asObject(await ctx.engine.run('projects', {
          ...(args.filter !== undefined ? {filter: args.filter} : {}),
          offset: args.offset ?? 0,
          limit: args.limit ?? 16,
        }), 'projects result');
        return {total: page.total, offset: page.offset, nextOffset: page.next_offset, items: page.items};
      },
    },
  ];
}

export const CAPABILITIES_URI = 'veltris://engine/capabilities';
export const PROJECT_URI_PREFIX = 'veltris://projects/';

export function projectResourceUri(name: string): string {
  return PROJECT_URI_PREFIX + encodeURIComponent(name);
}

/**
 * Built-in resources: the engine capability document and every saved
 * project file. Reads are workspace-restricted and symlink-checked.
 */
export function createCoreResources(): McpResourceProvider {
  return {
    async list(ctx: McpToolContext) {
      const resources = [{
        uri: CAPABILITIES_URI,
        name: 'engine-capabilities',
        title: 'Veltris engine capabilities',
        description: 'Release, native core and the full headless operation registry as JSON.',
        mimeType: 'application/json',
      }];
      let offset = 0;
      for (let page = 0; page < 5; page++) {
        const result = asObject(await ctx.engine.run('projects', {offset, limit: 40}), 'projects result');
        const items = Array.isArray(result.items) ? result.items : [];
        for (const item of items) {
          if (!isRecord(item) || typeof item.name !== 'string') continue;
          resources.push({
            uri: projectResourceUri(item.name),
            name: item.name,
            title: item.name,
            description: 'Saved editable Veltris project (native scene JSON).',
            mimeType: 'application/json',
            ...(typeof item.bytes === 'number' ? {size: item.bytes} : {}),
          } as typeof resources[number]);
        }
        if (typeof result.next_offset !== 'number') break;
        offset = result.next_offset;
      }
      return resources;
    },
    templates() {
      return [{
        uriTemplate: PROJECT_URI_PREFIX + '{name}',
        name: 'saved-project',
        title: 'Saved Veltris project',
        description: 'projects/{name}.veltris.json inside the workspace; {name} is the URL-encoded basename.',
        mimeType: 'application/json',
      }];
    },
    async read(uri: string, ctx: McpToolContext) {
      if (uri === CAPABILITIES_URI) {
        const version = asObject(await ctx.engine.run('version'), 'version result');
        const operations: unknown[] = [];
        let offset = 0;
        for (;;) {
          const page = asObject(await ctx.engine.run('capabilities', {offset, limit: 40}), 'capabilities result');
          if (Array.isArray(page.items)) operations.push(...page.items);
          if (typeof page.next_offset !== 'number') break;
          offset = page.next_offset;
        }
        const document = {
          product: version.product,
          release: version.release,
          protocol: version.protocol,
          native: version.native,
          operationCount: version.operation_count,
          mcpProtocolVersions: [...SUPPORTED_PROTOCOL_VERSIONS],
          operations,
        };
        return [{uri, mimeType: 'application/json', text: JSON.stringify(document, null, 2)}];
      }
      if (uri.startsWith(PROJECT_URI_PREFIX)) {
        let name: string;
        try { name = decodeURIComponent(uri.slice(PROJECT_URI_PREFIX.length)); }
        catch { throw new McpToolError('invalid_path', 'Project resource URI is not valid percent-encoding.'); }
        if (!/^[A-Za-z0-9][A-Za-z0-9 _-]{0,79}$/.test(name)) {
          throw new McpToolError('invalid_path', 'Project resource name must be a plain basename.');
        }
        const bytes = ctx.workspace.readFile(`projects/${name}.veltris.json`);
        return [{uri, mimeType: 'application/json', text: bytes.toString('utf8')}];
      }
      return null;
    },
  };
}
