/**
 * CAD / 3D-printing MCP tools (Alpha.9): cad.analyze / cad.export /
 * cad.import / cad.orient / cad.drawing.
 *
 * Source: exactly one of
 *   mesh  inline {name?, positions, indices, faceMaterials?} in `unit`
 *         (default millimetre; pass unit:"meter" for Veltris scene meshes)
 *   file  workspace-relative .stl / .3mf path (read via workspace guard)
 * Outputs are always NEW files under exports/cad/ (never overwrite) with
 * {file, bytes, sha256} receipts. All CAD maths is millimetres internally.
 */
import { McpToolError, type JsonObject, type JsonSchema, type McpToolContext, type McpToolDefinition } from '../headless/mcp/types';
import type { CadMesh } from './index';

// Cold start: cad09 + optimise/mesh implementations load on the first
// cad.* call, not at registry advertisement (see mcp/geometry-tools.ts).
type Cad = typeof import('./index');
type CadFormats = typeof import('./formats');
type OptimiseMesh = typeof import('../optimise/mesh');
let readStl: Cad['readStl'];
let writeStlAscii: Cad['writeStlAscii'];
let writeStlBinary: Cad['writeStlBinary'];
let scaleMesh: Cad['scaleMesh'];
let analyzePrintability: Cad['analyzePrintability'];
let suggestOrientation: Cad['suggestOrientation'];
let rotateMesh: Cad['rotateMesh'];
let sitOnPlate: Cad['sitOnPlate'];
let read3mf: CadFormats['read3mf'];
let write3mf: CadFormats['write3mf'];
let writeStepAp214: CadFormats['writeStepAp214'];
let writeDrawingSvg: CadFormats['writeDrawingSvg'];
let STEP_FEASIBILITY: CadFormats['STEP_FEASIBILITY'];
let meshStats: OptimiseMesh['meshStats'];
let implReady: Promise<void> | undefined;
function loadImpl(): Promise<void> {
  implReady ??= (async () => {
    const [cad, formats, mesh] = await Promise.all([
      import('./index'), import('./formats'), import('../optimise/mesh'),
    ]);
    ({ readStl, writeStlAscii, writeStlBinary, scaleMesh,
       analyzePrintability, suggestOrientation, rotateMesh, sitOnPlate } = cad);
    ({ read3mf, write3mf, writeStepAp214, writeDrawingSvg, STEP_FEASIBILITY } = formats);
    ({ meshStats } = mesh);
  })();
  return implReady;
}

const MAX_FILE_BYTES = 64 * 1024 * 1024;
const fail = (code: string, message: string): never => { throw new McpToolError(code, message); };

const basename: JsonSchema = {
  type: 'string', minLength: 1, maxLength: 64, pattern: '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$',
  description: 'Output basename (no extension, no path). Existing files are never overwritten.',
};
const sourceProps: Record<string, JsonSchema> = {
  mesh: {
    type: 'object', additionalProperties: false, required: ['positions', 'indices'],
    description: 'Inline triangle mesh. positions = xyz triples in `unit`, indices = triangle triples.',
    properties: {
      name: { type: 'string', maxLength: 120 },
      positions: { type: 'array', items: { type: 'number' }, maxItems: 3_000_000 },
      indices: { type: 'array', items: { type: 'integer' }, maxItems: 3_000_000 },
      faceMaterials: { type: 'array', maxItems: 1_000_000, items: { description: 'Material name string or null, one per triangle.' } },
    },
  },
  file: {
    type: 'string', minLength: 1, maxLength: 512,
    description: 'Workspace-relative .stl or .3mf path, e.g. exports/cad/part.stl. Absolute paths and .. are rejected.',
  },
  unit: { type: 'string', enum: ['millimeter', 'centimeter', 'meter', 'inch'],
    description: 'Unit of the inline mesh (default millimeter). Ignored for file sources (3MF carries its unit; STL is assumed millimetre).' },
};
const materialProp: JsonSchema = {
  // Literal copy of Object.keys(PRINT_MATERIALS); pinned by mcp/cold-start.test.ts.
  type: 'string', enum: ['pla', 'petg', 'abs', 'tpu', 'resin'],
  description: 'Print material preset (default pla).',
};
const UNIT_SCALE: Record<string, number> = { millimeter: 1, centimeter: 10, meter: 1000, inch: 25.4 };

