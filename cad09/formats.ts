/**
 * CAD interchange formats (Alpha.9): 3MF subset, STEP AP214 faceted subset,
 * dimensioned SVG engineering drawing. See README.md for the honest scope:
 * triangle meshes only, no analytic B-rep, no STEP import.
 */
import { type CadMesh, type Vec3, faceNormal, weldMesh, splitShells, analyzeManifold, materialPreviewMetadata, PRINT_MATERIALS } from './index';
import { at, sub, cross, len, triCount, vertCount, validateMesh, meshStats } from '../optimise/mesh';
import { readZip, writeZip } from './zip';

// Strip characters XML 1.0 cannot carry (control chars other than tab/LF/CR)
// so a mesh name can never make the package unparseable.
const escXml = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '_')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const unescXml = (s: string) => s
  .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(Math.min(parseInt(h, 16), 0x10ffff)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Math.min(Number(d), 0x10ffff)))
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const num = (x: number) => {
  if (!Number.isFinite(x)) throw new Error('non-finite coordinate in export');
  return Object.is(x, -0) ? '0' : String(Number(x.toPrecision(12)));
};

/* ---------------- 3MF subset ----------------
 * Written: OPC package, one model part, unit=millimeter, metadata,
 * basematerials (one base per face-material/material option), one mesh
 * object per input mesh, build items with identity transform.
 * Read: model part located via _rels/.rels (fallback 3D/3dmodel.model),
 * unit conversion to mm, mesh objects, component objects referencing mesh
 * objects, build item transforms (3MF 4x3 matrix), per-triangle pid/p1
 * mapped back to material names. Not supported: textures, slice extension,
 * beam lattice, production extension UUIDs (ignored on read). */

export interface ThreeMfImport { meshes: CadMesh[]; unit: string; warnings: string[]; metadata: Record<string, string> }
const UNIT_TO_MM: Record<string, number> = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };

export function write3mf(meshes: CadMesh[], opts: { material?: string; title?: string } = {}): Uint8Array {
  if (!meshes.length) throw new Error('3MF export needs at least one mesh');
  meshes.forEach(validateMesh);
  const material = materialPreviewMetadata(opts.material ?? 'pla');
  const matNames: string[] = [];
  for (const m of meshes) for (const f of m.faceMaterials ?? []) if (f && !matNames.includes(f)) matNames.push(f);
  if (!matNames.length) matNames.push(material.material);
  const colorOf = (name: string) => {
    const key = name.toLowerCase();
    const known = Object.hasOwn(PRINT_MATERIALS, key) ? PRINT_MATERIALS[key] : undefined;
    return (known?.preview.colorHex ?? material.preview.colorHex).toUpperCase() + 'FF';
  };
  const objects = meshes.map((m, oi) => {
    const verts: string[] = [];
    for (let i = 0; i < vertCount(m); i++) { const p = at(m.positions, i); verts.push(`<vertex x="${num(p[0])}" y="${num(p[1])}" z="${num(p[2])}"/>`); }
    const tris: string[] = [];
    for (let t = 0; t < triCount(m); t++) {
      // A mesh WITH faceMaterials keeps null faces unassigned (no pid/p1);
      // silently painting them with the first material would corrupt the
      // part. Only a mesh with no material data at all gets the default.
      const mat = m.faceMaterials ? m.faceMaterials[t] : matNames[0]!;
      const prop = mat ? ` pid="1" p1="${matNames.indexOf(mat)}"` : '';
      tris.push(`<triangle v1="${m.indices[t * 3]}" v2="${m.indices[t * 3 + 1]}" v3="${m.indices[t * 3 + 2]}"${prop}/>`);
    }
    return `<object id="${oi + 2}" name="${escXml(m.name ?? `mesh-${oi + 1}`)}" type="model"><mesh><vertices>${verts.join('')}</vertices><triangles>${tris.join('')}</triangles></mesh></object>`;
  });
  const items = meshes.map((_, oi) => `<item objectid="${oi + 2}"/>`).join('');
  const bases = matNames.map(n => `<base name="${escXml(n)}" displaycolor="${colorOf(n)}"/>`).join('');
  const model = `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">` +
    `<metadata name="Title">${escXml(opts.title ?? meshes[0]!.name ?? 'Veltris part')}</metadata>` +
    `<metadata name="Application">Veltris Studio Alpha.9 CAD</metadata>` +
    `<metadata name="veltris:material">${escXml(material.material)}</metadata>` +
    `<resources><basematerials id="1">${bases}</basematerials>${objects.join('')}</resources>` +
    `<build>${items}</build></model>\n`;
  const contentTypes = `<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>\n`;
  const rels = `<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>\n`;
  const enc = new TextEncoder();
  return writeZip([
    { name: '[Content_Types].xml', data: enc.encode(contentTypes) },
    { name: '_rels/.rels', data: enc.encode(rels) },
    { name: '3D/3dmodel.model', data: enc.encode(model) },
  ]);
}

