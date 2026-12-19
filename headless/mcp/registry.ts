/**
 * Tool/resource registries: the plug-in surface other Veltris agents use.
 *
 * A tool is registered once with its JSON Schema and handler; the server
 * derives tools/list, argument validation, timeouts and error shaping from
 * the registration. Registration is fail-fast: duplicate or malformed names
 * and schemas throw at startup, never at call time, so tools/list can never
 * advertise a tool that cannot run.
 */
import {
  isRecord,
  type JsonObject,
  type JsonSchema,
  type McpResourceProvider,
  type McpToolDefinition,
  type ResourceDescriptor,
  type ResourceTemplateDescriptor,
} from './types';

const TOOL_NAME = /^[A-Za-z0-9_.\-]{1,128}$/;

/** Keywords validateAgainstSchema actually enforces (plus annotations).
 *  Anything else (exclusiveMinimum, anyOf, multipleOf, ...) would be
 *  advertised to clients but silently unenforced, so registration fails
 *  fast instead -- the registry's stated contract (independent QA). */
const SUPPORTED_SCHEMA_KEYWORDS = new Set([
  'type', 'description', 'title', 'default', 'examples',
  'properties', 'required', 'additionalProperties', 'items',
  'enum', 'const', 'minLength', 'maxLength', 'pattern',
  'minimum', 'maximum', 'minItems', 'maxItems',
]);

function checkSchema(input: JsonSchema, where: string, depth = 0): void {
  if (!isRecord(input) || depth > 16) throw new Error(`Invalid JSON schema at ${where}`);
  const schema = input as JsonSchema;
  for (const key of Object.keys(schema)) {
    if (!SUPPORTED_SCHEMA_KEYWORDS.has(key)) {
      throw new Error(
        `Unsupported schema keyword "${key}" at ${where}: it would be advertised ` +
        'but not enforced. Use the supported subset or extend validateAgainstSchema.');
    }
  }
  if (schema.type !== undefined && !['object', 'array', 'string', 'number', 'integer', 'boolean', 'null'].includes(schema.type)) {
    throw new Error(`Unsupported schema type at ${where}: ${String(schema.type)}`);
  }
  if (schema.pattern !== undefined) {
    try { new RegExp(schema.pattern); } catch { throw new Error(`Invalid schema pattern at ${where}`); }
  }
  for (const [key, child] of Object.entries(schema.properties ?? {})) checkSchema(child, `${where}.${key}`, depth + 1);
  if (schema.items) checkSchema(schema.items, `${where}[]`, depth + 1);
  for (const key of schema.required ?? []) {
    if (schema.properties && !Object.prototype.hasOwnProperty.call(schema.properties, key)) {
      throw new Error(`Schema at ${where} requires undeclared property "${key}"`);
    }
  }
}

/**
 * Validate a value against the supported JSON Schema subset. Returns a list
 * of human-readable problems (empty when valid). Unknown schema keywords are
 * ignored for validation but still advertised to clients verbatim.
 */
export function validateAgainstSchema(
  schema: JsonSchema, value: unknown, path = 'arguments', depth = 0,
): string[] {
  const problems: string[] = [];
  const fail = (message: string) => problems.push(`${path}: ${message}`);
  // Registered schemas are depth-capped at 16, but direct callers with a
  // hand-built schema/value pair must get a problem, not a RangeError.
  if (depth > 64) { fail('nested too deep'); return problems; }

  if (schema.const !== undefined && value !== schema.const) fail(`must equal ${JSON.stringify(schema.const)}`);
  if (schema.enum !== undefined && !schema.enum.some(option => option === value)) {
    fail(`must be one of ${schema.enum.map(o => JSON.stringify(o)).join(', ')}`);
  }
  switch (schema.type) {
    case 'object': {
      if (!isRecord(value)) { fail('must be an object'); break; }
      for (const key of schema.required ?? []) {
        if (!Object.prototype.hasOwnProperty.call(value, key) || value[key] === undefined)
          fail(`missing required property "${key}"`);
      }
      const properties = schema.properties ?? {};
      for (const [key, child] of Object.entries(value)) {
        // Own-property check: '__proto__'/'constructor' must not match via
        // the prototype chain and slip past additionalProperties:false.
        if (Object.prototype.hasOwnProperty.call(properties, key))
          problems.push(...validateAgainstSchema(properties[key]!, child, `${path}.${key}`, depth + 1));
        else if (schema.additionalProperties === false) fail(`unexpected property "${key}"`);
      }
      break;
    }
    case 'array': {
      if (!Array.isArray(value)) { fail('must be an array'); break; }
      if (schema.minItems !== undefined && value.length < schema.minItems) fail(`must contain at least ${schema.minItems} item(s)`);
      if (schema.maxItems !== undefined && value.length > schema.maxItems) fail(`must contain at most ${schema.maxItems} item(s)`);
      if (schema.items) value.forEach((item, i) => problems.push(...validateAgainstSchema(schema.items!, item, `${path}[${i}]`, depth + 1)));
      break;
    }
    case 'string': {
      if (typeof value !== 'string') { fail('must be a string'); break; }
      if (schema.minLength !== undefined && value.length < schema.minLength) fail(`must be at least ${schema.minLength} characters`);
      if (schema.maxLength !== undefined && value.length > schema.maxLength) fail(`must be at most ${schema.maxLength} characters`);
      if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(value)) fail(`must match pattern ${schema.pattern}`);
      break;
    }
    case 'number':
    case 'integer': {
      if (typeof value !== 'number' || !Number.isFinite(value)) { fail('must be a finite number'); break; }
      if (schema.type === 'integer' && !Number.isSafeInteger(value)) fail('must be an integer');
      if (schema.minimum !== undefined && value < schema.minimum) fail(`must be >= ${schema.minimum}`);
      if (schema.maximum !== undefined && value > schema.maximum) fail(`must be <= ${schema.maximum}`);
      break;
    }
    case 'boolean':
      if (typeof value !== 'boolean') fail('must be a boolean');
      break;
    case 'null':
      if (value !== null) fail('must be null');
      break;
    default:
      break;
  }
  return problems;
}

