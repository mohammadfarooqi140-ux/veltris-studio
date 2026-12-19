/**
 * Semantic-geometry MCP tools (alpha.5): selection, alignment, snapping,
 * spatial constraints, wall thickness, clearance, hole reconstruction and
 * projection UVs, wrapping semantic/ (Specialist 3).
 *
 * Input is inline named objects — {id?, name?, position?, mesh:{name?,
 * positions, indices, normals?, uvs?, faceMaterialIds?}} — because semantic
 * queries are about named parts and materials, which a merged GLB loses.
 * Read-only tools never write; semantic.fill_holes / semantic.uv write a
 * NEW exports/semantic/<output_name>-*.json only when output_name is given
 * (never overwriting, workspace-guarded like geometry tools).
 */
import {
  McpToolError, type JsonObject, type JsonSchema, type McpToolContext, type McpToolDefinition,
} from '../headless/mcp/types';
import type { SemanticMesh, SemanticObject } from '../semantic/index';

// Cold start: semantic/ implementation loads on the first semantic.*
// call, not at registry advertisement (see geometry-tools.ts).
type Semantic = typeof import('../semantic/index');
let SemanticError: Semantic['SemanticError'];
let alignObjects: Semantic['alignObjects'];
let checkConstraints: Semantic['checkConstraints'];
let clearanceBetween: Semantic['clearanceBetween'];
let distributeObjects: Semantic['distributeObjects'];
let fillHoles: Semantic['fillHoles'];
let generateUvs: Semantic['generateUvs'];
let selectFaces: Semantic['selectFaces'];
let snapPoint: Semantic['snapPoint'];
let solveConstraints: Semantic['solveConstraints'];
let wallThickness: Semantic['wallThickness'];
let implReady: Promise<void> | undefined;
function loadImpl(): Promise<void> {
  implReady ??= (async () => {
    ({ SemanticError, alignObjects, checkConstraints, clearanceBetween, distributeObjects,
       fillHoles, generateUvs, selectFaces, snapPoint, solveConstraints, wallThickness }
      = await import('../semantic/index'));
  })();
  return implReady;
}

const numberArray: JsonSchema = { type: 'array', items: { type: 'number' }, maxItems: 3_000_000 };
const vec3: JsonSchema = { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 };
const meshSchema: JsonSchema = {
  type: 'object', additionalProperties: false, required: ['positions', 'indices'],
  description: 'Inline triangle mesh: positions = xyz triples (metres), indices = triangle triples.',
  properties: {
    name: { type: 'string', maxLength: 120 },
    positions: numberArray,
    indices: { type: 'array', items: { type: 'integer' }, maxItems: 3_000_000 },
    normals: numberArray,
    uvs: numberArray,
    faceMaterialIds: {
      type: 'array', maxItems: 1_000_000,
      items: { description: 'A material ID string or null, one per triangle.' },
    },
    materialId: { type: 'string', maxLength: 180, description: 'Whole-mesh material when faceMaterialIds is absent.' },
  },
};
const objectsSchema: JsonSchema = {
  type: 'array', minItems: 1, maxItems: 256,
  description: 'Named objects with inline meshes. Ids must be unique.',
  items: {
    type: 'object', additionalProperties: false, required: ['mesh'],
    properties: {
      id: { type: 'string', maxLength: 180 },
      name: { type: 'string', maxLength: 180 },
      position: vec3,
      mesh: meshSchema,
    },
  },
};
const freeObject = (description: string): JsonSchema => ({ type: 'object', description });
const basename: JsonSchema = {
  type: 'string', minLength: 1, maxLength: 64,
  pattern: '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$',
  description: 'Output basename (no extension/path). Existing files are never overwritten.',
};

function asMesh(raw: unknown): SemanticMesh {
  const m = raw as Record<string, unknown>;
  return {
    name: m.name as string | undefined,
    positions: m.positions as number[],
    indices: m.indices as number[],
    normals: m.normals as number[] | undefined,
    uvs: m.uvs as number[] | undefined,
    faceMaterialIds: m.faceMaterialIds as (string | null)[] | undefined,
    materialId: (m.materialId as string | undefined) ?? null,
  };
}
function asObjects(raw: unknown): SemanticObject[] {
  if (!Array.isArray(raw)) throw new McpToolError('invalid_arguments', 'objects must be an array');
  return raw.map((entry) => {
    const o = entry as Record<string, unknown>;
    return {
      id: o.id as string | undefined,
      name: o.name as string | undefined,
      position: o.position as SemanticObject['position'],
      mesh: asMesh(o.mesh),
    };
  });
}
/** SemanticError codes pass through so callers can branch on them. */
function guard<T>(fn: () => T): T {
  try { return fn(); } catch (error) {
    if (error instanceof SemanticError) throw new McpToolError(error.code, error.message);
    throw error;
  }
}
const tool = (
  name: string, title: string, description: string,
  properties: Record<string, JsonSchema>, required: string[],
  handler: McpToolDefinition['handler'], readOnly = true,
): McpToolDefinition => ({
  name, title, description,
  inputSchema: { type: 'object', additionalProperties: false, required, properties },
  annotations: { readOnlyHint: readOnly, destructiveHint: false, openWorldHint: false },
  timeoutMs: 900_000,
  handler: async (args, ctx) => { await loadImpl(); return handler(args, ctx); },
});
function maybeWrite(ctx: McpToolContext, args: JsonObject, suffix: string, payload: unknown) {
  if (args.output_name === undefined) return undefined;
  return ctx.workspace.writeNewFile(
    `exports/semantic/${String(args.output_name)}${suffix}.json`,
    JSON.stringify(payload, null, 2) + '\n');
}