const attr = (tag: string, name: string): string | null => {
  const m = new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"|\\b${name}\\s*=\\s*'([^']*)'`).exec(tag);
  return m ? unescXml(m[1] ?? m[2] ?? '') : null;
};
const reqNum = (tag: string, name: string, what: string): number => {
  const raw = attr(tag, name);
  if (raw === null || raw.trim() === '' || !Number.isFinite(Number(raw)))
    throw new Error(`3MF: ${what} has missing/invalid ${name}="${raw}"`);
  return Number(raw);
};

type Mat43 = number[]; // 3MF transform: m00 m01 m02 m10 m11 m12 m20 m21 m22 m30 m31 m32 (row-major, translation last row)
const IDENTITY43: Mat43 = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
function parseTransform(raw: string | null, what: string): Mat43 {
  if (!raw) return IDENTITY43;
  const parts = raw.trim().split(/\s+/).map(Number);
  if (parts.length !== 12 || parts.some(x => !Number.isFinite(x)))
    throw new Error(`3MF: ${what} transform must be 12 finite numbers`);
  return parts;
}
const apply43 = (m: Mat43, p: Vec3): Vec3 => [
  m[0]! * p[0] + m[3]! * p[1] + m[6]! * p[2] + m[9]!,
  m[1]! * p[0] + m[4]! * p[1] + m[7]! * p[2] + m[10]!,
  m[2]! * p[0] + m[5]! * p[1] + m[8]! * p[2] + m[11]!,
];
function compose43(a: Mat43, b: Mat43): Mat43 { // apply b, then a
  const o = apply43(a, [b[9]!, b[10]!, b[11]!]);
  const col = (c: number) => { const v = apply43(a, [b[c]!, b[c + 1]!, b[c + 2]!]); return [v[0] - a[9]!, v[1] - a[10]!, v[2] - a[11]!]; };
  const c0 = col(0), c1 = col(3), c2 = col(6);
  return [c0[0]!, c0[1]!, c0[2]!, c1[0]!, c1[1]!, c1[2]!, c2[0]!, c2[1]!, c2[2]!, o[0], o[1], o[2]];
}
const det43 = (m: Mat43) =>
  m[0]! * (m[4]! * m[8]! - m[5]! * m[7]!) - m[3]! * (m[1]! * m[8]! - m[2]! * m[7]!) + m[6]! * (m[1]! * m[5]! - m[2]! * m[4]!);