function loadMesh(args: JsonObject, ctx: McpToolContext): { mesh: CadMesh; meshes: CadMesh[]; source: JsonObject; warnings: string[] } {
  const hasMesh = args.mesh !== undefined, hasFile = args.file !== undefined;
  if (hasMesh === hasFile) fail('invalid_arguments', 'Give exactly one source: mesh (inline) or file (workspace .stl/.3mf).');
  if (hasMesh) {
    const m = args.mesh as Record<string, unknown>;
    const positions = m.positions as number[], indices = m.indices as number[];
    if (!Array.isArray(positions) || positions.length % 3) fail('invalid_arguments', 'mesh.positions must be xyz triples.');
    if (!Array.isArray(indices) || indices.length % 3) fail('invalid_arguments', 'mesh.indices must be triangle triples.');
    if (indices.length / 3 > 1_000_000) fail('result_limit', 'Inline mesh exceeds 1,000,000 triangles.');
    const mesh: CadMesh = { name: String(m.name ?? 'inline-part'), positions, indices,
      ...(Array.isArray(m.faceMaterials) ? { faceMaterials: m.faceMaterials as (string | null)[] } : {}) };
    const unit = String(args.unit ?? 'millimeter');
    if (!Object.hasOwn(UNIT_SCALE, unit)) fail('invalid_arguments', `unknown unit "${unit}"`);
    const scaled = UNIT_SCALE[unit] === 1 ? mesh : scaleMesh(mesh, UNIT_SCALE[unit]!);
    return { mesh: scaled, meshes: [scaled], source: { kind: 'inline', name: scaled.name, unit }, warnings: [] };
  }
  const rel = String(args.file);
  const lower = rel.toLowerCase();
  if (!lower.endsWith('.stl') && !lower.endsWith('.3mf')) fail('invalid_arguments', 'file must be a workspace-relative .stl or .3mf path.');
  const bytes = ctx.workspace.readFile(rel, MAX_FILE_BYTES);
  if (lower.endsWith('.stl')) {
    const { mesh, format, warnings } = readStl(bytes);
    return { mesh, meshes: [mesh], source: { kind: 'stl', file: rel, format }, warnings };
  }
  const { meshes, unit, warnings, metadata } = read3mf(bytes);
  return { mesh: meshes[0]!, meshes, source: { kind: '3mf', file: rel, unit, objects: meshes.map(m => m.name), metadata }, warnings };
}

function summary(mesh: CadMesh): JsonObject {
  const s = meshStats(mesh);
  return { name: mesh.name ?? 'mesh', vertices: s.vertices, triangles: s.triangles, watertight: s.watertight,
    dimensionsMm: [s.boundsMax[0] - s.boundsMin[0], s.boundsMax[1] - s.boundsMin[1], s.boundsMax[2] - s.boundsMin[2]],
    volumeMm3: Math.abs(s.signedVolume), surfaceAreaMm2: s.surfaceArea } as unknown as JsonObject;
}

const tool = (name: string, title: string, description: string,
  properties: Record<string, JsonSchema>, required: string[],
  handler: McpToolDefinition['handler'], readOnly = false): McpToolDefinition => ({
  name, title, description,
  inputSchema: { type: 'object', additionalProperties: false, required, properties },
  annotations: { readOnlyHint: readOnly, destructiveHint: false, openWorldHint: false },
  timeoutMs: 900_000,
  handler: async (args, ctx) => { await loadImpl(); return handler(args, ctx); },
});