export class ToolRegistry {
  private tools = new Map<string, McpToolDefinition>();

  register(tool: McpToolDefinition): this {
    if (!TOOL_NAME.test(tool.name)) {
      throw new Error(`Invalid MCP tool name "${tool.name}": use 1-128 characters of [A-Za-z0-9_.-]`);
    }
    if (this.tools.has(tool.name)) throw new Error(`Duplicate MCP tool registration: ${tool.name}`);
    if (!tool.description?.trim()) throw new Error(`MCP tool ${tool.name} needs a description`);
    if (typeof tool.handler !== 'function') throw new Error(`MCP tool ${tool.name} needs a handler`);
    if (tool.inputSchema?.type !== 'object') throw new Error(`MCP tool ${tool.name} inputSchema must be an object schema`);
    checkSchema(tool.inputSchema, `${tool.name}.inputSchema`);
    if (tool.outputSchema) {
      if (tool.outputSchema.type !== 'object') throw new Error(`MCP tool ${tool.name} outputSchema must be an object schema`);
      checkSchema(tool.outputSchema, `${tool.name}.outputSchema`);
    }
    if (tool.timeoutMs !== undefined && (!Number.isFinite(tool.timeoutMs) || tool.timeoutMs <= 0)) {
      throw new Error(`MCP tool ${tool.name} timeoutMs must be positive`);
    }
    this.tools.set(tool.name, tool);
    return this;
  }

  registerAll(tools: Iterable<McpToolDefinition>): this {
    for (const tool of tools) this.register(tool);
    return this;
  }

  get(name: string): McpToolDefinition | undefined {
    return this.tools.get(name);
  }

  has(name: string): boolean {
    return this.tools.has(name);
  }

  get size(): number {
    return this.tools.size;
  }

  /** Registration order is preserved; it is the tools/list order. */
  list(): McpToolDefinition[] {
    return [...this.tools.values()];
  }
}

export class ResourceRegistry {
  private providers: McpResourceProvider[] = [];

  register(provider: McpResourceProvider): this {
    if (typeof provider.list !== 'function' || typeof provider.read !== 'function') {
      throw new Error('MCP resource provider needs list() and read()');
    }
    this.providers.push(provider);
    return this;
  }

  registerAll(providers: Iterable<McpResourceProvider>): this {
    for (const provider of providers) this.register(provider);
    return this;
  }

  get size(): number {
    return this.providers.length;
  }

  async list(ctx: Parameters<McpResourceProvider['list']>[0]): Promise<ResourceDescriptor[]> {
    const seen = new Set<string>();
    const out: ResourceDescriptor[] = [];
    for (const provider of this.providers) {
      for (const resource of await provider.list(ctx)) {
        if (seen.has(resource.uri)) continue;
        seen.add(resource.uri);
        out.push(resource);
      }
    }
    return out;
  }

  templates(): ResourceTemplateDescriptor[] {
    return this.providers.flatMap(provider => provider.templates?.() ?? []);
  }

  async read(uri: string, ctx: Parameters<McpResourceProvider['read']>[1]) {
    for (const provider of this.providers) {
      const contents = await provider.read(uri, ctx);
      if (contents) return contents;
    }
    return null;
  }
}

export type {JsonObject};