export function createSemanticTools(): McpToolDefinition[] {
  return [
    tool('semantic.select', 'Select faces semantically',
      'Select faces by meaning across named objects: query = {namePattern? (glob * ?), materials? (ids or null), ' +
      'region? ({type:box|sphere|halfspace|cylinder,...} on face centroids, world metres), ' +
      'normal? ({direction, maxAngleDeg, absolute?}), area? ({min?,max?} m²), component? (largest|smallest|all), ' +
      'invert?, maxReturn?}. Criteria AND together; result carries per-object face indices, materials, bounds ' +
      'and a per-criterion funnel showing which clause emptied the set. Read-only.',
      { objects: objectsSchema, query: freeObject('Selection query; see tool description.') },
      ['objects'],
      async (args) => guard(() => ({
        tool: 'semantic.select',
        ...selectFaces(asObjects(args.objects), (args.query ?? {}) as never),
      })) as unknown as JsonObject),

    tool('semantic.align', 'Align or distribute objects',
      'Compute exact translations aligning objects on an axis (mode min|center|max|centroid, to a reference ' +
      'object or explicit target), or distributing centres evenly (distribute:true, endpoints fixed). ' +
      'Returns moves only; nothing is mutated — apply translations to object positions. Read-only.',
      {
        objects: objectsSchema,
        axis: { type: 'string', enum: ['x', 'y', 'z'] },
        mode: { type: 'string', enum: ['min', 'center', 'max', 'centroid'] },
        reference: { type: 'string', maxLength: 180 },
        target: { type: 'number' },
        distribute: { type: 'boolean' },
      },
      ['objects', 'axis'],
      async (args) => guard(() => ({
        tool: 'semantic.align',
        ...(args.distribute
          ? distributeObjects(asObjects(args.objects), args.axis as never)
          : alignObjects(asObjects(args.objects), {
              axis: args.axis as never, mode: args.mode as never,
              reference: args.reference as string | undefined,
              target: args.target as number | undefined,
            })),
      })) as unknown as JsonObject),

    tool('semantic.snap', 'Snap a point',
      'Snap a point to the nearest candidate: options = {modes? (grid|vertex|edge|face), gridSize?, ' +
      'gridOrigin?, maxDistance?, axes?}. Geometry modes search the given objects (exact closest point on ' +
      'triangles/edges/vertices); all candidates are returned ranked. Read-only.',
      {
        point: vec3,
        objects: { ...objectsSchema, minItems: 0 },
        options: freeObject('Snap options; see tool description.'),
      },
      ['point'],
      async (args) => guard(() => ({
        tool: 'semantic.snap',
        ...snapPoint(args.point as never, args.objects ? asObjects(args.objects) : [], (args.options ?? {}) as never),
      })) as unknown as JsonObject),

    tool('semantic.constraints', 'Check or solve spatial constraints',
      'Check spatial constraints exactly (clearance is true triangle distance, not AABB): each constraint is ' +
      '{type:minClearance|maxClearance|nonIntersecting, a, b, distance?} | {type:aligned|coplanar, objects, axis, mode?, tolerance?} | ' +
      '{type:inside, object, region:{min,max}} | {type:centroidDistance, a, b, distance, tolerance?} | ' +
      '{type:parallel|perpendicular, a, b, toleranceDeg?}. With solve:true, translation-only projection moves ' +
      'movable objects (default all) until satisfied or maxIterations; unsolved constraints keep measured ' +
      'residuals — conflicts are reported, never faked. Angular/nonIntersecting are check-only. Read-only.',
      {
        objects: objectsSchema,
        constraints: { type: 'array', maxItems: 512, items: freeObject('One spatial constraint; see tool description.') },
        solve: { type: 'boolean' },
        movable: { type: 'array', maxItems: 256, items: { type: 'string', maxLength: 180 } },
        max_iterations: { type: 'integer', minimum: 1, maximum: 10_000 },
      },
      ['objects', 'constraints'],
      async (args) => guard(() => {
        const objects = asObjects(args.objects);
        const constraints = args.constraints as never[];
        return {
          tool: 'semantic.constraints',
          ...(args.solve
            ? solveConstraints(objects, constraints, {
                movable: args.movable as string[] | undefined,
                maxIterations: args.max_iterations as number | undefined,
              })
            : { results: checkConstraints(objects, constraints) }),
        };
      }) as unknown as JsonObject),

    tool('semantic.thickness', 'Wall thickness analysis',
      'Local wall thickness by inward-normal rays from face centroids to the first opposing wall. ' +
      'options = {thinThreshold? (m, default 0.001), maxSamples?, maxListed?}. Reports distribution, ' +
      'area-weighted median (headline thickness), thin faces, per-material breakdown and no-hit count for ' +
      'open shells — thickness is never invented where the ray escapes. Read-only.',
      { mesh: meshSchema, options: freeObject('Thickness options; see tool description.') },
      ['mesh'],
      async (args) => guard(() => ({
        tool: 'semantic.thickness',
        ...wallThickness(asMesh(args.mesh), (args.options ?? {}) as never),
      })) as unknown as JsonObject),

    tool('semantic.clearance', 'Clearance between two meshes',
      'Exact minimum surface distance between meshes a and b (BVH pair traversal, triangle–triangle), with ' +
      'witness points/faces, intersecting-pair count, and optional threshold band counting close face pairs. Read-only.',
      {
        a: meshSchema, b: meshSchema,
        threshold: { type: 'number', minimum: 0 },
        max_close_pairs: { type: 'integer', minimum: 1 },
      },
      ['a', 'b'],
      async (args) => guard(() => ({
        tool: 'semantic.clearance',
        ...clearanceBetween(asMesh(args.a), asMesh(args.b), {
          threshold: args.threshold as number | undefined,
          maxClosePairs: args.max_close_pairs as number | undefined,
        }),
      })) as unknown as JsonObject),

    tool('semantic.fill_holes', 'Reconstruct holes',
      'Fill boundary-loop holes with minimum-area triangulation (concave/curved loops; ear clipping for large ' +
      'planar loops) instead of a centroid fan. options = {maxEdges?, dpMaxEdges?, planarityTolerance?, ' +
      'requireSingleMaterial?, fillMaterial?, refine?}. Every hole is reported filled or skipped with a reason; ' +
      'watertightAfter is measured, not assumed. Returns the filled mesh inline when include_mesh or small; ' +
      'output_name also writes exports/semantic/<output_name>-filled.json (never overwrites).',
      {
        mesh: meshSchema,
        options: freeObject('Fill options; see tool description.'),
        include_mesh: { type: 'boolean' },
        output_name: basename,
      },
      ['mesh'],
      async (args, ctx) => guard(() => {
        const result = fillHoles(asMesh(args.mesh), (args.options ?? {}) as never);
        const file = maybeWrite(ctx, args, '-filled', result);
        const include = args.include_mesh === true || result.mesh.indices.length / 3 <= 5000;
        return {
          tool: 'semantic.fill_holes',
          holes: result.holes, filled: result.filled, skipped: result.skipped,
          watertightAfter: result.watertightAfter, boundaryEdgesAfter: result.boundaryEdgesAfter,
          warnings: result.warnings,
          ...(include ? { mesh: result.mesh } : { meshOmitted: 'mesh too large for inline return; use output_name' }),
          ...(file ? { files: [file] } : {}),
        };
      }) as unknown as JsonObject, false),

    tool('semantic.uv', 'Automatic projection UVs',
      'Generate UVs by projection: options = {projection: planar|box|cylindrical|spherical, axis?, uAxis?, ' +
      'center?, scaleMode?: fit|world, uvScale?, padding?}. Returns a new indexed mesh (vertices split at ' +
      'seams) plus a seam report: seam edges/length, split vertices, degenerate/mirrored UV faces, area ' +
      'distortion stats and per-region face counts. output_name also writes ' +
      'exports/semantic/<output_name>-uv.json (never overwrites).',
      {
        mesh: meshSchema,
        options: freeObject('UV options; projection is required. See tool description.'),
        include_mesh: { type: 'boolean' },
        output_name: basename,
      },
      ['mesh', 'options'],
      async (args, ctx) => guard(() => {
        const result = generateUvs(asMesh(args.mesh), args.options as never);
        const file = maybeWrite(ctx, args, '-uv', result);
        const include = args.include_mesh === true || result.mesh.indices.length / 3 <= 5000;
        return {
          tool: 'semantic.uv',
          projection: result.projection,
          seamReport: result.seamReport,
          warnings: result.warnings,
          ...(include ? { mesh: result.mesh } : { meshOmitted: 'mesh too large for inline return; use output_name' }),
          ...(file ? { files: [file] } : {}),
        };
      }) as unknown as JsonObject, false),
  ];
}