export function createCadTools(): McpToolDefinition[] {
  return [
    tool('cad.analyze', 'Analyze printability',
      'Full 3D-printability verdict for a part (inline mesh in mm by default, or workspace STL/3MF): watertightness, ' +
      'winding, build-volume fit, overhang/support area, wall thickness (inward ray casting), material preset with ' +
      'preview metadata, and a labelled filament-mass/layer estimate. Read-only.',
      { ...sourceProps, material: materialProp,
        build_volume_mm: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description: 'Printer build volume [x,y,z] mm (default 220x220x250).' },
        layer_height_mm: { type: 'number', minimum: 0.02, maximum: 1 },
        infill_pct: { type: 'number', minimum: 0, maximum: 100 },
        overhang_threshold_deg: { type: 'number', minimum: 5, maximum: 85 } },
      [],
      async (args, ctx) => {
        const { mesh, source, warnings } = loadMesh(args, ctx);
        const report = analyzePrintability(mesh, {
          material: args.material as string | undefined,
          buildVolumeMm: args.build_volume_mm as [number, number, number] | undefined,
          layerHeightMm: args.layer_height_mm as number | undefined,
          infillPct: args.infill_pct as number | undefined,
          overhangThresholdDeg: args.overhang_threshold_deg as number | undefined,
        });
        return { tool: 'cad.analyze', source, warnings, report } as unknown as JsonObject;
      }, true),

    tool('cad.export', 'Export CAD file',
      'Export a part to exports/cad/<output_name>.<ext> (new file, never overwrites). Formats: stl-binary, stl-ascii, ' +
      '3mf (materials + metadata), step (faceted AP214 subset, watertight meshes only — planar faces, no analytic ' +
      'surfaces), svg (dimensioned drawing). Units are millimetres.',
      { ...sourceProps, output_name: basename, material: materialProp,
        format: { type: 'string', enum: ['stl-binary', 'stl-ascii', '3mf', 'step', 'svg'], description: 'Export format.' },
        sit_on_plate: { type: 'boolean', description: 'Centre in x/y and drop min z to 0 before export.' } },
      ['output_name', 'format'],
      async (args, ctx) => {
        const { mesh, meshes, source, warnings } = loadMesh(args, ctx);
        const format = String(args.format);
        const prep = (m: CadMesh) => args.sit_on_plate === true ? sitOnPlate(m) : m;
        const out = `exports/cad/${String(args.output_name)}`;
        let file;
        if (format === 'stl-binary') file = ctx.workspace.writeNewFile(`${out}.stl`, writeStlBinary(prep(mesh)));
        else if (format === 'stl-ascii') file = ctx.workspace.writeNewFile(`${out}.stl`, writeStlAscii(prep(mesh)));
        else if (format === '3mf') file = ctx.workspace.writeNewFile(`${out}.3mf`, write3mf(meshes.map(prep), { material: args.material as string | undefined }));
        else if (format === 'step') file = ctx.workspace.writeNewFile(`${out}.step`, writeStepAp214(prep(mesh)));
        else if (format === 'svg') file = ctx.workspace.writeNewFile(`${out}.svg`, writeDrawingSvg(prep(mesh), { material: args.material as string | undefined }));
        else fail('invalid_arguments', `unknown format ${format}`);
        return { tool: 'cad.export', source, warnings, format, files: [file], mesh: summary(prep(mesh)),
          ...(format === 'step' ? { stepScope: STEP_FEASIBILITY } : {}) } as unknown as JsonObject;
      }),

    tool('cad.import', 'Import CAD file',
      'Import a workspace STL (binary or ascii) or 3MF file and report its meshes (dimensions, volume, watertightness). ' +
      'With output_name, also writes exports/cad/<output_name>-import.json with the full welded mesh data (mm) for ' +
      'chaining into other tools. STEP import is not supported in Alpha.9.',
      { file: sourceProps.file!, output_name: basename },
      ['file'],
      async (args, ctx) => {
        const { meshes, source, warnings } = loadMesh(args, ctx);
        const result: JsonObject = { tool: 'cad.import', source, warnings,
          meshes: meshes.map(summary) } as unknown as JsonObject;
        if (args.output_name !== undefined) {
          const file = ctx.workspace.writeNewFile(`exports/cad/${String(args.output_name)}-import.json`,
            JSON.stringify({ unit: 'millimeter', meshes }, null, 2) + '\n');
          result.files = [file];
        }
        return result;
      }),

    tool('cad.orient', 'Suggest print orientation',
      'Rank the 24 axis-aligned orientations by support area, height and base contact. With output_name, writes the ' +
      'best orientation (sitting on the plate) as exports/cad/<output_name>-oriented.stl. Arbitrary-angle search is deferred.',
      { ...sourceProps, output_name: basename,
        overhang_threshold_deg: { type: 'number', minimum: 5, maximum: 85 } },
      [],
      async (args, ctx) => {
        const { mesh, source, warnings } = loadMesh(args, ctx);
        const report = suggestOrientation(mesh, { thresholdDeg: args.overhang_threshold_deg as number | undefined });
        const result: JsonObject = { tool: 'cad.orient', source, warnings,
          best: report.best, candidates: report.candidates.slice(0, 6), note: report.note } as unknown as JsonObject;
        if (args.output_name !== undefined) {
          const oriented = sitOnPlate(rotateMesh(mesh, report.best.rotation));
          result.files = [ctx.workspace.writeNewFile(`exports/cad/${String(args.output_name)}-oriented.stl`, writeStlBinary(oriented))];
          result.orientedMesh = summary(oriented);
        }
        return result;
      }),

    tool('cad.drawing', 'Dimensioned SVG drawing',
      'Write a dimensioned three-view (front/top/side) SVG engineering drawing to exports/cad/<output_name>.svg: ' +
      'overall dimensions in mm with arrowheads, title block, volume/watertight notes. Mesh-edge projection, no hidden-line removal.',
      { ...sourceProps, output_name: basename, material: materialProp,
        title: { type: 'string', maxLength: 120 } },
      ['output_name'],
      async (args, ctx) => {
        const { mesh, source, warnings } = loadMesh(args, ctx);
        const file = ctx.workspace.writeNewFile(`exports/cad/${String(args.output_name)}.svg`,
          writeDrawingSvg(mesh, { title: args.title as string | undefined, material: args.material as string | undefined }));
        return { tool: 'cad.drawing', source, warnings, files: [file], mesh: summary(mesh) } as unknown as JsonObject;
      }),
  ];
}