export function read3mf(bytes: Uint8Array, opts: { maxTriangles?: number } = {}): ThreeMfImport {
  const maxTriangles = opts.maxTriangles ?? 2_000_000;
  if (!Number.isSafeInteger(maxTriangles) || maxTriangles <= 0)
    throw new Error(`3MF: maxTriangles must be a positive integer, got ${String(opts.maxTriangles)}`);
  const warnings: string[] = [];
  const entries = readZip(bytes);
  const byName = new Map(entries.map(e => [e.name.replace(/^\//, ''), e.data]));
  let modelPath = '3D/3dmodel.model';
  const relsData = byName.get('_rels/.rels');
  if (relsData) {
    const rels = new TextDecoder().decode(relsData);
    const m = /<Relationship\b[^>]*Type\s*=\s*["'][^"']*3dmodel["'][^>]*>/.exec(rels) ?? /<Relationship\b[^>]*>/.exec(rels);
    const target = m ? attr(m[0], 'Target') : null;
    if (m && attr(m[0], 'TargetMode')?.toLowerCase() === 'external')
      throw new Error('3MF: model part relationship is external; refusing to follow it');
    if (target) {
      try { modelPath = decodeURIComponent(target).replace(/^\//, ''); }
      catch { modelPath = target.replace(/^\//, ''); }
    }
  } else warnings.push('3MF: no _rels/.rels; assuming 3D/3dmodel.model');
  const modelData = byName.get(modelPath);
  if (!modelData) throw new Error(`3MF: model part "${modelPath}" not found in package (entries: ${[...byName.keys()].join(', ')})`);
  const xml = new TextDecoder().decode(modelData);
  const modelTag = /<(?:\w+:)?model\b[^>]*>/.exec(xml);
  if (!modelTag) throw new Error('3MF: no <model> element');
  const unit = (attr(modelTag[0], 'unit') ?? 'millimeter').toLowerCase();
  // hasOwn: unit="__proto__" must not resolve through Object.prototype.
  const toMm = Object.hasOwn(UNIT_TO_MM, unit) ? UNIT_TO_MM[unit] : undefined;
  if (toMm === undefined) throw new Error(`3MF: unsupported unit "${unit}"`);
  // fromEntries creates own properties even for "__proto__" names.
  const metadataEntries: [string, string][] = [];
  for (const m of xml.matchAll(/<(?:\w+:)?metadata\b[^>]*>(?:<!\[CDATA\[([\s\S]*?)\]\]>|([^<]*))<\/(?:\w+:)?metadata>/g)) {
    const name = attr(m[0], 'name'); if (name) metadataEntries.push([name, m[1] !== undefined ? m[1] : unescXml(m[2]!)]);
  }
  const metadata: Record<string, string> = Object.fromEntries(metadataEntries);
  // basematerials: id -> names[]
  const baseMats = new Map<string, string[]>();
  for (const block of xml.matchAll(/<(?:\w+:)?basematerials\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?basematerials>/g)) {
    const id = attr(block[1]!, 'id'); if (!id) continue;
    baseMats.set(id, [...block[2]!.matchAll(/<(?:\w+:)?base\b[^>]*\/?>/g)].map(b => attr(b[0], 'name') ?? 'material'));
  }
  const otherPropGroups = new Set<string>();
  for (const g of xml.matchAll(/<(?:\w+:)?(colorgroup|texture2dgroup|compositematerials|multiproperties)\b([^>]*)>/g)) {
    const gid = attr(g[2]!, 'id'); if (gid) otherPropGroups.add(gid);
  }
  const warnedPropGroups = new Set<string>();
  const materialFor = (pid: string | null, pindex: string | null, what: string): string | null => {
    if (!pid) return null;
    const names = baseMats.get(pid);
    if (!names) {
      if (otherPropGroups.has(pid) && !warnedPropGroups.has(pid)) {
        warnedPropGroups.add(pid);
        warnings.push(`3MF: property group ${pid} is not basematerials (colour/texture/composite); those faces import with no material name`);
      } else if (!warnedPropGroups.has(pid)) {
        warnedPropGroups.add(pid);
        warnings.push(`3MF: ${what} references unknown property group pid=${pid}; faces import with no material name`);
      }
      return null;
    }
    const idx = pindex === null ? 0 : Number(pindex);
    if (!Number.isInteger(idx) || idx < 0 || idx >= names.length)
      throw new Error(`3MF: ${what} material index ${pindex} out of range for pid=${pid} (${names.length} base materials)`);
    return names[idx]!;
  };
  interface ObjDef { name: string; mesh?: CadMesh; components?: { objectid: string; transform: Mat43 }[] }
  const objects = new Map<string, ObjDef>();
  let totalTris = 0;
  for (const block of xml.matchAll(/<(?:\w+:)?object\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?object>/g)) {
    const id = attr(block[1]!, 'id');
    if (!id) throw new Error('3MF: <object> without id');
    if (objects.has(id)) throw new Error(`3MF: duplicate object id ${id}`);
    const name = attr(block[1]!, 'name') ?? `object-${id}`;
    const body = block[2]!;
    const meshBlock = /<(?:\w+:)?mesh>([\s\S]*?)<\/(?:\w+:)?mesh>/.exec(body);
    if (meshBlock) {
      const positions: number[] = [];
      for (const v of meshBlock[1]!.matchAll(/<(?:\w+:)?vertex\b[^>]*\/?>/g))
        positions.push(reqNum(v[0], 'x', 'vertex'), reqNum(v[0], 'y', 'vertex'), reqNum(v[0], 'z', 'vertex'));
      if (!positions.length) throw new Error(`3MF: object ${id} mesh has no vertices`);
      const vcount = positions.length / 3;
      const indices: number[] = []; const faceMaterials: (string | null)[] = [];
      for (const t of meshBlock[1]!.matchAll(/<(?:\w+:)?triangle\b[^>]*\/?>/g)) {
        const vs = [reqNum(t[0], 'v1', 'triangle'), reqNum(t[0], 'v2', 'triangle'), reqNum(t[0], 'v3', 'triangle')];
        for (const v of vs) if (!Number.isInteger(v) || v < 0 || v >= vcount)
          throw new Error(`3MF: triangle vertex index ${v} out of range (0..${vcount - 1}) in object ${id}`);
        indices.push(vs[0]!, vs[1]!, vs[2]!);
        // Triangle pid/p1 wins; otherwise the object's pid/pindex default
        // property applies (how slicers assign a whole-object material).
        const pid = attr(t[0], 'pid');
        faceMaterials.push(pid
          ? materialFor(pid, attr(t[0], 'p1'), `triangle in object ${id}`)
          : materialFor(attr(block[1]!, 'pid'), attr(block[1]!, 'pindex'), `object ${id}`));
        if (++totalTris > maxTriangles) throw new Error(`3MF: triangle count exceeds limit ${maxTriangles}`);
      }
      if (!indices.length) throw new Error(`3MF: object ${id} mesh has no triangles`);
      objects.set(id, { name, mesh: { name, positions, indices, faceMaterials } });
    } else if (/<(?:\w+:)?components>/.test(body)) {
      const components = [...body.matchAll(/<(?:\w+:)?component\b[^>]*\/?>/g)].map(c => {
        const objectid = attr(c[0], 'objectid');
        if (!objectid) throw new Error(`3MF: component in object ${id} without objectid`);
        return { objectid, transform: parseTransform(attr(c[0], 'transform'), `component of object ${id}`) };
      });
      if (!components.length) throw new Error(`3MF: object ${id} has empty <components>`);
      objects.set(id, { name, components });
    } else {
      warnings.push(`3MF: object ${id} (${name}) has neither mesh nor components; skipped`);
    }
  }
  if (!objects.size) throw new Error('3MF: no usable objects in resources');
  // Resolved-instance caps: source-object triangles were capped above, but
  // components/build items can instance one small mesh arbitrarily many
  // times. Count resolved triangles (and resolve calls, so component
  // fan-out cannot explode before reaching a mesh) against the same cap.
  let resolvedTris = 0;
  let resolvedNodes = 0;
  const maxResolvedNodes = maxTriangles * 2 + 1024;
  const resolve = (id: string, transform: Mat43, depth: number, seen: Set<string>): CadMesh[] => {
    if (++resolvedNodes > maxResolvedNodes)
      throw new Error(`3MF: resolved instance count exceeds limit ${maxResolvedNodes}`);
    if (depth > 16) throw new Error('3MF: component nesting too deep (cycle?)');
    if (seen.has(id)) throw new Error(`3MF: component cycle through object ${id}`);
    const obj = objects.get(id);
    if (!obj) throw new Error(`3MF: reference to unknown object id ${id}`);
    if (obj.mesh) {
      resolvedTris += triCount(obj.mesh);
      if (resolvedTris > maxTriangles)
        throw new Error(`3MF: resolved triangle count ${resolvedTris} exceeds limit ${maxTriangles} (instancing multiplies source triangles)`);
      const det = det43(transform);
      if (det === 0) throw new Error(`3MF: transform for object ${id} is singular (zero determinant); it would flatten the part`);
      const flip = det < 0;
      const positions: number[] = [];
      for (let i = 0; i < vertCount(obj.mesh); i++) {
        const p = apply43(transform, at(obj.mesh.positions, i));
        const q: Vec3 = [p[0] * toMm, p[1] * toMm, p[2] * toMm];
        if (q.some(v => !Number.isFinite(v)))
          throw new Error(`3MF: transform/unit conversion for object ${id} produced a non-finite coordinate`);
        positions.push(q[0], q[1], q[2]);
      }
      const indices = obj.mesh.indices.slice();
      if (flip) for (let t = 0; t < indices.length; t += 3) { const x = indices[t + 1]!; indices[t + 1] = indices[t + 2]!; indices[t + 2] = x; }
      return [{ name: obj.name, positions, indices, faceMaterials: obj.mesh.faceMaterials?.slice() }];
    }
    const next = new Set(seen); next.add(id);
    return obj.components!.flatMap(c => resolve(c.objectid, compose43(transform, c.transform), depth + 1, next));
  };
  const buildBlock = /<(?:\w+:)?build>([\s\S]*?)<\/(?:\w+:)?build>/.exec(xml);
  let meshes: CadMesh[];
  if (buildBlock) {
    const items = [...buildBlock[1]!.matchAll(/<(?:\w+:)?item\b[^>]*\/?>/g)];
    if (!items.length) throw new Error('3MF: <build> contains no items');
    meshes = items.flatMap(item => {
      const objectid = attr(item[0], 'objectid');
      if (!objectid) throw new Error('3MF: build item without objectid');
      if (attr(item[0], 'printable') === '0') {
        warnings.push(`3MF: build item for object ${objectid} is marked printable="0" and was skipped`);
        return [];
      }
      return resolve(objectid, parseTransform(attr(item[0], 'transform'), 'build item'), 0, new Set());
    });
    if (!meshes.length) throw new Error('3MF: every build item is marked printable="0"; nothing to import');
  } else {
    warnings.push('3MF: no <build> section; importing all mesh objects untransformed');
    meshes = [...objects.keys()].flatMap(id => objects.get(id)!.mesh ? resolve(id, IDENTITY43, 0, new Set()) : []);
  }
  if (!meshes.length) throw new Error('3MF: build produced no meshes');
  return { meshes: meshes.map(m => weldMesh(m)), unit, warnings, metadata };
}

/* ---------------- STEP AP214 faceted subset ----------------
 * Feasibility (honest): a full STEP B-rep kernel (analytic surfaces, trimmed
 * curves, sewing, AP242 PMI) is a multi-month project and is NOT claimed.
 * What is written here is an AP214 (AUTOMOTIVE_DESIGN) Part 21 file whose
 * geometry is one MANIFOLD_SOLID_BREP / CLOSED_SHELL per body of planar
 * ADVANCED_FACEs (one per triangle, shared EDGE_CURVEs with ORIENTED_EDGE
 * sense, LINE geometry, SI millimetre units, full AP214 product-definition
 * chain). Verified independently in OpenCascade (cadquery-ocp): solids
 * transfer, BRepCheck-valid, volume/area/bbox exact. Curved surfaces
 * arrive faceted because the source is a triangle mesh. There is no STEP
 * reader in Alpha.9 (deferred). */

export const STEP_FEASIBILITY = {
  writer: 'AP214 faceted subset (planar ADVANCED_FACE per triangle, shared edges, mm units), OpenCascade-verified',
  reader: 'deferred — no STEP import in Alpha.9',
  analyticSurfaces: 'not supported (source is a triangle mesh; curves arrive faceted)',
  pmiAndTolerances: 'not supported',
  fullBrepKernel: 'deferred — requires analytic geometry kernel, out of Alpha.9 scope',
} as const;

export function writeStepAp214(m: CadMesh, opts: { name?: string } = {}): string {
  validateMesh(m);
  const stats = meshStats(m);
  if (!stats.watertight)
    throw new Error(`STEP export requires a watertight mesh for CLOSED_SHELL (boundary edges ${stats.boundaryEdges}, non-manifold ${stats.nonManifoldEdges}, degenerate ${stats.degenerateTriangles}). Repair first, or export STL/3MF.`);
  // Undirected watertightness is not enough: one flipped face leaves every
  // edge shared by two triangles yet the shell is not a valid solid
  // (verified against OpenCascade: such a shell transfers as invalid).
  const manifold = analyzeManifold(m);
  if (!manifold.consistentlyOriented)
    throw new Error(`STEP export requires consistently oriented faces (${manifold.inconsistentEdges} shared edge(s) traversed in the same direction by both faces — flipped face(s)). Repair winding first, or export STL/3MF.`);
  if (stats.signedVolume <= 0) throw new Error('STEP export requires outward winding (positive signed volume)');
  // One MANIFOLD_SOLID_BREP per body. Writing disjoint bodies into a
  // single CLOSED_SHELL is invalid B-rep; a multi-body part is several
  // solids in one shape representation.
  const shells = splitShells(m);
  for (const shell of shells) {
    if (meshStats(shell).signedVolume <= 0)
      throw new Error(`STEP export: body "${shell.name}" has inward winding (a cavity/void shell). BREP_WITH_VOIDS export is not supported; export STL/3MF for hollow parts.`);
  }
  const name = (opts.name ?? m.name ?? 'veltris-part').replace(/[^A-Za-z0-9 _.-]/g, '_');
  const entities: string[] = [];
  const add = (body: string): number => { entities.push(body); return entities.length; };
  // Part 21 REAL: digits '.' digits [E exponent] — the mantissa must carry
  // a decimal point even in exponent form ("1e-7" is not a valid REAL).
  const f = (x: number) => {
    const s = num(x);
    const e = s.search(/[eE]/);
    if (e >= 0) {
      const mantissa = s.slice(0, e);
      return (mantissa.includes('.') ? mantissa : mantissa + '.0') + 'E' + s.slice(e + 1).replace(/^\+/, '');
    }
    return s.includes('.') ? s : s + '.';
  };
  const pt = (p: Vec3) => `(${f(p[0])},${f(p[1])},${f(p[2])})`;
  const brepIds: number[] = [];
  for (const shell of shells) {
    // splitShells already welds and prunes unused vertices.
    const pointIds: number[] = []; const vertexIds: number[] = [];
    for (let i = 0; i < vertCount(shell); i++) {
      pointIds.push(add(`CARTESIAN_POINT('',${pt(at(shell.positions, i))})`));
      vertexIds.push(add(`VERTEX_POINT('',#${pointIds[i]})`));
    }
    // Shared edges keyed by unordered vertex pair.
    const edgeIds = new Map<string, number>();
    const edgeFor = (a: number, b: number): { id: number; sense: boolean } => {
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      let id = edgeIds.get(key);
      if (id === undefined) {
        const pa = at(shell.positions, Math.min(a, b)), pb = at(shell.positions, Math.max(a, b));
        const d = sub(pb, pa); const length = len(d);
        const dirId = add(`DIRECTION('',${pt([d[0] / length, d[1] / length, d[2] / length])})`);
        const vecId = add(`VECTOR('',#${dirId},${f(length)})`);
        const lineId = add(`LINE('',#${pointIds[Math.min(a, b)]},#${vecId})`);
        id = add(`EDGE_CURVE('',#${vertexIds[Math.min(a, b)]},#${vertexIds[Math.max(a, b)]},#${lineId},.T.)`);
        edgeIds.set(key, id);
      }
      return { id, sense: a < b };
    };
    const faceIds: number[] = [];
    for (let t = 0; t < triCount(shell); t++) {
      const idx = [shell.indices[t * 3]!, shell.indices[t * 3 + 1]!, shell.indices[t * 3 + 2]!];
      const oriented = idx.map((a, k) => {
        const e = edgeFor(a, idx[(k + 1) % 3]!);
        return add(`ORIENTED_EDGE('',*,*,#${e.id},${e.sense ? '.T.' : '.F.'})`);
      });
      const loopId = add(`EDGE_LOOP('',(${oriented.map(id => '#' + id).join(',')}))`);
      const boundId = add(`FACE_OUTER_BOUND('',#${loopId},.T.)`);
      const n = faceNormal(shell, t);
      const a = at(shell.positions, idx[0]!), b = at(shell.positions, idx[1]!);
      const xdir = sub(b, a); const xl = len(xdir);
      const axisId = add(`AXIS2_PLACEMENT_3D('',#${pointIds[idx[0]!]},#${add(`DIRECTION('',${pt(n)})`)},#${add(`DIRECTION('',${pt([xdir[0] / xl, xdir[1] / xl, xdir[2] / xl])})`)})`);
      const planeId = add(`PLANE('',#${axisId})`);
      faceIds.push(add(`ADVANCED_FACE('',(#${boundId}),#${planeId},.T.)`));
    }
    const shellId = add(`CLOSED_SHELL('',(${faceIds.map(id => '#' + id).join(',')}))`);
    brepIds.push(add(`MANIFOLD_SOLID_BREP('${name}',#${shellId})`));
  }
  // Units + representation context (SI millimetre).
  const lengthUnit = add(`(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))`);
  const angleUnit = add(`(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))`);
  const solidAngleUnit = add(`(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT())`);
  const uncertainty = add(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(0.01),#${lengthUnit},'DISTANCE_ACCURACY_VALUE','Maximum Tolerance')`);
  const context = add(`(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#${uncertainty}))GLOBAL_UNIT_ASSIGNED_CONTEXT((#${lengthUnit},#${angleUnit},#${solidAngleUnit}))REPRESENTATION_CONTEXT('Context #1','3D Context with UNIT and UNCERTAINTY'))`);
  // Global placement item: ADVANCED_BREP_SHAPE_REPRESENTATION is expected
  // to carry an AXIS2_PLACEMENT_3D alongside the solid(s).
  const originId = add(`CARTESIAN_POINT('',(0.,0.,0.))`);
  const zDir = add(`DIRECTION('',(0.,0.,1.))`);
  const xDir = add(`DIRECTION('',(1.,0.,0.))`);
  const placement = add(`AXIS2_PLACEMENT_3D('',#${originId},#${zDir},#${xDir})`);
  const shapeRep = add(`ADVANCED_BREP_SHAPE_REPRESENTATION('${name}',(#${placement},${brepIds.map(id => '#' + id).join(',')}),#${context})`);
  // AP214 product structure. This chain is load-bearing, not decoration:
  // independent verification with OpenCascade (cadquery-ocp) showed the
  // previous shortcut (PROPERTY_DEFINITION -> PRODUCT_FORMATION) parses
  // as Part 21 but transfers ZERO roots — the solid never reaches the
  // reader. The chain below is the standard AP214 shape-definition path:
  // SHAPE_DEFINITION_REPRESENTATION -> PRODUCT_DEFINITION_SHAPE ->
  // PRODUCT_DEFINITION -> PRODUCT_DEFINITION_FORMATION -> PRODUCT.
  const appContext = add(`APPLICATION_CONTEXT('core data for automotive mechanical design processes')`);
  add(`APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,#${appContext})`);
  const productContext = add(`PRODUCT_CONTEXT('',#${appContext},'mechanical')`);
  const product = add(`PRODUCT('${name}','${name}','Veltris Studio Alpha.9 faceted AP214 export',(#${productContext}))`);
  add(`PRODUCT_RELATED_PRODUCT_CATEGORY('part',$,(#${product}))`);
  const formation = add(`PRODUCT_DEFINITION_FORMATION('','',#${product})`);
  const defContext = add(`PRODUCT_DEFINITION_CONTEXT('part definition',#${appContext},'design')`);
  const definition = add(`PRODUCT_DEFINITION('design','',#${formation},#${defContext})`);
  const defShape = add(`PRODUCT_DEFINITION_SHAPE('','',#${definition})`);
  add(`SHAPE_DEFINITION_REPRESENTATION(#${defShape},#${shapeRep})`);
  const date = new Date().toISOString().slice(0, 19);
  const lines = [
    'ISO-10303-21;', 'HEADER;',
    `FILE_DESCRIPTION(('Veltris Studio Alpha.9 CAD - faceted AP214 subset'),'2;1');`,
    `FILE_NAME('${name}.step','${date}',('Veltris Studio'),(''),'Veltris Studio Alpha.9 CAD','','');`,
    `FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));`,
    'ENDSEC;', 'DATA;',
    ...entities.map((e, i) => `#${i + 1}=${e};`),
    'ENDSEC;', 'END-ISO-10303-21;', '',
  ];
  return lines.join('\n');
}

/* ---------------- dimensioned SVG drawing ---------------- */

export interface DrawingOptions { title?: string; material?: string; maxEdgesPerView?: number }

/** Three orthographic views (front/top/side) with overall dimension lines,
 * arrowheads, labels in mm, and a title block. Edges are projected mesh
 * edges (no hidden-line removal — stated on the drawing). */
export function writeDrawingSvg(m: CadMesh, opts: DrawingOptions = {}): string {
  validateMesh(m);
  const stats = meshStats(m);
  const dims: Vec3 = [stats.boundsMax[0] - stats.boundsMin[0], stats.boundsMax[1] - stats.boundsMin[1], stats.boundsMax[2] - stats.boundsMin[2]];
  const title = opts.title ?? m.name ?? 'Veltris part';
  const maxEdges = opts.maxEdgesPerView ?? 6000;
  // Unique mesh edges.
  const edgeSet = new Set<string>(); const edges: [number, number][] = [];
  for (let t = 0; t < triCount(m); t++) for (let k = 0; k < 3; k++) {
    const a = m.indices[t * 3 + k]!, b = m.indices[t * 3 + (k + 1) % 3]!;
    const key = a < b ? `${a}_${b}` : `${b}_${a}`;
    if (!edgeSet.has(key)) { edgeSet.add(key); edges.push([a, b]); }
  }
  const stride = Math.max(1, Math.floor(edges.length / maxEdges));
  const views = [
    { label: 'FRONT (X-Z)', axes: [0, 2] as const, origin: [70, 90] as const },
    { label: 'TOP (X-Y)', axes: [0, 1] as const, origin: [70, 470] as const },
    { label: 'SIDE (Y-Z)', axes: [1, 2] as const, origin: [640, 90] as const },
  ];
  const W = 1100, H = 860, viewW = 460, viewH = 300;
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`,
    `<rect width="${W}" height="${H}" fill="#ffffff"/>`,
    `<text x="70" y="48" font-family="sans-serif" font-size="24" font-weight="bold" fill="#111">${escXml(title)}</text>`,
    `<text x="70" y="70" font-family="sans-serif" font-size="13" fill="#444">Units: mm. Overall ${dims.map(d => d.toFixed(2)).join(' x ')} mm. Volume ${Math.abs(stats.signedVolume).toFixed(1)} mm3. Watertight: ${stats.watertight ? 'yes' : 'NO'}.</text>`,
    `<defs><marker id="arr" markerWidth="8" markerHeight="8" refX="7" refY="3" orient="auto"><path d="M0,0 L8,3 L0,6 Z" fill="#111"/></marker></defs>`,
  ];
  const dimLine = (x1: number, y1: number, x2: number, y2: number, label: string, lx: number, ly: number) =>
    `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="#111" stroke-width="1" marker-start="url(#arr)" marker-end="url(#arr)"/>` +
    `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" font-family="sans-serif" font-size="14" text-anchor="middle" fill="#111">${escXml(label)}</text>`;
  for (const view of views) {
    const [ax, ay] = view.axes;
    const spanX = Math.max(dims[ax], 1e-9), spanY = Math.max(dims[ay], 1e-9);
    const s = Math.min(viewW / spanX, viewH / spanY);
    const [ox, oy] = view.origin;
    const px = (p: Vec3) => ox + (p[ax] - stats.boundsMin[ax]) * s;
    const py = (p: Vec3) => oy + viewH - (p[ay] - stats.boundsMin[ay]) * s;
    parts.push(`<text x="${ox}" y="${oy - 12}" font-family="sans-serif" font-size="15" font-weight="bold" fill="#111">${view.label}</text>`);
    const drawnW = spanX * s, drawnH = spanY * s;
    parts.push(`<rect x="${ox}" y="${oy + viewH - drawnH}" width="${drawnW}" height="${drawnH}" fill="#f4f6f8" stroke="#9db2c3"/>`);
    const segs: string[] = [];
    for (let i = 0; i < edges.length; i += stride) {
      const [a, b] = edges[i]!;
      const pa = at(m.positions, a), pb = at(m.positions, b);
      segs.push(`M${px(pa).toFixed(1)},${py(pa).toFixed(1)} L${px(pb).toFixed(1)},${py(pb).toFixed(1)}`);
    }
    parts.push(`<path d="${segs.join(' ')}" stroke="#33506b" stroke-width="0.6" fill="none"/>`);
    // Horizontal dimension below, vertical dimension left.
    parts.push(dimLine(ox, oy + viewH + 28, ox + drawnW, oy + viewH + 28, `${dims[ax].toFixed(2)}`, ox + drawnW / 2, oy + viewH + 48));
    parts.push(dimLine(ox - 24, oy + viewH, ox - 24, oy + viewH - drawnH, `${dims[ay].toFixed(2)}`, ox - 34, oy + viewH - drawnH / 2));
  }
  const mat = opts.material ? materialPreviewMetadata(opts.material) : null;
  parts.push(
    `<rect x="640" y="470" width="390" height="150" fill="none" stroke="#111"/>`,
    `<text x="656" y="498" font-family="sans-serif" font-size="15" font-weight="bold" fill="#111">TITLE BLOCK</text>`,
    `<text x="656" y="524" font-family="sans-serif" font-size="13" fill="#111">Part: ${escXml(title)}</text>`,
    `<text x="656" y="546" font-family="sans-serif" font-size="13" fill="#111">Material: ${escXml(mat ? mat.name : 'not specified')}</text>`,
    `<text x="656" y="568" font-family="sans-serif" font-size="13" fill="#111">Triangles: ${stats.triangles}  Surface: ${stats.surfaceArea.toFixed(1)} mm2</text>`,
    `<text x="656" y="590" font-family="sans-serif" font-size="13" fill="#111">Source: Veltris Studio Alpha.9 CAD (mesh projection,</text>`,
    `<text x="656" y="608" font-family="sans-serif" font-size="13" fill="#111">no hidden-line removal; overall dims only)</text>`,
    '</svg>', '',
  );
  return parts.join('\n');
}
